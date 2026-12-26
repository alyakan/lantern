//! Heavy jobs take turns: builds, tests and simulator boots started by Lantern's chats run one at a time (more on a Mac
//! with more memory), first come first served, so the Mac stays usable.
//!
//! How: a folder of stand-ins for `cargo`, `xcodebuild`, `gradle` and `xcrun` is first on a chat's PATH. A stand-in waits for
//! its turn, then becomes the real tool (the same process, the same arguments), so stdin, stdout, signals and the exit code are
//! the tool's own. In a Claude chat a PreToolUse hook also waits before a command that names one, so the wait isn't counted
//! against the command's time limit.

pub mod classify;
mod queue;

use queue::{Held, Place, Turn};
use std::ffi::{OsStr, OsString};
use std::io::{Read, Write};
use std::os::fd::AsRawFd;
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{Duration, Instant};

pub use classify::Kind;

/// Set on a job that has a turn: what it starts is part of it, and waits for nothing.
const HELD_ENV: &str = "LANTERN_TURN_HELD";
/// Claude Code's own, in every command it runs: whose turn the hook kept.
const SESSION_ENV: &str = "CLAUDE_CODE_SESSION_ID";
/// The hook's own time limit, as Claude Code is told it; it gives up a little before, and the command starts.
pub const HOOK_SECONDS: u64 = 3600;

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

    /// Puts the stand-ins first on the PATH `cmd` (a chat's agent) starts with; `path` is what it would have had. Its
    /// commands, scripts, hooks and MCP servers inherit it.
    pub fn on_path(&self, cmd: &mut tokio::process::Command, path: Option<&str>) {
        let rest = path.map(OsString::from).or_else(|| std::env::var_os("PATH")).unwrap_or_else(|| "/usr/bin:/bin:/usr/sbin:/sbin".into());
        let mut all = self.bin().into_os_string();
        all.push(":");
        all.push(rest);
        // Only a job that has a turn carries the mark: never a chat, though Lantern may have been opened from one.
        cmd.env("PATH", all).env_remove(HELD_ENV);
    }

    /// What a Claude chat has besides: the file Claude Code sources before each command, which keeps the stand-ins first
    /// whatever the user's own settings say and is where `./gradlew` gets its stand-in.
    pub fn for_claude(&self, cmd: &mut tokio::process::Command) {
        cmd.env("CLAUDE_ENV_FILE", self.env_file());
    }

    /// Adds the hook that waits before a heavy command to a Claude chat's `--settings`, beside the hooks already there.
    pub fn add_hook(&self, args: &mut Vec<String>) {
        let Ok(script) = quoted(self.hook_script().as_os_str()) else { return };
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
        write_script(&turns.bin().join(MARKER), "")?;
        let (exe, bin, queue) = (quoted(exe.as_os_str())?, quoted(turns.bin().as_os_str())?, quoted(turns.queue().as_os_str())?);
        for tool in TOOLS {
            // `xcrun` is run by build systems all the time: what can't be heavy never starts Lantern's program.
            let light = if tool == "xcrun" { "case \" $* \" in *simctl*|*xcodebuild*) ;; *) run_real \"$@\" ;; esac\n" } else { "" };
            // `run_real` is `find` in shell words, for when Lantern's program isn't wanted or isn't there.
            let script = format!(
                r#"#!/bin/sh
# Lantern: heavy jobs take turns. Written at each start of Lantern; changes are lost.
run_real() {{
  here=$(pwd -P)
  set -f
  old=$IFS
  IFS=:
  for d in $PATH; do
    case $d in /*) ;; *) continue ;; esac
    [ ! -e "$d/{MARKER}" ] && [ -f "$d/{tool}" ] && [ -x "$d/{tool}" ] || continue
    there=$(cd "$d" 2>/dev/null && pwd -P) || continue
    case $HOME/ in "${{here%/}}"/*) ;; *) case $there/ in "$here"/*) continue ;; esac ;; esac
    IFS=$old
    exec "$d/{tool}" "$@"
  done
  echo '{tool}: command not found' >&2
  exit 127
}}
{light}turn={exe}
[ -x "$turn" ] || run_real "$@"
exec "$turn" {ARG} run {queue} {tool} "$@"
"#
            );
            write_script(&turns.bin().join(tool), &script)?;
        }
        write_script(&turns.bin().join(".gradlew"), &format!("#!/bin/sh\nturn={exe}\n[ -x \"$turn\" ] || exec \"$@\"\nexec \"$turn\" {ARG} run {queue} \"$@\"\n"))?;
        // `./gradlew` is run by its path, which PATH never sees: a shell function of that exact name stands in for it.
        // A file of the user's own for this, from before Lantern, still runs.
        let theirs = std::env::var_os("CLAUDE_ENV_FILE").filter(|f| !f.is_empty() && Path::new(f) != turns.env_file());
        let mut env = match theirs {
            Some(file) => format!(". {}\n", quoted(&file)?),
            None => String::new(),
        };
        env.push_str(&format!("export PATH={bin}:\"$PATH\"\n"));
        // Not in `sh`'s strict mode: a name with a slash is an error there, one that ends the shell, and every command with it.
        env.push_str("case :${SHELLOPTS-}: in\n*:posix:*) ;;\n*)\n");
        for name in ["./gradlew", "../gradlew", "android/gradlew", "./android/gradlew"] {
            env.push_str(&format!("  {name}() {{ {bin}/.gradlew {name} \"$@\"; }}\n"));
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
    let program = if name.contains('/') { Some(PathBuf::from(tool)) } else { find(&name, std::env::var_os("PATH"), std::env::current_dir().ok()) };
    let Some(program) = program else {
        say(format_args!("{name}: command not found"));
        return 127;
    };
    let mut command = Command::new(&program);
    command.args(&args);
    if let Some(kind) = classify::classify(&name, &args) {
        let mark = std::env::var(HELD_ENV).ok().and_then(|m| m.parse().ok());
        let me = std::process::id();
        if !queue::off(queue) && !queue::part_of_a_job(queue, mark, |pid| crate::process::descends_from(me, pid)) {
            // Every way this can fail runs the job: a queue that doesn't work must not stop anyone's build.
            if let Some(held) = wait_for_turn(queue, kind) {
                command.env(HELD_ENV, held.number.to_string());
                hold_until_this_process_ends(held);
            }
        }
    }
    let error = command.exec();
    say(format_args!("{name}: {error}"));
    if error.kind() == std::io::ErrorKind::NotFound { 127 } else { 126 }
}

/// Waits in line, and gives the turn; None when there is none to hold (the setting went off, or the queue can't be used).
fn wait_for_turn(queue: &Path, kind: Kind) -> Option<Held> {
    let session = std::env::var(SESSION_ENV).unwrap_or_default();
    let mut turn = Place::take(queue, kind, &session).ok()?;
    let mut told = false;
    loop {
        match turn {
            Turn::Mine(held) => return Some(held),
            Turn::Waiting(place) => {
                if !told {
                    say(format_args!("Lantern: waiting for its turn. Another build, test or simulator boot is running on this Mac and heavy jobs take turns, so this {} starts by itself when that one ends. Don't stop it, retry it or start a second copy.", kind.words()));
                    told = true;
                }
                std::thread::sleep(queue::POLL);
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

/// Claude Code's PreToolUse hook on Bash: waits for a turn before a heavy command starts, and keeps it for the command.
/// It decides nothing about permissions: what it prints only tells Claude that it waited.
fn hook(queue: &Path) {
    let mut input = String::new();
    if std::io::stdin().take(4 << 20).read_to_string(&mut input).is_err() {
        return;
    }
    let call: serde_json::Value = serde_json::from_str(&input).unwrap_or_default();
    let session = call["session_id"].as_str().unwrap_or_default();
    let Some(kind) = call["tool_input"]["command"].as_str().and_then(classify::heavy_in_command) else { return };
    if session.is_empty() || queue::off(queue) || queue::kept_for(queue, session) {
        return;
    }
    let parent = unsafe { libc::getppid() };
    let started = Instant::now();
    let Ok(mut turn) = Place::take(queue, kind, session) else { return };
    let mut waited = false;
    let held = loop {
        match turn {
            Turn::Mine(held) => break held,
            Turn::Waiting(place) => {
                waited = true;
                std::thread::sleep(queue::POLL);
                // Claude gave up on the command (Stop, or the chat closed), or the hook's time is nearly up.
                if unsafe { libc::getppid() } != parent || queue::off(queue) || started.elapsed() > Duration::from_secs(HOOK_SECONDS - 60) {
                    return;
                }
                let Ok(next) = place.look() else { return };
                turn = next;
            }
        }
    };
    if queue::keep(queue, held, session).is_ok() && waited {
        let note = format!("Lantern: this command waited {}s for its turn before it started, because heavy jobs on this Mac take turns and another was running. It has its turn now, and the wait did not count against its time limit.", started.elapsed().as_secs());
        let _ = writeln!(std::io::stdout(), "{}", serde_json::json!({"hookSpecificOutput": {"hookEventName": "PreToolUse", "additionalContext": note}}));
    }
}

/// The real `name`: the first one on PATH that isn't a stand-in and isn't inside the folder the job runs in. A relative
/// entry of PATH names whatever folder that is, so none is looked in.
fn find(name: &str, path: Option<OsString>, cwd: Option<PathBuf>) -> Option<PathBuf> {
    let home = std::env::var_os("HOME").map(PathBuf::from);
    // A job run in the home folder, or above it, would rule out every tool installed there.
    let project = cwd.filter(|c| !home.as_ref().is_some_and(|h| h.starts_with(c))).and_then(|c| std::fs::canonicalize(c).ok());
    std::env::split_paths(&path?).filter(|dir| dir.is_absolute() && !dir.join(MARKER).exists()).find_map(|dir| {
        let file = dir.join(name);
        if !crate::cli_locator::is_executable(&file) {
            return None;
        }
        let real = std::fs::canonicalize(&dir).ok()?;
        (!project.as_ref().is_some_and(|p| real.starts_with(p))).then_some(file)
    })
}
