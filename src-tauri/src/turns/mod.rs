//! Heavy jobs take turns: builds, tests and simulator boots started by Lantern's chats run one at a time (more on a Mac
//! with more memory), first come first served, so the Mac stays usable.
//!
//! How: stand-ins for those of `cargo`, `xcodebuild`, `gradle` and `xcrun` a chat has are first on its PATH. A stand-in waits
//! for its turn, then becomes the real tool (the same process, the same arguments), so stdin, stdout, signals and the exit code
//! are the tool's own. It takes every stand-in off PATH first: the tool and all it starts have the PATH they would have had
//! without Lantern. Where a Claude chat can't be shown a permission card (Auto), a PreToolUse hook also waits before a command
//! that names one, so the wait isn't counted against the command's time limit.
//!
//! The queue may make a job later, never make it fail, and never hold the other chats for long; in doubt, the job runs. A
//! chat's stand-ins wait 45 seconds in all in ten minutes, then run their tools at once, at a lower priority; only the hook
//! waits longer. A chat's jobs share its turn, which stops counting after 15 minutes. Anything wrong with the queue's files
//! runs the job. Of Lantern's own chats, only Claude ones are covered.
//!
//! Outside Lantern: a switch of its own lets the user's other Claude Code chats and GitHub runners on this Mac take turns in
//! the same line (`outside`, which edits their files). Their stand-ins and hooks are a second set, under `outside/`, that do
//! nothing while that switch is off or Lantern isn't open.
//!
//! Known limits:
//! - What a job starts is part of it and not queued by itself. So heavy work started by a call that takes no turn (`cargo
//!   run`, `cargo xtask`, plugins such as `cargo tauri build` or `cargo watch`) isn't queued at all.
//! - An `ask` rule of the user's own can show a card in Auto too, and the hook may then hold it back for up to five minutes.
//! - A stand-in is a shell script, and macOS takes `DYLD_*` variables away from those (`/bin/sh` is protected), so one set
//!   for a tool a stand-in catches doesn't reach it, and the script can't see that it was set.

pub mod classify;
mod outside;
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
pub use outside::Outside;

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
/// Set on every Claude Code that Lantern starts: the hooks and files for jobs from outside leave those alone.
pub const OWN_ENV: &str = "LANTERN_TURN_OWN";
/// Set by the outside stand-ins for the program they start: the job isn't one of Lantern's own chats'. A variable and not a
/// word of its own, so that a program from before it runs the tool all the same.
const OUTSIDE_ENV: &str = "LANTERN_TURN_OUTSIDE";
/// The argument that makes Lantern's program run as the stand-ins' other half (see `main`). It must be the first one.
pub const ARG: &str = "--heavy-turn";

const TOOLS: [&str; 4] = ["cargo", "xcodebuild", "gradle", "xcrun"];
/// What marks a folder as one of stand-ins: a search for the real tool never looks in one.
const MARKER: &str = ".lantern-turns";

/// The files of one installation: the stand-ins and the queue they share.
#[derive(Debug, Clone)]
pub struct Turns {
    base: PathBuf,
    /// Lantern's program, which the scripts run.
    exe: PathBuf,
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
        for name in [HELD_ENV, CHAT_ENV, PATH_ENV, OUTSIDE_ENV] {
            cmd.env_remove(name);
        }
        if !self.enabled() {
            return;
        }
        let rest = path.map(OsString::from).or_else(|| std::env::var_os("PATH")).unwrap_or_else(|| "/usr/bin:/bin:/usr/sbin:/sbin".into());
        // Lantern may have been opened from somewhere that has stand-ins: a chat gets one set.
        let rest = without_stand_ins(&rest);
        let there = TOOLS.iter().filter(|tool| find(tool, Some(rest.clone())).is_some());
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
        let turns = Turns { base: base.to_path_buf(), exe: exe.to_path_buf() };
        private_dir(base)?;
        private_dir(&turns.bin())?;
        private_dir(&turns.queue())?;
        private_dir(&turns.outside_dir())?;
        private_dir(&turns.outside_bin())?;
        let (exe, queue, gradlew) = (quoted(exe.as_os_str())?, quoted(turns.queue().as_os_str())?, quoted(base.join("gradlew").as_os_str())?);
        // Lantern's chats have this set of stand-ins. Jobs from outside have a second one (`install_outside`).
        turns.install_stand_ins(&turns.bin(), r#"[ -x "$turn" ]"#, "")?;
        let bare = turns.bare()?;
        write_script(&base.join("gradlew"), &format!("#!/bin/sh\n{bare}turn={exe}\n[ -x \"$turn\" ] || exec \"$@\"\nexec \"$turn\" {ARG} run {queue} \"$@\"\n"))?;
        // `./gradlew` is run by its path, which PATH never sees: a shell function of that exact name stands in for it.
        // A file of the user's own for this, from before Lantern, still runs. Not another Lantern's, when this one was started in
        // one of its chats: it would put this one's stand-ins on PATH a second time.
        let theirs = std::env::var_os("CLAUDE_ENV_FILE").filter(|f| !f.is_empty() && Path::new(f) != turns.env_file() && std::env::var_os(CHAT_ENV).is_none());
        let mut env = match theirs {
            // Gone by now, it must not end the shell, and every command with it.
            Some(file) => format!("if [ -r {0} ]; then . {0}; fi\n", quoted(&file)?),
            None => String::new(),
        };
        env.push_str(&format!("if [ -n \"${{{PATH_ENV}-}}\" ]; then export PATH=\"${PATH_ENV}:$PATH\"; fi\n"));
        // Not in `sh`'s strict mode: a name with a slash is an error there, one that ends the shell, and every command with it.
        env.push_str("case :${SHELLOPTS-}: in\n*:posix:*) ;;\n*)\n");
        env.push_str(&gradlew_functions(&gradlew));
        env.push_str("  ;;\nesac\n");
        write_script(&turns.env_file(), &env)?;
        let hook = format!(
            "#!/bin/sh\n# Lantern: waits for a heavy job's turn before its command starts, so the wait isn't counted against the command.\n\
             input=$(cat)\ncase $input in *cargo*|*xcodebuild*|*gradle*|*simctl*) ;; *) exit 0 ;; esac\nturn={exe}\n[ -x \"$turn\" ] || exit 0\n\
             printf '%s' \"$input\" | \"$turn\" {ARG} hook {queue}\nexit 0\n"
        );
        write_script(&turns.hook_script(), &hook)?;
        // While the switch is on, what it uses belongs to the Lantern that switched it on, for as long as that one is there,
        // and again once it is back.
        if turns.outside_elsewhere().is_none() || turns.outside_was_ours() {
            turns.claim_outside(false)?;
        }
        Ok(turns)
    }

    /// Shell words for `without_stand_ins`: every other entry of PATH stays as it was, empty and relative ones too.
    fn bare(&self) -> std::io::Result<String> {
        let outside_env = quoted(self.outside_env().as_os_str())?;
        Ok(format!(
            r#"lantern_rest=$PATH:
lantern_kept=
lantern_sep=
while [ -n "$lantern_rest" ]; do
  lantern_dir=${{lantern_rest%%:*}}
  lantern_rest=${{lantern_rest#*:}}
  case $lantern_dir in /*) [ ! -e "$lantern_dir/{MARKER}" ] || continue ;; esac
  lantern_kept=$lantern_kept$lantern_sep$lantern_dir
  lantern_sep=:
done
PATH=$lantern_kept
unset {PATH_ENV}
case ${{BASH_ENV-}} in {outside_env}) unset BASH_ENV ;; esac
"#
        ))
    }

    /// A stand-in for each tool in `bin`. It starts Lantern's program only where `guard` holds, with `mark` run first.
    fn install_stand_ins(&self, bin: &Path, guard: &str, mark: &str) -> std::io::Result<()> {
        let (bare, exe, queue) = (self.bare()?, quoted(self.exe.as_os_str())?, quoted(self.queue().as_os_str())?);
        for tool in TOOLS {
            let dir = bin.join(tool);
            private_dir(&dir)?;
            write_script(&dir.join(MARKER), "")?;
            // `xcrun` is run by build systems all the time: what can't be heavy never starts Lantern's program.
            let light = if tool == "xcrun" { "case \" $* \" in *simctl*|*xcodebuild*) ;; *) run_real \"$@\" ;; esac\n" } else { "" };
            // `run_real` is `find` in shell words, for when Lantern's program isn't wanted or isn't there.
            // An empty entry of PATH is the folder the job runs in.
            let script = format!(
                r#"#!/bin/sh
# Lantern: heavy jobs take turns. Written at each start of Lantern; changes are lost.
# The tool, and all it starts, have the PATH they would have had without Lantern.
{bare}run_real() {{
  lantern_rest=$PATH:
  while [ -n "$lantern_rest" ]; do
    lantern_dir=${{lantern_rest%%:*}}
    lantern_rest=${{lantern_rest#*:}}
    [ -n "$lantern_dir" ] || lantern_dir=.
    [ ! -e "$lantern_dir/{MARKER}" ] && [ -f "$lantern_dir/{tool}" ] && [ -x "$lantern_dir/{tool}" ] && [ ! "$lantern_dir/{tool}" -ef "$0" ] || continue
    exec "$lantern_dir/{tool}" "$@"
  done
  echo '{tool}: command not found' >&2
  exit 127
}}
{light}turn={exe}
{guard} || run_real "$@"
{mark}exec "$turn" {ARG} run {queue} {tool} "$@"
"#
            );
            write_script(&dir.join(tool), &script)?;
        }
        Ok(())
    }

    fn outside_dir(&self) -> PathBuf {
        self.base.join("outside")
    }

    fn outside_bin(&self) -> PathBuf {
        self.outside_dir().join("bin")
    }

    /// Read before each command of an outside chat, and each bash step of a runner's job.
    pub fn outside_env(&self) -> PathBuf {
        self.outside_dir().join("env.sh")
    }

    /// The hook that gives an outside chat's commands the stand-ins.
    pub fn outside_session(&self) -> PathBuf {
        self.outside_dir().join("session.sh")
    }

    /// The hook that waits before an outside chat's heavy command.
    pub fn outside_ask(&self) -> PathBuf {
        self.outside_dir().join("ask.sh")
    }

    /// What the user's own files point at. All of it does nothing while the switch is off (`on` isn't there), and Lantern's
    /// own chats, which run the user's hooks too, are left alone. An older Lantern leaves all of this in place, so nothing
    /// here starts a program unless it is the one that wrote it (`same`).
    fn install_outside(&self) -> std::io::Result<()> {
        let (exe, queue, bare) = (quoted(self.exe.as_os_str())?, quoted(self.queue().as_os_str())?, self.bare()?);
        let (on, same) = (quoted(self.queue().join("outside").as_os_str())?, same_program(&self.exe));
        self.install_stand_ins(&self.outside_bin(), &format!(r#"[ -x "$turn" ] && [ -e {on} ] && {same}"#), &format!("export {OUTSIDE_ENV}=1\n"))?;
        let bin = quoted(self.outside_bin().as_os_str())?;
        let gradlew = self.outside_dir().join("gradlew");
        write_script(&gradlew, &format!("#!/bin/sh\n{bare}turn={exe}\n[ -x \"$turn\" ] && [ -e {on} ] && {same} || exec \"$@\"\nexport {OUTSIDE_ENV}=1\nexec \"$turn\" {ARG} run {queue} \"$@\"\n"))?;
        let not_lanterns = format!(r#"[ -z "${{{OWN_ENV}-}}${{{CHAT_ENV}-}}${{{PATH_ENV}-}}" ]"#);
        // This is read inside other people's steps, under whatever strictness they set: every line must succeed.
        let mut env = format!(
            r#"# Lantern: heavy jobs from outside Lantern take turns too. Changes nothing unless switched on in Lantern's settings.
if [ -e {on} ] && {not_lanterns}; then
  lantern_mine=
  for lantern_tool in {tools}; do
    if command -v "$lantern_tool" >/dev/null 2>&1; then lantern_mine=$lantern_mine{bin}/$lantern_tool:; fi
  done
  case :$PATH: in
  *:{bin}/*) ;;
  *) export PATH="$lantern_mine$PATH" ;;
  esac
  unset lantern_mine lantern_tool
  case :${{SHELLOPTS-}}: in
  *:posix:*) ;;
  *)
"#,
            tools = TOOLS.join(" ")
        );
        env.push_str(&gradlew_functions(&quoted(gradlew.as_os_str())?));
        env.push_str("    ;;\n  esac\nfi\n");
        write_script(&self.outside_env(), &env)?;
        let env_file = quoted(self.outside_env().as_os_str())?;
        write_script(&self.outside_session(), &format!(
            "#!/bin/sh\n# Lantern: gives this Claude Code chat's commands the stand-ins, so its heavy jobs take turns.\n{not_lanterns} || exit 0\n[ -e {on} ] || exit 0\nturn={exe}\n[ -x \"$turn\" ] && {same} || exit 0\n\"$turn\" {ARG} session {queue} {env_file}\nexit 0\n"
        ))?;
        write_script(&self.outside_ask(), &format!(
            "#!/bin/sh\n# Lantern: waits for a heavy job's turn before its command starts.\n{not_lanterns} || exit 0\ninput=$(cat)\ncase $input in *cargo*|*xcodebuild*|*gradle*|*simctl*) ;; *) exit 0 ;; esac\nturn={exe}\n[ -e {on} ] && [ -x \"$turn\" ] && {same} || exit 0\nprintf '%s' \"$input\" | \"$turn\" {ARG} ask {queue}\nexit 0\n"
        ))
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

/// Held while the app runs, so jobs from outside know Lantern is open.
static OPEN: std::sync::OnceLock<std::sync::Arc<std::fs::File>> = std::sync::OnceLock::new();

/// Installs the stand-ins for this run of the app. Call it before any chat can start.
pub fn start(base: &Path, exe: &Path) {
    match Turns::install(base, exe) {
        Ok(turns) => {
            match queue::hold_open(&turns.queue()) {
                Ok(file) => drop(OPEN.set(file)),
                Err(e) => eprintln!("lantern: jobs from outside won't take turns: {e}"),
            }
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

/// Which file is at `path` now: its place on disk, time and size. None when there is none, or it can't be told.
fn program_id(path: &Path) -> Option<String> {
    use std::os::unix::fs::MetadataExt;
    let meta = std::fs::metadata(path).ok().filter(|m| m.is_file())?;
    Some(format!("{} {} {}", meta.ino(), meta.mtime(), meta.size()))
}

/// Shell words that say whether what is at `$turn` is still the file `exe` is now. Never true when that can't be told.
fn same_program(exe: &Path) -> String {
    let now = program_id(exe).unwrap_or_else(|| "unknown".into());
    format!(r#"[ "$(/usr/bin/stat -L -f '%i %m %z' "$turn" 2>/dev/null)" = '{now}' ]"#)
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
            run(&queue, &tool, args.collect(), std::env::var_os(OUTSIDE_ENV).is_some())
        }
        Some(verb @ ("hook" | "ask")) => {
            hook(&queue, verb == "ask");
            0
        }
        Some("session") => {
            session(&queue, Path::new(&args.next().unwrap_or_default()));
            0
        }
        _ => 2,
    }
}

/// A line on stderr. `eprintln!` would panic when nobody reads it any more.
fn say(line: std::fmt::Arguments) {
    let _ = writeln!(std::io::stderr(), "{line}");
}

/// Becomes `tool` with `args`, after its turn has come. `outside`: the job isn't one of Lantern's own chats'.
fn run(queue: &Path, tool: &OsStr, args: Vec<OsString>, outside: bool) -> i32 {
    let name = tool.to_string_lossy().into_owned();
    // The script has done this already; the job must not get a stand-in back whoever runs this.
    let path = std::env::var_os("PATH").map(|path| without_stand_ins(&path));
    // A path (`./gradlew`) is run as it was given; a name is looked up past the stand-ins.
    let program = if name.contains('/') { Some(PathBuf::from(tool)) } else { find(&name, path.clone()) };
    let Some(program) = program else {
        say(format_args!("{name}: command not found"));
        return 127;
    };
    let mut command = Command::new(&program);
    command.args(&args).env_remove(PATH_ENV).env_remove(OUTSIDE_ENV);
    if let Some(path) = path {
        command.env("PATH", path);
    }
    if let Some(kind) = classify::classify(&name, &args) {
        let mark = std::env::var(HELD_ENV).ok().and_then(|m| m.parse().ok());
        let me = std::process::id();
        if !queue::off(queue) && (!outside || queue::outside(queue)) && !queue::part_of_a_job(queue, mark, |pid| crate::process::descends_from(me, pid)) {
            // Every way this can fail runs the job: a queue that doesn't work must not stop anyone's build.
            if let Some((held, late)) = wait_for_turn(queue, kind, outside) {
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

/// A runner's job, for its calls to share a turn and a wait; empty anywhere else.
fn runners_job() -> String {
    let of = |name| std::env::var(name).unwrap_or_default();
    match of("GITHUB_RUN_ID") {
        run if run.is_empty() => run,
        run => format!("ci-{}-{run}-{}", of("RUNNER_NAME"), of("GITHUB_JOB")),
    }
}

/// The SessionStart hook of a Claude Code chat from outside: its commands read `env_file` from now on, and it is noted that
/// they do, so the other hook only ever waits for a chat that will take the turn.
fn session(queue: &Path, env_file: &Path) {
    let mut input = String::new();
    if std::io::stdin().take(4 << 20).read_to_string(&mut input).is_err() {
        return;
    }
    let call: serde_json::Value = serde_json::from_str(&input).unwrap_or_default();
    let Some(noted) = call["session_id"].as_str().and_then(|session| session_note(queue, session)) else { return };
    let (Some(theirs), Ok(file)) = (std::env::var_os("CLAUDE_ENV_FILE").filter(|f| !f.is_empty()), quoted(env_file.as_os_str())) else { return };
    // Guarded: with Lantern's folder gone it must not end the shell, and every command with it.
    let line = format!("if [ -r {file} ]; then . {file}; fi\n");
    if !std::fs::read_to_string(&theirs).unwrap_or_default().contains(&line) {
        let written = std::fs::OpenOptions::new().create(true).append(true).open(&theirs).and_then(|mut f| f.write_all(line.as_bytes()));
        if written.is_err() {
            return;
        }
    }
    let _ = noted.parent().map(std::fs::create_dir_all);
    let _ = std::fs::write(noted, "");
}

/// Where it is noted that `session` has the stand-ins. None for what isn't a session's id.
fn session_note(queue: &Path, session: &str) -> Option<PathBuf> {
    let plain = !session.is_empty() && session.len() <= 128 && session.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_');
    plain.then(|| queue.join("sessions").join(session))
}

/// The shell functions that give `./gradlew`, which PATH never sees, a stand-in.
fn gradlew_functions(helper: &str) -> String {
    ["./gradlew", "../gradlew", "android/gradlew", "./android/gradlew"].iter().map(|name| format!("  {name}() {{ {helper} {name} \"$@\"; }}\n")).collect()
}

/// Waits in line, and gives the job's ticket, and whether its wait ran out so that it runs without a turn. None when there
/// is no ticket to hold (the setting went off, or the queue can't be used).
fn wait_for_turn(queue: &Path, kind: Kind, outside: bool) -> Option<(Held, bool)> {
    let chat = chat(&std::env::var(SESSION_ENV).ok().filter(|s| !s.is_empty()).unwrap_or_else(runners_job));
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
                if queue::off(queue) || (outside && !queue::outside(queue)) {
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
/// It decides nothing about permissions: what it prints only tells Claude that it waited. `outside`: for a chat that isn't
/// Lantern's own.
fn hook(queue: &Path, outside: bool) {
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
    // An outside chat's stand-ins are made by the shell before each command, for whatever tools it has.
    let has = |tool: &str| outside || tool.contains('/') || std::env::split_paths(&mine).any(|dir| dir.join(tool).is_file());
    let unwanted = || outside && !queue::outside(queue);
    if unwanted() || (outside && !session_note(queue, &chat).is_some_and(|note| note.exists())) {
        return;
    }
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
                if orphaned || queue::off(queue) || unwanted() || started.elapsed() >= longest || queue::has_turn(queue, &chat) {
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

/// `path` without the folders of stand-ins, every other entry as it was: what a job would have had without Lantern.
fn without_stand_ins(path: &OsStr) -> OsString {
    let kept = std::env::split_paths(path).filter(|dir| !(dir.is_absolute() && dir.join(MARKER).exists()));
    // Entries that came from splitting can be joined again.
    std::env::join_paths(kept).unwrap_or_else(|_| path.to_owned())
}

/// The `name` a shell would run were there no stand-ins: the first on PATH that is neither one of them nor a link to one.
fn find(name: &str, path: Option<OsString>) -> Option<PathBuf> {
    let stand_ins = |dir: &Path| dir.join(MARKER).exists();
    std::env::split_paths(&path?).find_map(|dir| {
        // An empty entry is the folder the job runs in, as in a shell.
        let dir = if dir.as_os_str().is_empty() { PathBuf::from(".") } else { dir };
        let file = dir.join(name);
        if stand_ins(&dir) || !crate::cli_locator::is_executable(&file) {
            return None;
        }
        let linked = std::fs::canonicalize(&file).ok()?;
        (!linked.parent().is_some_and(stand_ins)).then_some(file)
    })
}
