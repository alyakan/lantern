//! Heavy jobs take turns (src/turns/), end to end with stub tools: the stand-ins and the hook as a chat's commands run
//! them, against Lantern's own program. No real cargo, Xcode, Gradle or simulator is ever run.

use lantern_lib::turns::Turns;
use std::io::Write;
use std::os::unix::ffi::OsStrExt;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};

/// Long, because this Mac may be very busy; a passing test never waits this long.
const PATIENCE: Duration = Duration::from_secs(90);
/// How long nothing must happen for "it is held" to mean something.
const HELD: Duration = Duration::from_millis(1500);

/// A stub for every tool: it logs when it starts and ends, and lasts until its gate file exists (or not at all).
const STUB: &str = r#"#!/bin/sh
name=$(basename "$0")
echo "start ${TAG:-x} $name $$" >> "$LOG"
if [ -n "$ARGS_OUT" ]; then : > "$ARGS_OUT"; for a in "$@"; do printf '%s\0' "$a" >> "$ARGS_OUT"; done; fi
[ -n "$NICE_OUT" ] && ps -o ni= -p $$ | tr -d " " > "$NICE_OUT"
[ -n "$ECHO_STDIN" ] && cat
if [ -n "$INSIDE" ]; then inner=$INSIDE; unset INSIDE; sh -c "$inner" || echo "inside failed $?" >> "$LOG"; fi
if [ -n "$LEAVE_BEHIND" ]; then sleep 60 >/dev/null 2>&1 < /dev/null & echo $! > "$LEAVE_BEHIND"; fi
if [ -n "$GATE" ]; then while [ ! -e "$GATE" ]; do sleep 0.05; done; fi
echo "end ${TAG:-x} $name" >> "$LOG"
exit ${STUB_EXIT:-0}
"#;

struct Rig {
    dir: tempfile::TempDir,
    turns: Turns,
    jobs: Vec<Child>,
}

impl Rig {
    fn new(slots: u32) -> Rig {
        let dir = tempfile::tempdir().unwrap();
        // A space and a quote, as the real folder has a space ("Application Support").
        let turns = Turns::install(&dir.path().join("app's data"), Path::new(env!("CARGO_BIN_EXE_lantern"))).unwrap();
        std::fs::write(turns.queue().join("slots"), slots.to_string()).unwrap();
        // Longer than any test: only the ones about a wait running out shorten it.
        for name in ["wait_ms", "hook_wait_ms"] {
            std::fs::write(turns.queue().join(name), "600000").unwrap();
        }
        std::fs::create_dir_all(dir.path().join("stubs")).unwrap();
        for tool in ["cargo", "xcodebuild", "gradle", "xcrun"] {
            script(&dir.path().join("stubs").join(tool), STUB);
        }
        Rig { dir, turns, jobs: Vec::new() }
    }

    /// Where a tool's stand-in is.
    fn stand_in(&self, tool: &str) -> PathBuf {
        self.turns.bin().join(tool).join(tool)
    }

    /// The stand-ins' folders, as a chat with every tool has them.
    fn stand_ins(&self) -> String {
        let dirs: Vec<String> = ["cargo", "xcodebuild", "gradle", "xcrun"].iter().map(|t| self.stand_in(t).parent().unwrap().display().to_string()).collect();
        dirs.join(":")
    }

    fn path(&self) -> String {
        format!("{}:{}:/usr/bin:/bin", self.stand_ins(), self.dir.path().join("stubs").display())
    }

    fn set(&self, name: &str, value: u64) {
        std::fs::write(self.turns.queue().join(name), value.to_string()).unwrap();
    }

    /// `program` as a command of a chat working in its own folder `chat`.
    fn command(&self, chat: &str, program: impl AsRef<std::ffi::OsStr>) -> Command {
        let folder = self.dir.path().join(chat);
        std::fs::create_dir_all(&folder).unwrap();
        let mut cmd = Command::new(program);
        cmd.env_clear().env("PATH", self.path()).env("HOME", self.dir.path().join("home")).env("LOG", self.log()).env("TAG", chat).env("LANTERN_TURN_CHAT", chat).env("LANTERN_TURN_PATH", self.stand_ins()).current_dir(folder).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
        cmd
    }

    /// A tool as a shell finds it: by its name, the stand-in being first on PATH.
    fn tool(&self, chat: &str, tool: &str, args: &[&str]) -> Command {
        let mut cmd = self.command(chat, self.stand_in(tool));
        cmd.args(args);
        cmd
    }

    fn gate(&self, name: &str) -> PathBuf {
        self.dir.path().join(format!("gate-{name}"))
    }

    fn open(&self, name: &str) {
        std::fs::write(self.gate(name), "").unwrap();
    }

    fn log(&self) -> PathBuf {
        self.dir.path().join("log")
    }

    /// The log's lines without process ids: "start a cargo".
    fn lines(&self) -> Vec<String> {
        std::fs::read_to_string(self.log()).unwrap_or_default().lines().map(|l| l.split(' ').take(3).collect::<Vec<_>>().join(" ")).collect()
    }

    fn logged(&self, start: &str) -> bool {
        self.lines().iter().any(|l| l.starts_with(start))
    }

    fn until(&self, what: &str, mut done: impl FnMut() -> bool) {
        let end = Instant::now() + PATIENCE;
        while !done() {
            assert!(Instant::now() < end, "timed out waiting for {what}; log: {:?}", self.lines());
            std::thread::sleep(Duration::from_millis(20));
        }
    }

    fn started(&self, line: &str) {
        self.until(line, || self.logged(line));
    }

    /// Starts `cmd`; it is killed with the test if still running.
    fn spawn(&mut self, mut cmd: Command) -> usize {
        self.jobs.push(cmd.spawn().unwrap());
        self.jobs.len() - 1
    }

    /// Starts a `cargo build` in `chat` that lasts until its gate opens.
    fn build(&mut self, chat: &str) -> usize {
        let mut cmd = self.tool(chat, "cargo", &["build"]);
        cmd.env("GATE", self.gate(chat));
        self.spawn(cmd)
    }

    fn waits(&self, n: usize) {
        self.until(&format!("{n} waiting"), || self.turns.waiting().len() == n);
    }

    /// Ends job `i` and gives what it printed to stderr.
    fn finished(&mut self, i: usize) -> (Option<i32>, String) {
        let end = Instant::now() + PATIENCE;
        while self.jobs[i].try_wait().unwrap().is_none() {
            assert!(Instant::now() < end, "job {i} didn't end; log: {:?}", self.lines());
            std::thread::sleep(Duration::from_millis(20));
        }
        let mut said = String::new();
        std::io::Read::read_to_string(self.jobs[i].stderr.as_mut().unwrap(), &mut said).unwrap();
        (self.jobs[i].wait().unwrap().code(), said)
    }
}

impl Drop for Rig {
    fn drop(&mut self) {
        for gate in ["a", "a2", "b", "c", "d"] {
            self.open(gate);
        }
        for job in &mut self.jobs {
            let _ = job.kill();
            let _ = job.wait();
        }
        // What a killed shell had started sees its gate open before the folder goes, and ends.
        std::thread::sleep(Duration::from_millis(500));
    }
}

fn script(path: &Path, body: &str) {
    std::fs::write(path, body).unwrap();
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755)).unwrap();
}

#[test]
fn two_heavy_jobs_from_two_chats_run_one_after_the_other() {
    let mut rig = Rig::new(1);
    let a = rig.build("a");
    rig.started("start a cargo");
    let mut second = rig.tool("b", "xcodebuild", &["-scheme", "App", "test"]);
    second.env("GATE", rig.gate("b"));
    let b = rig.spawn(second);
    rig.waits(1);
    std::thread::sleep(HELD);
    assert!(!rig.logged("start b"), "{:?}", rig.lines());
    rig.open("a");
    rig.started("start b xcodebuild");
    rig.open("b");
    assert_eq!(rig.finished(a).0, Some(0));
    let (code, said) = rig.finished(b);
    assert_eq!(code, Some(0));
    assert!(said.contains("waiting for its turn") && said.contains("Xcode build") && said.contains("Don't"), "{said:?}");
    assert_eq!(rig.lines(), ["start a cargo", "end a cargo", "start b xcodebuild", "end b xcodebuild"]);
}

#[test]
fn turns_go_first_come_first_served_and_there_can_be_two_at_once() {
    let mut rig = Rig::new(2);
    rig.build("a");
    rig.started("start a");
    rig.build("b");
    rig.started("start b");
    rig.build("c");
    rig.waits(1);
    rig.build("d");
    rig.waits(2);
    std::thread::sleep(HELD);
    assert!(!rig.logged("start c") && !rig.logged("start d"), "{:?}", rig.lines());
    rig.open("b");
    rig.started("start c");
    std::thread::sleep(HELD);
    assert!(!rig.logged("start d"), "{:?}", rig.lines());
    rig.open("a");
    rig.started("start d");
}

#[test]
fn a_light_command_is_not_held() {
    let mut rig = Rig::new(1);
    rig.build("a");
    rig.started("start a");
    for (tool, args) in [("cargo", &["metadata"][..]), ("xcodebuild", &["-version"]), ("xcodebuild", &["-showBuildSettings"]), ("gradle", &["--version"]), ("xcrun", &["simctl", "list"]), ("xcrun", &["--show-sdk-path"])] {
        let cmd = rig.tool("b", tool, args);
        let job = rig.spawn(cmd);
        let (code, said) = rig.finished(job);
        assert_eq!((code, said.as_str()), (Some(0), ""), "{tool} {args:?}");
    }
    assert!(rig.turns.waiting().is_empty());
}

#[test]
fn a_killed_job_frees_its_turn_at_once() {
    let mut rig = Rig::new(1);
    let a = rig.build("a");
    rig.started("start a");
    rig.build("b");
    rig.waits(1);
    rig.jobs[a].kill().unwrap();
    let killed = Instant::now();
    rig.started("start b");
    assert!(killed.elapsed() < Duration::from_secs(20), "{:?}", killed.elapsed());
}

#[test]
fn a_killed_waiting_job_does_not_hold_up_the_line() {
    let mut rig = Rig::new(1);
    rig.build("a");
    rig.started("start a");
    let b = rig.build("b");
    rig.waits(1);
    rig.build("c");
    rig.waits(2);
    rig.jobs[b].kill().unwrap();
    rig.jobs[b].wait().unwrap();
    rig.open("a");
    rig.started("start c");
    assert!(!rig.logged("start b"), "{:?}", rig.lines());
}

/// A Gradle build leaves its daemon running: what a job leaves behind must not keep its turn.
#[test]
fn what_a_job_leaves_running_does_not_keep_its_turn() {
    let mut rig = Rig::new(1);
    let child = rig.dir.path().join("left-behind");
    let mut first = rig.tool("a", "gradle", &["assemble"]);
    first.env("LEAVE_BEHIND", &child).stdout(Stdio::null()).stderr(Stdio::null());
    let mut first = first.spawn().unwrap();
    assert!(first.wait().unwrap().success());
    let pid: i32 = std::fs::read_to_string(&child).unwrap().trim().parse().unwrap();
    rig.build("b");
    rig.started("start b");
    unsafe {
        assert_eq!(libc::kill(pid, 0), 0, "the child is still running, or the test shows nothing");
        libc::kill(pid, libc::SIGKILL);
    }
}

#[test]
fn a_heavy_job_inside_a_heavy_job_does_not_wait_for_its_parent() {
    let mut rig = Rig::new(1);
    // A job has no stand-ins on its PATH: one can still be reached by its path. With the job's mark, as a script phase has
    // it, and with nothing in the environment.
    for (inside, tool) in [("TAG=inner \"$AGAIN\" build", "gradle"), ("env -i PATH=\"$PATH\" LOG=\"$LOG\" TAG=bare \"$AGAIN\" build", "cargo")] {
        let mut outer = rig.tool("a", "xcodebuild", &["build"]);
        outer.env("INSIDE", inside).env("AGAIN", rig.stand_in(tool));
        let job = rig.spawn(outer);
        assert_eq!(rig.finished(job).0, Some(0), "{inside}");
    }
    assert_eq!(rig.lines().iter().filter(|l| l.starts_with("end")).count(), 4, "{:?}", rig.lines());
    assert!(!rig.lines().iter().any(|l| l.starts_with("inside failed")), "{:?}", rig.lines());
}

#[test]
fn with_the_setting_off_nothing_is_held() {
    let mut rig = Rig::new(1);
    rig.turns.set_enabled(false).unwrap();
    rig.build("a");
    rig.build("b");
    rig.started("start a");
    rig.started("start b");
    assert!(rig.turns.waiting().is_empty());
    rig.turns.set_enabled(true).unwrap();
}

#[test]
fn turning_the_setting_off_lets_a_waiting_job_go() {
    let mut rig = Rig::new(1);
    rig.build("a");
    rig.started("start a");
    rig.build("b");
    rig.waits(1);
    rig.turns.set_enabled(false).unwrap();
    rig.started("start b");
}

#[test]
fn arguments_stdin_stdout_and_the_exit_code_pass_through_unchanged() {
    let mut rig = Rig::new(1);
    let out = rig.dir.path().join("args");
    let odd: Vec<std::ffi::OsString> = ["build", "a b", "  lead", "", "it's", "say \"hi\"", "$HOME", "`ls`", "a;b|c&d", "*", "--", "--permission-helper", "--heavy-turn", "line\nbreak", "é✓"]
        .iter()
        .map(|a| a.into())
        .chain([std::ffi::OsStr::from_bytes(b"not \xff text").to_os_string()])
        .collect();
    let input: Vec<u8> = (0u16..=255).map(|b| b as u8).chain(*b"no newline at the end").collect();
    for tool in ["cargo", "xcodebuild"] {
        let mut cmd = rig.command("a", rig.stand_in(tool));
        cmd.args(&odd).env("ARGS_OUT", &out).env("ECHO_STDIN", "1").env("STUB_EXIT", "37").stdin(Stdio::piped());
        let mut child = cmd.spawn().unwrap();
        child.stdin.take().unwrap().write_all(&input).unwrap();
        let done = child.wait_with_output().unwrap();
        assert_eq!(done.status.code(), Some(37), "{tool}");
        assert_eq!(done.stdout, input, "{tool}");
        assert_eq!(String::from_utf8_lossy(&done.stderr), "", "{tool}");
        let got = std::fs::read(&out).unwrap();
        let want: Vec<u8> = odd.iter().flat_map(|a| a.as_bytes().iter().copied().chain([0])).collect();
        assert_eq!(got, want, "{tool}");
    }
    rig.jobs.clear();
}

/// The stand-in runs what the shell would have run without it, a project's own tool too, and never a stand-in.
#[test]
fn the_real_tool_is_the_one_the_shell_would_have_run() {
    let mut rig = Rig::new(1);
    let project = rig.dir.path().join("a");
    for dir in ["", "bin"] {
        std::fs::create_dir_all(project.join(dir)).unwrap();
        for tool in ["cargo", "xcrun"] {
            script(&project.join(dir).join(tool), &format!("#!/bin/sh\necho start mine-{dir} {tool} >> \"$LOG\"\n"));
        }
    }
    let absolute = format!("{}/bin", project.display());
    // (the entry of PATH, what runs)
    for (entry, ran) in [(absolute.as_str(), "start mine-bin"), ("bin", "start mine-bin"), (".", "start mine- "), ("", "start mine- ")] {
        for (tool, args) in [("cargo", &["build"][..]), ("cargo", &["metadata"]), ("xcrun", &["simctl", "boot", "x"]), ("xcrun", &["--version"])] {
            std::fs::write(rig.log(), "").unwrap();
            let mut cmd = rig.tool("a", tool, args);
            cmd.env("PATH", format!("{own}:{entry}:{own}:{stubs}:/usr/bin:/bin", own = rig.stand_ins(), stubs = rig.dir.path().join("stubs").display()));
            let job = rig.spawn(cmd);
            assert_eq!(rig.finished(job).0, Some(0), "{entry:?} {tool} {args:?}");
            let line = format!("{} ", rig.lines().join("\n"));
            assert!(line.starts_with(ran) && line.contains(tool), "{entry:?} {tool} {args:?}: {line:?}");
        }
    }
}

/// A link of the user's own to a stand-in must not send it round and round.
#[test]
fn a_link_to_a_stand_in_is_not_the_real_tool() {
    let mut rig = Rig::new(1);
    let links = rig.dir.path().join("links");
    std::fs::create_dir_all(&links).unwrap();
    for tool in ["cargo", "xcrun"] {
        std::os::unix::fs::symlink(rig.stand_in(tool), links.join(tool)).unwrap();
    }
    for (tool, args) in [("cargo", &["build"][..]), ("xcrun", &["--version"])] {
        let mut cmd = rig.tool("a", tool, args);
        cmd.env("PATH", format!("{}:{}:{}:/usr/bin:/bin", rig.stand_ins(), links.display(), rig.dir.path().join("stubs").display()));
        let job = rig.spawn(cmd);
        assert_eq!(rig.finished(job).0, Some(0), "{tool}");
    }
    assert_eq!(rig.lines().iter().filter(|l| l.starts_with("end")).count(), 2, "{:?}", rig.lines());
}

/// A queue Lantern can't use must never stop a job.
#[test]
fn a_broken_queue_runs_the_job_anyway() {
    let mut rig = Rig::new(1);
    std::fs::remove_dir_all(rig.turns.queue()).unwrap();
    std::fs::write(rig.turns.queue(), "not a folder").unwrap();
    let cmd = rig.tool("a", "cargo", &["build"]);
    let job = rig.spawn(cmd);
    assert_eq!(rig.finished(job).0, Some(0));
    assert!(rig.logged("end a cargo"));
}

/// Past its longest hold a job no longer counts, so one that hangs can't stop the queue for good.
#[test]
fn a_job_that_holds_its_turn_too_long_stops_counting() {
    let mut rig = Rig::new(1);
    std::fs::write(rig.turns.queue().join("max_hold_ms"), "2000").unwrap();
    rig.build("a");
    rig.started("start a");
    rig.build("b");
    rig.started("start b");
    assert!(!rig.logged("end a"), "{:?}", rig.lines());
}

#[test]
fn gradlew_run_by_its_path_takes_a_turn_through_the_shell_function() {
    let mut rig = Rig::new(1);
    rig.build("a");
    rig.started("start a");
    let folder = rig.dir.path().join("b");
    std::fs::create_dir_all(&folder).unwrap();
    script(&folder.join("gradlew"), STUB);
    let mut cmd = rig.command("b", "/bin/zsh");
    cmd.args(["-f", "-c", ". \"$0\"; eval './gradlew assemble \"x y\"'"]).arg(rig.turns.env_file()).env("ARGS_OUT", rig.dir.path().join("args"));
    let b = rig.spawn(cmd);
    rig.waits(1);
    std::thread::sleep(HELD);
    assert!(!rig.logged("start b"), "{:?}", rig.lines());
    rig.open("a");
    assert_eq!(rig.finished(b).0, Some(0));
    assert_eq!(std::fs::read(rig.dir.path().join("args")).unwrap(), b"assemble\0x y\0");
    assert!(rig.logged("end b gradlew"));
}

/// Claude Code puts the env file's lines before every command: a shell that can't define those functions (`sh`, which is
/// bash in its strict mode) must still run the command, and have the stand-ins first.
#[test]
fn the_env_file_breaks_no_shells_commands() {
    let rig = Rig::new(1);
    for shell in [&["/bin/zsh", "-f"][..], &["/bin/bash"], &["/bin/sh"], &["/bin/bash", "--posix"]] {
        let out = Command::new(shell[0]).args(&shell[1..]).args(["-c", ". \"$0\"\necho \"ran $PATH\""]).arg(rig.turns.env_file()).env_clear().env("PATH", "/usr/bin:/bin").env("LANTERN_TURN_PATH", rig.stand_ins()).output().unwrap();
        assert_eq!(String::from_utf8_lossy(&out.stdout), format!("ran {}:/usr/bin:/bin\n", rig.stand_ins()), "{shell:?}");
        assert_eq!(String::from_utf8_lossy(&out.stderr), "", "{shell:?}");
        assert!(out.status.success(), "{shell:?}");
    }
}

/// A Bash call as Claude Code tells the hook of it.
fn call(session: &str, command: &str, mode: Option<&str>) -> serde_json::Value {
    let mut call = serde_json::json!({"session_id": session, "hook_event_name": "PreToolUse", "tool_name": "Bash", "tool_input": {"command": command}});
    if let Some(mode) = mode {
        call["permission_mode"] = mode.into();
    }
    call
}

/// The hook as Claude Code runs it: a shell running the script, the call on its stdin.
fn hook(rig: &mut Rig, chat: &str, session: &str, command: &str) -> usize {
    hook_in(rig, chat, session, command, Some("auto"))
}

fn hook_in(rig: &mut Rig, chat: &str, session: &str, command: &str, mode: Option<&str>) -> usize {
    let mut cmd = rig.command(chat, "/bin/sh");
    cmd.arg(rig.turns.hook_script()).stdin(Stdio::piped());
    let call = call(session, command, mode);
    let i = rig.spawn(cmd);
    rig.jobs[i].stdin.take().unwrap().write_all(call.to_string().as_bytes()).unwrap();
    i
}

fn printed(rig: &mut Rig, i: usize) -> String {
    assert_eq!(rig.finished(i).0, Some(0));
    let mut out = String::new();
    std::io::Read::read_to_string(rig.jobs[i].stdout.as_mut().unwrap(), &mut out).unwrap();
    out
}

#[test]
fn the_hook_waits_before_the_command_and_keeps_the_turn_for_it() {
    let mut rig = Rig::new(1);
    rig.build("a");
    rig.started("start a");
    let waiting = hook(&mut rig, "b", "session-b", "cd x && cargo test");
    rig.waits(1);
    std::thread::sleep(HELD);
    assert!(rig.jobs[waiting].try_wait().unwrap().is_none(), "the hook returns only with the turn");
    rig.open("a");
    let said: serde_json::Value = serde_json::from_str(&printed(&mut rig, waiting)).unwrap();
    // Told in plain words, and no permission decision of any kind.
    let out = &said["hookSpecificOutput"];
    assert!(out["additionalContext"].as_str().unwrap().contains("waited"), "{said}");
    assert!(out.get("permissionDecision").is_none() && said.get("decision").is_none(), "{said}");

    // Another chat's job can't slip in between the hook and the command.
    rig.build("c");
    rig.waits(1);
    std::thread::sleep(HELD);
    assert!(!rig.logged("start c"), "{:?}", rig.lines());

    let mut cargo = rig.tool("b", "cargo", &["test"]);
    cargo.env("CLAUDE_CODE_SESSION_ID", "session-b").env("GATE", rig.gate("b"));
    rig.spawn(cargo);
    rig.started("start b cargo");
    std::thread::sleep(HELD);
    assert!(!rig.logged("start c"), "{:?}", rig.lines());
    rig.open("b");
    rig.started("start c");
}

#[test]
fn a_turn_the_hook_kept_is_given_back_when_no_command_takes_it() {
    let mut rig = Rig::new(1);
    std::fs::write(rig.turns.queue().join("reserve_ms"), "2000").unwrap();
    let h = hook(&mut rig, "a", "session-a", "cargo test");
    assert_eq!(printed(&mut rig, h), "", "nothing to say when it didn't wait");
    rig.build("b");
    rig.started("start b");
}

/// What a Claude chat's process starts with: the stand-ins first, and the env file and hook beside the hooks it had.
#[test]
fn a_claude_chats_process_gets_the_stand_ins_and_the_hook() {
    let rig = Rig::new(1);
    let mut cmd = tokio::process::Command::new("/bin/claude");
    let had = format!("{}:/usr/bin", rig.dir.path().join("stubs").display());
    rig.turns.on_path(&mut cmd, Some(&had));
    rig.turns.for_claude(&mut cmd);
    let env: std::collections::HashMap<_, _> = cmd.as_std().get_envs().map(|(k, v)| (k.to_str().unwrap(), v.map(|v| v.to_str().unwrap()))).collect();
    assert_eq!(env["PATH"], Some(format!("{}:{had}", rig.stand_ins()).as_str()));
    assert_eq!(env["LANTERN_TURN_PATH"], Some(rig.stand_ins().as_str()));
    // Each chat's jobs take turns with the others', and never with its own.
    let mut other = tokio::process::Command::new("/bin/claude");
    rig.turns.on_path(&mut other, Some(&had));
    let theirs = other.as_std().get_envs().find(|(k, _)| *k == "LANTERN_TURN_CHAT").and_then(|(_, v)| v).unwrap().to_str().unwrap();
    assert!(env["LANTERN_TURN_CHAT"].is_some_and(|mine| mine != theirs), "{env:?} {theirs}");
    assert_eq!(env["CLAUDE_ENV_FILE"], rig.turns.env_file().to_str());
    assert_eq!(env["LANTERN_TURN_HELD"], None);

    let mut args = vec!["--settings".to_string(), r#"{"enabledPlugins":{"x":false},"hooks":{"SubagentStart":[{"hooks":[]}]}}"#.to_string()];
    rig.turns.add_hook(&mut args);
    let settings: serde_json::Value = serde_json::from_str(&args[1]).unwrap();
    assert_eq!(args.len(), 2, "Claude Code takes one --settings");
    assert!(settings["hooks"]["SubagentStart"].is_array() && settings["enabledPlugins"]["x"] == false, "{settings}");
    let hook = &settings["hooks"]["PreToolUse"][0];
    assert_eq!(hook["matcher"], "Bash");
    // The command as Claude Code runs it, through a shell, is the script however its folder is named.
    let command = hook["hooks"][0]["command"].as_str().unwrap();
    let mut shell = Command::new("/bin/sh").args(["-c", command]).stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().unwrap();
    shell.stdin.take().unwrap().write_all(br#"{"session_id":"s","tool_input":{"command":"ls"}}"#).unwrap();
    let out = shell.wait_with_output().unwrap();
    assert!(out.status.success() && out.stdout.is_empty());
}

/// Nothing in a turn's way is the user's to see: a real tool that dies of a closed pipe still does.
#[test]
fn a_held_tool_still_dies_of_a_closed_pipe() {
    let mut rig = Rig::new(1);
    script(&rig.dir.path().join("stubs/cargo"), "#!/bin/bash\nyes 2>/dev/null | head -n1 >/dev/null\necho \"${PIPESTATUS[0]}\"\n");
    let cmd = rig.tool("a", "cargo", &["build"]);
    let job = rig.spawn(cmd);
    assert_eq!(rig.finished(job).0, Some(0));
    let mut out = String::new();
    std::io::Read::read_to_string(rig.jobs[job].stdout.as_mut().unwrap(), &mut out).unwrap();
    assert_eq!(out.trim(), "141", "killed by SIGPIPE, as without the stand-in");
}

#[test]
fn the_hook_lets_a_light_command_through_at_once() {
    let mut rig = Rig::new(1);
    rig.build("a");
    rig.started("start a");
    for command in ["git status", "cargo metadata", "xcodebuild -version", "grep -rn 'cargo test' .", "cat <<'EOF' > s.sh\ncargo build\nEOF"] {
        let h = hook(&mut rig, "b", "session-b", command);
        assert_eq!(printed(&mut rig, h), "", "{command}");
    }
    assert!(rig.turns.waiting().is_empty());
}

/// The queue may make a job later, never make it fail: a job waits so long at most, then runs anyway, at a lower priority,
/// with everything it was given and gives back as it was.
#[test]
fn a_wait_that_runs_out_runs_the_job_anyway_at_a_lower_priority() {
    let mut rig = Rig::new(1);
    let (first, late) = (rig.dir.path().join("nice-a"), rig.dir.path().join("nice-b"));
    let mut a = rig.tool("a", "cargo", &["build"]);
    a.env("GATE", rig.gate("a")).env("NICE_OUT", &first);
    rig.spawn(a);
    rig.started("start a");
    rig.set("wait_ms", 1500);
    let out = rig.dir.path().join("args");
    let input: Vec<u8> = (0u16..=255).map(|b| b as u8).collect();
    let mut b = rig.tool("b", "cargo", &["test", "a b", "it's"]);
    b.env("ARGS_OUT", &out).env("NICE_OUT", &late).env("ECHO_STDIN", "1").env("STUB_EXIT", "37").stdin(Stdio::piped());
    let b = rig.spawn(b);
    rig.jobs[b].stdin.take().unwrap().write_all(&input).unwrap();
    let (code, said) = rig.finished(b);
    assert!(!rig.logged("end a"), "{:?}", rig.lines());
    assert_eq!(code, Some(37));
    let mut printed = Vec::new();
    std::io::Read::read_to_end(rig.jobs[b].stdout.as_mut().unwrap(), &mut printed).unwrap();
    assert_eq!(printed, input);
    assert_eq!(std::fs::read(&out).unwrap(), b"test\0a b\0it's\0");
    assert_eq!((said.lines().count(), said.contains("waiting for its turn")), (1, true), "{said:?}");
    let nice = |path: &Path| std::fs::read_to_string(path).unwrap().trim().parse::<i32>().unwrap();
    assert_eq!(nice(&late), nice(&first).max(10));
}

#[test]
fn a_job_whose_wait_ran_out_still_takes_signals_as_the_tool_does() {
    use std::os::unix::process::ExitStatusExt;
    let mut rig = Rig::new(1);
    rig.build("a");
    rig.started("start a");
    rig.set("wait_ms", 1500);
    let b = rig.build("b");
    rig.started("start b");
    unsafe { libc::kill(rig.jobs[b].id() as i32, libc::SIGTERM) };
    let end = Instant::now() + PATIENCE;
    let status = loop {
        if let Some(status) = rig.jobs[b].try_wait().unwrap() {
            break status;
        }
        assert!(Instant::now() < end);
        std::thread::sleep(Duration::from_millis(20));
    };
    assert_eq!(status.signal(), Some(libc::SIGTERM));
}

/// Between two cargos of one command the turn is free, and another chat takes it: the second waits no longer than any job.
#[test]
fn two_cargos_in_one_command_with_another_chat_queued_between_them_both_run() {
    let mut rig = Rig::new(1);
    let mut both = rig.command("a", "/bin/sh");
    both.args(["-c", "cargo build && STUB_EXIT=7 cargo test"]).env("GATE", rig.gate("a"));
    let a = rig.spawn(both);
    rig.started("start a cargo");
    rig.build("b");
    rig.waits(1);
    rig.set("wait_ms", 1500);
    rig.open("a");
    assert_eq!(rig.finished(a).0, Some(7));
    assert_eq!(rig.lines(), ["start a cargo", "end a cargo", "start b cargo", "start a cargo", "end a cargo"]);
}

#[test]
fn a_parallel_second_call_of_a_chat_runs_under_its_turn() {
    let mut rig = Rig::new(1);
    rig.build("a");
    rig.started("start a");
    let mut second = rig.tool("a", "xcodebuild", &["test"]);
    second.env("GATE", rig.gate("a2"));
    let second = rig.spawn(second);
    rig.started("start a xcodebuild");
    rig.build("b");
    rig.waits(1);
    // The turn is the chat's until the last of its jobs ends.
    rig.open("a");
    rig.started("end a cargo");
    std::thread::sleep(HELD);
    assert!(!rig.logged("start b"), "{:?}", rig.lines());
    rig.open("a2");
    rig.started("start b");
    assert_eq!(rig.finished(second), (Some(0), String::new()));
}

#[test]
fn a_chats_jobs_take_one_turn_between_them() {
    let mut rig = Rig::new(2);
    rig.build("a");
    rig.started("start a");
    let mut second = rig.tool("a", "xcodebuild", &["test"]);
    second.env("GATE", rig.gate("a2"));
    rig.spawn(second);
    rig.started("start a xcodebuild");
    rig.build("b");
    rig.started("start b");
}

/// A script phase fifteen minutes into an archive is still part of the archive.
#[test]
fn what_a_job_starts_after_its_time_is_still_part_of_it() {
    let mut rig = Rig::new(1);
    // Long enough for the inner job to arrive while the other chat's turn still counts.
    rig.set("max_hold_ms", 5000);
    let mut outer = rig.tool("a", "xcodebuild", &["build"]);
    outer.env("INSIDE", "while [ ! -e ../gate-a ]; do sleep 0.05; done; env -i PATH=\"$PATH\" LOG=\"$LOG\" TAG=inner \"$AGAIN\" build").env("AGAIN", rig.stand_in("gradle"));
    let outer = rig.spawn(outer);
    rig.started("start a");
    rig.build("b");
    rig.started("start b");
    rig.open("a");
    // Not a word about waiting: it went straight on.
    assert_eq!(rig.finished(outer), (Some(0), String::new()));
    assert!(rig.logged("end inner gradle"), "{:?}", rig.lines());
}

/// A queue someone else is stuck in must not hold a job for long.
#[test]
fn a_locked_queue_holds_a_job_only_briefly() {
    use std::os::fd::AsRawFd;
    let mut rig = Rig::new(1);
    let lock = std::fs::OpenOptions::new().read(true).write(true).create(true).truncate(false).open(rig.turns.queue().join("lock")).unwrap();
    assert_eq!(unsafe { libc::flock(lock.as_raw_fd(), libc::LOCK_EX) }, 0);
    let started = Instant::now();
    let cmd = rig.tool("a", "cargo", &["build"]);
    let job = rig.spawn(cmd);
    assert_eq!(rig.finished(job).0, Some(0));
    assert!(started.elapsed() < Duration::from_secs(25), "{:?}", started.elapsed());
}

/// A sandboxed command (Claude Code can run them so) can't write the queue: it runs at once, never failed or held.
#[test]
fn a_job_that_cant_write_the_queue_runs_at_once() {
    let mut rig = Rig::new(1);
    rig.build("a");
    rig.started("start a");
    let queue = std::fs::canonicalize(rig.turns.queue()).unwrap();
    let profile = format!("(version 1)(allow default)(deny file-write* (subpath \"{}\"))", queue.display());
    let mut cmd = rig.command("b", "/usr/bin/sandbox-exec");
    cmd.arg("-p").arg(profile).arg(rig.stand_in("cargo")).arg("build");
    let b = rig.spawn(cmd);
    assert_eq!(rig.finished(b), (Some(0), String::new()));
    assert!(rig.logged("end b cargo") && !rig.logged("end a"), "{:?}", rig.lines());
}

/// Only the hook waits long, and not for ever: a command that may then ask the user must reach its card.
#[test]
fn the_hook_stops_waiting_after_its_time_and_the_command_starts() {
    let mut rig = Rig::new(1);
    rig.build("a");
    rig.started("start a");
    rig.set("hook_wait_ms", 1500);
    let h = hook(&mut rig, "b", "session-b", "cargo test");
    assert_eq!(printed(&mut rig, h), "");
    assert!(!rig.logged("end a") && rig.turns.waiting().is_empty(), "{:?}", rig.lines());
}

#[test]
fn the_hook_of_a_chat_that_has_the_turn_does_not_wait() {
    let mut rig = Rig::new(1);
    rig.build("a");
    rig.started("start a");
    let h = hook(&mut rig, "a", "session-a", "cargo test");
    assert_eq!(printed(&mut rig, h), "");
}

#[test]
fn the_hook_does_not_wait_for_a_tool_the_chat_has_no_stand_in_for() {
    let mut rig = Rig::new(1);
    rig.build("a");
    rig.started("start a");
    let mut cmd = rig.command("b", "/bin/sh");
    cmd.arg(rig.turns.hook_script()).stdin(Stdio::piped()).env("LANTERN_TURN_PATH", rig.stand_in("cargo").parent().unwrap());
    let h = rig.spawn(cmd);
    let call = call("s", "gradle build", Some("auto"));
    rig.jobs[h].stdin.take().unwrap().write_all(call.to_string().as_bytes()).unwrap();
    assert_eq!(printed(&mut rig, h), "");
}

/// What `cmd` would start with, as a shell sees it.
fn in_chat(cmd: &tokio::process::Command, script: &str) -> String {
    let mut shell = Command::new("/bin/sh");
    shell.args(["-c", script]).env_clear();
    for (name, value) in cmd.as_std().get_envs() {
        if let Some(value) = value {
            shell.env(name, value);
        }
    }
    String::from_utf8(shell.output().unwrap().stdout).unwrap()
}

/// `command -v gradle` must go on failing on a Mac without it.
#[test]
fn only_the_tools_a_chat_has_get_a_stand_in() {
    let rig = Rig::new(1);
    let only = rig.dir.path().join("only");
    std::fs::create_dir_all(&only).unwrap();
    script(&only.join("cargo"), STUB);
    let mut cmd = tokio::process::Command::new("/bin/claude");
    rig.turns.on_path(&mut cmd, Some(only.to_str().unwrap()));
    let found = in_chat(&cmd, "for t in cargo gradle xcodebuild xcrun; do command -v $t || echo no $t; done");
    let found: Vec<&str> = found.lines().collect();
    assert_eq!(found, [rig.stand_in("cargo").to_str().unwrap(), "no gradle", "no xcodebuild", "no xcrun"]);
}

#[test]
fn with_the_setting_off_a_new_chat_gets_nothing() {
    let rig = Rig::new(1);
    rig.turns.set_enabled(false).unwrap();
    let mut cmd = tokio::process::Command::new("/bin/claude");
    cmd.env("PATH", "/usr/bin:/bin");
    rig.turns.on_path(&mut cmd, Some("/usr/bin:/bin"));
    rig.turns.for_claude(&mut cmd);
    let set: Vec<_> = cmd.as_std().get_envs().filter(|(_, v)| v.is_some()).collect();
    assert_eq!(set, [(std::ffi::OsStr::new("PATH"), Some(std::ffi::OsStr::new("/usr/bin:/bin")))]);
    let mut args = vec!["--verbose".to_string()];
    rig.turns.add_hook(&mut args);
    assert_eq!(args, ["--verbose"]);
}

/// `make test` with three builds in it waits once, not three times: a command has its own time limit.
#[test]
fn a_chats_calls_share_one_wait() {
    let mut rig = Rig::new(1);
    rig.build("a");
    rig.started("start a");
    // The wait as it ships.
    std::fs::remove_file(rig.turns.queue().join("wait_ms")).unwrap();
    let mut all = rig.command("b", "/bin/sh");
    all.args(["-c", "cargo build && cargo test && cargo clippy"]);
    let started = Instant::now();
    let b = rig.spawn(all);
    let (code, said) = rig.finished(b);
    let took = started.elapsed();
    assert_eq!(code, Some(0));
    assert!(took > Duration::from_secs(40) && took < Duration::from_secs(60), "{took:?}");
    assert_eq!(said.matches("waiting for its turn").count(), 1, "{said:?}");
    assert_eq!(rig.lines().iter().filter(|l| l.starts_with("end b")).count(), 3, "{:?}", rig.lines());
}

/// Once its wait is used up a chat's jobs start at once, until ten minutes have passed or it gets a turn again.
#[test]
fn a_used_up_wait_comes_back_with_time_or_with_a_turn() {
    let mut rig = Rig::new(1);
    rig.set("wait_ms", 1500);
    rig.set("window_ms", 8000);
    // Whether a call said it waited, and the priority its tool ran at.
    let call = |rig: &mut Rig| {
        let out = rig.dir.path().join("nice");
        let mut cmd = rig.tool("b", "cargo", &["build"]);
        cmd.env("NICE_OUT", &out);
        let job = rig.spawn(cmd);
        let (code, said) = rig.finished(job);
        assert_eq!(code, Some(0));
        (said.contains("waiting for its turn"), std::fs::read_to_string(out).unwrap().trim().parse::<i32>().unwrap())
    };
    // The priority these tests run at: Lantern may have lowered the whole run.
    // SAFETY: only asks for this process's own priority.
    let usual = unsafe { libc::getpriority(libc::PRIO_PROCESS, 0) };
    let low = usual.max(10);
    rig.build("a");
    rig.started("start a");
    let (waited, late) = call(&mut rig);
    assert!(waited && late == low, "the first call waits, then runs low: {waited} {late}");
    let (waited, at_once) = call(&mut rig);
    assert!(!waited && at_once == late, "it is used up: {waited} {at_once}");
    std::thread::sleep(Duration::from_millis(8500));
    assert!(call(&mut rig).0, "ten minutes on, it waits again");

    // A turn of its own gives it back too.
    rig.open("a");
    let queue = rig.turns.queue();
    rig.until("a's turn to end", || !std::fs::read_dir(&queue).unwrap().any(|f| f.unwrap().file_name().to_string_lossy().starts_with("t-")));
    let (waited, turn) = call(&mut rig);
    assert!(!waited && turn == usual, "a turn of its own, at the usual priority: {waited} {turn}");
    rig.build("c");
    rig.started("start c");
    assert!(call(&mut rig).0, "it had a turn since");
}

/// A command that may go on to show the user a card must reach it: the hook leaves such a one to the stand-in.
#[test]
fn the_hook_does_not_wait_where_a_card_can_follow() {
    let mut rig = Rig::new(1);
    rig.build("a");
    rig.started("start a");
    for mode in [None, Some("default"), Some("acceptEdits"), Some("plan"), Some("someNewMode")] {
        let h = hook_in(&mut rig, "b", "session-b", "cargo test", mode);
        assert_eq!(printed(&mut rig, h), "", "{mode:?}");
        assert!(rig.turns.waiting().is_empty(), "{mode:?}");
    }
    assert!(!rig.logged("end a"), "{:?}", rig.lines());
}

#[test]
fn the_hook_waits_where_no_card_can_follow() {
    for mode in ["auto", "bypassPermissions", "dontAsk"] {
        let mut rig = Rig::new(1);
        rig.build("a");
        rig.started("start a");
        let h = hook_in(&mut rig, "b", "session-b", "cargo test", Some(mode));
        rig.waits(1);
        std::thread::sleep(HELD);
        assert!(rig.jobs[h].try_wait().unwrap().is_none(), "{mode}");
        rig.open("a");
        assert!(printed(&mut rig, h).contains("waited"), "{mode}");
    }
}

/// A wrapper like a user's own: it runs the first `name` on PATH that isn't in its own folder, which is the stand-in.
/// `exec` or as a child. It gives up after thirty rounds, so a loop fails the test and doesn't run on.
fn wrapper(dir: &Path, name: &str, exec: &str) {
    std::fs::create_dir_all(dir).unwrap();
    let body = format!(
        "#!/bin/sh\n[ \"${{ROUNDS:-0}}\" -lt 30 ] || exit 99\nexport ROUNDS=$((${{ROUNDS:-0}}+1))\nself=$(cd \"$(dirname \"$0\")\" && pwd)\nIFS=:\nfor d in $PATH; do\n  [ \"$d\" = \"$self\" ] && continue\n  if [ -x \"$d/{name}\" ]; then {exec} \"$d/{name}\" \"$@\"; exit $?; fi\ndone\nexit 98\n"
    );
    script(&dir.join(name), &body);
}

/// The job ends within half a minute, or the test fails.
fn soon(rig: &mut Rig, i: usize, what: &str) -> i32 {
    let end = Instant::now() + Duration::from_secs(30);
    while rig.jobs[i].try_wait().unwrap().is_none() {
        assert!(Instant::now() < end, "{what} went round; log: {:?}", rig.lines());
        std::thread::sleep(Duration::from_millis(20));
    }
    rig.jobs[i].wait().unwrap().code().unwrap_or(-1)
}

#[test]
fn a_wrapper_that_looks_for_the_real_tool_does_not_go_round() {
    let mut rig = Rig::new(1);
    for (variant, exec) in [("exec", "exec"), ("child", "")] {
        let dir = rig.dir.path().join(format!("wrap-{variant}"));
        wrapper(&dir, "cargo", exec);
        wrapper(&dir, "xcrun", exec);
        let path = format!("{}:{}:{}:/usr/bin:/bin", rig.stand_ins(), dir.display(), rig.dir.path().join("stubs").display());
        for (tool, args) in [("cargo", &["build"][..]), ("cargo", &["metadata"]), ("xcrun", &["simctl", "boot", "x"]), ("xcrun", &["--version"])] {
            std::fs::write(rig.log(), "").unwrap();
            let mut cmd = rig.tool("a", tool, args);
            cmd.env("PATH", &path);
            let job = rig.spawn(cmd);
            let what = format!("{variant} {tool} {args:?}");
            assert_eq!(soon(&mut rig, job, &what), 0, "{what}");
            assert_eq!(rig.lines(), [format!("start a {tool}"), format!("end a {tool}")], "{what}");
        }
    }
}

/// With no real tool behind it the wrapper would have found nothing: it still does, and soon.
#[test]
fn a_wrapper_with_no_real_tool_behind_it_fails_as_it_would_have() {
    let mut rig = Rig::new(1);
    for (variant, exec) in [("exec", "exec"), ("child", "")] {
        let dir = rig.dir.path().join(format!("wrap-{variant}"));
        wrapper(&dir, "cargo", exec);
        let mut cmd = rig.tool("a", "cargo", &["metadata"]);
        cmd.env("PATH", format!("{}:{}:/usr/bin:/bin", rig.stand_ins(), dir.display()));
        let job = rig.spawn(cmd);
        // The wrapper's own "found nothing", as without Lantern.
        assert_eq!(soon(&mut rig, job, variant), 98, "{variant}");
    }
}

/// A tool may run itself by name, however deep, as it would without Lantern.
#[test]
fn a_tool_that_runs_itself_by_name_twenty_deep_still_runs() {
    let mut rig = Rig::new(1);
    script(&rig.dir.path().join("stubs").join("gradle"), "#!/bin/sh\necho \"start ${DEPTH:-0} gradle\" >> \"$LOG\"\n[ \"${DEPTH:-0}\" -ge 20 ] && exit 0\nexport DEPTH=$((${DEPTH:-0}+1))\n$HOW gradle build\n");
    for how in ["exec", ""] {
        std::fs::write(rig.log(), "").unwrap();
        let mut cmd = rig.tool("a", "gradle", &["build"]);
        cmd.env("HOW", how);
        let job = rig.spawn(cmd);
        assert_eq!(soon(&mut rig, job, "gradle in gradle"), 0, "{how:?}: {:?}", rig.lines());
        assert_eq!(rig.lines().len(), 21, "{how:?}: {:?}", rig.lines());
    }
}

/// A job's own call of its tool goes through a wrapper of the user's, as it would have.
#[test]
fn a_jobs_nested_call_goes_through_the_users_wrapper() {
    let mut rig = Rig::new(1);
    let dir = rig.dir.path().join("wrap");
    std::fs::create_dir_all(&dir).unwrap();
    let real = rig.dir.path().join("stubs").join("cargo");
    script(&dir.join("cargo"), &format!("#!/bin/sh\necho \"start wrapper $1\" >> \"$LOG\"\nexec '{}' \"$@\"\n", real.display()));
    let mut cmd = rig.tool("a", "cargo", &["build"]);
    // The real one is on PATH too, behind the wrapper, as it usually is.
    cmd.env("PATH", format!("{}:{}:{}:/usr/bin:/bin", rig.stand_ins(), dir.display(), rig.dir.path().join("stubs").display())).env("INSIDE", "cargo inner");
    let job = rig.spawn(cmd);
    assert_eq!(rig.finished(job).0, Some(0));
    assert!(rig.logged("start wrapper build") && rig.logged("start wrapper inner"), "{:?}", rig.lines());
}

/// What a tool and all it starts have as PATH is what they would have had without Lantern, byte for byte: an empty entry,
/// a relative one and one at the end too. Nor are they told where the stand-ins are.
#[test]
fn a_tools_path_is_what_it_would_have_been() {
    let mut rig = Rig::new(1);
    let stubs = rig.dir.path().join("stubs");
    let seen = "#!/bin/sh\nprintf '%s|%s' \"$PATH\" \"${LANTERN_TURN_PATH-unset}\" > \"$LOG.seen\"\n";
    for tool in ["cargo", "xcrun"] {
        script(&stubs.join(tool), seen);
    }
    let folder = rig.dir.path().join("a");
    std::fs::create_dir_all(&folder).unwrap();
    script(&folder.join("gradlew"), seen);
    let usual = format!("{}::bin:/usr/bin:/bin:", stubs.display());
    let chat = format!("{}:{usual}", rig.stand_ins());
    let file = PathBuf::from(format!("{}.seen", rig.log().display()));
    let check = |rig: &mut Rig, mut cmd: Command, what: &str| {
        let _ = std::fs::remove_file(&file);
        cmd.env("PATH", &chat);
        let job = rig.spawn(cmd);
        assert_eq!(rig.finished(job).0, Some(0), "{what}");
        assert_eq!(std::fs::read_to_string(&file).unwrap(), format!("{usual}|unset"), "{what}");
    };
    // With Lantern's program, and without it.
    for program in [env!("CARGO_BIN_EXE_lantern"), "/no/lantern"] {
        Turns::install(&rig.dir.path().join("app's data"), Path::new(program)).unwrap();
        for (tool, args) in [("cargo", &["build"][..]), ("cargo", &["run"]), ("xcrun", &["simctl", "boot", "x"]), ("xcrun", &["--version"])] {
            let cmd = rig.tool("a", tool, args);
            check(&mut rig, cmd, &format!("{program}: {tool} {args:?}"));
        }
        let mut cmd = rig.command("a", "/bin/zsh");
        cmd.args(["-f", "-c", ". \"$0\"; ./gradlew assemble"]).arg(rig.turns.env_file());
        check(&mut rig, cmd, &format!("{program}: ./gradlew"));
    }
}

/// A chat whose Claude is gone has no command to keep a turn for: its hook stops waiting.
#[test]
fn a_hook_whose_claude_has_gone_stops_waiting() {
    let mut rig = Rig::new(1);
    rig.build("a");
    rig.started("start a");
    let input = rig.dir.path().join("call.json");
    std::fs::write(&input, call("s", "cargo test", Some("auto")).to_string()).unwrap();
    // The outer shell stands for claude: it runs the hook's script and waits for it.
    let mut claude = rig.command("b", "/bin/sh");
    claude.args(["-c", "/bin/sh \"$0\" < \"$1\"; true"]).arg(rig.turns.hook_script()).arg(&input).stdout(Stdio::null()).stderr(Stdio::null());
    let claude = rig.spawn(claude);
    rig.waits(1);
    rig.jobs[claude].kill().unwrap();
    rig.jobs[claude].wait().unwrap();
    rig.until("the orphaned hook to leave the line", || rig.turns.waiting().is_empty());
    assert!(!rig.logged("end a"), "{:?}", rig.lines());
    let kept = std::fs::read_dir(rig.turns.queue()).unwrap().any(|f| f.unwrap().file_name().to_string_lossy().starts_with("r-"));
    assert!(!kept, "no turn is kept for a command that will not come");
}

/// With Lantern's program gone the stand-ins run the tools as they would have run: a wrapper doesn't find them again.
#[test]
fn without_lanterns_program_a_wrapper_still_finds_the_real_tool() {
    let mut rig = Rig::new(1);
    Turns::install(&rig.dir.path().join("app's data"), Path::new("/no/lantern")).unwrap();
    for (variant, exec) in [("exec", "exec"), ("child", "")] {
        let dir = rig.dir.path().join(format!("wrap-{variant}"));
        wrapper(&dir, "cargo", exec);
        std::fs::write(rig.log(), "").unwrap();
        let mut cmd = rig.tool("a", "cargo", &["build"]);
        cmd.env("PATH", format!("{}:{}:{}:/usr/bin:/bin", rig.stand_ins(), dir.display(), rig.dir.path().join("stubs").display()));
        let job = rig.spawn(cmd);
        assert_eq!(soon(&mut rig, job, variant), 0, "{variant}");
        assert_eq!(rig.lines(), ["start a cargo", "end a cargo"], "{variant}");
    }
}

// Jobs from outside Lantern: a Claude Code chat of the user's own, and a step on a GitHub runner.

/// The switch on, and Lantern open (it holds its file for as long as it runs).
fn outside_on(rig: &Rig) -> std::fs::File {
    std::fs::write(rig.turns.queue().join("outside"), "").unwrap();
    let open = std::fs::OpenOptions::new().create(true).truncate(false).write(true).open(rig.turns.queue().join("app")).unwrap();
    // SAFETY: the descriptor is the open file's own.
    assert_eq!(unsafe { libc::flock(std::os::fd::AsRawFd::as_raw_fd(&open), libc::LOCK_EX) }, 0);
    open
}

/// Sourced before each command of an outside chat, and each bash step of a runner's job.
fn outside_env(rig: &Rig) -> PathBuf {
    rig.dir.path().join("app's data").join("outside").join("env.sh")
}

fn usual_path(rig: &Rig) -> String {
    format!("{}:/usr/bin:/bin", rig.dir.path().join("stubs").display())
}

/// `program` as something outside Lantern runs it: none of Lantern's marks, the usual PATH.
fn outside(rig: &Rig, tag: &str, program: &str) -> Command {
    let mut cmd = rig.command(tag, program);
    cmd.env("PATH", usual_path(rig)).env_remove("LANTERN_TURN_CHAT").env_remove("LANTERN_TURN_PATH");
    cmd
}

/// A `run:` step as the runner starts it, with the line Lantern puts in the runner's `.env`.
fn step(rig: &Rig, tag: &str, run: &str) -> Command {
    let file = rig.dir.path().join(format!("step-{tag}.sh"));
    std::fs::write(&file, run).unwrap();
    let mut cmd = outside(rig, tag, "/bin/bash");
    cmd.arg("-e").arg(file).env("BASH_ENV", outside_env(rig)).env("GITHUB_ACTIONS", "true").env("RUNNER_NAME", "mac").env("GITHUB_RUN_ID", "7").env("GITHUB_JOB", tag);
    cmd
}

#[test]
fn a_runners_step_and_a_chat_take_turns_with_each_other() {
    let mut rig = Rig::new(1);
    let _open = outside_on(&rig);
    // The step behind the chat.
    rig.build("a");
    rig.started("start a");
    let ci = step(&rig, "ci", "cargo build");
    let ci = rig.spawn(ci);
    rig.waits(1);
    std::thread::sleep(HELD);
    assert!(!rig.logged("start ci"), "{:?}", rig.lines());
    rig.open("a");
    assert_eq!(rig.finished(ci).0, Some(0));
    // The chat behind the step.
    let mut ci = step(&rig, "ci2", "cargo test");
    ci.env("GATE", rig.gate("ci2"));
    let ci = rig.spawn(ci);
    rig.started("start ci2");
    rig.build("b");
    rig.waits(1);
    std::thread::sleep(HELD);
    assert!(!rig.logged("start b"), "{:?}", rig.lines());
    rig.open("ci2");
    rig.started("start b");
    assert_eq!(rig.finished(ci).0, Some(0));
}

#[test]
fn a_command_of_an_outside_claude_chat_takes_its_turn() {
    for shell in [&["/bin/zsh", "-f", "-c"][..], &["/bin/bash", "-c"]] {
        let mut rig = Rig::new(1);
        let _open = outside_on(&rig);
        rig.build("a");
        rig.started("start a");
        let mut cmd = outside(&rig, "out", shell[0]);
        cmd.args(&shell[1..]).arg(". \"$0\"; cargo build").arg(outside_env(&rig)).env("CLAUDE_CODE_SESSION_ID", "theirs");
        let out = rig.spawn(cmd);
        rig.waits(1);
        std::thread::sleep(HELD);
        assert!(!rig.logged("start out"), "{shell:?} {:?}", rig.lines());
        rig.open("a");
        assert_eq!(rig.finished(out).0, Some(0), "{shell:?}");
    }
}

/// Switched off, Lantern closed, Lantern's program gone, its folder gone: the job runs at once, and its step succeeds.
#[test]
fn outside_jobs_run_at_once_when_the_switch_is_off_or_lantern_is_not_there() {
    for case in ["off", "closed", "program gone", "folder gone"] {
        let mut rig = Rig::new(1);
        let open = outside_on(&rig);
        rig.build("a");
        rig.started("start a");
        match case {
            "off" => std::fs::remove_file(rig.turns.queue().join("outside")).unwrap(),
            "closed" => drop(open),
            "program gone" => {
                // Scripts that name a program that isn't there. (While the one that has the switch is, no other rewrites them.)
                std::fs::remove_file(rig.dir.path().join("app's data").join("outside").join("owner")).unwrap();
                Turns::install(&rig.dir.path().join("app's data"), Path::new("/no/lantern")).unwrap();
            }
            _ => std::fs::rename(rig.dir.path().join("app's data"), rig.dir.path().join("moved")).unwrap(),
        }
        let ci = step(&rig, "ci", "cargo build");
        let ci = rig.spawn(ci);
        assert_eq!(soon(&mut rig, ci, case), 0, "{case}");
        assert!(rig.logged("end ci cargo"), "{case}: {:?}", rig.lines());
    }
}

/// With Lantern closed, a job that is looking whether it is open, at the same moment, isn't taken for Lantern.
#[test]
fn two_jobs_looking_at_once_dont_take_each_other_for_lantern() {
    let mut rig = Rig::new(1);
    drop(outside_on(&rig));
    rig.build("a");
    rig.started("start a");
    // What the other job holds while it looks.
    let looking = std::fs::File::open(rig.turns.queue().join("app")).unwrap();
    // SAFETY: the descriptor is the open file's own.
    assert_eq!(unsafe { libc::flock(std::os::fd::AsRawFd::as_raw_fd(&looking), libc::LOCK_SH) }, 0);
    let ci = step(&rig, "ci", "cargo build");
    let ci = rig.spawn(ci);
    assert_eq!(soon(&mut rig, ci, "Lantern is closed"), 0);
    assert!(!rig.logged("end a"), "{:?}", rig.lines());
}

/// A runner's job may run three builds: it waits once for all of them, like a chat.
#[test]
fn a_runners_job_shares_one_wait_between_its_calls() {
    let mut rig = Rig::new(1);
    let _open = outside_on(&rig);
    rig.set("wait_ms", 1500);
    rig.build("a");
    rig.started("start a");
    let ci = step(&rig, "ci", "cargo build\ncargo test\nsh -c 'cargo clippy'");
    let ci = rig.spawn(ci);
    let (code, said) = rig.finished(ci);
    assert_eq!((code, said.matches("waiting for its turn").count()), (Some(0), 1), "{said:?}");
    assert_eq!(rig.lines().iter().filter(|l| l.starts_with("end ci")).count(), 3, "{:?}", rig.lines());
}

/// A job that holds the line until a runner's job is done must not stop that job: nothing waits for ever.
#[test]
fn a_chat_that_waits_for_a_runners_job_does_not_deadlock_with_it() {
    let mut rig = Rig::new(1);
    let _open = outside_on(&rig);
    rig.set("wait_ms", 1500);
    rig.build("a");
    rig.started("start a");
    let ci = step(&rig, "ci", &format!("cargo build\ntouch '{}'", rig.gate("a").display()));
    let ci = rig.spawn(ci);
    assert_eq!(rig.finished(ci).0, Some(0));
    rig.started("end a cargo");
}

/// A tool from outside sees the PATH it had without Lantern, and isn't told to add the stand-ins again.
#[test]
fn an_outside_tools_path_is_its_own_and_its_scripts_are_left_alone() {
    let mut rig = Rig::new(1);
    let _open = outside_on(&rig);
    script(&rig.dir.path().join("stubs").join("cargo"), "#!/bin/sh\nprintf '%s|%s' \"$PATH\" \"${BASH_ENV-unset}\" > \"$LOG.seen\"\n");
    let ci = step(&rig, "ci", "cargo build");
    let ci = rig.spawn(ci);
    assert_eq!(rig.finished(ci).0, Some(0));
    assert_eq!(std::fs::read_to_string(format!("{}.seen", rig.log().display())).unwrap(), format!("{}|unset", usual_path(&rig)));
}

/// The file runs inside other people's steps: strict shells survive it, a tool that isn't there stays not there, and a
/// chat of Lantern's own is left as it was.
#[test]
fn the_outside_env_file_changes_only_what_it_should() {
    let rig = Rig::new(1);
    let _open = outside_on(&rig);
    std::fs::remove_file(rig.dir.path().join("stubs").join("gradle")).unwrap();
    let run = ". \"$0\"\ncommand -v gradle || echo no-gradle\nprintf '%s\\n' \"$PATH\"";
    for shell in [&["/bin/bash", "-euo", "pipefail"][..], &["/bin/bash", "--posix", "-e"], &["/bin/sh", "-eu"], &["/bin/zsh", "-f", "-e", "-u"]] {
        for own in [false, true] {
            let mut cmd = outside(&rig, "x", shell[0]);
            cmd.args(&shell[1..]).arg("-c").arg(run).arg(outside_env(&rig));
            if own {
                cmd.env("LANTERN_TURN_OWN", "1");
            }
            let out = cmd.output().unwrap();
            assert!(out.status.success() && out.stderr.is_empty(), "{shell:?} {}", String::from_utf8_lossy(&out.stderr));
            let said = String::from_utf8_lossy(&out.stdout);
            let lines: Vec<&str> = said.lines().collect();
            assert_eq!(lines[0], "no-gradle", "{shell:?}");
            if own {
                assert_eq!(lines[1], usual_path(&rig), "{shell:?}");
            } else {
                assert!(lines[1].ends_with(&usual_path(&rig)) && lines[1].contains("/outside/bin/cargo:") && !lines[1].contains("/outside/bin/gradle"), "{shell:?} {said}");
            }
        }
    }
}

/// An outside chat that started before the switch was on has no stand-ins: its hook must not wait or keep a turn.
#[test]
fn the_outside_hooks_work_only_for_a_session_that_has_the_stand_ins() {
    let mut rig = Rig::new(1);
    let _open = outside_on(&rig);
    let turns = rig.dir.path().join("app's data").join("outside");
    let env_file = rig.dir.path().join("session-env.sh");
    let start = |rig: &mut Rig, session: &str, own: bool| {
        let mut cmd = outside(rig, "out", "/bin/sh");
        cmd.arg(turns.join("session.sh")).env("CLAUDE_ENV_FILE", &env_file).stdin(Stdio::piped());
        if own {
            cmd.env("LANTERN_TURN_OWN", "1");
        }
        let i = rig.spawn(cmd);
        write!(rig.jobs[i].stdin.take().unwrap(), "{}", serde_json::json!({"session_id": session, "hook_event_name": "SessionStart", "source": "startup"})).unwrap();
        assert_eq!(rig.finished(i).0, Some(0));
    };
    let ask = |rig: &mut Rig, session: &str| {
        let mut cmd = outside(rig, "out", "/bin/sh");
        cmd.arg(turns.join("ask.sh")).stdin(Stdio::piped());
        let i = rig.spawn(cmd);
        write!(rig.jobs[i].stdin.take().unwrap(), "{}", call(session, "cargo test", Some("auto"))).unwrap();
        i
    };
    start(&mut rig, "lanterns", true);
    assert!(!env_file.exists(), "a chat of Lantern's own gets nothing");
    start(&mut rig, "theirs", false);
    start(&mut rig, "theirs", false);
    let written = std::fs::read_to_string(&env_file).unwrap();
    assert_eq!(written.lines().count(), 1, "resumed, it is written once: {written:?}");

    rig.build("a");
    rig.started("start a");
    let other = ask(&mut rig, "started-before");
    assert_eq!(printed(&mut rig, other), "");
    assert!(rig.turns.waiting().is_empty());
    let theirs = ask(&mut rig, "theirs");
    rig.waits(1);
    rig.open("a");
    assert!(printed(&mut rig, theirs).contains("waited"));
    // The command that follows takes the turn the hook kept.
    let mut cmd = outside(&rig, "out", "/bin/zsh");
    cmd.args(["-f", "-c", ". \"$0\"; cargo test"]).arg(&env_file).env("CLAUDE_CODE_SESSION_ID", "theirs");
    let job = rig.spawn(cmd);
    assert_eq!(rig.finished(job), (Some(0), String::new()));
}

/// A job that is waiting goes when the switch is turned off, or Lantern is closed.
#[test]
fn a_waiting_outside_job_goes_when_the_switch_or_lantern_does() {
    for case in ["off", "closed"] {
        let mut rig = Rig::new(1);
        let open = outside_on(&rig);
        rig.build("a");
        rig.started("start a");
        let ci = step(&rig, "ci", "cargo build");
        let ci = rig.spawn(ci);
        rig.waits(1);
        match case {
            "off" => std::fs::remove_file(rig.turns.queue().join("outside")).unwrap(),
            _ => drop(open),
        }
        assert_eq!(soon(&mut rig, ci, case), 0, "{case}");
        assert!(!rig.logged("end a"), "{case}: {:?}", rig.lines());
    }
}

/// Lantern opened from somewhere that already has outside stand-ins doesn't hand a chat two sets.
#[test]
fn a_lantern_chat_gets_one_set_of_stand_ins() {
    let rig = Rig::new(1);
    let outer = rig.dir.path().join("app's data").join("outside").join("bin").join("cargo");
    let had = format!("{}:{}", outer.display(), usual_path(&rig));
    let mut cmd = tokio::process::Command::new("/bin/claude");
    rig.turns.on_path(&mut cmd, Some(&had));
    let path = cmd.as_std().get_envs().find(|(k, _)| *k == "PATH").and_then(|(_, v)| v).unwrap().to_str().unwrap();
    assert_eq!(path, format!("{}:{}", rig.stand_ins(), usual_path(&rig)));
}
