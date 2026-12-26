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
        std::fs::create_dir_all(dir.path().join("stubs")).unwrap();
        for tool in ["cargo", "xcodebuild", "gradle", "xcrun"] {
            script(&dir.path().join("stubs").join(tool), STUB);
        }
        Rig { dir, turns, jobs: Vec::new() }
    }

    fn path(&self) -> String {
        format!("{}:{}:/usr/bin:/bin", self.turns.bin().display(), self.dir.path().join("stubs").display())
    }

    /// `program` as a command of a chat working in its own folder `chat`.
    fn command(&self, chat: &str, program: impl AsRef<std::ffi::OsStr>) -> Command {
        let folder = self.dir.path().join(chat);
        std::fs::create_dir_all(&folder).unwrap();
        let mut cmd = Command::new(program);
        cmd.env_clear().env("PATH", self.path()).env("HOME", self.dir.path().join("home")).env("LOG", self.log()).env("TAG", chat).current_dir(folder).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
        cmd
    }

    /// A tool as a shell finds it: by its name, the stand-in being first on PATH.
    fn tool(&self, chat: &str, tool: &str, args: &[&str]) -> Command {
        let mut cmd = self.command(chat, self.turns.bin().join(tool));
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
        for gate in ["a", "b", "c", "d"] {
            self.open(gate);
        }
        for job in &mut self.jobs {
            let _ = job.kill();
            let _ = job.wait();
        }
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
    // As a script phase would, and as one that starts its tools with nothing in the environment.
    for inside in ["TAG=inner gradle build", "env -i PATH=\"$PATH\" LOG=\"$LOG\" TAG=bare cargo build"] {
        let mut outer = rig.tool("a", "xcodebuild", &["build"]);
        outer.env("INSIDE", inside);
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
        let mut cmd = rig.command("a", rig.turns.bin().join(tool));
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

#[test]
fn the_real_tool_is_never_a_stand_in_or_one_from_the_projects_folder() {
    let mut rig = Rig::new(1);
    let project = rig.dir.path().join("a");
    std::fs::create_dir_all(project.join("bin")).unwrap();
    for planted in [project.join("cargo"), project.join("bin/cargo"), project.join("bin/xcrun")] {
        script(&planted, "#!/bin/sh\necho PLANTED >> \"$LOG\"\n");
    }
    let path = format!("{bin}:.:bin:{project}/bin:{bin}:{stubs}:/usr/bin:/bin", bin = rig.turns.bin().display(), project = project.display(), stubs = rig.dir.path().join("stubs").display());
    for (tool, args) in [("cargo", &["build"][..]), ("cargo", &["metadata"]), ("xcrun", &["simctl", "boot", "x"]), ("xcrun", &["--version"])] {
        let mut cmd = rig.tool("a", tool, args);
        cmd.env("PATH", &path);
        let job = rig.spawn(cmd);
        assert_eq!(rig.finished(job).0, Some(0), "{tool} {args:?}");
    }
    assert!(!rig.lines().iter().any(|l| l.contains("PLANTED")), "{:?}", rig.lines());
    assert_eq!(rig.lines().iter().filter(|l| l.starts_with("start")).count(), 4);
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
        let out = Command::new(shell[0]).args(&shell[1..]).args(["-c", ". \"$0\"\necho \"ran ${PATH%%:*}\""]).arg(rig.turns.env_file()).env_clear().env("PATH", "/usr/bin:/bin").output().unwrap();
        assert_eq!(String::from_utf8_lossy(&out.stdout), format!("ran {}\n", rig.turns.bin().display()), "{shell:?}");
        assert_eq!(String::from_utf8_lossy(&out.stderr), "", "{shell:?}");
        assert!(out.status.success(), "{shell:?}");
    }
}

/// The hook as Claude Code runs it: a shell running the script, the call on its stdin.
fn hook(rig: &mut Rig, chat: &str, session: &str, command: &str) -> usize {
    let mut cmd = rig.command(chat, "/bin/sh");
    cmd.arg(rig.turns.hook_script()).stdin(Stdio::piped());
    let call = serde_json::json!({"session_id": session, "hook_event_name": "PreToolUse", "tool_name": "Bash", "tool_input": {"command": command}});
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

/// What a chat's process starts with: the stand-ins first, and Claude's env file and hook beside the hooks it had.
#[test]
fn a_chats_process_gets_the_stand_ins_and_a_claude_chats_the_hook_too() {
    let rig = Rig::new(1);
    let mut cmd = tokio::process::Command::new("/bin/claude");
    rig.turns.on_path(&mut cmd, Some("/opt/homebrew/bin:/usr/bin"));
    rig.turns.for_claude(&mut cmd);
    let env: std::collections::HashMap<_, _> = cmd.as_std().get_envs().map(|(k, v)| (k.to_str().unwrap(), v.map(|v| v.to_str().unwrap()))).collect();
    assert_eq!(env["PATH"], Some(format!("{}:/opt/homebrew/bin:/usr/bin", rig.turns.bin().display()).as_str()));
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
