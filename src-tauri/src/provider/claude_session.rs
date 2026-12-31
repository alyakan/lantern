//! A running `claude` process: stream-json lines in and out, and the control requests on the same pipes.

use crate::args::{add_settings, enabled_plugins, launch_args, ADVISOR_REVIEW_ENV};
use crate::endpoints::gateway_env;
use crate::session::{EditHook, SessionConfig};
use crate::stream_parser::StreamParser;
use crate::ui_event::{Sink, UiEvent};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::io::{AsyncBufRead, AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{ChildStdin, Command};
use tokio::sync::{watch, Mutex as AsyncMutex};

pub(super) const STDERR_TAIL_BYTES: usize = 4000;

/// One running `claude` process.
pub struct ClaudeSession {
    /// Shared with the reader task, which answers the control requests it refuses. None once closed.
    stdin: Arc<AsyncMutex<Option<ChildStdin>>>,
    pid: u32,
    stopping: Arc<AtomicBool>,
    exited: watch::Receiver<bool>,
    session_id: Arc<Mutex<Option<String>>>,
    /// Numbers each control request so its control_response can be told apart.
    requests: u64,
    /// Requests whose reply someone waits for (see `request`), by request id.
    replies: Replies,
    /// The file its system prompt is in (see `command_with`), removed when the session is dropped.
    prompt: Option<PromptFile>,
}

/// A file only this user can read, in their own temporary folder, removed when it is dropped: where a claude's system prompt is.
/// One left behind by a Lantern that was killed (or crashed) is removed at the next launch (see `sweep_prompt_files`).
pub(crate) struct PromptFile(std::path::PathBuf);

/// How a prompt file's name starts: `lantern-prompt-<pid of the Lantern that made it>-…`.
const PROMPT_FILE_PREFIX: &str = "lantern-prompt-";

/// Where prompt files go when the user has no temporary folder of their own: a folder in Lantern's app data, set at launch.
static PRIVATE_PROMPT_DIR: std::sync::OnceLock<std::path::PathBuf> = std::sync::OnceLock::new();

/// Sets the folder prompt files go in when TMPDIR isn't set (never the shared /tmp): `dir`, made if need be, and readable by
/// this user alone.
pub fn use_private_prompt_dir(dir: std::path::PathBuf) {
    use std::os::unix::fs::PermissionsExt;
    if std::fs::create_dir_all(&dir).is_ok() {
        let _ = std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700));
    }
    let _ = PRIVATE_PROMPT_DIR.set(dir);
}

/// Where in the user's home Lantern's app data is (`$HOME/` then this): the private folder's place when none was set yet.
const APP_DATA_PROMPTS: &str = "Library/Application Support/io.github.alyakan.lantern/prompts";

/// The folder for prompt files: the user's own temporary folder (TMPDIR, which macOS gives each user), else `private`, else the
/// prompts folder in Lantern's app data under `home`. Never the shared /tmp, where `std::env::temp_dir` goes without TMPDIR.
fn prompt_dir_of(tmpdir: Option<std::ffi::OsString>, private: Option<&std::path::Path>, home: Option<&std::path::Path>) -> Option<std::path::PathBuf> {
    tmpdir
        .filter(|t| !t.is_empty())
        .map(std::path::PathBuf::from)
        .or_else(|| private.map(std::path::Path::to_path_buf))
        .or_else(|| home.filter(|h| !h.as_os_str().is_empty()).map(|h| h.join(APP_DATA_PROMPTS)))
}

/// The folders a prompt file may be in now.
pub fn prompt_dirs() -> Vec<std::path::PathBuf> {
    let mut dirs: Vec<std::path::PathBuf> = std::env::var_os("TMPDIR").filter(|t| !t.is_empty()).map(std::path::PathBuf::from).into_iter().collect();
    dirs.extend(PRIVATE_PROMPT_DIR.get().cloned());
    dirs
}

/// Removes the prompt files in `dirs` that a Lantern no longer running left behind (killed, crashed or force-quit, so its
/// files were never dropped): this user's own files only, named as Lantern names them, whose Lantern's pid is gone. Another
/// Lantern running now (a dev build beside the app) keeps its own. How many went.
pub fn sweep_prompt_files(dirs: &[std::path::PathBuf]) -> usize {
    use std::os::unix::fs::MetadataExt;
    let me = unsafe { libc::getuid() };
    let mut removed = 0;
    for dir in dirs {
        let Ok(entries) = std::fs::read_dir(dir) else { continue };
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            let Some(pid) = name.strip_prefix(PROMPT_FILE_PREFIX).and_then(|rest| rest.split('-').next()).and_then(|p| p.parse::<i32>().ok()) else { continue };
            // A plain file of this user's (a link is never followed), and its Lantern isn't running.
            let Ok(meta) = std::fs::symlink_metadata(entry.path()) else { continue };
            if !meta.file_type().is_file() || meta.uid() != me || process_alive(pid) {
                continue;
            }
            if std::fs::remove_file(entry.path()).is_ok() {
                removed += 1;
            }
        }
    }
    removed
}

/// Whether process `pid` is running (this user's or another's).
fn process_alive(pid: i32) -> bool {
    if pid <= 0 {
        return false;
    }
    unsafe { libc::kill(pid, 0) == 0 || std::io::Error::last_os_error().raw_os_error() == Some(libc::EPERM) }
}

impl PromptFile {
    fn new() -> Result<PromptFile, String> {
        use std::os::unix::fs::OpenOptionsExt;
        static SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
        let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or_default();
        let n = SEQ.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        let home = std::env::var_os("HOME").map(std::path::PathBuf::from);
        let dir = prompt_dir_of(std::env::var_os("TMPDIR"), PRIVATE_PROMPT_DIR.get().map(|d| d.as_path()), home.as_deref()).ok_or("There is no private folder for the chat's system prompt (neither TMPDIR nor HOME is set).")?;
        if !dir.is_dir() {
            // The private folder, not made yet: made now, for this user alone.
            use_private_prompt_dir(dir.clone());
        }
        let path = dir.join(format!("{PROMPT_FILE_PREFIX}{}-{nanos}-{n}.md", std::process::id()));
        // Made new, never an existing file (or a link someone left there), and readable by this user alone.
        std::fs::OpenOptions::new().write(true).create_new(true).mode(0o600).open(&path).map_err(|e| format!("Couldn't make a file for the chat's system prompt: {e}"))?;
        Ok(PromptFile(path))
    }

    /// `args` (a claude command line) with its `--append-system-prompt` text in a new prompt file instead, which is returned:
    /// keep it for as long as that claude runs (see `ClaudeSession::keep_prompt`).
    pub(crate) fn holding(args: &mut [String]) -> Result<PromptFile, String> {
        let file = PromptFile::new()?;
        prompt_in_file(args, &file.0)?;
        Ok(file)
    }
}

impl Drop for PromptFile {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

type Replies = Arc<Mutex<std::collections::HashMap<String, tokio::sync::oneshot::Sender<Result<serde_json::Value, String>>>>>;

/// A control_response for a request someone waits for: its reply (or error) goes to them, and true.
fn deliver(replies: &Replies, line: &str) -> bool {
    if !line.contains("\"control_response\"") {
        return false;
    }
    let Ok(v) = serde_json::from_str::<serde_json::Value>(line) else { return false };
    let r = &v["response"];
    let Some(tx) = r["request_id"].as_str().and_then(|id| replies.lock().unwrap().remove(id)) else { return false };
    let reply = if r["subtype"] == "error" { Err(r["error"].as_str().unwrap_or("Claude couldn't do that.").to_string()) } else { Ok(r["response"].clone()) };
    let _ = tx.send(reply);
    true
}

/// The claude command for `cfg`: program, arguments, environment and folder, before it is started (its prompt still on
/// the command line, which only the tests look at: a session starts with `command_with` and a file).
#[cfg(test)]
fn command(cfg: &SessionConfig) -> Command {
    command_with(cfg, None).expect("no file to write")
}

/// `command`, with the system prompt Lantern adds (its own words, the project's notes and a handoff of up to 80,000
/// characters) in `prompt_file` and not on the command line, where any process of the user's (`ps`) could read it.
fn command_with(cfg: &SessionConfig, prompt_file: Option<&std::path::Path>) -> Result<Command, String> {
    let mut cmd = Command::new(&cfg.binary);
    // A read-only thread, and a chat whose preset turns plugins off, start with none of the user's plugins: which those are is
    // read from their settings (see launch_args). Any other thread starts as a chat in its folder would.
    let worker = cfg.helper.role.reads_only();
    let plugins = if worker || cfg.plugins_off { std::env::var_os("HOME").map(|home| enabled_plugins(std::path::Path::new(&home), &cfg.folder)).unwrap_or_default() } else { vec![] };
    let mut args = launch_args(cfg.mode, cfg.auto_approve, cfg.resume.as_deref(), cfg.model.as_deref(), cfg.effort.as_deref(), cfg.advisor.as_deref(), &cfg.launch_helper(), &plugins);
    if !worker && cfg.plugins_off {
        crate::args::without_plugins(&mut args, &plugins);
    }
    // A lean endpoint's chat: the few tools it needs, and no plugin that isn't there to stop something.
    if cfg.endpoint.as_ref().is_some_and(|e| e.lean) {
        let home = std::env::var_os("HOME").map(std::path::PathBuf::from).unwrap_or_default();
        crate::args::lean_launch(&mut args, &crate::args::lean_plugins(&home, enabled_plugins(&home, &cfg.folder)));
    }
    // A gateway chat: where to go and on what model in `--settings` (which outranks the user's settings files; the token can't
    // go there, a command line is readable by any process), and the token and what to take out in the environment.
    // Subagents off: claude starts without the tools that start them.
    if cfg.subagent_model.as_deref() == Some(crate::session::SUBAGENTS_OFF) {
        crate::args::without_subagents(&mut args);
    }
    let gateway = cfg.endpoint.as_ref().zip(cfg.model.as_deref()).map(|(g, model)| gateway_env(g, model));
    if let Some(g) = &gateway {
        add_settings(&mut args, g.settings.clone());
    }
    // A gateway chat's Auto is either bypassed (only when the endpoint explicitly opted into `bypass_permissions`, the chat
    // is on Auto, and it is not read-only) or judged on the endpoint's model (see gateway_auto.rs): Claude Code's own auto
    // mode would deny nearly everything on a non-Claude model, so every other gateway launch swaps `auto` for Ask's permissions.
    if crate::provider::gateway::bypasses_permissions(cfg) {
        crate::args::set_bypass_permissions(&mut args);
    } else if cfg.endpoint.is_some() {
        unset_auto(&mut args);
    }
    // Heavy jobs take turns (turns/): a hook before them here, the stand-ins on its PATH below. A read-only thread has no shell.
    let turns = crate::turns::installed().filter(|_| !worker);
    if let Some(t) = turns {
        t.add_hook(&mut args);
    }
    if let Some(path) = prompt_file {
        prompt_in_file(&mut args, path)?;
    }
    cmd.args(args).current_dir(&cfg.folder);
    // Lantern takes care of this chat itself: what it adds to the user's own settings for other chats stays out of it.
    cmd.env(crate::turns::OWN_ENV, "1");
    if let Some(g) = &gateway {
        for k in g.remove {
            cmd.env_remove(k);
        }
        for (k, v) in &g.set {
            cmd.env(k, v);
        }
    }
    // A chat whose advisor checks its risky changes doesn't also have the security-guidance plugin review every stop and
    // commit on another model.
    if cfg.advisor.is_some() && !worker {
        for (k, v) in ADVISOR_REVIEW_ENV {
            cmd.env(k, v);
        }
    }
    match cfg.subagent_model.as_deref() {
        // No subagents, so no model for them, whatever Lantern itself was started with.
        Some(crate::session::SUBAGENTS_OFF) => {
            cmd.env_remove("CLAUDE_CODE_SUBAGENT_MODEL");
        }
        Some(m) => {
            cmd.env("CLAUDE_CODE_SUBAGENT_MODEL", m);
        }
        None => {}
    }
    // `claude -p` leaves its Artifact tool off unless asked; a chat in Lantern gets it, as the same chat in a terminal does.
    if cfg.helper.publish_artifacts {
        cmd.env(PUBLISH_ARTIFACTS_ENV, "1");
    }
    if let Some(p) = &cfg.path_env {
        cmd.env("PATH", p);
    }
    if let Some(t) = turns {
        t.on_path(&mut cmd, cfg.path_env.as_deref());
        t.for_claude(&mut cmd);
    }
    // A chat on another Claude account runs on that account's folder, which is where its login is.
    // Its login is what runs: a key or token in Lantern's own environment would otherwise outrank it and bill another account.
    // Never on an endpoint's chat: removing the token there would send the account's own login to the endpoint's URL.
    if let (Some(dir), None) = (&cfg.config_dir, &cfg.endpoint) {
        cmd.env("CLAUDE_CONFIG_DIR", dir);
        for k in ACCOUNT_REMOVED_ENV {
            cmd.env_remove(k);
        }
    }
    Ok(cmd)
}

/// `--append-system-prompt <text>` in `args` swapped for `--append-system-prompt-file <path>`, with the text written to `path`.
fn prompt_in_file(args: &mut [String], path: &std::path::Path) -> Result<(), String> {
    let Some(i) = args.iter().position(|a| a == "--append-system-prompt") else { return Ok(()) };
    let Some(text) = args.get(i + 1) else { return Ok(()) };
    std::fs::write(path, text).map_err(|e| format!("Couldn't write the chat's system prompt for Claude: {e}"))?;
    args[i] = "--append-system-prompt-file".into();
    args[i + 1] = path.display().to_string();
    Ok(())
}

/// Claude Code's own auto mode in `args` swapped for Ask's permissions (`Mode::Ask`'s), when it is there.
fn unset_auto(args: &mut [String]) {
    if let Some(i) = args.iter().position(|a| a == "--permission-mode") {
        if args.get(i + 1).is_some_and(|m| m == "auto") {
            args[i + 1] = crate::args::Mode::Ask.cli_name().into();
        }
    }
}

/// What would make Claude Code run as someone other than the account a chat was given.
const ACCOUNT_REMOVED_ENV: &[&str] = &["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN"];

/// What turns on Claude Code's Artifact tool in a `-p` session.
const PUBLISH_ARTIFACTS_ENV: &str = "CLAUDE_CODE_ARTIFACT";

impl ClaudeSession {
    pub fn spawn(cfg: &SessionConfig, sink: Sink, on_edit: EditHook) -> Result<ClaudeSession, String> {
        // Lantern's system prompt goes in a file of the user's own (readable by them alone, in their private temporary folder),
        // kept for as long as this claude runs.
        let prompt = PromptFile::new()?;
        let mut cmd = command_with(cfg, Some(&prompt.0))?;
        // On the user's API key when they chose it for Claude Code. A gateway chat has the endpoint's own token and never this
        // key (it is Anthropic's). If the key is wanted and can't be had the chat doesn't start: never on the sign-in instead.
        // An account chat runs on that account's own login, never on the default's key.
        if cfg.endpoint.is_none() && cfg.config_dir.is_none() {
            crate::provider_keys::apply_claude_tokio_in(&mut cmd, &cfg.folder)?;
        }
        let mut session = Self::start(cmd, &cfg.binary, &cfg.folder, cfg.resume.clone(), crate::widgets::can(cfg), sink, on_edit)?;
        session.prompt = Some(prompt);
        Ok(session)
    }

    /// Keeps `file`, the prompt file its command line names, for as long as this session runs.
    pub(crate) fn keep_prompt(&mut self, file: PromptFile) {
        self.prompt = Some(file);
    }

    /// Runs `cmd` (a claude command line, already built) as a session: `folder` is where it works and `resume` the session
    /// id it starts from. A chat is started through `spawn`; the side chat (aside.rs) brings its own command line.
    /// `draws`: whether its replies may hold widgets. A change of Workflow starts claude again, so it holds as long as this runs.
    pub fn start(mut cmd: Command, binary: &std::path::Path, folder: &std::path::Path, resume: Option<String>, draws: bool, sink: Sink, on_edit: EditHook) -> Result<ClaudeSession, String> {
        // Its own session, so its own group (the pid is the group id): stopping claude signals the group, and the
        // background tasks it started go with it. A session rather than just a group, so no terminal Lantern was started
        // from is shared: a child that touches it from a background group is stopped there, where here it just fails.
        unsafe {
            cmd.pre_exec(|| {
                libc::setsid();
                Ok(())
            });
        }
        let mut child = cmd
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true)
            .spawn()
            .map_err(|e| format!("Failed to start {}: {e}", binary.display()))?;
        let pid = child.id().ok_or("claude exited before it started")?;
        let stdin = Arc::new(AsyncMutex::new(child.stdin.take()));
        let stdout = child.stdout.take().ok_or("claude has no stdout pipe")?;
        let stderr = child.stderr.take().ok_or("claude has no stderr pipe")?;

        let session_id = Arc::new(Mutex::new(resume));
        let replies: Replies = Arc::default();
        let stopping = Arc::new(AtomicBool::new(false));
        let tail = Arc::new(Mutex::new(String::new()));
        let (exit_tx, exited) = watch::channel(false);

        let stderr_task = {
            let tail = tail.clone();
            tokio::spawn(async move {
                let mut reader = BufReader::new(stderr);
                let mut buf = Vec::new();
                while let Some(line) = next_line(&mut reader, &mut buf).await {
                    push_tail(&mut tail.lock().unwrap(), &line);
                }
            })
        };

        {
            let (sid, stopping, tail, replies, stdin) = (session_id.clone(), stopping.clone(), tail.clone(), replies.clone(), stdin.clone());
            let folder = folder.to_path_buf();
            tokio::spawn(async move {
                let mut parser = StreamParser::default();
                parser.draws_widgets(draws);
                let mut reader = BufReader::new(stdout);
                let mut buf = Vec::new();
                // Work running off the stream (workflow agents, background subagents), followed from its transcripts
                // until claude says it ended or this process does.
                let watches = crate::offstream::Watches::default();
                let gone = Arc::new(AtomicBool::new(false));
                while let Some(line) = next_line(&mut reader, &mut buf).await {
                    if deliver(&replies, &line) {
                        continue;
                    }
                    if let Some(reply) = refusal(&line) {
                        // Written apart: waiting for stdin here could hold up the stdout claude is waiting to empty.
                        let stdin = stdin.clone();
                        tokio::spawn(async move { write_line(&stdin, &reply).await });
                    }
                    for ev in parser.parse_line(&line) {
                        match &ev {
                            UiEvent::SessionStarted { session_id, .. } => {
                                *sid.lock().unwrap() = Some(session_id.clone());
                            }
                            UiEvent::EditApplied { path, original, .. } => on_edit(path, original.clone()),
                            UiEvent::Offstream { tool_use_id, dir } => {
                                let session = sid.lock().unwrap().clone();
                                if let Some(source) = offstream_source(tool_use_id, dir.as_deref(), &folder, session.as_deref()) {
                                    watches.start(source, sink.clone(), gone.clone());
                                }
                                continue;
                            }
                            UiEvent::TaskEnded { tool_use_id, .. } => watches.ended(tool_use_id),
                            _ => {}
                        }
                        sink(ev);
                    }
                }
                // Words held back for a whole message that will not come now.
                for ev in parser.flush() {
                    sink(ev);
                }
                gone.store(true, Ordering::SeqCst);
                let status = child.wait().await.ok();
                // Gone: no reply is coming, so whoever waits for one hears now rather than at their timeout. The pid
                // is reaped, so the session counts as stopped before anything else waits on it.
                for (_, tx) in replies.lock().unwrap().drain() {
                    let _ = tx.send(Err("Claude stopped before it answered.".into()));
                }
                let _ = exit_tx.send(true);
                let _ = tokio::time::timeout(Duration::from_secs(1), stderr_task).await;
                if !stopping.load(Ordering::SeqCst) {
                    let stderr_tail = tail.lock().unwrap().clone();
                    sink(UiEvent::SessionEnded { code: status.and_then(|s| s.code()), stderr_tail });
                }
            });
        }

        Ok(ClaudeSession { stdin, pid, stopping, exited, session_id, requests: 0, replies, prompt: None })
    }

    pub fn session_id(&self) -> Option<String> {
        self.session_id.lock().unwrap().clone()
    }

    /// The process id of this claude.
    pub fn pid(&self) -> u32 {
        self.pid
    }

    pub fn is_running(&self) -> bool {
        !*self.exited.borrow()
    }

    pub async fn send(&mut self, text: &str) -> Result<(), String> {
        self.send_with(text, Vec::new()).await
    }

    /// Writes a user message: the `images` (Claude's image blocks, which read best before the words) and then `text`, when
    /// there are any words.
    pub async fn send_with(&mut self, text: &str, images: Vec<serde_json::Value>) -> Result<(), String> {
        self.send_as(text, images, None).await
    }

    /// `send_with`, under a message id of the caller's choosing.
    pub async fn send_as(&mut self, text: &str, images: Vec<serde_json::Value>, id: Option<&str>) -> Result<(), String> {
        let mut content = images;
        if !text.is_empty() || content.is_empty() {
            content.push(serde_json::json!({"type": "text", "text": text}));
        }
        let mut msg = serde_json::json!({"type": "user", "message": {"role": "user", "content": content}});
        if let Some(id) = id {
            msg["uuid"] = id.into();
        }
        let mut guard = self.stdin.lock().await;
        let stdin = guard.as_mut().ok_or("The Claude session is not running")?;
        stdin.write_all(format!("{msg}\n").as_bytes()).await.map_err(|e| format!("Could not send to claude: {e}"))?;
        stdin.flush().await.map_err(|e| format!("Could not send to claude: {e}"))
    }

    /// Ends the current turn with stream-json's in-band interrupt (the one the Agent SDK uses): claude answers
    /// with a control_response, ends the turn with an interrupted result, and keeps running — no restart.
    /// Falls back to SIGINT if the request can't be written. Never SIGTERM: that leaves the turn unfinished.
    pub async fn interrupt(&mut self) {
        if self.is_running() && !self.control(serde_json::json!({"subtype": "interrupt"})).await {
            // Claude alone, not its group: the background tasks keep running, as they do after an in-band interrupt.
            unsafe { libc::kill(self.pid as libc::pid_t, libc::SIGINT) };
        }
    }

    /// Switches the model from the next turn on, in-band (claude re-announces it in a fresh init message).
    /// None goes back to Claude Code's default.
    pub async fn set_model(&mut self, model: Option<&str>) -> Result<(), String> {
        let request = match model {
            Some(m) => serde_json::json!({"subtype": "set_model", "model": m}),
            None => serde_json::json!({"subtype": "set_model"}),
        };
        if self.control(request).await { Ok(()) } else { Err("Claude isn't running.".into()) }
    }

    /// Stops one background task (a run_in_background command, a background agent) by its task id.
    pub async fn stop_task(&mut self, task_id: &str) -> Result<(), String> {
        if self.control(serde_json::json!({"subtype": "stop_task", "task_id": task_id})).await { Ok(()) } else { Err("Claude isn't running.".into()) }
    }

    /// Asks claude what it offers, as the Agent SDK does first thing; the reply lists the slash commands. It also
    /// says the app stops background tasks one by one, so Stop only ends the turn and leaves them running.
    pub async fn initialize(&mut self) {
        self.control(serde_json::json!({"subtype": "initialize", "perTaskStopAffordance": true})).await;
    }

    /// Sends a control request whose reply the caller wants (MCP status, reloading skills…). Returns at once with
    /// where the reply will arrive, so the session isn't held while claude answers; Err in it is claude's error.
    pub async fn request(&mut self, request: serde_json::Value) -> Result<tokio::sync::oneshot::Receiver<Result<serde_json::Value, String>>, String> {
        let (tx, rx) = tokio::sync::oneshot::channel();
        self.replies.lock().unwrap().insert(format!("lantern-{}", self.requests + 1), tx);
        if self.control(request).await {
            Ok(rx)
        } else {
            self.replies.lock().unwrap().remove(&format!("lantern-{}", self.requests));
            Err("Claude isn't running.".into())
        }
    }

    /// Writes a stream-json control_request; the parser turns the replies worth showing into events.
    async fn control(&mut self, request: serde_json::Value) -> bool {
        self.requests += 1;
        let msg = serde_json::json!({"type": "control_request", "request_id": format!("lantern-{}", self.requests), "request": request});
        write_line(&self.stdin, &msg.to_string()).await
    }

    /// Shuts the process down on purpose; no SessionEnded event follows. Its group gets the signals, so background
    /// tasks it started stop with it.
    pub async fn stop(mut self) {
        self.stopping.store(true, Ordering::SeqCst);
        // Closing stdin is the polite part. A write stuck on a claude that isn't reading holds the lock, and must not
        // keep the signals below from going out.
        if let Ok(mut stdin) = tokio::time::timeout(Duration::from_secs(1), self.stdin.lock()).await {
            drop(stdin.take());
        }
        if self.is_running() {
            signal_group(self.pid, libc::SIGTERM);
        }
        let timed_out = tokio::time::timeout(Duration::from_secs(5), self.exited.wait_for(|done| *done)).await.is_err();
        if timed_out && self.is_running() {
            signal_group(self.pid, libc::SIGKILL);
            let _ = tokio::time::timeout(Duration::from_secs(1), self.exited.wait_for(|done| *done)).await;
        }
    }
}

/// Signals claude's process group (its pid is the group id, see `process_group` in spawn).
pub(super) fn signal_group(pid: u32, sig: libc::c_int) {
    unsafe { libc::kill(-(pid as libc::pid_t), sig) };
}

/// Writes one line to claude's stdin. False if it's closed or the write fails.
pub(super) async fn write_line(stdin: &AsyncMutex<Option<ChildStdin>>, line: &str) -> bool {
    let mut guard = stdin.lock().await;
    match guard.as_mut() {
        Some(s) => s.write_all(format!("{line}\n").as_bytes()).await.is_ok() && s.flush().await.is_ok(),
        None => false,
    }
}

/// How many reads in a row may fail before a pipe counts as closed.
const READ_ERRORS: u32 = 100;

/// The next line of a pipe, or None once it's closed. Bytes that aren't UTF-8 are replaced rather than ending the
/// read: a pipe that stops being drained blocks claude, and the chat would sit "running" forever. A read that fails is
/// tried again, but a pipe that only ever fails is as good as closed, or this would never end.
pub(super) async fn next_line<R: AsyncBufRead + Unpin>(reader: &mut R, buf: &mut Vec<u8>) -> Option<String> {
    let mut failed = 0;
    loop {
        buf.clear();
        match reader.read_until(b'\n', buf).await {
            Ok(0) => return None,
            Ok(_) => return Some(String::from_utf8_lossy(buf).trim_end_matches(['\n', '\r']).to_string()),
            Err(_) if failed >= READ_ERRORS => return None,
            Err(_) => {
                failed += 1;
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        }
    }
}

/// The error reply to an inbound control_request Lantern doesn't handle: claude waits for a reply to each one, so
/// silence would hang it. Permissions don't come this way (the helper answers them), so `can_use_tool` is left alone.
fn refusal(line: &str) -> Option<String> {
    if !line.contains("\"control_request\"") {
        return None;
    }
    let v: serde_json::Value = serde_json::from_str(line).ok()?;
    let subtype = v["request"]["subtype"].as_str()?;
    if v["type"] != "control_request" || subtype == "can_use_tool" {
        return None;
    }
    Some(serde_json::json!({"type": "control_response", "response": {"subtype": "error", "request_id": v["request_id"], "error": format!("Lantern doesn't handle {subtype} requests.")}}).to_string())
}

/// Where off-stream work's transcripts are: a workflow's folder as claude gave it, or the session's subagents folder
/// (`<projects>/<folder>/<session>/subagents`) for a background subagent.
fn offstream_source(tool_use_id: &str, dir: Option<&str>, folder: &std::path::Path, session: Option<&str>) -> Option<crate::offstream::Source> {
    if let Some(d) = dir {
        return Some(crate::offstream::Source::Workflow { tool_use_id: tool_use_id.into(), dir: d.into() });
    }
    let projects = crate::skills::config_dir()?.join("projects");
    let transcript = crate::history::transcript_path(&projects, folder, session?).ok()?;
    Some(crate::offstream::Source::Agent { tool_use_id: tool_use_id.into(), subagents: transcript.with_extension("").join("subagents") })
}

pub(super) fn push_tail(tail: &mut String, line: &str) {
    tail.push_str(line);
    tail.push('\n');
    if tail.len() > STDERR_TAIL_BYTES {
        let mut cut = tail.len() - STDERR_TAIL_BYTES;
        while !tail.is_char_boundary(cut) {
            cut += 1;
        }
        tail.drain(..cut);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::args::{HelperConfig, Mode};
    use crate::provider::ProviderId;
    use crate::session::Session;
    use std::os::unix::fs::PermissionsExt;
    use std::path::PathBuf;
    use tokio::sync::mpsc;

    const FIXTURE: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../fixtures/stream/write_create_and_error.jsonl");

    fn script(dir: &std::path::Path, body: &str) -> PathBuf {
        let p = dir.join("fake-claude");
        std::fs::write(&p, format!("#!/bin/sh\n{body}\n")).unwrap();
        std::fs::set_permissions(&p, std::fs::Permissions::from_mode(0o755)).unwrap();
        p
    }

    fn config(claude: PathBuf, folder: &std::path::Path, resume: Option<&str>) -> SessionConfig {
        SessionConfig {
            provider: ProviderId::Claude,
            binary: claude,
            folder: folder.to_path_buf(),
            mode: Mode::Ask,
            auto_approve: false,
            resume: resume.map(String::from),
            model: None,
            effort: None,
            advisor: None,
            subagent_model: None,
            plugins_off: false,
            helper: HelperConfig { exe: "/usr/bin/true".into(), socket: "/tmp/none.sock".into(), role: Default::default(), endpoints: vec![], providers: vec![], project_notes: None, publish_artifacts: false, coordinator: false, review_threads: false, answer_approvals: false, lean: false, simulator_mark: None },
            path_env: None,
            endpoint: None,
            config_dir: None,
        }
    }

    fn channel_sink() -> (Sink, mpsc::UnboundedReceiver<UiEvent>) {
        let (tx, rx) = mpsc::unbounded_channel();
        (Arc::new(move |ev| { let _ = tx.send(ev); }), rx)
    }

    fn no_edits() -> EditHook {
        Arc::new(|_: &str, _: Option<String>| {})
    }

    /// Polls until `path` exists and returns its contents, rather than a fixed sleep:
    /// on this machine, a freshly-written script's first exec can take longer than a
    /// couple hundred ms (macOS scans newly created executables before running them),
    /// so a fixed short sleep was flaky.
    async fn wait_for_file(path: &std::path::Path) -> String {
        tokio::time::timeout(Duration::from_secs(10), async {
            loop {
                // Non-empty, too: the shell creates the file before writing to it. A script whose file is read while it is
                // still being written (more than one line) writes it elsewhere and moves it into place, so it is whole once here.
                if let Some(contents) = std::fs::read_to_string(path).ok().filter(|c| !c.is_empty()) {
                    return contents;
                }
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
        })
        .await
        .expect("timed out waiting for file to appear")
    }

    async fn next_matching(rx: &mut mpsc::UnboundedReceiver<UiEvent>, pred: impl Fn(&UiEvent) -> bool) -> UiEvent {
        tokio::time::timeout(Duration::from_secs(10), async {
            loop {
                let ev = rx.recv().await.expect("event channel closed");
                if pred(&ev) {
                    return ev;
                }
            }
        })
        .await
        .expect("timed out waiting for event")
    }

    /// What claude is started as, with nothing run: its path, arguments, environment (only what Lantern sets) and folder.
    #[test]
    fn claude_is_started_with_the_configured_arguments_environment_and_folder() {
        let dir = tempfile::tempdir().unwrap();
        let mut cfg = config("/bin/claude".into(), dir.path(), Some("sess-1"));
        cfg.model = Some("opus".into());
        cfg.effort = Some("high".into());
        cfg.advisor = Some("fable".into());
        cfg.subagent_model = Some("haiku".into());
        cfg.path_env = Some("/custom/bin:/usr/bin".into());
        let cmd = command(&cfg);
        let cmd = cmd.as_std();
        assert_eq!(cmd.get_program(), "/bin/claude");
        let expected = launch_args(cfg.mode, cfg.auto_approve, Some("sess-1"), Some("opus"), Some("high"), Some("fable"), &cfg.helper, &[]);
        assert_eq!(&expected[expected.len() - 2..], ["--advisor", "fable"]);
        assert_eq!(cmd.get_args().map(|a| a.to_string_lossy().into_owned()).collect::<Vec<_>>(), expected);
        let env: Vec<(String, Option<String>)> = cmd.get_envs().map(|(k, v)| (k.to_string_lossy().into_owned(), v.map(|v| v.to_string_lossy().into_owned()))).collect();
        let set = |k: &str, v: &str| (k.to_string(), Some(v.to_string()));
        // With an advisor, the security-guidance plugin's own reviews are off: the advisor does that job.
        assert_eq!(env, vec![set("CLAUDE_CODE_SUBAGENT_MODEL", "haiku"), set("ENABLE_COMMIT_REVIEW", "0"), set("ENABLE_STOP_REVIEW", "0"), set(crate::turns::OWN_ENV, "1"), set("PATH", "/custom/bin:/usr/bin")]);
        assert_eq!(cmd.get_current_dir(), Some(dir.path()));

        // A thread starts as the chat would: the same advisor, environment and servers.
        let mut thread = cfg.clone();
        thread.helper.role = crate::args::Role::Worker { name: "w".into(), read_only: false };
        let args: Vec<String> = command(&thread).as_std().get_args().map(|a| a.to_string_lossy().into_owned()).collect();
        assert!(args.iter().any(|a| a == "--advisor") && !args.iter().any(|a| a == "--strict-mcp-config" || a == "--tools"), "{args:?}");
        assert!(command(&thread).as_std().get_envs().any(|(k, _)| k == "ENABLE_STOP_REVIEW"));
        // A read-only thread: no advisor whatever the preset says, so the plugin (which it doesn't load) isn't told anything.
        let mut reader = cfg.clone();
        reader.helper.role = crate::args::Role::Worker { name: "r".into(), read_only: true };
        let args: Vec<String> = command(&reader).as_std().get_args().map(|a| a.to_string_lossy().into_owned()).collect();
        assert!(!args.iter().any(|a| a == "--advisor") && args.iter().any(|a| a == "--strict-mcp-config"), "{args:?}");
        assert!(!command(&reader).as_std().get_envs().any(|(k, _)| k == "ENABLE_STOP_REVIEW"));

        // Nothing chosen: no advisor, and no environment but the mark that says the chat is Lantern's.
        let bare = command(&config("/bin/claude".into(), dir.path(), None));
        assert_eq!(bare.as_std().get_envs().map(|(k, _)| k).collect::<Vec<_>>(), [crate::turns::OWN_ENV]);
        assert!(!bare.as_std().get_args().any(|a| a == "--advisor" || a == "--resume"));
    }

    /// A provider that publishes artifacts gets Claude Code's Artifact tool turned on and is told when to use it; one that
    /// doesn't (a gateway chat, say) gets neither.
    #[test]
    fn a_chat_that_publishes_artifacts_turns_the_artifact_tool_on() {
        let dir = tempfile::tempdir().unwrap();
        let prompt = |cfg: &SessionConfig| {
            let args: Vec<String> = command(cfg).as_std().get_args().map(|a| a.to_string_lossy().into_owned()).collect();
            args.iter().position(|a| a == "--append-system-prompt").map(|i| args[i + 1].clone()).unwrap()
        };
        let mut cfg = config("/bin/claude".into(), dir.path(), None);
        cfg.helper.publish_artifacts = true;
        let env: Vec<_> = command(&cfg).as_std().get_envs().map(|(k, v)| (k.to_os_string(), v.map(|v| v.to_os_string()))).collect();
        assert_eq!(env, vec![(PUBLISH_ARTIFACTS_ENV.into(), Some("1".into())), (crate::turns::OWN_ENV.into(), Some("1".into()))]);
        assert!(prompt(&cfg).contains("publish it with your Artifact tool"));

        cfg.helper.publish_artifacts = false;
        assert!(command(&cfg).as_std().get_envs().all(|(k, _)| k != PUBLISH_ARTIFACTS_ENV));
        assert!(!prompt(&cfg).contains("Artifact tool"));
    }

    /// A chat on another Claude account runs on that account's folder; one on the default login sets nothing.
    #[test]
    fn a_chat_on_another_account_runs_on_its_claude_folder() {
        let dir = tempfile::tempdir().unwrap();
        let mut cfg = config("/bin/claude".into(), dir.path(), None);
        assert!(!command(&cfg).as_std().get_envs().any(|(k, _)| k == "CLAUDE_CONFIG_DIR"));
        cfg.config_dir = Some("/accounts/work".into());
        let env: std::collections::HashMap<String, Option<String>> = command(&cfg).as_std().get_envs().map(|(k, v)| (k.to_string_lossy().into_owned(), v.map(|v| v.to_string_lossy().into_owned()))).collect();
        assert_eq!(env["CLAUDE_CONFIG_DIR"].as_deref(), Some("/accounts/work"));
        // Its login is what runs: a key or token from Lantern's own environment is taken out (None: removed).
        for k in ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN"] {
            assert_eq!(env.get(k), Some(&None), "{k} must be removed");
        }
    }

    /// An endpoint's chat keeps its own token and never gets an account's folder, even if its config still carries one:
    /// removing the token there would send the account's own login to the endpoint's URL.
    #[test]
    fn a_gateway_chat_never_runs_on_an_account_folder() {
        use crate::endpoints::{GatewayLaunch, Secret};
        let dir = tempfile::tempdir().unwrap();
        let mut cfg = config("/bin/claude".into(), dir.path(), None);
        cfg.provider = crate::provider::ProviderId::Gateway;
        cfg.model = Some("qwen3-coder:30b".into());
        cfg.endpoint = Some(GatewayLaunch { id: "ollama".into(), url: "http://localhost:11434".into(), key: Some(Secret::new("sk-secret-value".into())), auto_mode: false, bypass_permissions: false, context_tokens: None, lean: false });
        cfg.config_dir = Some("/accounts/work".into());
        let envs: std::collections::HashMap<String, Option<String>> = command(&cfg).as_std().get_envs().map(|(k, v)| (k.to_string_lossy().into_owned(), v.map(|v| v.to_string_lossy().into_owned()))).collect();
        assert_eq!(envs["ANTHROPIC_AUTH_TOKEN"].as_deref(), Some("sk-secret-value"));
        assert!(!envs.contains_key("CLAUDE_CONFIG_DIR"), "an account's folder must not reach an endpoint's chat");
    }

    /// A gateway chat on Auto: Claude Code's own auto mode would deny nearly everything on the endpoint's model, so it runs on
    /// Ask's permissions and the gateway provider judges each request itself. A Claude chat on Auto keeps Claude Code's.
    #[test]
    fn a_gateway_chat_on_auto_runs_claude_code_on_asks_permissions_with_its_providers_judge() {
        use crate::args::Mode;
        use crate::endpoints::GatewayLaunch;
        use crate::provider::ProviderId;
        let dir = tempfile::tempdir().unwrap();
        let mode = |cfg: &SessionConfig| {
            let args: Vec<String> = command(cfg).as_std().get_args().map(|a| a.to_string_lossy().into_owned()).collect();
            args[args.iter().position(|a| a == "--permission-mode").unwrap() + 1].clone()
        };
        let mut cfg = config("/bin/claude".into(), dir.path(), None);
        cfg.mode = Mode::Auto;
        assert_eq!(mode(&cfg), "auto");
        assert!(ProviderId::Claude.provider().auto_judge(&cfg).is_none(), "Claude Code judges a Claude chat itself");

        cfg.provider = ProviderId::Gateway;
        cfg.model = Some("deepseek-v4-pro".into());
        cfg.endpoint = Some(GatewayLaunch { id: "deepseek".into(), url: "https://api.deepseek.com/anthropic".into(), key: None, auto_mode: true, bypass_permissions: false, context_tokens: None, lean: false });
        assert_eq!(mode(&cfg), "acceptEdits");
        assert_eq!(ProviderId::Gateway.provider().auto_judge(&cfg).map(|j| j.name()).as_deref(), Some("deepseek-v4-pro"));
        // Step by step with Permissions Auto is Auto too.
        cfg.mode = Mode::Steps;
        cfg.auto_approve = true;
        assert_eq!(mode(&cfg), "acceptEdits");
        assert!(ProviderId::Gateway.provider().auto_judge(&cfg).is_some());
        // On Ask, or on an endpoint that doesn't allow Auto, there is no judge: every request is the user's.
        cfg.mode = Mode::Ask;
        cfg.auto_approve = false;
        assert!(ProviderId::Gateway.provider().auto_judge(&cfg).is_none());
        cfg.mode = Mode::Auto;
        cfg.endpoint = Some(GatewayLaunch { id: "deepseek".into(), url: "https://api.deepseek.com/anthropic".into(), key: None, auto_mode: false, bypass_permissions: false, context_tokens: None, lean: false });
        assert!(ProviderId::Gateway.provider().auto_judge(&cfg).is_none());
    }

    #[test]
    fn an_opted_in_gateway_endpoint_bypasses_permissions_only_on_auto_and_not_for_read_only_threads() {
        use crate::args::{Mode, Role};
        use crate::endpoints::GatewayLaunch;
        use crate::provider::ProviderId;
        let dir = tempfile::tempdir().unwrap();
        let args_of = |cfg: &SessionConfig| -> Vec<String> {
            command(cfg).as_std().get_args().map(|a| a.to_string_lossy().into_owned()).collect()
        };
        let perm_mode = |args: &[String]| args[args.iter().position(|a| a == "--permission-mode").unwrap() + 1].clone();
        let has_flag = |args: &[String], flag: &str| args.iter().any(|a| a == flag);

        let mut cfg = config("/bin/claude".into(), dir.path(), None);
        cfg.provider = ProviderId::Gateway;
        cfg.model = Some("glimmer".into());
        cfg.mode = Mode::Auto;
        cfg.endpoint = Some(GatewayLaunch { id: "local".into(), url: "http://127.0.0.1:8080".into(), key: None, auto_mode: true, bypass_permissions: true, context_tokens: None, lean: true });

        // Auto and Cards+auto_approve both launch with bypassPermissions + --allow-dangerously-skip-permissions,
        // keeping Lantern's MCP flags and without attaching EndpointJudge.
        for (mode, auto_approve) in [(Mode::Auto, false), (Mode::Steps, true)] {
            let mut c = cfg.clone();
            c.mode = mode;
            c.auto_approve = auto_approve;
            let args = args_of(&c);
            assert_eq!(perm_mode(&args), "bypassPermissions");
            assert!(has_flag(&args, "--allow-dangerously-skip-permissions"));
            assert!(has_flag(&args, "--mcp-config") && has_flag(&args, "--allowedTools") && has_flag(&args, "--permission-prompt-tool"));
            assert!(ProviderId::Gateway.provider().auto_judge(&c).is_none());
        }

        // Ask and Cards without auto_approve stay on acceptEdits with no bypass flag.
        for (mode, auto_approve) in [(Mode::Ask, false), (Mode::Steps, false)] {
            let mut c = cfg.clone();
            c.mode = mode;
            c.auto_approve = auto_approve;
            let args = args_of(&c);
            assert_eq!(perm_mode(&args), "acceptEdits");
            assert!(!has_flag(&args, "--allow-dangerously-skip-permissions"));
            assert!(ProviderId::Gateway.provider().auto_judge(&c).is_none());
        }

        // Read-only thread never bypasses permissions, even if mode is Auto.
        let mut reader = cfg.clone();
        reader.helper.role = Role::Worker { name: "r".into(), read_only: true };
        let args = args_of(&reader);
        assert_eq!(perm_mode(&args), "acceptEdits");
        assert!(!has_flag(&args, "--allow-dangerously-skip-permissions"));
        assert!(ProviderId::Gateway.provider().auto_judge(&reader).is_none());

        // bypass_permissions without auto_mode never bypasses either.
        let mut no_auto = cfg.clone();
        no_auto.endpoint.as_mut().unwrap().auto_mode = false;
        let args = args_of(&no_auto);
        assert_eq!(perm_mode(&args), "acceptEdits");
        assert!(!has_flag(&args, "--allow-dangerously-skip-permissions"));

        // Anthropic Claude on Auto is unaffected.
        let mut claude = config("/bin/claude".into(), dir.path(), None);
        claude.mode = Mode::Auto;
        let args = args_of(&claude);
        assert_eq!(perm_mode(&args), "auto");
        assert!(!has_flag(&args, "--allow-dangerously-skip-permissions"));
    }

    /// A gateway chat: the token is in the environment and never on the command line (any process of the user reads that),
    /// and the place to go and every model slot are in the one `--settings`, merged with what a Lead already has there.
    #[test]
    fn a_gateway_chat_is_started_with_its_token_in_the_environment_and_its_models_in_settings() {
        use crate::endpoints::{GatewayLaunch, Secret};
        let dir = tempfile::tempdir().unwrap();
        let mut cfg = config("/bin/claude".into(), dir.path(), Some("sess-1"));
        cfg.provider = crate::provider::ProviderId::Gateway;
        cfg.model = Some("qwen3-coder:30b".into());
        cfg.endpoint = Some(GatewayLaunch { id: "ollama".into(), url: "http://localhost:11434".into(), key: Some(Secret::new("sk-secret-value".into())), auto_mode: false, bypass_permissions: false, context_tokens: None, lean: false });
        let cmd = command(&cfg);
        let cmd = cmd.as_std();
        let args: Vec<String> = cmd.get_args().map(|a| a.to_string_lossy().into_owned()).collect();
        assert!(!args.iter().any(|a| a.contains("sk-secret-value")), "no secret on the command line");
        assert_eq!(args.iter().filter(|a| *a == "--settings").count(), 1, "Claude Code takes one --settings");
        let settings: serde_json::Value = serde_json::from_str(&args[args.iter().position(|a| a == "--settings").unwrap() + 1]).unwrap();
        assert_eq!(settings["env"]["ANTHROPIC_BASE_URL"], "http://localhost:11434");
        assert_eq!(settings["env"]["ANTHROPIC_DEFAULT_HAIKU_MODEL"], "qwen3-coder:30b");
        assert_eq!(args[args.iter().position(|a| a == "--model").unwrap() + 1], "qwen3-coder:30b");
        let envs: std::collections::HashMap<String, Option<String>> = cmd.get_envs().map(|(k, v)| (k.to_string_lossy().into_owned(), v.map(|v| v.to_string_lossy().into_owned()))).collect();
        assert_eq!(envs["ANTHROPIC_AUTH_TOKEN"].as_deref(), Some("sk-secret-value"));
        // What the user's shell may have set that would redirect it, or send as another credential, is removed (None = removed).
        for gone in ["ANTHROPIC_API_KEY", "ANTHROPIC_BASE_URL", "CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CODE_USE_BEDROCK"] {
            assert_eq!(envs.get(gone), Some(&None), "{gone}");
        }
        // A chat that can start threads has no settings of its own beyond the endpoint's: one --settings, the endpoint's.
        let mut lead = cfg.clone();
        lead.helper.role = crate::args::Role::Main;
        let args: Vec<String> = command(&lead).as_std().get_args().map(|a| a.to_string_lossy().into_owned()).collect();
        assert_eq!(args.iter().filter(|a| *a == "--settings").count(), 1);
        let settings: serde_json::Value = serde_json::from_str(&args[args.iter().position(|a| a == "--settings").unwrap() + 1]).unwrap();
        assert!(settings.get("permissions").is_none() && settings["env"]["ANTHROPIC_MODEL"] == "qwen3-coder:30b");
    }

    /// Real `claude` against an Anthropic-compatible endpoint, started as a gateway chat is: it answers from that endpoint, on
    /// the endpoint's model, for two turns, and the server's own log (`LANTERN_LIVE_GATEWAY_LOG`) shows that EVERY request it
    /// got named the chosen model (a colon-and-slash id, passed through unchanged) and carried no Anthropic credential. Run by
    /// hand (it needs `claude` and the server in /tmp/gw-probe/bin/fake_gateway.py, and reads the user's own login without using it):
    /// `LANTERN_LIVE_GATEWAY_URL=http://127.0.0.1:18083 LANTERN_LIVE_GATEWAY_LOG=/tmp/gw-probe/log-d.jsonl cargo test live_gateway -- --ignored`
    #[tokio::test]
    #[ignore]
    async fn live_gateway_chat_answers_from_the_endpoint() {
        use crate::endpoints::GatewayLaunch;
        let (Ok(url), Ok(log)) = (std::env::var("LANTERN_LIVE_GATEWAY_URL"), std::env::var("LANTERN_LIVE_GATEWAY_LOG")) else { return };
        let claude = std::env::var("LANTERN_LIVE_CLAUDE").unwrap_or_else(|_| format!("{}/.local/bin/claude", std::env::var("HOME").unwrap()));
        const MODEL: &str = "openai/qwen3-coder:30b";
        let dir = tempfile::tempdir().unwrap();
        let mut cfg = config(claude.into(), dir.path(), None);
        cfg.provider = crate::provider::ProviderId::Gateway;
        cfg.model = Some(MODEL.into());
        cfg.endpoint = Some(GatewayLaunch { id: "fake".into(), url, key: None, auto_mode: false, bypass_permissions: false, context_tokens: None, lean: false });
        let (sink, mut rx) = channel_sink();
        let hook: EditHook = Arc::new(|_: &str, _: Option<String>| {});
        let mut s = Session::spawn(&cfg, sink, hook).unwrap();
        s.initialize().await;
        let mut tokens = Vec::new();
        for message in ["say hello", "and say it again"] {
            s.send(message).await.unwrap();
            let said = tokio::time::timeout(Duration::from_secs(90), next_matching(&mut rx, |e| matches!(e, UiEvent::AssistantText { .. }))).await.expect("no reply from the endpoint");
            let UiEvent::AssistantText { text, .. } = said else { unreachable!() };
            assert!(text.contains("fake gateway"), "{text}");
            let UiEvent::TurnDone { tokens: used, session_tokens, .. } = next_matching(&mut rx, |e| matches!(e, UiEvent::TurnDone { .. })).await else { unreachable!() };
            tokens.push((used, session_tokens));
        }
        s.stop().await;
        // What the window would show of use: tokens, from the result's own usage, for a model Claude Code has no price for.
        assert!(tokens.iter().all(|(_, session)| *session > 0), "no usage reached the window: {tokens:?}");
        // Every request the server got, the background ones included, was for the chosen model and not as the user's login.
        let seen: Vec<serde_json::Value> = std::fs::read_to_string(&log).unwrap().lines().filter_map(|l| serde_json::from_str(l).ok()).collect();
        let posts: Vec<&serde_json::Value> = seen.iter().filter(|r| r["m"] == "POST" && r["path"].as_str().is_some_and(|p| p.starts_with("/v1/messages"))).collect();
        assert!(posts.len() >= 2, "{seen:?}");
        for r in &posts {
            assert_eq!(r["model"], MODEL, "{r}");
            assert!(!r["auth"].to_string().contains("sk-ant"), "an Anthropic credential reached the endpoint: {r}");
        }
        eprintln!("{} requests, models {:?}, usage {tokens:?}", seen.len(), posts.iter().map(|r| r["model"].as_str().unwrap_or("-")).collect::<std::collections::BTreeSet<_>>());
    }

    /// A lean endpoint's chat starts on lean, one on a usual endpoint or on Claude as it always did; and only a coordinator
    /// keeps the thread tools.
    #[test]
    fn only_a_lean_endpoints_chat_is_started_on_lean() {
        use crate::args::Role;
        use crate::endpoints::GatewayLaunch;
        let dir = tempfile::tempdir().unwrap();
        let args = |lean: Option<bool>, coordinator: bool| {
            let mut cfg = config("/bin/claude".into(), dir.path(), None);
            cfg.helper.role = Role::Main;
            cfg.helper.coordinator = coordinator;
            if let Some(lean) = lean {
                cfg.provider = crate::provider::ProviderId::Gateway;
                cfg.model = Some("qwen4".into());
                cfg.endpoint = Some(GatewayLaunch { id: "pc".into(), url: "http://192.168.1.20:8080".into(), key: None, auto_mode: false, bypass_permissions: false, context_tokens: lean.then_some(98_304), lean });
            }
            command(&cfg).as_std().get_args().map(|a| a.to_string_lossy().into_owned()).collect::<Vec<_>>().join("\n")
        };
        for usual in [args(None, false), args(Some(false), false)] {
            assert!(!usual.contains("LANTERN_LEAN") && !usual.contains(crate::args::LEAN_TOOLS) && !usual.contains("CLAUDE_CODE_MAX_CONTEXT_TOKENS"));
            assert!(usual.contains("mcp__lantern__start_thread"));
        }
        let lean = args(Some(true), false);
        assert!(lean.contains("LANTERN_LEAN") && lean.contains(crate::args::LEAN_TOOLS) && lean.contains(r#""CLAUDE_CODE_MAX_CONTEXT_TOKENS":"98304""#));
        assert!(lean.contains("--permission-prompt-tool") && !lean.contains("mcp__lantern__start_thread"));
        assert!(args(Some(true), true).contains("mcp__lantern__start_thread"));
    }

    /// The handoff a chat starts with after a provider switch (up to 80,000 characters of its conversation) and the project's notes
    /// are in a file of the user's own, never on claude's command line, where `ps` shows it to any process.
    #[tokio::test]
    async fn the_system_prompt_goes_in_a_private_file_and_not_on_the_command_line() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let d = dir.path().display();
        // Writes its arguments one per line, and a copy of the prompt file with its mode, then waits.
        let fake = script(dir.path(), &format!("printf '%s\\n' \"$@\" > {d}/args.txt.tmp\nwhile [ $# -gt 0 ]; do if [ \"$1\" = --append-system-prompt-file ]; then cp \"$2\" {d}/prompt.txt; stat -f %Lp \"$2\" > {d}/mode.txt; echo \"$2\" > {d}/path.txt; fi; shift; done\nmv {d}/args.txt.tmp {d}/args.txt\nwhile IFS= read -r line; do :; done"));
        let mut cfg = config(fake, dir.path(), None);
        cfg.helper.project_notes = Some("Conversation continued from another provider. SECRET-HANDOFF-TEXT".into());
        let (sink, _rx) = channel_sink();
        let s = Session::spawn(&cfg, sink, no_edits()).unwrap();
        let args = wait_for_file(&dir.path().join("args.txt")).await;
        assert!(!args.contains("SECRET-HANDOFF-TEXT"), "the handoff is on the command line: {args}");
        assert!(args.lines().any(|a| a == "--append-system-prompt-file") && !args.lines().any(|a| a == "--append-system-prompt"), "{args}");
        assert!(std::fs::read_to_string(dir.path().join("prompt.txt")).unwrap().contains("SECRET-HANDOFF-TEXT"));
        assert_eq!(std::fs::read_to_string(dir.path().join("mode.txt")).unwrap().trim(), "600", "only the user reads it");
        let path = PathBuf::from(std::fs::read_to_string(dir.path().join("path.txt")).unwrap().trim());
        assert!(path.exists(), "kept while claude runs");
        assert_eq!(std::fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600);
        s.stop().await;
        assert!(!path.exists(), "removed with the session");
    }

    /// A prompt file goes in the user's own temporary folder, else Lantern's private one, never the shared /tmp; one a killed
    /// Lantern left is removed at the next launch, and no one else's file, nor a running Lantern's.
    #[test]
    fn prompt_files_stay_private_and_a_killed_lanterns_are_swept_at_launch() {
        use std::os::unix::fs::symlink;
        let private = PathBuf::from("/app-data/prompts");
        let home = PathBuf::from("/Users/u");
        assert_eq!(prompt_dir_of(Some("/var/folders/xy/T/".into()), Some(&private), Some(&home)), Some(PathBuf::from("/var/folders/xy/T/")));
        assert_eq!(prompt_dir_of(None, Some(&private), Some(&home)), Some(private.clone()), "no TMPDIR: app data, not /tmp");
        assert_eq!(prompt_dir_of(Some("".into()), Some(&private), Some(&home)), Some(private.clone()));
        // Before the private folder was set (TMPDIR empty): app data's, made when it is needed, so a chat still starts.
        assert_eq!(prompt_dir_of(Some("".into()), None, Some(&home)), Some(PathBuf::from("/Users/u/Library/Application Support/io.github.alyakan.lantern/prompts")));
        assert_eq!(prompt_dir_of(None, None, None), None, "nowhere private: no file, and no chat on the shared /tmp");

        let dir = tempfile::tempdir().unwrap();
        let at = |name: &str| dir.path().join(name);
        // A pid no process has (above the kernel's limit), one running (this test), and another file of the same look.
        let gone = 99_999_999;
        let alive = std::process::id();
        std::fs::write(at(&format!("lantern-prompt-{gone}-1-0.md")), "LEFT-HANDOFF").unwrap();
        std::fs::write(at(&format!("lantern-prompt-{alive}-1-0.md")), "LIVE").unwrap();
        std::fs::write(at("notes.md"), "mine").unwrap();
        std::fs::write(at("elsewhere.md"), "target").unwrap();
        symlink(at("elsewhere.md"), at(&format!("lantern-prompt-{gone}-2-0.md"))).unwrap();
        assert_eq!(sweep_prompt_files(&[dir.path().to_path_buf(), PathBuf::from("/no/such/dir")]), 1);
        assert!(!at(&format!("lantern-prompt-{gone}-1-0.md")).exists(), "a killed Lantern's handoff is gone");
        assert!(at(&format!("lantern-prompt-{alive}-1-0.md")).exists(), "a running Lantern keeps its file");
        assert!(at("notes.md").exists() && at("elsewhere.md").exists(), "nothing else is touched");
        assert!(std::fs::symlink_metadata(at(&format!("lantern-prompt-{gone}-2-0.md"))).is_ok(), "a link isn't Lantern's file");
    }

    #[tokio::test]
    async fn a_request_gets_its_own_reply_and_an_error_comes_back_as_one() {
        let dir = tempfile::tempdir().unwrap();
        // Answers each control request: mcp_status with a server, anything else with an error.
        let fake = script(
            dir.path(),
            r#"while IFS= read -r line; do
  id=$(printf '%s' "$line" | sed -n 's/.*"request_id":"\([^"]*\)".*/\1/p')
  case "$line" in
    *mcp_status*) printf '{"type":"control_response","response":{"subtype":"success","request_id":"%s","response":{"mcpServers":[{"name":"linear","status":"connected"}]}}}\n' "$id" ;;
    *) printf '{"type":"control_response","response":{"subtype":"error","request_id":"%s","error":"nope"}}\n' "$id" ;;
  esac
done"#,
        );
        let (sink, mut rx) = channel_sink();
        let mut s = Session::spawn(&config(fake, dir.path(), None), sink, no_edits()).unwrap();
        let status = s.request(serde_json::json!({"subtype": "mcp_status"})).await.unwrap();
        let reply = tokio::time::timeout(Duration::from_secs(10), status).await.unwrap().unwrap().unwrap();
        assert_eq!(reply["mcpServers"][0]["name"], "linear");
        let toggle = s.request(serde_json::json!({"subtype": "mcp_toggle", "serverName": "linear", "enabled": false})).await.unwrap();
        assert_eq!(tokio::time::timeout(Duration::from_secs(10), toggle).await.unwrap().unwrap(), Err("nope".to_string()));
        // Replies someone waited for aren't shown as events.
        assert!(rx.try_recv().is_err());
        s.stop().await;
    }

    #[tokio::test]
    async fn interrupt_and_set_model_are_in_band_control_requests_that_keep_the_process() {
        let dir = tempfile::tempdir().unwrap();
        let d = dir.path().display();
        let fake = script(dir.path(), &format!("while IFS= read -r line; do\n  printf '%s\\n' \"$line\" >> {d}/stdin.txt\ndone"));
        let (sink, _rx) = channel_sink();
        let mut s = Session::spawn(&config(fake, dir.path(), None), sink, no_edits()).unwrap();
        s.interrupt().await;
        let sent: serde_json::Value = serde_json::from_str(wait_for_file(&dir.path().join("stdin.txt")).await.trim()).unwrap();
        assert_eq!(sent["type"], "control_request");
        assert_eq!(sent["request"]["subtype"], "interrupt");
        assert!(s.is_running(), "an interrupt must not end the process");

        s.set_model(Some("sonnet")).await.unwrap();
        s.set_model(None).await.unwrap();
        s.stop_task("b2qyaawj0").await.unwrap();
        let lines = tokio::time::timeout(Duration::from_secs(10), async {
            loop {
                let text = std::fs::read_to_string(dir.path().join("stdin.txt")).unwrap();
                if text.lines().count() >= 4 {
                    return text;
                }
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
        })
        .await
        .unwrap();
        let reqs: Vec<serde_json::Value> = lines.lines().map(|l| serde_json::from_str(l).unwrap()).collect();
        assert_eq!(reqs[1]["request"], serde_json::json!({"subtype": "set_model", "model": "sonnet"}));
        assert_eq!(reqs[2]["request"], serde_json::json!({"subtype": "set_model"}));
        assert_ne!(reqs[1]["request_id"], reqs[2]["request_id"]);
        assert_eq!(reqs[3]["request"], serde_json::json!({"subtype": "stop_task", "task_id": "b2qyaawj0"}));
        s.stop().await;
    }

    #[tokio::test]
    async fn streams_fixture_events_records_session_and_edits() {
        let dir = tempfile::tempdir().unwrap();
        let d = dir.path().display();
        let fake = script(
            dir.path(),
            &format!("printf '%s\\n' \"$@\" > {d}/args.txt\nwhile IFS= read -r line; do\n  printf '%s\\n' \"$line\" >> {d}/stdin.txt\n  cat '{FIXTURE}'\ndone"),
        );
        let (sink, mut rx) = channel_sink();
        let edits = Arc::new(Mutex::new(Vec::new()));
        let e2 = edits.clone();
        let hook: EditHook = Arc::new(move |p: &str, o: Option<String>| e2.lock().unwrap().push((p.to_string(), o)));
        let mut s = Session::spawn(&config(fake, dir.path(), None), sink, hook).unwrap();

        let text = "say \"hi\"\nsecond line ünïcode";
        s.send(text).await.unwrap();
        next_matching(&mut rx, |e| matches!(e, UiEvent::TurnDone { .. })).await;

        assert_eq!(s.session_id().as_deref(), Some("fbc46b98-a81a-4d3c-b78e-f98203416065"));
        assert_eq!(
            *edits.lock().unwrap(),
            vec![("/tmp/proj/new.txt".to_string(), None), ("/tmp/proj/hello.txt".to_string(), Some("hi\n".to_string()))]
        );
        let stdin = std::fs::read_to_string(dir.path().join("stdin.txt")).unwrap();
        assert_eq!(stdin.lines().count(), 1, "message must be a single JSON line");
        let sent: serde_json::Value = serde_json::from_str(stdin.trim()).unwrap();
        assert_eq!(sent["type"], "user");
        assert_eq!(sent["message"]["content"][0]["text"], text);
        let args = std::fs::read_to_string(dir.path().join("args.txt")).unwrap();
        assert!(args.contains("stream-json") && !args.contains("--bare"));

        s.stop().await;
        let late = tokio::time::timeout(Duration::from_millis(300), async {
            loop {
                match rx.recv().await {
                    Some(UiEvent::SessionEnded { .. }) => return true,
                    Some(_) => continue,
                    None => return false,
                }
            }
        })
        .await;
        assert!(!matches!(late, Ok(true)), "stop() must not emit SessionEnded");
    }

    #[tokio::test]
    async fn pictures_are_written_as_image_blocks_before_the_words() {
        let dir = tempfile::tempdir().unwrap();
        let d = dir.path().display();
        let fake = script(dir.path(), &format!("while IFS= read -r line; do\n  printf '%s\\n' \"$line\" >> {d}/stdin.txt\n  cat '{FIXTURE}'\ndone"));
        let (sink, mut rx) = channel_sink();
        let mut s = Session::spawn(&config(fake, dir.path(), None), sink, no_edits()).unwrap();
        let block = serde_json::json!({"type": "image", "source": {"type": "base64", "media_type": "image/jpeg", "data": "/9j/4AAQ"}});
        s.send_with("what is this?", vec![crate::session::InputImage { media_type: "image/jpeg".into(), data: "/9j/4AAQ".into() }]).await.unwrap();
        next_matching(&mut rx, |e| matches!(e, UiEvent::TurnDone { .. })).await;
        // A picture alone is a message of one block, with no empty text after it; words alone are as they always were.
        s.send_with("", vec![crate::session::InputImage { media_type: "image/jpeg".into(), data: "/9j/4AAQ".into() }]).await.unwrap();
        next_matching(&mut rx, |e| matches!(e, UiEvent::TurnDone { .. })).await;
        s.send("just words").await.unwrap();
        next_matching(&mut rx, |e| matches!(e, UiEvent::TurnDone { .. })).await;
        s.send_as("named", Vec::new(), Some("c9138a94-6e44-4ee3-86a0-3c7248384dae")).await.unwrap();
        next_matching(&mut rx, |e| matches!(e, UiEvent::TurnDone { .. })).await;
        let stdin = std::fs::read_to_string(dir.path().join("stdin.txt")).unwrap();
        let sent: Vec<serde_json::Value> = stdin.lines().map(|l| serde_json::from_str(l).unwrap()).collect();
        assert_eq!(sent[0]["message"]["content"], serde_json::json!([block, {"type": "text", "text": "what is this?"}]));
        assert_eq!(sent[1]["message"]["content"], serde_json::json!([block]));
        assert_eq!(sent[2]["message"]["content"], serde_json::json!([{"type": "text", "text": "just words"}]));
        // The record it writes carries the id it is given, so the window can ask for its pictures by it.
        assert_eq!((sent[2].get("uuid"), sent[3]["uuid"].as_str()), (None, Some("c9138a94-6e44-4ee3-86a0-3c7248384dae")));
        s.stop().await;
    }

    #[tokio::test]
    async fn unexpected_exit_emits_session_ended_with_stderr() {
        let dir = tempfile::tempdir().unwrap();
        let fake = script(dir.path(), "echo 'boom: not logged in' >&2\nexit 3");
        let (sink, mut rx) = channel_sink();
        let _s = Session::spawn(&config(fake, dir.path(), None), sink, no_edits()).unwrap();
        match next_matching(&mut rx, |e| matches!(e, UiEvent::SessionEnded { .. })).await {
            UiEvent::SessionEnded { code, stderr_tail } => {
                assert_eq!(code, Some(3));
                assert!(stderr_tail.contains("boom: not logged in"));
            }
            _ => unreachable!(),
        }
    }

    #[tokio::test]
    async fn words_still_held_when_claude_dies_are_shown_before_it_ends() {
        let dir = tempfile::tempdir().unwrap();
        let out = dir.path().join("out.jsonl");
        let line = |v: serde_json::Value| format!("{v}\n");
        std::fs::write(&out, line(serde_json::json!({"type": "stream_event", "event": {"type": "message_start", "message": {"id": "m1"}}})) + &line(serde_json::json!({"type": "stream_event", "event": {"type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": "<highlights>\nheadline: Built."}}}))).unwrap();
        let fake = script(dir.path(), &format!("cat '{}'\nexit 3", out.display()));
        let (sink, mut rx) = channel_sink();
        let _s = Session::spawn(&config(fake, dir.path(), None), sink, no_edits()).unwrap();
        let first = next_matching(&mut rx, |e| matches!(e, UiEvent::TextDelta { .. } | UiEvent::SessionEnded { .. })).await;
        assert!(matches!(&first, UiEvent::TextDelta { text, .. } if text == "Built."), "{first:?}");
        next_matching(&mut rx, |e| matches!(e, UiEvent::SessionEnded { .. })).await;
    }

    #[tokio::test]
    async fn resume_id_is_passed_and_kept() {
        let dir = tempfile::tempdir().unwrap();
        let d = dir.path().display();
        let fake = script(dir.path(), &format!("printf '%s\\n' \"$@\" > {d}/args.tmp\nmv {d}/args.tmp {d}/args.txt\ncat > /dev/null"));
        let (sink, _rx) = channel_sink();
        let s = Session::spawn(&config(fake, dir.path(), Some("sess-42")), sink, no_edits()).unwrap();
        assert_eq!(s.session_id().as_deref(), Some("sess-42"));
        let args_path = dir.path().join("args.txt");
        let args = wait_for_file(&args_path).await;
        assert!(args.contains("--resume\nsess-42\n"));
        assert!(s.is_running());
        s.stop().await;
    }

    #[tokio::test]
    async fn the_preset_reaches_claude_as_its_advisor_flag_and_subagent_model() {
        let dir = tempfile::tempdir().unwrap();
        let d = dir.path().display();
        let fake = script(dir.path(), &format!("printf '%s|%s' \"$*\" \"$CLAUDE_CODE_SUBAGENT_MODEL\" > {d}/seen.tmp\nmv {d}/seen.tmp {d}/seen.txt\ncat > /dev/null"));
        let (sink, _rx) = channel_sink();
        let mut cfg = config(fake, dir.path(), None);
        cfg.advisor = Some("opus".into());
        cfg.subagent_model = Some("haiku".into());
        let s = Session::spawn(&cfg, sink, no_edits()).unwrap();
        let seen = wait_for_file(&dir.path().join("seen.txt")).await;
        let (args, sub) = seen.split_once('|').unwrap();
        assert!(args.ends_with("--advisor opus"), "{args}");
        assert_eq!(sub, "haiku");
        s.stop().await;
    }

    #[tokio::test]
    async fn subagents_off_starts_claude_without_the_tool_and_no_subagent_model() {
        let dir = tempfile::tempdir().unwrap();
        let d = dir.path().display();
        let fake = script(dir.path(), &format!("printf '%s|%s' \"$*\" \"${{CLAUDE_CODE_SUBAGENT_MODEL-unset}}\" > {d}/seen.tmp\nmv {d}/seen.tmp {d}/seen.txt\ncat > /dev/null"));
        let (sink, _rx) = channel_sink();
        let mut cfg = config(fake, dir.path(), None);
        cfg.subagent_model = Some(crate::session::SUBAGENTS_OFF.into());
        let s = Session::spawn(&cfg, sink, no_edits()).unwrap();
        let seen = wait_for_file(&dir.path().join("seen.txt")).await;
        let (args, sub) = seen.split_once('|').unwrap();
        assert!(args.contains("--disallowedTools Agent,Task,Workflow"), "{args}");
        assert_eq!(sub, "unset");
        s.stop().await;
    }

    #[tokio::test]
    async fn path_env_is_applied_to_the_child() {
        let dir = tempfile::tempdir().unwrap();
        let d = dir.path().display();
        let fake = script(dir.path(), &format!("printf '%s' \"$PATH\" > {d}/path.txt\ncat > /dev/null"));
        let (sink, _rx) = channel_sink();
        let mut cfg = config(fake, dir.path(), None);
        cfg.path_env = Some("/custom/bin:/usr/bin:/bin".into());
        let s = Session::spawn(&cfg, sink, no_edits()).unwrap();
        let path_file = dir.path().join("path.txt");
        let got = tokio::time::timeout(Duration::from_secs(10), async {
            loop {
                if let Ok(c) = std::fs::read_to_string(&path_file) {
                    if !c.is_empty() {
                        return c;
                    }
                }
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
        })
        .await
        .expect("timed out waiting for path.txt");
        assert_eq!(got, "/custom/bin:/usr/bin:/bin");
        s.stop().await;
    }

    #[tokio::test]
    async fn missing_binary_is_a_clear_error() {
        let dir = tempfile::tempdir().unwrap();
        let (sink, _rx) = channel_sink();
        let err = Session::spawn(&config(dir.path().join("nope"), dir.path(), None), sink, no_edits()).err().unwrap();
        assert!(err.contains("Failed to start"));
    }

    #[tokio::test]
    async fn a_line_that_is_not_utf8_does_not_stop_the_stream() {
        let dir = tempfile::tempdir().unwrap();
        let fake = script(
            dir.path(),
            r#"printf '\377\376 junk\n'
printf '%s\n' '{"type":"system","subtype":"init","session_id":"after-junk","model":"m","cwd":"/p"}'
cat > /dev/null"#,
        );
        let (sink, mut rx) = channel_sink();
        let _s = Session::spawn(&config(fake, dir.path(), None), sink, no_edits()).unwrap();
        match next_matching(&mut rx, |e| matches!(e, UiEvent::SessionStarted { .. })).await {
            UiEvent::SessionStarted { session_id, .. } => assert_eq!(session_id, "after-junk"),
            _ => unreachable!(),
        }
    }

    /// A pipe whose every read fails.
    struct Failing;
    impl tokio::io::AsyncRead for Failing {
        fn poll_read(self: std::pin::Pin<&mut Self>, _: &mut std::task::Context<'_>, _: &mut tokio::io::ReadBuf<'_>) -> std::task::Poll<std::io::Result<()>> {
            std::task::Poll::Ready(Err(std::io::Error::other("broken pipe")))
        }
    }

    #[tokio::test]
    async fn a_pipe_that_only_fails_ends_the_stream_instead_of_retrying_forever() {
        let mut reader = BufReader::new(Failing);
        let mut buf = Vec::new();
        let line = tokio::time::timeout(Duration::from_secs(10), next_line(&mut reader, &mut buf)).await.expect("retried forever");
        assert_eq!(line, None);
    }

    #[tokio::test]
    async fn a_request_claude_never_answers_hears_that_it_stopped() {
        let dir = tempfile::tempdir().unwrap();
        // Takes one line (the request), then exits without a reply.
        let fake = script(dir.path(), "read line");
        let (sink, _rx) = channel_sink();
        let mut s = Session::spawn(&config(fake, dir.path(), None), sink, no_edits()).unwrap();
        let reply = s.request(serde_json::json!({"subtype": "mcp_status"})).await.unwrap();
        let answer = tokio::time::timeout(Duration::from_secs(10), reply).await.expect("waited out the timeout");
        assert!(answer.unwrap().is_err());
    }

    #[tokio::test]
    async fn an_unhandled_control_request_from_claude_gets_an_error_reply() {
        let dir = tempfile::tempdir().unwrap();
        let body = r#"printf '%s\n' '{"type":"control_request","request_id":"c9","request":{"subtype":"hook_callback"}}'
while IFS= read -r line; do printf '%s\n' "$line" >> DIR/stdin.txt; done"#
            .replace("DIR", &dir.path().display().to_string());
        let fake = script(dir.path(), &body);
        let (sink, _rx) = channel_sink();
        let s = Session::spawn(&config(fake, dir.path(), None), sink, no_edits()).unwrap();
        let sent = wait_for_file(&dir.path().join("stdin.txt")).await;
        let reply: serde_json::Value = serde_json::from_str(sent.trim()).unwrap();
        assert_eq!(reply["type"], "control_response");
        assert_eq!(reply["response"]["subtype"], "error");
        assert_eq!(reply["response"]["request_id"], "c9");
        s.stop().await;
    }

    #[tokio::test]
    async fn stopping_claude_stops_the_background_tasks_it_started() {
        let dir = tempfile::tempdir().unwrap();
        let d = dir.path().display();
        // Starts a background task, records its pid, then runs until it's signalled.
        let fake = script(dir.path(), &format!("sleep 30 &\necho $! > {d}/child.txt\nwhile true; do sleep 1; done"));
        let (sink, _rx) = channel_sink();
        let s = Session::spawn(&config(fake, dir.path(), None), sink, no_edits()).unwrap();
        let child: libc::pid_t = wait_for_file(&dir.path().join("child.txt")).await.trim().parse().unwrap();
        s.stop().await;
        let gone = tokio::time::timeout(Duration::from_secs(5), async {
            while unsafe { libc::kill(child, 0) } == 0 {
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
        })
        .await;
        assert!(gone.is_ok(), "the background task outlived claude");
    }
}
