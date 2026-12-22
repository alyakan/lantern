//! The step runner: runs a release's steps one after another, each as its own process, with no shell and no Claude turn.
//!
//! The commands come already planned from the recipe (`recipe::plan`): this module never builds or changes one. A step that fails
//! (it exits non-zero, can't start, or takes longer than the recipe allows) stops the run; the steps after it are left as they
//! were and shown as skipped. While a run goes it holds the release lock, and each step is given its token so the release scripts
//! (which also check the lock) know the run is theirs. Stop ends the step that is running, with everything it started.
//!
//! What a step prints is shown on the card as its last lines. It is untrusted text (a script prints what it likes, a commit
//! title can reach it), so each line is stripped of control characters, cut short, and has anything that looks like a secret hidden.

use super::lock::{self, Guard};
use super::recipe::Planned;
use serde::Serialize;
use std::path::PathBuf;
use std::process::Stdio;
use std::time::{Duration, Instant};
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::Command;
use tokio::sync::watch;

const TAIL_LINES: usize = 12;
const LINE_CHARS: usize = 240;
/// How long a step has to end after it is asked to, before it is killed outright.
const GRACE: Duration = Duration::from_secs(3);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum StepState {
    Waiting,
    Running,
    Done,
    Failed,
    /// Never started, because an earlier step failed or the run was stopped.
    Skipped,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum RunState {
    Running,
    Done,
    Failed,
    Stopped,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct StepView {
    pub id: String,
    pub label: String,
    pub state: StepState,
    /// The last lines it printed, safe to show.
    pub tail: Vec<String>,
    /// Seconds it has run (or ran).
    pub secs: u64,
    /// Why it failed, in words.
    pub error: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct RunView {
    pub state: RunState,
    pub steps: Vec<StepView>,
    pub error: Option<String>,
}

/// A check made before a step starts.
pub type Before = std::sync::Arc<dyn Fn() -> Result<(), String> + Send + Sync>;

pub struct Job {
    pub folder: PathBuf,
    pub steps: Vec<Planned>,
    /// The PATH steps run with: the one a login shell has, since the app doesn't have it when opened from Finder.
    pub path_env: String,
    /// Asked before each step starts: an Err (in words) fails the run there. Blocking (it reads git), so it is run off the async threads.
    /// What a step runs is read from the folder when it starts, so the folder is looked at again each time, not once at the start.
    pub before: Option<Before>,
}

/// A run that has not started: every step waiting.
pub fn initial_view(steps: &[Planned]) -> RunView {
    RunView {
        state: RunState::Running,
        steps: steps.iter().map(|s| StepView { id: s.id.clone(), label: s.label.clone(), state: StepState::Waiting, tail: Vec::new(), secs: 0, error: None }).collect(),
        error: None,
    }
}

/// Hides what looks like a secret and strips what a terminal would act on.
pub fn clean_line(raw: &str) -> String {
    let text: String = raw
        .chars()
        .map(|c| if c == '\t' { ' ' } else { c })
        .filter(|c| !c.is_control())
        .collect();
    // Colour codes leave their `[0m` behind once the ESC is gone.
    let text = strip_codes(&text);
    let lower = text.to_ascii_lowercase();
    if lower.contains("private key") || lower.contains("authorization:") || lower.contains("api_key") || lower.contains("secret") && lower.contains('=') {
        return "[hidden: this line looks like a secret]".into();
    }
    // Each run of word characters is looked at on its own, so `key=sk-…` and `token:ghp_…` are found as well as a bare token.
    let mut hidden = String::new();
    let mut word = String::new();
    let flush = |word: &mut String, out: &mut String| {
        out.push_str(if secret_word(word) { "[hidden]" } else { word });
        word.clear();
    };
    for c in text.chars() {
        if c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '.') {
            word.push(c);
        } else {
            flush(&mut word, &mut hidden);
            hidden.push(c);
        }
    }
    flush(&mut word, &mut hidden);
    let line = hidden.trim();
    if line.chars().count() > LINE_CHARS {
        let cut: String = line.chars().take(LINE_CHARS).collect();
        format!("{cut}…")
    } else {
        line.to_string()
    }
}

fn strip_codes(text: &str) -> String {
    // Without its ESC a colour code is `[` digits and `;` and a letter: remove those.
    let bytes: Vec<char> = text.chars().collect();
    let mut out = String::new();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == '[' {
            let mut j = i + 1;
            while j < bytes.len() && (bytes[j].is_ascii_digit() || bytes[j] == ';') {
                j += 1;
            }
            if j > i + 1 && j < bytes.len() && bytes[j].is_ascii_alphabetic() && j - i <= 12 {
                i = j + 1;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    out
}

fn secret_word(word: &str) -> bool {
    let w = word;
    const PREFIXES: [&str; 9] = ["ghp_", "gho_", "ghs_", "ghu_", "ghr_", "github_pat_", "sk-", "xox", "AKIA"];
    if PREFIXES.iter().any(|p| w.starts_with(p)) && w.len() >= 12 {
        return true;
    }
    if w.starts_with("eyJ") && w.len() > 20 {
        return true;
    }
    // A long run of letters and digits that isn't a commit id (all hex) is more likely a key than a word.
    w.len() >= 32 && w.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.')) &&!w.bytes().all(|b| b.is_ascii_hexdigit()) && w.bytes().any(|b| b.is_ascii_digit()) && w.bytes().any(|b| b.is_ascii_alphabetic())
}

fn kill_group(pid: u32, signal: libc::c_int) {
    // A negative pid is the process group: the step and everything it started.
    unsafe {
        libc::kill(-(pid as libc::pid_t), signal);
    }
}

/// The process groups of the steps running now, so the app can end them when it quits (a step is not a child the runtime waits for).
static LIVE: std::sync::Mutex<Vec<u32>> = std::sync::Mutex::new(Vec::new());

/// A running step's process group. If the run is dropped before the step ends (the app is quitting, the task is cancelled), the whole
/// group is killed, not only the shell the step started: `kill_on_drop` reaches the direct child alone, and what it started would
/// carry on holding the release (a test run, an upload) with no lock and no card.
struct StepGroup {
    pid: u32,
}

impl StepGroup {
    fn new(pid: u32) -> StepGroup {
        if pid > 1 {
            LIVE.lock().unwrap().push(pid);
        }
        StepGroup { pid }
    }
    /// The step has ended and its group has been killed already: nothing more to do.
    fn disarm(&mut self) {
        LIVE.lock().unwrap().retain(|p| *p != self.pid);
        self.pid = 0;
    }
}

impl Drop for StepGroup {
    fn drop(&mut self) {
        if self.pid > 1 {
            kill_group(self.pid, libc::SIGKILL);
            LIVE.lock().unwrap().retain(|p| *p != self.pid);
        }
    }
}

/// The groups of the steps running now.
pub fn live_steps() -> Vec<u32> {
    LIVE.lock().unwrap().clone()
}

/// Ends the given step groups: asked to stop, then killed. Called as the app quits.
pub fn end_groups(pids: &[u32]) {
    if pids.is_empty() {
        return;
    }
    for pid in pids {
        kill_group(*pid, libc::SIGTERM);
    }
    std::thread::sleep(Duration::from_millis(800));
    for pid in pids {
        kill_group(*pid, libc::SIGKILL);
    }
}

/// Ends every step that is running (the app is quitting). A detached swap is not one: it is meant to outlive the app.
pub fn end_live_steps() {
    let pids = std::mem::take(&mut *LIVE.lock().unwrap());
    end_groups(&pids);
}

struct Ended {
    code: Option<i32>,
    timed_out: bool,
    stopped: bool,
}

/// Runs the steps of `job` in order. `update` is told after every change (a step started, a line printed, a step ended); `stop`
/// turning true ends the step that is running. The lock is held for the whole run and released at the end, unless the last step
/// is detached, in which case the script that was started owns it.
pub async fn execute(job: Job, guard: Guard, mut stop: watch::Receiver<bool>, update: impl Fn(&RunView) + Send) -> RunView {
    let mut view = initial_view(&job.steps);
    update(&view);
    let last = job.steps.len().saturating_sub(1);
    let mut guard = Some(guard);
    for (i, step) in job.steps.iter().enumerate() {
        if *stop.borrow() {
            view.state = RunState::Stopped;
            break;
        }
        view.steps[i].state = StepState::Running;
        update(&view);
        let started = Instant::now();
        if let Some(check) = job.before.clone() {
            let verdict = tokio::task::spawn_blocking(move || check()).await.unwrap_or_else(|_| Err("the check didn't finish".into()));
            if let Err(why) = verdict {
                view.steps[i].state = StepState::Failed;
                view.steps[i].error = Some(why.clone());
                view.state = RunState::Failed;
                view.error = Some(format!("{} didn't start: {why}", step.label));
                update(&view);
                break;
            }
        }
        if step.detached && i == last {
            // The script is started and left: it quits this app. The lock goes with it, so nothing else starts in between.
            let g = guard.take().expect("the guard is held until the last step");
            let path = lock::path_of(&g);
            let token = g.hand_off();
            match spawn_detached(&job, step, &token) {
                Ok(()) => view.steps[i].state = StepState::Done,
                Err(why) => {
                    lock::release_token(&path, &token);
                    view.steps[i].state = StepState::Failed;
                    view.steps[i].error = Some(why.clone());
                    view.state = RunState::Failed;
                    view.error = Some(format!("{} failed: {why}", step.label));
                }
            }
            view.steps[i].secs = started.elapsed().as_secs();
            update(&view);
            if view.state == RunState::Failed {
                break;
            }
            continue;
        }
        let token = guard.as_ref().map(|g| g.token().to_string()).unwrap_or_default();
        let ended = run_step(&job, step, &token, &mut stop, &mut view, i, &update).await;
        view.steps[i].secs = started.elapsed().as_secs();
        match ended {
            Err(why) => {
                view.steps[i].state = StepState::Failed;
                view.steps[i].error = Some(why.clone());
                view.state = RunState::Failed;
                view.error = Some(format!("{} failed: {why}", step.label));
            }
            Ok(e) if e.stopped => {
                view.steps[i].state = StepState::Failed;
                view.steps[i].error = Some("Stopped.".into());
                view.state = RunState::Stopped;
            }
            Ok(e) if e.timed_out => {
                let why = format!("it took longer than {} minutes, so it was stopped", step.timeout.as_secs().div_ceil(60));
                view.steps[i].state = StepState::Failed;
                view.steps[i].error = Some(why.clone());
                view.state = RunState::Failed;
                view.error = Some(format!("{} failed: {why}", step.label));
            }
            Ok(e) if e.code != Some(0) => {
                let why = match e.code {
                    Some(c) => format!("it ended with an error (exit {c})"),
                    None => "it was cut short by a signal".to_string(),
                };
                view.steps[i].state = StepState::Failed;
                view.steps[i].error = Some(why.clone());
                view.state = RunState::Failed;
                view.error = Some(format!("{} failed: {why}", step.label));
            }
            Ok(_) => view.steps[i].state = StepState::Done,
        }
        update(&view);
        if view.state != RunState::Running {
            break;
        }
    }
    if view.state == RunState::Running {
        view.state = RunState::Done;
    }
    for s in view.steps.iter_mut().filter(|s| s.state == StepState::Waiting) {
        s.state = StepState::Skipped;
    }
    // Releases the lock now, unless it was handed to a detached script.
    drop(guard);
    update(&view);
    view
}

fn command_for(job: &Job, step: &Planned, token: &str) -> Command {
    let mut cmd = Command::new(&step.argv[0]);
    // A git step (the tag push) and any git a script starts run without the repository's own hooks and fsmonitor (see gitsafe).
    let rest: Vec<&str> = step.argv[1..].iter().map(String::as_str).collect();
    cmd.args(super::gitsafe::args_for(&step.argv[0], &rest)).envs(super::gitsafe::ENV).current_dir(&job.folder).env("PATH", &job.path_env).env(lock::ENV_TOKEN, token).stdin(Stdio::null());
    cmd
}

fn spawn_detached(job: &Job, step: &Planned, token: &str) -> Result<(), String> {
    let mut cmd = command_for(job, step, token);
    // Its own session: it outlives this app, which it quits. Its output is in the log the script writes.
    // LANTERN_RELEASE_HANDOFF tells its lock check (scripts/release/lock.sh) the lock is now its own, not this app's.
    cmd.env("LANTERN_RELEASE_HANDOFF", "1").stdout(Stdio::null()).stderr(Stdio::null()).process_group(0).kill_on_drop(false);
    let child = cmd.spawn().map_err(|e| format!("couldn't start it: {e}"))?;
    // Not waited for: it is the app's undertaker.
    std::mem::forget(child);
    Ok(())
}

async fn run_step(job: &Job, step: &Planned, token: &str, stop: &mut watch::Receiver<bool>, view: &mut RunView, index: usize, update: &(impl Fn(&RunView) + Send)) -> Result<Ended, String> {
    let mut cmd = command_for(job, step, token);
    cmd.stdout(Stdio::piped()).stderr(Stdio::piped()).process_group(0).kill_on_drop(true);
    let mut child = cmd.spawn().map_err(|e| format!("couldn't start it: {e}"))?;
    let pid = child.id().unwrap_or(0);
    let mut group = StepGroup::new(pid);
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel::<String>();
    for pipe in [child.stdout.take().map(|o| Box::new(o) as Box<dyn tokio::io::AsyncRead + Send + Unpin>), child.stderr.take().map(|o| Box::new(o) as Box<dyn tokio::io::AsyncRead + Send + Unpin>)].into_iter().flatten() {
        let tx = tx.clone();
        tokio::spawn(async move {
            let mut lines = BufReader::new(pipe).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                if tx.send(line).is_err() {
                    break;
                }
            }
        });
    }
    drop(tx);
    let deadline = tokio::time::sleep(step.timeout);
    tokio::pin!(deadline);
    let (mut timed_out, mut stopped) = (false, false);
    let mut status = None;
    let mut open = true;
    loop {
        tokio::select! {
            line = rx.recv(), if open => match line {
                Some(l) => {
                    let line = clean_line(&l);
                    if !line.is_empty() {
                        let tail = &mut view.steps[index].tail;
                        tail.push(line);
                        if tail.len() > TAIL_LINES {
                            tail.remove(0);
                        }
                        update(view);
                    }
                }
                None => open = false,
            },
            res = child.wait(), if status.is_none() => {
                status = Some(res.map_err(|e| format!("couldn't wait for it: {e}"))?);
                if !open { break; }
            },
            _ = &mut deadline, if status.is_none() && !timed_out && !stopped => {
                timed_out = true;
                kill_group(pid, libc::SIGTERM);
                tokio::time::sleep(GRACE).await;
                kill_group(pid, libc::SIGKILL);
            },
            changed = stop.changed(), if status.is_none() && !timed_out && !stopped => {
                if changed.is_ok() && *stop.borrow() {
                    stopped = true;
                    kill_group(pid, libc::SIGTERM);
                    tokio::time::sleep(GRACE).await;
                    kill_group(pid, libc::SIGKILL);
                }
            },
        }
        // The process is gone and its pipes have run dry: nothing more will come.
        if status.is_some() && !open {
            break;
        }
        // Something it started still holds the pipes after it ended: don't wait for them.
        if status.is_some() && open {
            let drain = tokio::time::timeout(Duration::from_millis(500), rx.recv()).await;
            match drain {
                Ok(Some(l)) => {
                    let line = clean_line(&l);
                    if !line.is_empty() {
                        let tail = &mut view.steps[index].tail;
                        tail.push(line);
                        if tail.len() > TAIL_LINES {
                            tail.remove(0);
                        }
                    }
                }
                _ => break,
            }
        }
    }
    // Anything the step left running goes with it.
    kill_group(pid, libc::SIGKILL);
    group.disarm();
    let code = status.and_then(|s| s.code());
    Ok(Ended { code, timed_out, stopped })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::Path;
    use std::sync::{Arc, Mutex};

    fn script(dir: &Path, name: &str, body: &str) -> String {
        let path = dir.join(name);
        std::fs::write(&path, format!("#!/bin/bash\n{body}\n")).unwrap();
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
        path.to_string_lossy().into_owned()
    }

    fn step(id: &str, argv: Vec<String>) -> Planned {
        Planned { id: id.into(), label: format!("Step {id}"), argv, timeout: Duration::from_secs(30), detached: false }
    }

    struct Rig {
        dir: tempfile::TempDir,
        lock: PathBuf,
    }
    impl Rig {
        fn new() -> Rig {
            let dir = tempfile::tempdir().unwrap();
            let lock = dir.path().join(lock::FILE_NAME);
            Rig { dir, lock }
        }
        fn job(&self, steps: Vec<Planned>) -> Job {
            Job { folder: self.dir.path().to_path_buf(), steps, path_env: "/usr/bin:/bin:/usr/sbin:/sbin".into(), before: None }
        }
        fn guard(&self) -> Guard {
            lock::acquire(&self.lock, "shipping 0.1.191", std::process::id()).unwrap()
        }
    }

    #[test]
    fn a_git_step_is_started_without_the_repositorys_hooks_and_fsmonitor_and_other_steps_are_left_as_they_are() {
        let rig = Rig::new();
        let job = rig.job(vec![]);
        let git = command_for(&job, &step("push", vec!["git".into(), "push".into(), "--no-verify".into(), "origin".into(), "t".into()]), "tok");
        let args: Vec<_> = git.as_std().get_args().map(|a| a.to_string_lossy().into_owned()).collect();
        assert_eq!(args[..4], ["-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null"]);
        assert_eq!(args[4..], ["push", "--no-verify", "origin", "t"]);
        let bash = command_for(&job, &step("s", vec!["bash".into(), "x.sh".into()]), "tok");
        assert_eq!(bash.as_std().get_args().map(|a| a.to_string_lossy().into_owned()).collect::<Vec<_>>(), ["x.sh"]);
        // Whatever a step starts (a script that runs git) gets the same settings in its environment.
        for c in [&git, &bash] {
            let env: Vec<_> = c.as_std().get_envs().map(|(k, v)| (k.to_string_lossy().into_owned(), v.map(|v| v.to_string_lossy().into_owned()))).collect();
            assert!(env.contains(&("GIT_CONFIG_NOSYSTEM".into(), Some("1".into()))) && env.contains(&("GIT_CONFIG_VALUE_1".into(), Some("/dev/null".into()))), "{env:?}");
        }
    }

    async fn go(rig: &Rig, steps: Vec<Planned>) -> (RunView, Vec<RunView>) {
        let (_tx, rx) = watch::channel(false);
        let seen = Arc::new(Mutex::new(Vec::new()));
        let s2 = seen.clone();
        let view = execute(rig.job(steps), rig.guard(), rx, move |v| s2.lock().unwrap().push(v.clone())).await;
        let seen = seen.lock().unwrap().clone();
        (view, seen)
    }

    #[tokio::test]
    async fn steps_run_one_after_another_in_order_and_the_run_is_done_when_the_last_is() {
        let rig = Rig::new();
        let log = rig.dir.path().join("order.log");
        let a = script(rig.dir.path(), "a.sh", &format!("echo a >> {}; echo hello from a", log.display()));
        let b = script(rig.dir.path(), "b.sh", &format!("echo b >> {}", log.display()));
        let (view, seen) = go(&rig, vec![step("a", vec![a]), step("b", vec![b])]).await;
        assert_eq!(view.state, RunState::Done);
        assert_eq!(std::fs::read_to_string(&log).unwrap(), "a\nb\n");
        assert!(view.steps.iter().all(|s| s.state == StepState::Done));
        assert_eq!(view.steps[0].tail, ["hello from a"]);
        // The card is told as it goes: a was running while b still waited.
        assert!(seen.iter().any(|v| v.steps[0].state == StepState::Running && v.steps[1].state == StepState::Waiting));
        assert!(!rig.lock.exists(), "the lock is let go at the end");
    }

    #[tokio::test]
    async fn a_failing_step_stops_the_run_and_the_steps_after_it_never_start() {
        let rig = Rig::new();
        let marker = rig.dir.path().join("later-ran");
        let bad = script(rig.dir.path(), "bad.sh", "echo about to fail; exit 3");
        let later = script(rig.dir.path(), "later.sh", &format!("touch {}", marker.display()));
        let (view, _) = go(&rig, vec![step("ok", vec!["true".into()]), step("bad", vec![bad]), step("later", vec![later])]).await;
        assert_eq!(view.state, RunState::Failed);
        assert_eq!(view.steps[0].state, StepState::Done);
        assert_eq!(view.steps[1].state, StepState::Failed);
        assert_eq!(view.steps[2].state, StepState::Skipped);
        assert!(!marker.exists(), "a step after a failure must never run");
        assert!(view.error.as_deref().unwrap().contains("exit 3"));
        assert_eq!(view.steps[1].tail, ["about to fail"]);
        assert!(!rig.lock.exists());
    }

    #[tokio::test]
    async fn a_program_that_is_not_there_fails_the_step_in_words() {
        let rig = Rig::new();
        let (view, _) = go(&rig, vec![step("x", vec!["/no/such/program".into()])]).await;
        assert_eq!(view.state, RunState::Failed);
        assert!(view.steps[0].error.as_deref().unwrap().contains("couldn't start"));
    }

    #[tokio::test]
    async fn a_step_that_takes_too_long_is_stopped_with_everything_it_started() {
        let rig = Rig::new();
        let pidfile = rig.dir.path().join("child.pid");
        // The step starts a child of its own, then waits for it.
        let slow = script(rig.dir.path(), "slow.sh", &format!("sleep 60 & echo $! > {}; wait", pidfile.display()));
        let mut s = step("slow", vec![slow]);
        s.timeout = Duration::from_millis(2500);
        let started = Instant::now();
        let (view, _) = go(&rig, vec![s]).await;
        assert!(started.elapsed() < Duration::from_secs(20));
        assert_eq!(view.state, RunState::Failed);
        assert!(view.error.as_deref().unwrap().contains("took longer"));
        let pid: i32 = std::fs::read_to_string(&pidfile).unwrap().trim().parse().unwrap();
        std::thread::sleep(Duration::from_millis(300));
        assert_ne!(unsafe { libc::kill(pid, 0) }, 0, "the child the step started must not outlive it");
    }

    #[tokio::test]
    async fn a_run_that_is_dropped_takes_everything_its_step_started_with_it_and_a_step_is_listed_while_it_runs() {
        let rig = Rig::new();
        let pidfile = rig.dir.path().join("child.pid");
        let shellfile = rig.dir.path().join("shell.pid");
        // The step starts a child of its own (the thing an upload or a test run would be), then waits for it.
        let slow = script(rig.dir.path(), "slow.sh", &format!("echo $$ > {}; sleep 60 & echo $! > {}; wait", shellfile.display(), pidfile.display()));
        let (_tx, rx) = watch::channel(false);
        let task = tokio::spawn(execute(rig.job(vec![step("slow", vec![slow])]), rig.guard(), rx, |_| {}));
        for _ in 0..100 {
            if pidfile.exists() && std::fs::read_to_string(&pidfile).is_ok_and(|t| !t.trim().is_empty()) {
                break;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        let child: i32 = std::fs::read_to_string(&pidfile).unwrap().trim().parse().unwrap();
        let shell: u32 = std::fs::read_to_string(&shellfile).unwrap().trim().parse().unwrap();
        assert!(live_steps().contains(&shell), "a running step's group is known, so the app can end it as it quits");
        assert_eq!(unsafe { libc::kill(child, 0) }, 0, "its child is running");
        // The run is dropped (the task is cancelled, as when the runtime is torn down) with the step still going.
        task.abort();
        let _ = task.await;
        for _ in 0..100 {
            if unsafe { libc::kill(child, 0) } != 0 {
                break;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        assert_ne!(unsafe { libc::kill(child, 0) }, 0, "what the step started must not outlive the run");
        assert!(!live_steps().contains(&shell), "and it is no longer listed");
    }

    #[test]
    fn ending_the_groups_listed_kills_what_they_started_and_nothing_else() {
        // A group of our own: a shell that starts a child, in its own process group like a step's.
        let mut cmd = std::process::Command::new("bash");
        cmd.args(["-c", "sleep 60 & echo $!; wait"]).stdout(Stdio::piped());
        std::os::unix::process::CommandExt::process_group(&mut cmd, 0);
        let mut shell = cmd.spawn().unwrap();
        let mut out = String::new();
        std::io::BufRead::read_line(&mut std::io::BufReader::new(shell.stdout.take().unwrap()), &mut out).unwrap();
        let grandchild: i32 = out.trim().parse().unwrap();
        let bystander = std::process::Command::new("sleep").arg("60").spawn().unwrap();
        end_groups(&[shell.id()]);
        let _ = shell.wait();
        std::thread::sleep(Duration::from_millis(200));
        assert_ne!(unsafe { libc::kill(grandchild, 0) }, 0, "the child of the step is gone");
        assert_eq!(unsafe { libc::kill(bystander.id() as i32, 0) }, 0, "a process in no listed group is left alone");
        let mut bystander = bystander;
        let _ = bystander.kill();
        let _ = bystander.wait();
        end_groups(&[]);
    }

    #[tokio::test]
    async fn stop_ends_the_running_step_skips_the_rest_and_lets_the_lock_go() {
        let rig = Rig::new();
        let marker = rig.dir.path().join("later-ran");
        let slow = script(rig.dir.path(), "slow.sh", "echo started; sleep 60");
        let later = script(rig.dir.path(), "later.sh", &format!("touch {}", marker.display()));
        let (tx, rx) = watch::channel(false);
        let guard = rig.guard();
        let job = rig.job(vec![step("slow", vec![slow]), step("later", vec![later])]);
        let seen = Arc::new(Mutex::new(Vec::<RunView>::new()));
        let s2 = seen.clone();
        let task = tokio::spawn(execute(job, guard, rx, move |v| s2.lock().unwrap().push(v.clone())));
        // Waits until the step has printed, so it is really running.
        for _ in 0..100 {
            if seen.lock().unwrap().iter().any(|v| !v.steps[0].tail.is_empty()) {
                break;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        tx.send(true).unwrap();
        let view = tokio::time::timeout(Duration::from_secs(20), task).await.expect("stop ends the run").unwrap();
        assert_eq!(view.state, RunState::Stopped);
        assert_eq!(view.steps[1].state, StepState::Skipped);
        assert!(!marker.exists());
        assert!(!rig.lock.exists());
    }

    #[tokio::test]
    async fn while_a_run_goes_no_other_release_can_take_the_lock_and_each_step_is_given_its_token() {
        let rig = Rig::new();
        let envfile = rig.dir.path().join("env.txt");
        let check = script(rig.dir.path(), "check.sh", &format!("echo \"$LANTERN_RELEASE_LOCK\" > {}; sleep 1", envfile.display()));
        let (_tx, rx) = watch::channel(false);
        let guard = rig.guard();
        let token = guard.token().to_string();
        let task = tokio::spawn(execute(rig.job(vec![step("check", vec![check])]), guard, rx, |_| {}));
        for _ in 0..100 {
            if envfile.exists() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        assert!(lock::acquire(&rig.lock, "another release", std::process::id()).is_err(), "a second release is refused mid-run");
        task.await.unwrap();
        assert_eq!(std::fs::read_to_string(&envfile).unwrap().trim(), token);
        assert!(lock::acquire(&rig.lock, "another release", std::process::id()).is_ok(), "and may go once the run has ended");
    }

    #[tokio::test]
    async fn a_last_step_that_is_detached_is_started_and_left_and_it_holds_the_lock_now() {
        let rig = Rig::new();
        let envfile = rig.dir.path().join("swap-env.txt");
        let swap = script(rig.dir.path(), "swap.sh", &format!("sleep 0.3; echo \"$LANTERN_RELEASE_LOCK\" > {}", envfile.display()));
        let mut s = step("swap", vec![swap]);
        s.detached = true;
        let (view, _) = go(&rig, vec![s]).await;
        assert_eq!(view.state, RunState::Done);
        // The lock stays: the script owns it and the run no longer does.
        let held = lock::read(&rig.lock).expect("the lock is handed to the script, not dropped");
        for _ in 0..100 {
            if envfile.exists() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        assert_eq!(std::fs::read_to_string(&envfile).unwrap().trim(), held.token);
        assert!(lock::acquire(&rig.lock, "another", std::process::id()).is_err());
    }

    #[tokio::test]
    async fn a_check_before_each_step_stops_the_run_where_the_folder_changed_and_the_step_never_starts() {
        let rig = Rig::new();
        let marker = rig.dir.path().join("second-ran");
        let second = script(rig.dir.path(), "second.sh", &format!("touch {}", marker.display()));
        let asked = Arc::new(Mutex::new(0u32));
        let a2 = asked.clone();
        // The first look is fine; by the second the scripts have been changed.
        let before: Before = Arc::new(move || {
            let mut n = a2.lock().unwrap();
            *n += 1;
            if *n >= 2 { Err("The release scripts here (scripts/release) have changes that aren't committed: draft.mjs.".into()) } else { Ok(()) }
        });
        let mut job = rig.job(vec![step("first", vec!["true".into()]), step("second", vec![second])]);
        job.before = Some(before);
        let (_tx, rx) = watch::channel(false);
        let view = execute(job, rig.guard(), rx, |_| {}).await;
        assert_eq!(view.state, RunState::Failed);
        assert_eq!(view.steps[0].state, StepState::Done);
        assert_eq!(view.steps[1].state, StepState::Failed);
        assert!(view.error.as_deref().unwrap().contains("didn't start") && view.error.as_deref().unwrap().contains("aren't committed"));
        assert!(!marker.exists(), "the changed script must not run");
        assert_eq!(*asked.lock().unwrap(), 2);
        assert!(!rig.lock.exists());
    }

    #[test]
    fn what_a_step_prints_is_shown_without_control_characters_and_without_secrets() {
        assert_eq!(clean_line("\u{1b}[31mred\u{1b}[0m text\r"), "red text");
        assert_eq!(clean_line("a\u{7}b\u{0}c"), "abc");
        let long = clean_line(&"x ".repeat(400));
        assert!(long.chars().count() <= LINE_CHARS + 1);
        for secret in ["token ghp_abcdefghijklmnopqrstuvwxyz0123456789 here", "key=sk-abcdefghijklmnopqrstuvwxyz1234", "Authorization: Bearer abc.def", "-----BEGIN PRIVATE KEY-----", "using eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.abc", "id MFYGSZ3NMFZXG2LTNBSXELTBNZTWC5BAMJ2XIIDUNBUW42LO"] {
            let shown = clean_line(secret);
            assert!(shown.contains("[hidden"), "{secret:?} -> {shown:?}");
            assert!(!shown.contains("abcdefghijklmnopqrstuvwxyz0123456789") && !shown.contains("MFYGSZ3N") && !shown.contains("eyJhbGci"), "{shown}");
        }
        // A commit id is not a secret.
        let sha = "a".repeat(20) + &"b".repeat(20);
        assert!(clean_line(&format!("at {sha}")).contains(&sha));
    }
}
