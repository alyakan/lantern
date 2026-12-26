//! Heavy jobs take turns: builds, tests and simulator boots started by Lantern's chats run one at a time (more on a Mac
//! with more memory), first come first served, so the Mac stays usable.
//!
//! How: stand-ins for those of `cargo`, `xcodebuild`, `gradle` and `xcrun` a chat has are first on its PATH. A stand-in waits
//! for its turn, then becomes the real tool (the same process, the same arguments), so stdin, stdout, signals and the exit code
//! are the tool's own. Where a Claude chat can't be shown a permission card (Auto), a PreToolUse hook also waits before a
//! command that names one, so the wait isn't counted against the command's time limit.
//!
//! The queue may make a job later, never make it fail, and never hold the other chats for long; in doubt, the job runs. A
//! chat's stand-ins wait 45 seconds in all in ten minutes, then run their tools at once, at a lower priority; only the hook
//! waits longer. A chat's jobs share its turn, which stops counting after 15 minutes. Anything wrong with the queue's files
//! runs the job. Only Claude chats are covered.
//!
//! Known limit: a stand-in is a shell script, and macOS takes `DYLD_*` variables away from those (`/bin/sh` is protected),
//! so one set for a tool a stand-in catches doesn't reach it, and the script can't see that it was set.

pub mod classify;
mod queue;

use queue::{Held, Place, Turn};
use std::ffi::{OsStr, OsString};
use std::io::{Read, Write};
use std::os::fd::AsRawFd;
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Instant;

pub use classify::Kind;

/// Set on a job that has a turn: what it starts is part of it, and waits for nothing.
const HELD_ENV: &str = "LANTERN_TURN_HELD";
/// Claude Code's own, in every command it runs: says which chat a job is of where Lantern's mark is gone.
const SESSION_ENV: &str = "CLAUDE_CODE_SESSION_ID";
/// The hook's time limit, as Claude Code is told it: a little over how long it waits (`queue::HOOK_WAIT`).
pub const HOOK_SECONDS: u64 = queue::HOOK_WAIT.as_secs() + 60;
/// Set on every process of a chat: which chat its jobs are, and so share one turn.
const CHAT_ENV: &str = "LANTERN_TURN_CHAT";
/// The folders of the chat's stand-ins, for the env file and the hook.
const PATH_ENV: &str = "LANTERN_TURN_PATH";
/// How much lower the priority of a job whose wait ran out is.
const LATE_NICE: libc::c_int = 10;
/// With a tool's name after it: what the stand-ins above a job ran for that tool, the process that did it first.
const PASSED_ENV: &str = "LANTERN_TURN_PASSED_";
/// How many passes before nothing already run is run again, and before nothing is run at all.
const SEVERAL: usize = 8;
const PASSES: usize = 16;

/// The argument that makes Lantern's program run as the stand-ins' other half (see `main`). It must be the first one.
pub const ARG: &str = "--heavy-turn";

const TOOLS: [&str; 4] = ["cargo", "xcodebuild", "gradle", "xcrun"];
/// What marks a folder as one of stand-ins: a search for the real tool never looks in one.
const MARKER: &str = ".lantern-turns";

/// The files of one installation: the stand-ins and the queue they share.
#[derive(Debug, Clone)]
pub struct Turns {
    base: PathBuf,
}

/// A job waiting for its turn.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Waiting {
    pub pid: u32,
    pub kind: Kind,
}

impl Turns {
    /// Holds a folder for each tool's stand-in, so a chat has on its PATH only those for tools it has.
    pub fn bin(&self) -> PathBuf {
        self.base.join("bin")
    }

    pub fn queue(&self) -> PathBuf {
        self.base.join("queue")
    }

    /// Sourced by Claude Code before each command (`CLAUDE_ENV_FILE`).
    pub fn env_file(&self) -> PathBuf {
        self.base.join("env.sh")
    }

    pub fn hook_script(&self) -> PathBuf {
        self.base.join("hook.sh")
    }

    fn enabled(&self) -> bool {
        !queue::off(&self.queue())
    }

    /// Puts the stand-ins for the tools on `cmd`'s PATH first on it, and marks it as a chat of its own; `path` is what it
    /// would have had. Its commands, scripts, hooks and MCP servers inherit both. Nothing when the setting is off.
    pub fn on_path(&self, cmd: &mut tokio::process::Command, path: Option<&str>) {
        // Lantern may have been opened from a chat.
        for name in [HELD_ENV, CHAT_ENV, PATH_ENV] {
            cmd.env_remove(name);
        }
        for tool in TOOLS {
            cmd.env_remove(format!("{PASSED_ENV}{tool}"));
        }
        if !self.enabled() {
            return;
        }
        let rest = path.map(OsString::from).or_else(|| std::env::var_os("PATH")).unwrap_or_else(|| "/usr/bin:/bin:/usr/sbin:/sbin".into());
        let there = TOOLS.iter().filter(|tool| find(tool, Some(rest.clone()), &[]).is_some());
        let Ok(mine) = std::env::join_paths(there.map(|tool| self.bin().join(tool))) else { return };
        if mine.is_empty() {
            return;
        }
        static CHATS: AtomicU64 = AtomicU64::new(0);
        let chat = format!("{}-{}", std::process::id(), CHATS.fetch_add(1, Ordering::Relaxed));
        let mut all = mine.clone();
        all.push(":");
        all.push(rest);
        cmd.env("PATH", all).env(PATH_ENV, mine).env(CHAT_ENV, chat);
    }

    /// What a Claude chat has besides: the file Claude Code sources before each command, which keeps the stand-ins first
    /// whatever the user's own settings say and is where `./gradlew` gets its stand-in.
    pub fn for_claude(&self, cmd: &mut tokio::process::Command) {
        if self.enabled() {
            cmd.env("CLAUDE_ENV_FILE", self.env_file());
        }
    }

    /// Adds the hook that waits before a heavy command to a Claude chat's `--settings`, beside the hooks already there.
    pub fn add_hook(&self, args: &mut Vec<String>) {
        let Ok(script) = quoted(self.hook_script().as_os_str()) else { return };
        if !self.enabled() {
            return;
        }
        let settings = args.iter().position(|a| a == "--settings").and_then(|i| args.get(i + 1)).and_then(|s| serde_json::from_str::<serde_json::Value>(s).ok()).unwrap_or_default();
        let mut hooks = settings["hooks"].as_object().cloned().unwrap_or_default();
        let entry = serde_json::json!({"matcher": "Bash", "hooks": [{"type": "command", "command": script, "timeout": HOOK_SECONDS}]});
        match hooks.entry("PreToolUse").or_insert_with(|| serde_json::json!([])) {
            serde_json::Value::Array(entries) => entries.push(entry),
            other => *other = serde_json::json!([entry]),
        }
        crate::args::add_settings(args, serde_json::json!({ "hooks": hooks }));
    }

    /// Writes the stand-ins in `base`, running `exe` (Lantern's program) for what needs a turn.
    pub fn install(base: &Path, exe: &Path) -> std::io::Result<Turns> {
        let turns = Turns { base: base.to_path_buf() };
        private_dir(base)?;
        private_dir(&turns.bin())?;
        private_dir(&turns.queue())?;
        let (exe, queue, gradlew) = (quoted(exe.as_os_str())?, quoted(turns.queue().as_os_str())?, quoted(base.join("gradlew").as_os_str())?);
        for tool in TOOLS {
            let dir = turns.bin().join(tool);
            private_dir(&dir)?;
            write_script(&dir.join(MARKER), "")?;
            // `xcrun` is run by build systems all the time: what can't be heavy never starts Lantern's program.
            // Come back to a second time it does, to leave out what was run before.
            let light = if tool == "xcrun" { "case \" $* \" in *simctl*|*xcodebuild*) ;; *) [ -n \"${LANTERN_TURN_PASSED_xcrun-}\" ] || run_real \"$@\" ;; esac\n" } else { "" };
            // `run_real` is `find` in shell words, for when Lantern's program isn't wanted or isn't there.
            // An empty entry of PATH is the folder the job runs in.
            let script = format!(
                r#"#!/bin/sh
# Lantern: heavy jobs take turns. Written at each start of Lantern; changes are lost.
run_real() {{
  set -f
  old=$IFS
  IFS=:
  for d in $PATH; do
    [ -n "$d" ] || d=.
    [ ! -e "$d/{MARKER}" ] && [ -f "$d/{tool}" ] && [ -x "$d/{tool}" ] && [ ! "$d/{tool}" -ef "$0" ] || continue
    IFS=$old
    # Noted, so that a wrapper that comes back here isn't run a second time.
    export {PASSED_ENV}{tool}="$$
$d/{tool}"
    exec "$d/{tool}" "$@"
  done
  echo '{tool}: command not found' >&2
  exit 127
}}
turn={exe}
# Without Lantern's program the PATH is made what it was, so nothing looks here again.
if [ ! -x "$turn" ]; then
  set -f
  old=$IFS
  IFS=:
  kept=
  for d in $PATH; do
    [ -e "${{d:-.}}/{MARKER}" ] || kept="$kept:$d"
  done
  IFS=$old
  PATH=${{kept#:}}
  run_real "$@"
fi
{light}exec "$turn" {ARG} run {queue} {tool} "$@"
"#
            );
            write_script(&dir.join(tool), &script)?;
        }
        write_script(&base.join("gradlew"), &format!("#!/bin/sh\nturn={exe}\n[ -x \"$turn\" ] || exec \"$@\"\nexec \"$turn\" {ARG} run {queue} \"$@\"\n"))?;
        // `./gradlew` is run by its path, which PATH never sees: a shell function of that exact name stands in for it.
        // A file of the user's own for this, from before Lantern, still runs.
        let theirs = std::env::var_os("CLAUDE_ENV_FILE").filter(|f| !f.is_empty() && Path::new(f) != turns.env_file());
        let mut env = match theirs {
            Some(file) => format!(". {}\n", quoted(&file)?),
            None => String::new(),
        };
        env.push_str(&format!("if [ -n \"${{{PATH_ENV}-}}\" ]; then export PATH=\"${PATH_ENV}:$PATH\"; fi\n"));
        // Not in `sh`'s strict mode: a name with a slash is an error there, one that ends the shell, and every command with it.
        env.push_str("case :${SHELLOPTS-}: in\n*:posix:*) ;;\n*)\n");
        for name in ["./gradlew", "../gradlew", "android/gradlew", "./android/gradlew"] {
            env.push_str(&format!("  {name}() {{ {gradlew} {name} \"$@\"; }}\n"));
        }
        env.push_str("  ;;\nesac\n");
        write_script(&turns.env_file(), &env)?;
        let hook = format!(
            "#!/bin/sh\n# Lantern: waits for a heavy job's turn before its command starts, so the wait isn't counted against the command.\n\
             input=$(cat)\ncase $input in *cargo*|*xcodebuild*|*gradle*|*simctl*) ;; *) exit 0 ;; esac\nturn={exe}\n[ -x \"$turn\" ] || exit 0\n\
             printf '%s' \"$input\" | \"$turn\" {ARG} hook {queue}\nexit 0\n"
        );
        write_script(&turns.hook_script(), &hook)?;
        Ok(turns)
    }

    /// The setting. Off: every stand-in runs its tool at once, in chats already running too.
    pub fn set_enabled(&self, on: bool) -> std::io::Result<()> {
        let off = self.queue().join("off");
        if on {
            match std::fs::remove_file(off) {
                Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e),
                _ => Ok(()),
            }
        } else {
            std::fs::write(off, "")
        }
    }

    /// The jobs waiting for a turn now.
    pub fn waiting(&self) -> Vec<Waiting> {
        queue::waiting(&self.queue()).into_iter().map(|t| Waiting { pid: t.pid, kind: t.kind }).collect()
    }
}

/// The installation chats are started with, once the app has made it. None in tests, and if it couldn't be written.
static INSTALLED: std::sync::OnceLock<Turns> = std::sync::OnceLock::new();

/// Installs the stand-ins for this run of the app. Call it before any chat can start.
pub fn start(base: &Path, exe: &Path) {
    match Turns::install(base, exe) {
        Ok(turns) => {
            let _ = INSTALLED.set(turns);
        }
        Err(e) => eprintln!("lantern: heavy jobs won't take turns: couldn't write the stand-ins: {e}"),
    }
}

pub fn installed() -> Option<&'static Turns> {
    INSTALLED.get()
}

/// `value` as one word of a shell script. A path that isn't UTF-8 can't be written into one.
fn quoted(value: &OsStr) -> std::io::Result<String> {
    let text = value.to_str().ok_or_else(|| std::io::Error::other("a path that isn't text"))?;
    Ok(format!("'{}'", text.replace('\'', "'\\''")))
}

fn private_dir(dir: &Path) -> std::io::Result<()> {
    use std::os::unix::fs::PermissionsExt;
    std::fs::create_dir_all(dir)?;
    std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700))
}

/// Writes `text` to `path` as a program of the user's own, in one step: a chat already running may be executing the old one.
fn write_script(path: &Path, text: &str) -> std::io::Result<()> {
    use std::io::Write;
    use std::os::unix::fs::OpenOptionsExt;
    let temp = path.with_extension(format!("new-{}", std::process::id()));
    let _ = std::fs::remove_file(&temp);
    std::fs::OpenOptions::new().write(true).create_new(true).mode(0o700).open(&temp)?.write_all(text.as_bytes())?;
    std::fs::rename(&temp, path)
}

/// `lantern --heavy-turn <what> <queue> …`: `run <tool> <args…>` waits for a turn and becomes the tool; `hook` reads a
/// PreToolUse hook's input and waits before the command starts. Returns the exit code, when it returns at all.
pub fn main(args: Vec<OsString>) -> i32 {
    let mut args = args.into_iter();
    let what = args.next().unwrap_or_default();
    let queue = PathBuf::from(args.next().unwrap_or_default());
    match what.to_str() {
        Some("run") => {
            let tool = args.next().unwrap_or_default();
            run(&queue, &tool, args.collect())
        }
        Some("hook") => {
            hook(&queue);
            0
        }
        _ => 2,
    }
}

/// A line on stderr. `eprintln!` would panic when nobody reads it any more.
fn say(line: std::fmt::Arguments) {
    let _ = writeln!(std::io::stderr(), "{line}");
}

/// Becomes `tool` with `args`, after its turn has come.
fn run(queue: &Path, tool: &OsStr, args: Vec<OsString>) -> i32 {
    let name = tool.to_string_lossy().into_owned();
    // A path (`./gradlew`) is run as it was given; a name is looked up past the stand-ins.
    let passed = format!("{PASSED_ENV}{name}");
    let found = if name.contains('/') {
        Some((PathBuf::from(tool), None))
    } else {
        next(&name, std::env::var_os("PATH"), std::env::var(&passed).ok(), std::process::id()).map(|(program, note)| (program, Some(note)))
    };
    let Some((program, note)) = found else {
        say(format_args!("{name}: command not found"));
        return 127;
    };
    let mut command = Command::new(&program);
    command.args(&args);
    if let Some(note) = note {
        command.env(passed, note);
    }
    if let Some(kind) = classify::classify(&name, &args) {
        let mark = std::env::var(HELD_ENV).ok().and_then(|m| m.parse().ok());
        let me = std::process::id();
        if !queue::off(queue) && !queue::part_of_a_job(queue, mark, |pid| crate::process::descends_from(me, pid)) {
            // Every way this can fail runs the job: a queue that doesn't work must not stop anyone's build.
            if let Some((held, late)) = wait_for_turn(queue, kind) {
                command.env(HELD_ENV, held.number.to_string());
                if late {
                    // What it starts inherits this. If it can't be lowered, the job runs as it is.
                    // SAFETY: only this process's own priority is asked for.
                    unsafe { libc::setpriority(libc::PRIO_PROCESS, 0, LATE_NICE) };
                }
                hold_until_this_process_ends(held);
            }
        }
    }
    let error = command.exec();
    say(format_args!("{name}: {error}"));
    if error.kind() == std::io::ErrorKind::NotFound { 127 } else { 126 }
}

/// The chat this process is part of: Lantern's mark, or else what is `otherwise` known.
fn chat(otherwise: &str) -> String {
    std::env::var(CHAT_ENV).ok().filter(|c| !c.is_empty()).unwrap_or_else(|| otherwise.to_string())
}

/// Waits in line, and gives the job's ticket, and whether its wait ran out so that it runs without a turn. None when there
/// is no ticket to hold (the setting went off, or the queue can't be used).
fn wait_for_turn(queue: &Path, kind: Kind) -> Option<(Held, bool)> {
    let chat = chat(&std::env::var(SESSION_ENV).unwrap_or_default());
    // Whose wait this is: a job of no known chat has one of its own.
    let spender = if chat.is_empty() { format!("job-{}", std::process::id()) } else { chat.clone() };
    let (started, longest) = (Instant::now(), queue::wait(queue));
    let mut counted = queue::now_ms();
    let mut turn = Place::take(queue, kind, &chat).ok()?;
    let mut told = false;
    loop {
        match turn {
            Turn::Mine(held) => {
                queue::turn_came(queue, &spender);
                return Some((held, false));
            }
            Turn::Waiting(place) => {
                // What the chat has left, and never more than one wait for this job, should its window end meanwhile.
                let left = queue::spend(queue, &spender, &mut counted).min(longest.saturating_sub(started.elapsed()));
                if left.is_zero() {
                    queue::use_up(queue, &spender);
                    return place.run_late().ok().map(|held| (held, true));
                }
                if !told {
                    say(format_args!("Lantern: waiting for its turn. Another build, test or simulator boot is running on this Mac and heavy jobs take turns, so this {} starts by itself when that one ends, or after {} seconds at the latest. Don't stop it, retry it or start a second copy.", kind.words(), left.as_secs_f64().ceil()));
                    told = true;
                }
                std::thread::sleep(queue::POLL.min(left));
                if queue::off(queue) {
                    return None;
                }
                turn = place.look().ok()?;
            }
        }
    }
}

/// Leaves a process behind that holds `held`'s ticket until this one, or whatever it becomes, has ended: the tool is run in
/// this process's place, and nothing it starts has the ticket (a Gradle daemon would keep it for hours). The lock goes with
/// that process, so a turn can't outlive the job however either ends.
fn hold_until_this_process_ends(held: Held) {
    let job = std::process::id() as libc::pid_t;
    // SAFETY: this program has one thread, so a child may go on as the parent would.
    match unsafe { libc::fork() } {
        0 => {
            // Its own session, so a signal to the job's group doesn't end it first; and a second fork, so the job has no
            // child it didn't start (a `wait` for all of them would never end).
            unsafe {
                libc::setsid();
                if libc::fork() != 0 {
                    libc::_exit(0);
                }
            }
            detach(held.file.as_raw_fd());
            wait_for_exit(job);
            let _ = std::fs::remove_file(&held.path);
            unsafe { libc::_exit(0) }
        }
        middle if middle > 0 => {
            unsafe { libc::waitpid(middle, std::ptr::null_mut(), 0) };
        }
        // No holder: the ticket closes as the tool takes this process's place, and the turn is simply given up.
        _ => {}
    }
}

/// Lets go of everything but the file `keep`: the holder must not keep the job's pipes open after it.
fn detach(keep: libc::c_int) {
    // SAFETY: descriptors are only closed and replaced, in a process that uses none but `keep` from here.
    unsafe {
        let null = libc::open(c"/dev/null".as_ptr(), libc::O_RDWR);
        for fd in 0..3 {
            libc::dup2(null, fd);
        }
        for fd in 3..libc::getdtablesize().min(10_240) {
            if fd != keep {
                libc::close(fd);
            }
        }
    }
}

#[cfg(target_os = "macos")]
fn wait_for_exit(pid: libc::pid_t) {
    // SAFETY: the events are ours, and their counts are passed.
    unsafe {
        let kq = libc::kqueue();
        let watch = libc::kevent { ident: pid as usize, filter: libc::EVFILT_PROC, flags: libc::EV_ADD, fflags: libc::NOTE_EXIT, data: 0, udata: std::ptr::null_mut() };
        let mut seen: libc::kevent = std::mem::zeroed();
        // One event, or an error because it has gone already: either way it is over.
        while libc::kevent(kq, &watch, 1, &mut seen, 1, std::ptr::null()) == -1 && std::io::Error::last_os_error().kind() == std::io::ErrorKind::Interrupted {}
    }
}

#[cfg(not(target_os = "macos"))]
fn wait_for_exit(pid: libc::pid_t) {
    // SAFETY: signal 0 only asks whether it is there.
    while unsafe { libc::kill(pid, 0) } == 0 {
        std::thread::sleep(queue::POLL);
    }
}

/// The processes above this one, short of the first: each of them is waiting for the hook, Claude among them.
fn above() -> Vec<libc::pid_t> {
    // SAFETY: only asks who the parent is.
    let parent = unsafe { libc::getppid() };
    std::iter::successors(Some(parent), |&pid| crate::process::parent_of(pid as u32).map(|p| p as libc::pid_t)).take_while(|&pid| pid > 1).take(64).collect()
}

/// No process has this number any more (one that may not be signalled is still there).
fn gone(pid: libc::pid_t) -> bool {
    // SAFETY: signal 0 only asks whether it is there.
    let asked = unsafe { libc::kill(pid, 0) };
    asked == -1 && std::io::Error::last_os_error().raw_os_error() == Some(libc::ESRCH)
}

/// Claude Code's PreToolUse hook on Bash: waits for a turn before a heavy command starts, and keeps it for the command.
/// It decides nothing about permissions: what it prints only tells Claude that it waited.
fn hook(queue: &Path) {
    let mut input = String::new();
    if std::io::stdin().take(4 << 20).read_to_string(&mut input).is_err() {
        return;
    }
    let call: serde_json::Value = serde_json::from_str(&input).unwrap_or_default();
    // It runs before the permission check, and waiting here would keep a card from the user. Only where no card follows is
    // the wait made here; anywhere else, or where that isn't said, the stand-in makes it.
    if !matches!(call["permission_mode"].as_str(), Some("auto" | "bypassPermissions" | "dontAsk")) {
        return;
    }
    let chat = chat(call["session_id"].as_str().unwrap_or_default());
    // Only for what a stand-in of this chat's will catch: a name it has one for, or `./gradlew` as the env file has it.
    let mine = std::env::var_os(PATH_ENV).unwrap_or_default();
    let has = |tool: &str| tool.contains('/') || std::env::split_paths(&mine).any(|dir| dir.join(tool).is_file());
    let Some(kind) = call["tool_input"]["command"].as_str().and_then(|c| classify::heavy_in_command(c, has)) else { return };
    if chat.is_empty() || queue::off(queue) || queue::has_turn(queue, &chat) {
        return;
    }
    let above = above();
    let (started, longest) = (Instant::now(), queue::hook_wait(queue));
    let Ok(mut turn) = Place::take(queue, kind, &chat) else { return };
    let mut waited = false;
    let held = loop {
        match turn {
            Turn::Mine(held) => break held,
            Turn::Waiting(place) => {
                waited = true;
                std::thread::sleep(queue::POLL);
                // Claude gave up on the command (Stop, or the chat closed) or has gone, the wait has been long enough, or
                // another of the chat's jobs has its turn now.
                // SAFETY: only asks who the parent is.
                let orphaned = above.first() != Some(&unsafe { libc::getppid() }) || above.iter().any(|&pid| gone(pid));
                if orphaned || queue::off(queue) || started.elapsed() >= longest || queue::has_turn(queue, &chat) {
                    return;
                }
                let Ok(next) = place.look() else { return };
                turn = next;
            }
        }
    };
    if queue::keep(queue, held, &chat).is_ok() && waited {
        let note = format!("Lantern: this command waited {}s for its turn before it started, because heavy jobs on this Mac take turns and another was running. It has its turn now, and the wait did not count against its time limit.", started.elapsed().as_secs());
        let _ = writeln!(std::io::stdout(), "{}", serde_json::json!({"hookSpecificOutput": {"hookEventName": "PreToolUse", "additionalContext": note}}));
    }
}

/// The `name` a shell would run were there no stand-ins: the first on PATH that is neither one of them nor a link to one,
/// nor one of `not`.
fn find(name: &str, path: Option<OsString>, not: &[&Path]) -> Option<PathBuf> {
    let stand_ins = |dir: &Path| dir.join(MARKER).exists();
    let not: Vec<PathBuf> = not.iter().filter_map(|p| std::fs::canonicalize(p).ok()).collect();
    std::env::split_paths(&path?).find_map(|dir| {
        // An empty entry is the folder the job runs in, as in a shell.
        let dir = if dir.as_os_str().is_empty() { PathBuf::from(".") } else { dir };
        let file = dir.join(name);
        if stand_ins(&dir) || !crate::cli_locator::is_executable(&file) {
            return None;
        }
        let linked = std::fs::canonicalize(&file).ok()?;
        (!linked.parent().is_some_and(stand_ins) && !not.contains(&linked)).then_some(file)
    })
}

fn is_script(file: &Path) -> bool {
    let mut start = [0; 2];
    std::fs::File::open(file).and_then(|mut f| f.read_exact(&mut start)).is_ok() && &start == b"#!"
}

/// Which `name` to run, and the note of the passes to hand on to it. A wrapper of the user's own that looks for "the real
/// one", skipping only its own folder, finds the stand-in, which would find the wrapper again, for ever. So what the
/// stand-ins above ran is noted (`before`): where the last of it was a script, or this is the very process that ran it, it
/// is passed over. The note only ever narrows the search of PATH; nothing is run because the note names it.
fn next(name: &str, path: Option<OsString>, before: Option<String>, me: u32) -> Option<(PathBuf, String)> {
    let before = before.unwrap_or_default();
    let mut lines = before.lines();
    let same = lines.next().and_then(|pid| pid.parse().ok()) == Some(me);
    let ran: Vec<&Path> = lines.map(Path::new).collect();
    // Whatever the note fails to leave out, it can't go round for ever.
    if ran.len() >= PASSES {
        return None;
    }
    let not: &[&Path] = match ran.last() {
        Some(_) if ran.len() >= SEVERAL => &ran,
        Some(last) if same || is_script(last) => std::slice::from_ref(last),
        _ => &[],
    };
    // With no other it is the same one again, as Gradle (a script) may run Gradle: but not for ever.
    let program = find(name, path.clone(), not).or_else(|| find(name, path, &[]))?;
    // Noted by where it really is: the job may have changed folder by the time the note is read.
    let real = std::fs::canonicalize(&program).unwrap_or_else(|_| program.clone());
    let mut note = me.to_string();
    for one in ran.iter().copied().chain([real.as_path()]) {
        note.push('\n');
        note.push_str(&one.to_string_lossy());
    }
    Some((program, note))
}
