use super::protocol::{BridgeRequest, BridgeResponse};
use super::judge::{self, Judge, JudgeRequest, Verdict};
use super::rules::{self, FolderRules, Rule, Scope};
use crate::ui_event::{Sink, UiEvent};
use serde_json::Value;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::net::unix::OwnedReadHalf;
use tokio::net::{UnixListener, UnixStream};
use tokio::sync::oneshot;

/// The longest request line taken: a Write's whole content goes through it.
const MAX_REQUEST: u64 = 32 << 20;
/// How long a connection may take to send its request before it's dropped.
const REQUEST_WAIT: Duration = Duration::from_secs(10);

/// Serves the main agent's orchestra tool calls: (tool, arguments) in; whether it worked, and the text the model reads.
pub type OrchestraHandler = Arc<dyn Fn(String, serde_json::Value) -> std::pin::Pin<Box<dyn std::future::Future<Output = BridgeResponse> + Send>> + Send + Sync>;

/// Serves the network_* tool calls of any chat: (the chat's folder key, tool, arguments) in, as OrchestraHandler answers.
pub type NetworkHandler = Arc<dyn Fn(Option<String>, String, serde_json::Value) -> std::pin::Pin<Box<dyn std::future::Future<Output = BridgeResponse> + Send>> + Send + Sync>;

/// A prompt waiting for the user's answer, as any client may be shown it (a phone that connects after its card appeared).
#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct Pending {
    pub request_id: String,
    pub tool_name: String,
    pub input: Value,
    /// When it was asked (ms since the epoch).
    pub at: u64,
}

/// A pending prompt and where its answer goes.
struct Waiting {
    tx: oneshot::Sender<BridgeResponse>,
    asked: Pending,
    /// A Variations card's pictures as they were shrunk when it was asked: shown from here, and gone with the card.
    images: Vec<crate::shape_images::Prepared>,
    /// A Knobs card's connection to the running app. Dropped with the card: a card that goes without being kept puts the app's
    /// knobs back as they were (see tweaks::KnobLink).
    knobs: Option<crate::tweaks::KnobHold>,
}

fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64)
}

/// A bridge's part of its prompts' ids: random, or the time when there is no randomness.
fn run_id() -> String {
    let mut bytes = [0u8; 6];
    match getrandom::fill(&mut bytes) {
        Ok(()) => bytes.iter().map(|b| format!("{b:02x}")).collect(),
        Err(_) => format!("{:x}", now_ms()),
    }
}

/// Unix-socket server that turns helper requests into UI permission cards, or answers them by a rule.
pub struct PermissionBridge {
    pub socket_path: PathBuf,
    pending: Mutex<HashMap<String, Waiting>>,
    /// Each bridge's own, so its prompts' ids are never an earlier run's: a chat's saved events keep the old ones, and a
    /// phone (or the window) replaying them would take a new "perm-1" for the one already answered.
    run: String,
    counter: AtomicU64,
    /// The accept loop, stopped by `close`.
    accept: Mutex<Option<tauri::async_runtime::JoinHandle<()>>>,
    /// "This chat" rules: kept here, so they last as long as the chat does.
    chat_rules: Mutex<Vec<Rule>>,
    /// The chat's folder, by its rule key (see `rules::folder_key`), once its claude has started in it.
    folder: Mutex<Option<String>>,
    /// Where a Knobs card looks for a Simulator app's port and token (None: the user's own folder, see tweaks::data_folder).
    tweaks_folder: Mutex<Option<PathBuf>>,
    /// A thread's coordinator's folder, by its rule key: the project's saved command rules (Any, Exact, Prefix) apply to
    /// this chat's requests too; its Dir rules are not inherited (see `rule_for`). None for every chat that isn't a thread.
    project_folder: Mutex<Option<String>>,
    /// The rules for folders, shared by every chat.
    folder_rules: Arc<FolderRules>,
    /// Set only on the main agent's chat: any other chat's orchestra calls are refused.
    orchestra: Mutex<Option<OrchestraHandler>>,
    /// Who may ask anything at all: this chat's own helper (see `CallerAuth`).
    auth: CallerAuth,
    /// Answers the network_* tools (see network.rs); set on every chat.
    network: Mutex<Option<NetworkHandler>>,
    /// Set only while this chat's claude runs as a read-only agent: where its git tool runs (see read_git.rs). Every other
    /// chat's git calls are refused, whatever its helper offered.
    read_git: Mutex<Option<crate::read_git::Scope>>,
    /// The chat's provider's own Auto, when it has one Lantern runs (see judge.rs): set or cleared at every start.
    judge: Mutex<Option<Judge>>,
    /// What the user said in this chat lately, for a judge to read (see `note_user_text`).
    user_messages: Mutex<std::collections::VecDeque<String>>,
    /// What the user said in a thread's coordinator's chat, looked up when it is wanted (see `set_coordinator`). None for every
    /// chat that isn't a thread.
    coordinator: Mutex<Option<LeadWords>>,
}

/// What the user last said in a thread's coordinator's chat, oldest first, as that chat is when this is called (empty when the
/// thread has none now).
pub type LeadWords = Arc<dyn Fn() -> Vec<String> + Send + Sync>;

/// Whether the process with this pid, on the other end of the socket, is this chat's own helper. Every request is asked
/// it first: a permission card, an answer to AskUserQuestion, a reproduce request, a network or orchestra call. Who
/// connects is asked of the OS, because anything the helper could be handed to prove itself (a secret in its arguments,
/// its environment or a file) any other process of the user's could read too.
pub type CallerAuth = Arc<dyn Fn(u32) -> bool + Send + Sync>;

/// The helper of the claude whose pid `claude` holds (0: none is running): a process that claude started itself (not
/// through a shell or anything else in between) and that runs `exe`, the program the helper is (`lantern
/// --permission-helper`). A shell's single command can sit as close to claude as a direct child, which is why both are
/// asked. Anything else is refused, whatever it sends.
pub fn helper_of(claude: Arc<std::sync::atomic::AtomicU32>, exe: PathBuf) -> CallerAuth {
    let exe = std::fs::canonicalize(&exe).unwrap_or(exe);
    Arc::new(move |caller| {
        let parent = claude.load(Ordering::SeqCst);
        parent != 0 && crate::process::is_child_of(caller, parent) && crate::process::runs_program(caller, &exe)
    })
}

const NOT_READ_ONLY: &str = "git is only available to a read-only agent: this chat is not one, so it has no git tool.";
const NOT_AUTHORIZED: &str = "Not authorized: only this chat's own Lantern helper may ask.";

impl PermissionBridge {
    /// `auth` says which process may ask (see `CallerAuth`); every other one is refused.
    pub fn start(socket_path: PathBuf, sink: Sink, folder_rules: Arc<FolderRules>, auth: CallerAuth) -> std::io::Result<Arc<Self>> {
        let _ = std::fs::remove_file(&socket_path);
        let std_listener = std::os::unix::net::UnixListener::bind(&socket_path)?;
        // Only this user's processes may connect, whatever the directory's permissions are.
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&socket_path, std::fs::Permissions::from_mode(0o600))?;
        }
        std_listener.set_nonblocking(true)?;
        let bridge = Arc::new(Self {
            socket_path,
            pending: Mutex::new(HashMap::new()),
            run: run_id(),
            counter: AtomicU64::new(0),
            accept: Mutex::new(None),
            chat_rules: Mutex::new(Vec::new()),
            folder: Mutex::new(None),
            tweaks_folder: Mutex::new(None),
            project_folder: Mutex::new(None),
            folder_rules,
            orchestra: Mutex::new(None),
            auth,
            network: Mutex::new(None),
            read_git: Mutex::new(None),
            judge: Mutex::new(None),
            user_messages: Mutex::new(std::collections::VecDeque::new()),
            coordinator: Mutex::new(None),
        });
        let b = bridge.clone();
        let accept = tauri::async_runtime::spawn(async move {
            let Ok(listener) = UnixListener::from_std(std_listener) else { return };
            loop {
                match listener.accept().await {
                    Ok((stream, _)) => {
                        let (b, sink) = (b.clone(), sink.clone());
                        tokio::spawn(async move { b.handle(stream, sink).await });
                    }
                    // Usually out of file descriptors: back off and keep serving, or every later prompt is denied.
                    Err(_) => tokio::time::sleep(Duration::from_millis(100)).await,
                }
            }
        });
        *bridge.accept.lock().unwrap() = Some(accept);
        Ok(bridge)
    }

    async fn handle(&self, stream: UnixStream, sink: Sink) {
        // Who is calling, as the OS says (None where it can't).
        let peer = stream.peer_cred().ok().and_then(|c| c.pid()).and_then(|p| u32::try_from(p).ok());
        let (read, mut write) = stream.into_split();
        // Anyone else is answered no before a word they send is read: no card, no rule, no tool.
        if !peer.is_some_and(|pid| (self.auth)(pid)) {
            let resp = BridgeResponse { allow: false, message: Some(NOT_AUTHORIZED.into()), updated_input: None, failed: true };
            if let Ok(json) = serde_json::to_string(&resp) {
                let _ = write.write_all(format!("{json}\n").as_bytes()).await;
            }
            return;
        }
        let mut reader = BufReader::new(read.take(MAX_REQUEST));
        let mut line = String::new();
        match tokio::time::timeout(REQUEST_WAIT, reader.read_line(&mut line)).await {
            Ok(Ok(n)) if n > 0 => {}
            _ => return,
        }
        let Ok(mut req) = serde_json::from_str::<BridgeRequest>(&line) else { return };
        // An orchestra call is no permission prompt: it never becomes a card, and it is answered here.
        if req.orchestra {
            let orchestra = self.orchestra.lock().unwrap().clone();
            let resp = match orchestra {
                Some(handle) => handle(req.tool_name, req.input).await,
                None => BridgeResponse { allow: false, message: Some("This chat is not the Lead of a team.".into()), updated_input: None, failed: false },
            };
            if let Ok(json) = serde_json::to_string(&resp) {
                let _ = write.write_all(format!("{json}\n").as_bytes()).await;
            }
            return;
        }
        // A read-only agent's git call is run here, from its argument list: no shell, no card. Anyone else is refused.
        if req.git {
            let scope = self.read_git.lock().unwrap().clone();
            let resp = match scope {
                Some(scope) if req.tool_name == "git" => {
                    let result = tokio::task::spawn_blocking(move || crate::read_git::call(&scope, &req.input)).await.unwrap_or_else(|e| Err(e.to_string()));
                    let (allow, text) = match result {
                        Ok(text) => (true, text),
                        Err(text) => (false, text),
                    };
                    BridgeResponse { allow, message: Some(text), updated_input: None, failed: false }
                }
                _ => BridgeResponse { allow: false, message: Some(NOT_READ_ONLY.into()), updated_input: None, failed: false },
            };
            if let Ok(json) = serde_json::to_string(&resp) {
                let _ = write.write_all(format!("{json}\n").as_bytes()).await;
            }
            return;
        }
        // A network call reads the captured traffic for this chat's folder: no card either.
        if req.network {
            let handler = self.network.lock().unwrap().clone();
            let resp = match handler {
                Some(handle) => handle(self.folder(), req.tool_name, req.input).await,
                None => BridgeResponse { allow: false, message: Some("Lantern's network tools aren't ready in this chat.".into()), updated_input: None, failed: false },
            };
            if let Ok(json) = serde_json::to_string(&resp) {
                let _ = write.write_all(format!("{json}\n").as_bytes()).await;
            }
            return;
        }
        // A review_target call sets what the Changes pane compares: the window is told, and no card is shown.
        if req.review {
            let resp = match super::helper::ReviewTargetArgs::parse(&req.input) {
                Ok(target) => {
                    let says = target.says();
                    sink(UiEvent::ReviewTarget { pr: target.pr, base: target.base });
                    BridgeResponse { allow: true, message: Some(says), updated_input: None, failed: false }
                }
                Err(e) => BridgeResponse { allow: false, message: Some(e), updated_input: None, failed: false },
            };
            if let Ok(json) = serde_json::to_string(&resp) {
                let _ = write.write_all(format!("{json}\n").as_bytes()).await;
            }
            return;
        }
        // A Variations card: its pictures are read and shrunk now, once, and any that won't do (not a picture, outside the chat's
        // folder and the temp folders…) refuses the whole card, naming it. The card is told labels and sizes, never paths.
        let mut images = Vec::new();
        if req.tool_name == crate::shape::VARIATIONS {
            let folder = self.folder().map(PathBuf::from);
            let input = req.input.clone();
            let prepared = tokio::task::spawn_blocking(move || crate::shape_images::prepare_all(folder.as_deref(), &input)).await.unwrap_or_else(|e| Err(e.to_string()));
            match prepared {
                Ok((shown, pictures)) => {
                    req.input = shown;
                    images = pictures;
                }
                Err(why) => {
                    let resp = BridgeResponse { allow: false, message: Some(why), updated_input: None, failed: true };
                    if let Ok(json) = serde_json::to_string(&resp) {
                        let _ = write.write_all(format!("{json}\n").as_bytes()).await;
                    }
                    return;
                }
            }
        }
        // A Knobs card: the running app is reached now, once, and the card shows what it has declared. An app that isn't running, or
        // won't take Lantern's token, refuses the card here and says so (never a card with nothing behind it).
        let mut knobs = None;
        if req.tool_name == crate::shape::KNOBS {
            let folder = self.tweaks_folder.lock().unwrap().clone().or_else(crate::tweaks::data_folder);
            let opened = match crate::tweaks::KnobsArgs::parse(&req.input) {
                Ok(args) => match folder {
                    Some(folder) => crate::tweaks::open(&args, &folder).await,
                    None => Err("Lantern can't find your home folder.".to_string()),
                },
                Err(why) => Err(why),
            };
            match opened {
                Ok((shown, link)) => {
                    req.input = shown;
                    knobs = Some(crate::tweaks::KnobHold(Arc::new(link)));
                }
                Err(why) => {
                    let resp = BridgeResponse { allow: false, message: Some(why), updated_input: None, failed: true };
                    if let Ok(json) = serde_json::to_string(&resp) {
                        let _ = write.write_all(format!("{json}\n").as_bytes()).await;
                    }
                    return;
                }
            }
        }
        // The helper sends nothing after its request, so its read half only tells us when it has gone.
        let mut read = reader.into_inner().into_inner();
        let id = format!("perm-{}-{}", self.run, self.counter.fetch_add(1, Ordering::SeqCst) + 1);
        // Looked at again right before the answer, so a link swapped in while this was looking is caught where that's cheap.
        // That narrows the window; it doesn't close it, since the command runs after the answer (see rules::matches).
        let matched = self.rule_for(&req.tool_name, &req.input);
        let matched = matched.filter(|(_, rule)| self.rule_for(&req.tool_name, &req.input).is_some_and(|(_, again)| again == *rule));
        if let Some((scope, rule)) = matched {
            // A rule answers it: no card, and the tool gets its input as Claude sent it, not the resolved paths matched on.
            sink(UiEvent::PermissionAutoAllowed { request_id: id, tool_name: req.tool_name, input: req.input, scope, rule });
            let resp = BridgeResponse { allow: true, message: None, updated_input: None, failed: false };
            if let Ok(json) = serde_json::to_string(&resp) {
                let _ = write.write_all(format!("{json}\n").as_bytes()).await;
            }
            return;
        }
        // The provider's own Auto answers it if it can: allowed or denied with no card, or left to the user. A helper that goes
        // while it is being judged gets nothing (its claude has dropped the call).
        let judge = self.judge.lock().unwrap().clone().filter(|_| judge::judged_call(&req.tool_name, &req.input));
        let mut left_to_the_user: Option<(String, String)> = None;
        if let Some(judge) = judge {
            let asked = JudgeRequest { tool_name: req.tool_name.clone(), input: req.input.clone(), folder: self.folder(), user_messages: self.user_messages() };
            let verdict = tokio::select! {
                v = judge.judge(asked) => v,
                _ = closed(&mut read) => return,
            };
            let decided = match verdict {
                Verdict::Ask(why) => {
                    left_to_the_user = Some((judge.name(), why));
                    None
                }
                Verdict::Allow(reason) => Some((true, reason)),
                Verdict::Deny(reason) => Some((false, reason)),
            };
            if let Some((allow, reason)) = decided {
                let by = judge.name();
                let message = (!allow).then(|| format!("Denied by this chat's Auto ({by}): {reason} If the user wants it done, ask them in your message; don't try another way around it."));
                sink(UiEvent::PermissionJudged { request_id: id, tool_name: req.tool_name, input: req.input, by, allow, reason });
                let resp = BridgeResponse { allow, message, updated_input: None, failed: false };
                if let Ok(json) = serde_json::to_string(&resp) {
                    let _ = write.write_all(format!("{json}\n").as_bytes()).await;
                }
                return;
            }
        }
        let (tx, rx) = oneshot::channel();
        // A card for what a judge left to the user says so, and why.
        let shown = match left_to_the_user {
            Some((by, why)) => judge::with_judge_note(req.input, &by, &why),
            None => req.input,
        };
        let asked = Pending { request_id: id.clone(), tool_name: req.tool_name.clone(), input: shown.clone(), at: now_ms() };
        self.pending.lock().unwrap().insert(id.clone(), Waiting { tx, asked, images, knobs });
        sink(UiEvent::PermissionRequested { request_id: id.clone(), tool_name: req.tool_name, input: shown });
        tokio::select! {
            // A dropped sender (cancel_all) closes the connection; the helper then denies.
            resp = rx => {
                if let Ok(resp) = resp {
                    if let Ok(json) = serde_json::to_string(&resp) {
                        let _ = write.write_all(format!("{json}\n").as_bytes()).await;
                    }
                }
            }
            // The helper is gone (its claude dropped the call), so nobody can take the answer: the card goes.
            _ = closed(&mut read) => {
                self.pending.lock().unwrap().remove(&id);
                sink(UiEvent::PermissionWithdrawn { request_id: id });
            }
        }
    }

    /// Lets this chat's network_* calls through to `handler`.
    pub fn set_network(&self, handler: NetworkHandler) {
        *self.network.lock().unwrap() = Some(handler);
    }

    /// This chat's claude runs as a read-only agent whose git tool runs in `scope`, or (None) as anything else.
    pub fn set_read_git(&self, scope: Option<crate::read_git::Scope>) {
        *self.read_git.lock().unwrap() = scope;
    }

    /// The judge of this chat's provider's own Auto (see judge.rs), or (None) none: every request not answered by a rule is
    /// then the user's.
    pub fn set_auto_judge(&self, judge: Option<Judge>) {
        *self.judge.lock().unwrap() = judge;
    }

    /// The rule the user saved that allows this call, if any (see `rule_for`): for a chat whose agent asks in its own protocol,
    /// not through the helper (Antigravity's Auto, see provider/agy_auto.rs).
    pub fn saved_rule_for(&self, tool: &str, input: &Value) -> Option<(Scope, Rule)> {
        // Looked at twice, as the helper's requests are: a link swapped in while this was looking is caught where that's cheap.
        self.rule_for(tool, input).filter(|(_, rule)| self.rule_for(tool, input).is_some_and(|(_, again)| again == *rule))
    }

    /// What the user last said, oldest first: what a judge is told they want. In a thread that is what they said in its
    /// coordinator's chat, then what they said in the thread itself (never the coordinator's own brief: that is an agent's
    /// words, not theirs).
    pub fn user_messages(&self) -> Vec<String> {
        // Looked up now, not kept from when the thread started: a thread that was moved or whose coordinator was closed since
        // has no one's words but its own. Called with no lock of this bridge held.
        let lead = self.coordinator.lock().unwrap().clone();
        let mut said: Vec<String> = lead.map(|lead| lead()).unwrap_or_default();
        said.extend(self.said_here());
        let extra = said.len().saturating_sub(judge::USER_MESSAGES_KEPT);
        said.drain(..extra);
        said
    }

    /// What the user said in this chat itself: what a thread's judge reads of its coordinator's.
    pub fn said_here(&self) -> Vec<String> {
        self.user_messages.lock().unwrap().iter().cloned().collect()
    }

    /// Where this chat's judge finds what the user told its coordinator (None: this is not a thread): see `user_messages`.
    pub fn set_coordinator(&self, lead: Option<LeadWords>) {
        *self.coordinator.lock().unwrap() = lead;
    }

    /// The user said `text` in this chat: a judge reads the last few of these to know what they asked for.
    pub fn note_user_text(&self, text: &str) {
        let mut kept = self.user_messages.lock().unwrap();
        kept.push_back(judge::kept_message(text));
        while kept.len() > judge::USER_MESSAGES_KEPT {
            kept.pop_front();
        }
    }

    /// Makes this the main agent's bridge: its helper's orchestra tool calls go to `handler`.
    pub fn set_orchestra(&self, handler: OrchestraHandler) {
        *self.orchestra.lock().unwrap() = Some(handler);
    }

    /// Returns false if the request is unknown or already answered. `message` goes back to Claude (a deny reason,
    /// or the user's note on a reproduce request).
    /// `updated_input`: on allow, the tool's input as it should run (AskUserQuestion's, with the user's answers).
    pub fn respond(&self, request_id: &str, allow: bool, message: Option<String>, updated_input: Option<serde_json::Value>) -> bool {
        match self.pending.lock().unwrap().remove(request_id) {
            Some(waiting) => waiting.tx.send(BridgeResponse { allow, message, updated_input, failed: false }).is_ok(),
            None => false,
        }
    }

    /// A picture of a waiting Variations card, as it was shrunk when the card was asked (None once it is answered or withdrawn).
    pub fn pending_image(&self, request_id: &str, index: usize) -> Option<crate::shape_images::Prepared> {
        self.pending.lock().unwrap().get(request_id).and_then(|w| w.images.get(index).cloned())
    }

    /// A waiting Knobs card's connection to its app (None once it is answered, cancelled or withdrawn).
    pub fn knobs(&self, request_id: &str) -> Option<Arc<crate::tweaks::KnobLink>> {
        self.pending.lock().unwrap().get(request_id).and_then(|w| w.knobs.as_ref().map(|hold| hold.0.clone()))
    }

    /// Where Knobs cards look for a Simulator app (tests; the user's own folder otherwise).
    pub fn set_tweaks_folder(&self, folder: &Path) {
        *self.tweaks_folder.lock().unwrap() = Some(folder.to_path_buf());
    }

    /// Where an app's port and token are looked for: a test's folder, else the user's own.
    pub fn tweaks_dir(&self) -> Option<PathBuf> {
        self.tweaks_folder.lock().unwrap().clone().or_else(crate::tweaks::data_folder)
    }

    /// The prompts waiting for an answer, the oldest first.
    pub fn pending(&self) -> Vec<Pending> {
        let mut all: Vec<Pending> = self.pending.lock().unwrap().values().map(|w| w.asked.clone()).collect();
        all.sort_by(|a, b| a.at.cmp(&b.at).then_with(|| a.request_id.cmp(&b.request_id)));
        all
    }

    /// Denies every pending request (used when the session restarts or stops); returns the ids it dropped.
    pub fn cancel_all(&self) -> Vec<String> {
        self.pending.lock().unwrap().drain().map(|(id, _)| id).collect()
    }

    /// The chat is in this folder from now on: its folder rules apply.
    pub fn set_folder(&self, folder: &Path) {
        *self.folder.lock().unwrap() = Some(rules::folder_key(folder));
    }

    /// A thread's project: its coordinator's folder, whose saved rules apply to this chat's requests too (see `rule_for`).
    /// Set or cleared at every start, as `set_folder` is; None for every chat that isn't a thread.
    pub fn set_project_folder(&self, folder: Option<&Path>) {
        *self.project_folder.lock().unwrap() = folder.map(rules::folder_key);
    }

    pub fn folder(&self) -> Option<String> {
        self.folder.lock().unwrap().clone()
    }

    pub fn chat_rules(&self) -> Vec<Rule> {
        self.chat_rules.lock().unwrap().clone()
    }

    /// A new conversation starts in this chat, so its "this chat" rules go with the old one.
    pub fn clear_chat_rules(&self) {
        self.chat_rules.lock().unwrap().clear();
        // A new conversation: what the user asked for in the old one is no reason to allow anything now.
        self.user_messages.lock().unwrap().clear();
    }

    /// Makes a rule, if it's one `rules::validate` accepts. A folder rule needs the chat to have a folder.
    pub fn add_rule(&self, scope: Scope, rule: Rule) -> Result<(), String> {
        let rule = rules::validate(&rule)?;
        match scope {
            Scope::Chat => {
                let mut chat = self.chat_rules.lock().unwrap();
                if !chat.contains(&rule) {
                    chat.push(rule);
                }
            }
            Scope::Folder => self.folder_rules.add(&self.folder().ok_or("Open a folder first.")?, rule),
        }
        Ok(())
    }

    pub fn remove_chat_rule(&self, rule: &Rule) {
        self.chat_rules.lock().unwrap().retain(|r| r != rule);
    }

    /// The rule that allows this request, if any: this chat's first, then the chat folder's, then — a thread's — its
    /// project's folder's (see `set_project_folder`), whose Dir rules are not inherited.
    fn rule_for(&self, tool: &str, input: &Value) -> Option<(Scope, Rule)> {
        let input = rules::for_matching(tool, input);
        if let Some(rule) = self.chat_rules.lock().unwrap().iter().find(|r| rules::matches(r, tool, &input)) {
            return Some((Scope::Chat, rule.clone()));
        }
        if let Some(folder) = self.folder() {
            if let Some(rule) = self.folder_rules.for_folder(&folder).into_iter().find(|r| rules::matches(r, tool, &input)) {
                return Some((Scope::Folder, rule));
            }
        }
        // A thread's folder is its worktree, so the project's own folder's rules are checked too: the user saved them for
        // the project, and the thread works for it. A Dir rule is left out: it allows a path under the project's own
        // checkout, and the thread is not in it — its worktree is — so inheriting it would cover files the thread can't
        // reach. Only the command rules (Any, Exact, Prefix), which don't depend on the folder's own path, carry over.
        let project = self.project_folder.lock().unwrap().clone();
        project
            .and_then(|folder| {
                self.folder_rules
                    .for_folder(&folder)
                    .into_iter()
                    .filter(|r| !matches!(r.matcher, rules::Matcher::Dir { .. }))
                    .find(|r| rules::matches(r, tool, &input))
            })
            .map(|r| (Scope::Folder, r))
    }

    /// Stops accepting helpers and removes the socket (the chat is closing). The caller denies pending requests first.
    pub async fn close(&self) {
        let accept = self.accept.lock().unwrap().take();
        if let Some(accept) = accept {
            accept.abort();
            let _ = accept.await;
        }
        let _ = std::fs::remove_file(&self.socket_path);
    }
}

/// Resolves when the helper closes its end of the connection.
async fn closed(read: &mut OwnedReadHalf) {
    let mut buf = [0u8; 64];
    loop {
        match read.read(&mut buf).await {
            Ok(0) | Err(_) => return,
            Ok(_) => {}
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::permission::helper::ask_bridge;
    use serde_json::json;
    use std::time::Duration;
    use tokio::sync::mpsc;

    fn setup() -> (Arc<PermissionBridge>, mpsc::UnboundedReceiver<UiEvent>, tempfile::TempDir) {
        setup_with(this_process())
    }

    /// A bridge that lets in whom `auth` accepts.
    fn setup_with(auth: CallerAuth) -> (Arc<PermissionBridge>, mpsc::UnboundedReceiver<UiEvent>, tempfile::TempDir) {
        let dir = tempfile::tempdir().unwrap();
        let (tx, rx) = mpsc::unbounded_channel();
        let bridge = PermissionBridge::start(dir.path().join("b.sock"), Arc::new(move |ev| { let _ = tx.send(ev); }), Arc::new(FolderRules::load(None)), auth).unwrap();
        (bridge, rx, dir)
    }

    fn request() -> BridgeRequest {
        BridgeRequest::permission("Bash".into(), json!({"command": "npm test"}), Some("toolu_1".into()))
    }

    fn ask_in_background(bridge: &PermissionBridge) -> tokio::task::JoinHandle<BridgeResponse> {
        ask_tool_in_background(bridge, "Bash", json!({"command": "npm test"}))
    }

    fn ask_tool_in_background(bridge: &PermissionBridge, tool: &str, input: Value) -> tokio::task::JoinHandle<BridgeResponse> {
        let socket = bridge.socket_path.display().to_string();
        let req = BridgeRequest::permission(tool.into(), input, None);
        tokio::task::spawn_blocking(move || ask_bridge(Some(&socket), &req))
    }

    fn prefix_rule(text: &str) -> Rule {
        Rule { tool: "Bash".into(), matcher: rules::Matcher::Prefix { text: text.into() } }
    }

    async fn next_event(rx: &mut mpsc::UnboundedReceiver<UiEvent>) -> UiEvent {
        tokio::time::timeout(Duration::from_secs(5), rx.recv()).await.unwrap().unwrap()
    }

    async fn next_request_id(rx: &mut mpsc::UnboundedReceiver<UiEvent>) -> String {
        match next_event(rx).await {
            UiEvent::PermissionRequested { request_id, tool_name, input } => {
                assert_eq!(tool_name, "Bash");
                assert_eq!(input["command"], "npm test");
                request_id
            }
            other => panic!("unexpected {other:?}"),
        }
    }

    #[tokio::test]
    async fn allow_round_trip() {
        let (bridge, mut rx, _dir) = setup();
        let helper = ask_in_background(&bridge);
        let id = next_request_id(&mut rx).await;
        assert!(bridge.respond(&id, true, None, None));
        assert_eq!(helper.await.unwrap(), BridgeResponse { allow: true, message: None, updated_input: None, failed: false });
    }

    #[tokio::test]
    async fn deny_round_trip() {
        let (bridge, mut rx, _dir) = setup();
        let helper = ask_in_background(&bridge);
        let id = next_request_id(&mut rx).await;
        assert!(bridge.respond(&id, false, None, None));
        assert!(!helper.await.unwrap().allow);
    }

    #[tokio::test]
    async fn a_new_run_never_gives_a_prompt_an_id_an_earlier_one_gave() {
        // Lantern restarted: the chat's bridge is a new one, and its saved events still hold the last run's ids.
        let (first, mut rx, _dir) = setup();
        let helper = ask_in_background(&first);
        let earlier = next_request_id(&mut rx).await;
        assert!(first.respond(&earlier, true, None, None));
        helper.await.unwrap();
        let (again, mut rx, _dir2) = setup();
        let helper = ask_in_background(&again);
        let now = next_request_id(&mut rx).await;
        // Answered before it is checked: a helper still waiting would hold the test up instead of letting it fail.
        assert!(again.respond(&now, true, None, None));
        helper.await.unwrap();
        assert_ne!(now, earlier);
    }

    #[tokio::test]
    async fn a_pending_prompt_can_be_listed_with_what_it_asks_until_it_is_answered() {
        let (bridge, mut rx, _dir) = setup();
        assert!(bridge.pending().is_empty());
        let helper = ask_in_background(&bridge);
        let id = next_request_id(&mut rx).await;
        let listed = bridge.pending();
        assert_eq!(listed.len(), 1);
        assert_eq!((listed[0].request_id.as_str(), listed[0].tool_name.as_str(), listed[0].input["command"].as_str()), (id.as_str(), "Bash", Some("npm test")));
        assert!(listed[0].at > 0);
        assert!(bridge.respond(&id, true, None, None));
        assert!(bridge.pending().is_empty());
        helper.await.unwrap();
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn when_two_clients_answer_at_once_exactly_one_answer_counts() {
        for _ in 0..20 {
            let (bridge, mut rx, _dir) = setup();
            let helper = ask_in_background(&bridge);
            let id = next_request_id(&mut rx).await;
            let answers: Vec<_> = [true, false]
                .into_iter()
                .map(|allow| {
                    let (bridge, id) = (bridge.clone(), id.clone());
                    tokio::spawn(async move { (allow, bridge.respond(&id, allow, None, None)) })
                })
                .collect();
            let mut won = Vec::new();
            for a in answers {
                let (allow, ok) = a.await.unwrap();
                if ok {
                    won.push(allow);
                }
            }
            assert_eq!(won.len(), 1, "exactly one answer is taken");
            assert_eq!(helper.await.unwrap().allow, won[0], "and it is the one the helper gets");
        }
    }

    #[tokio::test]
    async fn cancelling_says_which_prompts_it_dropped_so_clients_can_be_told() {
        let (bridge, mut rx, _dir) = setup();
        let helper = ask_in_background(&bridge);
        let id = next_request_id(&mut rx).await;
        assert_eq!(bridge.cancel_all(), vec![id]);
        assert!(bridge.cancel_all().is_empty());
        let _ = helper.await;
    }

    #[tokio::test]
    async fn cancel_all_denies_pending() {
        let (bridge, mut rx, _dir) = setup();
        let helper = ask_in_background(&bridge);
        let id = next_request_id(&mut rx).await;
        bridge.cancel_all();
        let r = helper.await.unwrap();
        assert!(!r.allow);
        assert!(r.message.unwrap().contains("denied"));
        assert!(!bridge.respond(&id, true, None, None), "a cancelled request can't be answered");
    }

    #[tokio::test]
    async fn a_helper_that_goes_away_withdraws_its_prompt() {
        let (bridge, mut rx, _dir) = setup();
        let mut helper = UnixStream::connect(&bridge.socket_path).await.unwrap();
        helper.write_all(format!("{}\n", serde_json::to_string(&request()).unwrap()).as_bytes()).await.unwrap();
        let id = next_request_id(&mut rx).await;
        drop(helper);
        match tokio::time::timeout(Duration::from_secs(5), rx.recv()).await.unwrap().unwrap() {
            UiEvent::PermissionWithdrawn { request_id } => assert_eq!(request_id, id),
            other => panic!("unexpected {other:?}"),
        }
        assert!(!bridge.respond(&id, true, None, None), "a withdrawn prompt can't be answered");
    }

    #[tokio::test]
    async fn an_approval_always_shows_its_card_whatever_rules_there_are_and_a_cancelled_one_is_never_a_yes() {
        let (bridge, mut rx, dir) = setup();
        bridge.set_folder(dir.path());
        // No rule can be made for it, in either scope, so none can answer it.
        for tool in [crate::permission::helper::APPROVAL, "mcp__lantern__request_approval"] {
            for scope in [Scope::Chat, Scope::Folder] {
                assert!(bridge.add_rule(scope, Rule { tool: tool.into(), matcher: rules::Matcher::Any }).is_err(), "{tool}");
            }
        }
        assert!(bridge.chat_rules().is_empty());
        let input = json!({"action": "Merge PR #144", "details": "CI is green. <b>bold</b> **not markdown**"});
        let asked = ask_tool_in_background(&bridge, crate::permission::helper::APPROVAL, input.clone());
        let id = match next_event(&mut rx).await {
            UiEvent::PermissionRequested { request_id, tool_name, input: shown } => {
                assert_eq!((tool_name.as_str(), shown), ("Approval", input));
                request_id
            }
            other => panic!("unexpected {other:?}"),
        };
        // The chat is closed or the turn interrupted: the helper is told no, and the card can't be answered after.
        bridge.cancel_all();
        assert!(!asked.await.unwrap().allow);
        assert!(!bridge.respond(&id, true, None, None));
        // Answered by the user: the answer and their note come back as given.
        let asked = ask_tool_in_background(&bridge, "Approval", json!({"action": "Push tag v1"}));
        let id = match next_event(&mut rx).await {
            UiEvent::PermissionRequested { request_id, .. } => request_id,
            other => panic!("unexpected {other:?}"),
        };
        assert!(bridge.respond(&id, true, Some("go ahead".into()), None));
        assert_eq!(asked.await.unwrap(), BridgeResponse { allow: true, message: Some("go ahead".into()), updated_input: None, failed: false });
    }

    /// A 1 x 1 PNG, written into `dir`.
    fn dot(dir: &Path, name: &str) -> String {
        use base64::Engine;
        let png = base64::engine::general_purpose::STANDARD.decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==").unwrap();
        std::fs::write(dir.join(name), png).unwrap();
        dir.join(name).display().to_string()
    }

    #[tokio::test]
    async fn a_variations_card_shows_labels_and_sizes_never_paths_keeps_the_pictures_until_answered_and_is_the_users_alone() {
        let (bridge, mut rx, dir) = setup();
        bridge.set_folder(dir.path());
        for scope in [Scope::Chat, Scope::Folder] {
            assert!(bridge.add_rule(scope, Rule { tool: crate::shape::VARIATIONS.into(), matcher: rules::Matcher::Any }).is_err());
        }
        let (a, b) = (dot(dir.path(), "a.png"), dot(dir.path(), "b.png"));
        let asked = ask_tool_in_background(&bridge, crate::shape::VARIATIONS, json!({"title": "Corners", "variations": [{"label": "A", "image_path": a, "note": "now"}, {"label": "B", "image_path": b}]}));
        let id = match next_event(&mut rx).await {
            UiEvent::PermissionRequested { request_id, tool_name, input } => {
                assert_eq!(tool_name, "Variations");
                assert_eq!(input, json!({"title": "Corners", "variations": [{"label": "A", "width": 1, "height": 1, "note": "now"}, {"label": "B", "width": 1, "height": 1}]}));
                request_id
            }
            other => panic!("unexpected {other:?}"),
        };
        assert_eq!(bridge.pending()[0].input["variations"][0]["label"], "A", "a phone that comes later is shown the same card");
        let picture = bridge.pending_image(&id, 1).expect("the picture is kept for the card");
        assert_eq!((picture.width, picture.height), (1, 1));
        assert!(bridge.pending_image(&id, 2).is_none() && bridge.pending_image("perm-nope", 0).is_none());
        let answer = r#"{"choice":"use","index":0}"#;
        assert!(bridge.respond(&id, true, Some(answer.into()), None));
        assert_eq!(asked.await.unwrap(), BridgeResponse { allow: true, message: Some(answer.into()), updated_input: None, failed: false });
        assert!(bridge.pending_image(&id, 0).is_none(), "once answered the pictures are dropped");
    }

    #[tokio::test]
    async fn a_variations_card_with_a_picture_that_will_not_do_is_refused_at_once_with_no_card_and_says_which() {
        let (bridge, mut rx, dir) = setup();
        bridge.set_folder(dir.path());
        let good = dot(dir.path(), "a.png");
        std::fs::write(dir.path().join("notes.png"), "not a picture").unwrap();
        for (path, says) in [
            (dir.path().join("notes.png").display().to_string(), "isn't a picture"),
            (dir.path().join("gone.png").display().to_string(), "isn't a file Lantern can read"),
            ("/etc/hosts".to_string(), "inside this chat's folder or in /tmp"),
        ] {
            let r = ask_tool_in_background(&bridge, crate::shape::VARIATIONS, json!({"title": "t", "variations": [{"label": "A", "image_path": good}, {"label": "B", "image_path": path}]})).await.unwrap();
            assert!(!r.allow && r.failed, "{path}");
            assert!(r.message.unwrap().contains(says), "{path}");
        }
        assert!(bridge.pending().is_empty());
        assert!(rx.try_recv().is_err(), "no card was shown");
    }

    #[tokio::test]
    async fn a_variations_card_that_is_cancelled_or_withdrawn_drops_its_pictures() {
        let (bridge, mut rx, dir) = setup();
        bridge.set_folder(dir.path());
        let a = dot(dir.path(), "a.png");
        let input = json!({"title": "t", "variations": [{"label": "A", "image_path": a}, {"label": "B", "image_path": a}]});
        let asked = ask_tool_in_background(&bridge, crate::shape::VARIATIONS, input.clone());
        let id = match next_event(&mut rx).await {
            UiEvent::PermissionRequested { request_id, .. } => request_id,
            other => panic!("unexpected {other:?}"),
        };
        assert!(bridge.pending_image(&id, 0).is_some());
        assert_eq!(bridge.cancel_all(), vec![id.clone()]);
        assert!(bridge.pending_image(&id, 0).is_none());
        assert!(!asked.await.unwrap().allow);
        // The helper goes away: the card is withdrawn, and the pictures with it.
        let mut helper = UnixStream::connect(&bridge.socket_path).await.unwrap();
        let req = BridgeRequest::permission(crate::shape::VARIATIONS.into(), input, None);
        helper.write_all(format!("{}\n", serde_json::to_string(&req).unwrap()).as_bytes()).await.unwrap();
        let id = match next_event(&mut rx).await {
            UiEvent::PermissionRequested { request_id, .. } => request_id,
            other => panic!("unexpected {other:?}"),
        };
        assert!(bridge.pending_image(&id, 0).is_some());
        drop(helper);
        match next_event(&mut rx).await {
            UiEvent::PermissionWithdrawn { request_id } => assert_eq!(request_id, id),
            other => panic!("unexpected {other:?}"),
        }
        assert!(bridge.pending_image(&id, 0).is_none());
    }

    use crate::tweaks::testing::{fake_app, running, two_knobs};

    async fn wait_for(what: &str, mut ok: impl FnMut() -> bool) {
        for _ in 0..100 {
            if ok() {
                return;
            }
            tokio::time::sleep(std::time::Duration::from_millis(20)).await;
        }
        panic!("{what}");
    }

    #[tokio::test]
    async fn a_knobs_card_lists_the_running_apps_knobs_turns_them_and_keep_leaves_the_app_as_set() {
        let (bridge, mut rx, _dir) = setup();
        for scope in [Scope::Chat, Scope::Folder] {
            assert!(bridge.add_rule(scope, Rule { tool: crate::shape::KNOBS.into(), matcher: rules::Matcher::Any }).is_err());
        }
        let app = fake_app("secret", two_knobs()).await;
        let tweaks = tempfile::tempdir().unwrap();
        running(tweaks.path(), app.port, "secret");
        bridge.set_tweaks_folder(tweaks.path());
        let asked = ask_tool_in_background(&bridge, crate::shape::KNOBS, json!({"app": "com.example.App", "title": "Card"}));
        let id = match next_event(&mut rx).await {
            UiEvent::PermissionRequested { request_id, tool_name, input } => {
                assert_eq!(tool_name, "Knobs");
                assert_eq!((input["title"].as_str(), input["app"].as_str(), input["tweaks"].as_array().map(Vec::len)), (Some("Card"), Some("Example"), Some(2)));
                assert!(!input.to_string().contains("secret") && !input.to_string().contains(&tweaks.path().display().to_string()), "no token or path in the card");
                request_id
            }
            other => panic!("unexpected {other:?}"),
        };
        let link = bridge.knobs(&id).expect("the card holds its connection");
        assert_eq!(link.set("Card radius", 24.0).await, Ok(24.0));
        assert!(bridge.knobs("perm-nope").is_none());
        let values = link.keep().await.unwrap();
        assert_eq!(values[0], ("Card radius".to_string(), 24.0));
        let answer = crate::tweaks::keep_message(&values, false);
        let answered = bridge.respond(&id, true, Some(answer.clone()), None);
        assert!(answered);
        crate::shape::card_done(Some(link), true, answered);
        assert_eq!(asked.await.unwrap(), BridgeResponse { allow: true, message: Some(answer), updated_input: None, failed: false });
        assert!(bridge.knobs(&id).is_none(), "once answered the connection is let go");
        tokio::time::sleep(std::time::Duration::from_millis(150)).await;
        assert_eq!(app.sets.lock().unwrap().len(), 1, "a kept card puts nothing back");
    }

    #[tokio::test]
    async fn keeping_a_knobs_card_takes_the_values_from_the_app_never_from_who_answered() {
        let (bridge, mut rx, _dir) = setup();
        let app = fake_app("secret", two_knobs()).await;
        let tweaks = tempfile::tempdir().unwrap();
        running(tweaks.path(), app.port, "secret");
        bridge.set_tweaks_folder(tweaks.path());
        let asked = ask_tool_in_background(&bridge, crate::shape::KNOBS, json!({"app": "com.example.App"}));
        let id = match next_event(&mut rx).await {
            UiEvent::PermissionRequested { request_id, .. } => request_id,
            other => panic!("unexpected {other:?}"),
        };
        bridge.knobs(&id).unwrap().set("Card radius", 21.0).await.unwrap();
        let card = bridge.pending().into_iter().find(|p| p.request_id == id).unwrap();
        let link = bridge.knobs(&id);
        // A plain Allow, a made-up message, or values a client claims are not a keep.
        for bad in [None, Some("yes"), Some(r#"{"choice":"use","index":0}"#)] {
            assert!(crate::shape::card_answer(&bridge, &card, true, bad).await.is_err(), "{bad:?}");
        }
        // Keep: whatever values a client sent, the card's answer is where the app is.
        let said = crate::shape::card_answer(&bridge, &card, true, Some(r#"{"choice":"keep","values":{"Card radius":999}}"#)).await.unwrap().unwrap();
        assert_eq!(crate::tweaks::KnobsAnswer::parse(&said).unwrap().values, vec![("Card radius".to_string(), 21.0), ("Padding".to_string(), 16.0)]);
        // A close is always fine and says nothing.
        assert_eq!(crate::shape::card_answer(&bridge, &card, false, None).await, Ok(None));
        let answered = bridge.respond(&id, true, Some(said), None);
        assert!(answered);
        crate::shape::card_done(link, true, answered);
        assert!(asked.await.unwrap().allow);
    }

    #[tokio::test]
    async fn a_keep_that_loses_to_a_close_leaves_the_app_put_back_and_one_that_wins_leaves_it_as_set() {
        let (bridge, mut rx, _dir) = setup();
        let app = fake_app("secret", two_knobs()).await;
        let tweaks = tempfile::tempdir().unwrap();
        running(tweaks.path(), app.port, "secret");
        bridge.set_tweaks_folder(tweaks.path());
        let asked = ask_tool_in_background(&bridge, crate::shape::KNOBS, json!({"app": "com.example.App"}));
        let id = match next_event(&mut rx).await {
            UiEvent::PermissionRequested { request_id, .. } => request_id,
            other => panic!("unexpected {other:?}"),
        };
        bridge.knobs(&id).unwrap().set("Card radius", 30.0).await.unwrap();
        // The Mac and the phone answer at once: the phone's Keep reads the values, the Mac's Close gets in first.
        let card = bridge.pending().into_iter().find(|p| p.request_id == id).unwrap();
        let link = bridge.knobs(&id);
        let said = crate::shape::card_answer(&bridge, &card, true, Some(r#"{"choice":"keep"}"#)).await.unwrap().unwrap();
        assert!(bridge.respond(&id, false, None, None), "Close won");
        let answered = bridge.respond(&id, true, Some(said), None);
        assert!(!answered, "the Keep came too late");
        crate::shape::card_done(link, true, answered);
        assert!(!asked.await.unwrap().allow);
        wait_for("a Close that won puts the knobs back whatever Keep read", || app.sets.lock().unwrap().iter().any(|s| s.0 == "Card radius" && s.1 == 18.0)).await;
    }

    #[tokio::test]
    async fn closing_a_knobs_card_stops_its_replays_and_puts_the_knobs_back_at_once() {
        let (bridge, mut rx, _dir) = setup();
        let app = fake_app("secret", two_knobs()).await;
        let tweaks = tempfile::tempdir().unwrap();
        running(tweaks.path(), app.port, "secret");
        bridge.set_tweaks_folder(tweaks.path());
        let asked = ask_tool_in_background(&bridge, crate::shape::KNOBS, json!({"app": "com.example.App"}));
        let id = match next_event(&mut rx).await {
            UiEvent::PermissionRequested { request_id, .. } => request_id,
            other => panic!("unexpected {other:?}"),
        };
        bridge.knobs(&id).unwrap().set("Card radius", 30.0).await.unwrap();
        // One replay being filmed, a second waiting its turn.
        *app.film_delay.lock().unwrap() = std::time::Duration::from_secs(3);
        let look = || {
            let link = bridge.knobs(&id).unwrap();
            tokio::spawn(async move { link.replayed(false).await })
        };
        let (running_look, waiting_look) = (look(), look());
        tokio::time::sleep(std::time::Duration::from_millis(300)).await;
        let closed = std::time::Instant::now();
        assert!(bridge.respond(&id, false, None, None));
        wait_for("the knobs are put back", || app.sets.lock().unwrap().iter().any(|s| s.0 == "Card radius" && s.1 == 18.0)).await;
        assert!(running_look.await.unwrap().is_err());
        assert!(waiting_look.await.unwrap().is_err());
        assert!(closed.elapsed() < std::time::Duration::from_millis(1500), "waited for the film: {:?}", closed.elapsed());
        assert!(!asked.await.unwrap().allow);
        // Once only: nothing is put back again when the last of it is let go, so a new card's turns are left alone.
        let puts = app.sets.lock().unwrap().len();
        assert_eq!(puts, 3, "{:?}", app.sets.lock().unwrap());
        tokio::time::sleep(std::time::Duration::from_secs(3)).await;
        assert_eq!(app.sets.lock().unwrap().len(), puts);
        assert_eq!(app.ops.lock().unwrap().iter().filter(|o| *o == "film").count(), 1, "the waiting one never reached the app");
    }

    /// Counts the connections made to a port on this machine.
    async fn watch_port() -> (u16, std::sync::Arc<std::sync::atomic::AtomicUsize>) {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let count = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let seen = count.clone();
        tokio::spawn(async move {
            while let Ok((stream, _)) = listener.accept().await {
                seen.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                drop(stream);
            }
        });
        (port, count)
    }

    #[tokio::test]
    async fn a_variations_card_keeps_which_app_shows_a_version_so_a_tap_names_its_view_after_the_answer() {
        let (bridge, mut rx, dir) = setup();
        bridge.set_folder(dir.path());
        let app = fake_app("secret", two_knobs()).await;
        let tweaks = tempfile::tempdir().unwrap();
        running(tweaks.path(), app.port, "secret");
        bridge.set_tweaks_folder(tweaks.path());
        let (a, b) = (dot(dir.path(), "a.png"), dot(dir.path(), "b.png"));
        // What the helper sends after it has read the call (the version is its place in the list).
        // The call as the model makes it (the version is a label), read and sent on exactly as the helper does.
        let call = crate::shape::VariationsArgs::parse(&json!({"title": "Ring", "variations": [{"label": "A", "image_path": a}, {"label": "B", "image_path": b}], "running": {"app": "com.example.App", "variation": "B"}})).unwrap().input();
        let asked = ask_tool_in_background(&bridge, crate::shape::VARIATIONS, call);
        let id = match next_event(&mut rx).await {
            UiEvent::PermissionRequested { request_id, input, .. } => {
                assert_eq!(input["running"], json!({"app": "com.example.App", "variation": 1}), "the card still knows which app shows which version");
                assert!(!input.to_string().contains("secret") && !input.to_string().contains(&dir.path().display().to_string()));
                request_id
            }
            other => panic!("unexpected {other:?}"),
        };
        let card = bridge.pending().into_iter().find(|p| p.request_id == id).unwrap();
        // A tap on the running version is asked of the app, as the real answer path does it.
        let tap = json!({"choice": "none", "note": "too thick", "point": {"variation": 1, "x": 0.2, "y": 0.5}}).to_string();
        let said = crate::shape::card_answer(&bridge, &card, true, Some(&tap)).await.unwrap().expect("the view is added");
        let answer: crate::shape::VariationsAnswer = serde_json::from_str(&said).unwrap();
        assert_eq!(answer.view.unwrap().name, "Ring");
        // A tap on the other version names nothing.
        let other = json!({"choice": "none", "point": {"variation": 0, "x": 0.2, "y": 0.5}}).to_string();
        assert_eq!(crate::shape::card_answer(&bridge, &card, true, Some(&other)).await, Ok(None));
        assert!(bridge.respond(&id, true, Some(said), None));
        assert!(asked.await.unwrap().allow);
    }

    #[tokio::test]
    async fn a_variations_card_for_an_app_at_an_address_the_user_never_listed_dials_nothing_before_or_after_the_answer() {
        let (bridge, mut rx, dir) = setup();
        bridge.set_folder(dir.path());
        let tweaks = tempfile::tempdir().unwrap();
        bridge.set_tweaks_folder(tweaks.path());
        let (port, connections) = watch_port().await;
        let (a, b) = (dot(dir.path(), "a.png"), dot(dir.path(), "b.png"));
        let call = crate::shape::VariationsArgs::parse(&json!({"title": "Ring", "variations": [{"label": "A", "image_path": a}, {"label": "B", "image_path": b}], "running": {"app": "com.example.App", "variation": "a", "host": "127.0.0.1", "port": port}})).unwrap().input();
        let asked = ask_tool_in_background(&bridge, crate::shape::VARIATIONS, call);
        let id = match next_event(&mut rx).await {
            UiEvent::PermissionRequested { request_id, input, .. } => {
                assert_eq!(input["running"]["host"], "127.0.0.1");
                request_id
            }
            other => panic!("unexpected {other:?}"),
        };
        let card = bridge.pending().into_iter().find(|p| p.request_id == id).unwrap();
        let tap = json!({"choice": "none", "point": {"variation": 0, "x": 0.2, "y": 0.5}}).to_string();
        assert_eq!(crate::shape::card_answer(&bridge, &card, true, Some(&tap)).await, Ok(None));
        tokio::time::sleep(std::time::Duration::from_millis(150)).await;
        assert_eq!(connections.load(std::sync::atomic::Ordering::SeqCst), 0, "an address that is not in tokens.json is never dialled");
        assert!(bridge.respond(&id, true, Some(tap), None));
        assert!(asked.await.unwrap().allow);
    }

    #[tokio::test]
    async fn a_variations_card_that_names_a_running_app_badly_is_refused_at_once() {
        let (bridge, mut rx, dir) = setup();
        bridge.set_folder(dir.path());
        let (a, b) = (dot(dir.path(), "a.png"), dot(dir.path(), "b.png"));
        let versions = json!([{"label": "A", "image_path": a}, {"label": "B", "image_path": b}]);
        for running in [json!({"app": "../../etc", "variation": 0}), json!({"app": "com.example.App", "variation": 5}), json!({"app": "com.example.App", "variation": 0, "host": "192.168.1.5"}), json!("com.example.App")] {
            let r = ask_tool_in_background(&bridge, crate::shape::VARIATIONS, json!({"title": "t", "variations": versions, "running": running})).await.unwrap();
            assert!(!r.allow && r.failed, "{running}");
        }
        assert!(bridge.pending().is_empty());
        assert!(rx.try_recv().is_err(), "no card was shown");
    }

    #[tokio::test]
    async fn a_knobs_card_that_is_closed_cancelled_or_withdrawn_puts_the_app_back_as_it_was() {
        let (bridge, mut rx, _dir) = setup();
        let app = fake_app("secret", two_knobs()).await;
        let tweaks = tempfile::tempdir().unwrap();
        running(tweaks.path(), app.port, "secret");
        bridge.set_tweaks_folder(tweaks.path());
        let input = json!({"app": "com.example.App"});
        // Closed by the user.
        let asked = ask_tool_in_background(&bridge, crate::shape::KNOBS, input.clone());
        let id = match next_event(&mut rx).await {
            UiEvent::PermissionRequested { request_id, .. } => request_id,
            other => panic!("unexpected {other:?}"),
        };
        bridge.knobs(&id).unwrap().set("Card radius", 30.0).await.unwrap();
        assert!(bridge.respond(&id, false, None, None));
        assert!(!asked.await.unwrap().allow);
        wait_for("the closed card puts the knobs back", || app.sets.lock().unwrap().iter().filter(|s| s.1 == 18.0).count() == 1).await;
        // The chat stops.
        let asked = ask_tool_in_background(&bridge, crate::shape::KNOBS, input.clone());
        let id = match next_event(&mut rx).await {
            UiEvent::PermissionRequested { request_id, .. } => request_id,
            other => panic!("unexpected {other:?}"),
        };
        bridge.knobs(&id).unwrap().set("Padding", 27.0).await.unwrap();
        assert_eq!(bridge.cancel_all(), vec![id.clone()]);
        assert!(!asked.await.unwrap().allow);
        wait_for("the cancelled card puts the knobs back", || app.sets.lock().unwrap().iter().filter(|s| s.0 == "Padding" && s.1 == 16.0).count() == 1).await;
        // The helper goes away.
        let mut helper = UnixStream::connect(&bridge.socket_path).await.unwrap();
        let req = BridgeRequest::permission(crate::shape::KNOBS.into(), input, None);
        helper.write_all(format!("{}\n", serde_json::to_string(&req).unwrap()).as_bytes()).await.unwrap();
        let id = match next_event(&mut rx).await {
            UiEvent::PermissionRequested { request_id, .. } => request_id,
            other => panic!("unexpected {other:?}"),
        };
        bridge.knobs(&id).unwrap().set("Card radius", 5.0).await.unwrap();
        drop(helper);
        match next_event(&mut rx).await {
            UiEvent::PermissionWithdrawn { request_id } => assert_eq!(request_id, id),
            other => panic!("unexpected {other:?}"),
        }
        wait_for("the withdrawn card puts the knobs back", || app.sets.lock().unwrap().iter().filter(|s| s.0 == "Card radius" && s.1 == 18.0).count() == 2).await;
    }

    #[tokio::test]
    async fn a_knobs_card_for_an_app_that_is_not_running_is_refused_at_once_with_no_card_and_says_so() {
        let (bridge, mut rx, _dir) = setup();
        let tweaks = tempfile::tempdir().unwrap();
        bridge.set_tweaks_folder(tweaks.path());
        let r = ask_tool_in_background(&bridge, crate::shape::KNOBS, json!({"app": "com.example.App"})).await.unwrap();
        assert!(!r.allow && r.failed);
        assert!(r.message.unwrap().contains("isn't running"));
        let r = ask_tool_in_background(&bridge, crate::shape::KNOBS, json!({"app": "../../etc"})).await.unwrap();
        assert!(!r.allow && r.failed);
        assert!(bridge.pending().is_empty());
        assert!(rx.try_recv().is_err(), "no card was shown");
    }

    fn orchestra_call() -> BridgeRequest {
        BridgeRequest { tool_name: "list_threads".into(), input: json!({}), tool_use_id: None, orchestra: true, network: false, review: false, git: false }
    }

    #[tokio::test]
    async fn a_network_call_is_answered_with_the_chats_folder_and_never_shows_a_card() {
        let (bridge, mut rx, dir) = setup();
        bridge.set_folder(dir.path());
        let seen = Arc::new(Mutex::new(None));
        let saw = seen.clone();
        bridge.set_network(Arc::new(move |folder, tool, _| {
            *saw.lock().unwrap() = Some((folder, tool));
            Box::pin(async { BridgeResponse { allow: true, message: Some("3 requests".into()), updated_input: None, failed: false } })
        }));
        let socket = bridge.socket_path.display().to_string();
        let call = BridgeRequest { tool_name: "network_requests".into(), input: json!({}), tool_use_id: None, orchestra: false, network: true, review: false, git: false };
        let reply = tokio::task::spawn_blocking(move || ask_bridge(Some(&socket), &call)).await.unwrap();
        assert_eq!(reply.message.as_deref(), Some("3 requests"));
        assert_eq!(seen.lock().unwrap().clone(), Some((Some(rules::folder_key(dir.path())), "network_requests".to_string())));
        assert!(tokio::time::timeout(Duration::from_millis(100), rx.recv()).await.is_err(), "no card");
    }

    fn git_call(input: Value) -> BridgeRequest {
        BridgeRequest { tool_name: "git".into(), input, tool_use_id: None, orchestra: false, network: false, review: false, git: true }
    }

    /// A folder with a repository in it, and one commit.
    fn project_with_a_commit(dir: &Path) -> PathBuf {
        let root = std::fs::canonicalize(dir).unwrap().join("project");
        std::fs::create_dir_all(&root).unwrap();
        for list in [&["init", "-q"][..], &["add", "."], &["commit", "-q", "--allow-empty", "-m", "first commit"]] {
            let out = std::process::Command::new("git").arg("-C").arg(&root).args(["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false"]).args(list).output().unwrap();
            assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
        }
        root
    }

    #[tokio::test]
    async fn a_git_call_is_refused_for_any_chat_that_is_not_a_read_only_agent_and_runs_nothing() {
        // The default chat, whatever its helper offered: the app decides from how it started this chat's claude.
        let (bridge, mut rx, dir) = setup();
        let project = project_with_a_commit(dir.path());
        bridge.set_folder(&project);
        let socket = bridge.socket_path.display().to_string();
        let target = dir.path().join("written.txt");
        for input in [json!({"args": ["log", "--oneline"]}), json!({"args": ["diff", format!("--output={}", target.display())]}), json!({"args": ["log"], "repo": project.display().to_string()})] {
            let (socket, req) = (socket.clone(), git_call(input));
            let reply = tokio::task::spawn_blocking(move || ask_bridge(Some(&socket), &req)).await.unwrap();
            assert!(!reply.allow && !reply.failed, "{reply:?}");
            assert!(reply.message.unwrap().contains("only available to a read-only agent"));
        }
        assert!(!target.exists());
        // It stops being one when the chat's claude is started as something else.
        bridge.set_read_git(Some(crate::read_git::Scope { folder: project.clone(), path_env: None }));
        bridge.set_read_git(None);
        let socket2 = socket.clone();
        let reply = tokio::task::spawn_blocking(move || ask_bridge(Some(&socket2), &git_call(json!({"args": ["log"]})))).await.unwrap();
        assert!(!reply.allow);
        assert!(tokio::time::timeout(Duration::from_millis(100), rx.recv()).await.is_err(), "a card was shown");
    }

    #[tokio::test]
    async fn a_read_only_agents_git_call_runs_read_only_git_in_its_folder_and_shows_no_card() {
        let (bridge, mut rx, dir) = setup();
        let project = project_with_a_commit(dir.path());
        bridge.set_read_git(Some(crate::read_git::Scope { folder: project.clone(), path_env: None }));
        let socket = bridge.socket_path.display().to_string();
        let ask = |input: Value| {
            let (socket, req) = (socket.clone(), git_call(input));
            async move { tokio::task::spawn_blocking(move || ask_bridge(Some(&socket), &req)).await.unwrap() }
        };
        let reply = ask(json!({"args": ["log", "--oneline", "-5"]})).await;
        assert!(reply.allow && reply.message.as_deref().unwrap().contains("first commit"), "{reply:?}");
        // What would write, run a program or leave the project is refused with its reason, and nothing happens.
        let target = dir.path().join("written.txt");
        for (input, why) in [
            (json!({"args": ["diff", format!("--output={}", target.display())]}), "refused"),
            (json!({"args": ["branch", "created"]}), "listing form"),
            (json!({"args": ["config", "user.name", "x"]}), "is not available"),
            (json!({"args": ["-c", "core.pager=sh", "log"]}), "subcommand"),
            (json!({"args": "log"}), "array of strings"),
            (json!({"args": ["log"], "repo": dir.path().display().to_string()}), "not in this project's repository"),
        ] {
            let reply = ask(input.clone()).await;
            assert!(!reply.allow, "{input}");
            assert!(reply.message.as_deref().unwrap().contains(why), "{input}: {reply:?}");
        }
        assert!(!target.exists());
        let branches = ask(json!({"args": ["branch", "--list"]})).await;
        assert!(!branches.message.unwrap().contains("created"));
        assert!(tokio::time::timeout(Duration::from_millis(100), rx.recv()).await.is_err(), "a card was shown");
    }

    #[tokio::test]
    async fn a_review_target_call_tells_the_window_what_to_compare_and_never_shows_a_card() {
        let (bridge, mut rx, _dir) = setup();
        let socket = bridge.socket_path.display().to_string();
        let call = |input: Value| BridgeRequest { tool_name: "review_target".into(), input, tool_use_id: None, orchestra: false, network: false, review: true, git: false };
        let ask = |req: BridgeRequest| {
            let socket = socket.clone();
            async move { tokio::task::spawn_blocking(move || ask_bridge(Some(&socket), &req)).await.unwrap() }
        };
        let reply = ask(call(json!({"pr": 512}))).await;
        assert!(reply.allow && reply.message.unwrap().contains("#512"));
        assert_eq!(next_event(&mut rx).await, UiEvent::ReviewTarget { pr: Some(512), base: None });
        let reply = ask(call(json!({"base": "feat/core"}))).await;
        assert!(reply.allow);
        assert_eq!(next_event(&mut rx).await, UiEvent::ReviewTarget { pr: None, base: Some("feat/core".into()) });
        // What the app can't use is refused, and the window hears nothing.
        let reply = ask(call(json!({"base": "--output=x"}))).await;
        assert!(!reply.allow && !reply.failed);
        assert!(tokio::time::timeout(Duration::from_millis(100), rx.recv()).await.is_err());
    }

    /// Accepts the test's own process, which is what connects in these tests (the helper runs in-process).
    fn this_process() -> CallerAuth {
        Arc::new(|pid| pid == std::process::id())
    }

    #[tokio::test]
    async fn the_socket_is_for_this_user_only() {
        use std::os::unix::fs::PermissionsExt;
        let (bridge, _rx, _dir) = setup();
        assert_eq!(std::fs::metadata(&bridge.socket_path).unwrap().permissions().mode() & 0o777, 0o600);
    }

    #[tokio::test]
    async fn a_request_from_a_process_that_is_not_the_chats_helper_is_refused_before_anything_sees_it() {
        // The chat's claude is some other process: this one (a stand-in for any other process of the user's) is not its child.
        let (bridge, mut rx, dir) = setup_with(Arc::new(|pid| crate::process::descends_from(pid, 1_999_999)));
        bridge.set_folder(dir.path());
        let reached = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let (seen, seen_net) = (reached.clone(), reached.clone());
        bridge.set_orchestra(Arc::new(move |_, _| {
            seen.store(true, Ordering::SeqCst);
            Box::pin(async { BridgeResponse { allow: true, message: Some("ran".into()), updated_input: None, failed: false } })
        }));
        bridge.set_network(Arc::new(move |_, _, _| {
            seen_net.store(true, Ordering::SeqCst);
            Box::pin(async { BridgeResponse { allow: true, message: Some("ran".into()), updated_input: None, failed: false } })
        }));
        // Even a request a rule would allow.
        bridge.add_rule(Scope::Chat, prefix_rule("npm test")).unwrap();
        let socket = bridge.socket_path.display().to_string();
        let network = BridgeRequest { tool_name: "network_requests".into(), input: json!({}), tool_use_id: None, orchestra: false, network: true, review: false, git: false };
        let reproduce = BridgeRequest::permission("reproduce".into(), json!({"steps": "x"}), None);
        let question = BridgeRequest::permission("AskUserQuestion".into(), json!({"questions": []}), None);
        let review = BridgeRequest { tool_name: "review_target".into(), input: json!({"pr": 1}), tool_use_id: None, orchestra: false, network: false, review: true, git: false };
        bridge.set_read_git(Some(crate::read_git::Scope { folder: dir.path().to_path_buf(), path_env: None }));
        for req in [orchestra_call(), network, request(), reproduce, question, review, git_call(json!({"args": ["status"]}))] {
            let socket = socket.clone();
            let reply = tokio::task::spawn_blocking(move || ask_bridge(Some(&socket), &req)).await.unwrap();
            // Refused: told so, or (when the bridge hangs up before it has read the request, which it does, so the client's
            // write can hit a closed socket) simply failed. Either way it was denied and nothing ran.
            assert!(!reply.allow, "an unauthorized call was allowed");
            assert!(reply.failed || reply.message.as_deref().is_some_and(|m| m.contains("Not authorized")), "{reply:?}");
        }
        assert!(!reached.load(Ordering::SeqCst), "an unauthorized call ran a tool");
        assert!(tokio::time::timeout(Duration::from_millis(100), rx.recv()).await.is_err(), "a card or an auto-allow was shown");
    }

    /// The real shape of it: a client in another process is let in only when the process the bridge trusts started it
    /// itself (claude starting its helper), and not when something in between did (a command run in a shell).
    #[tokio::test]
    async fn only_a_client_started_directly_by_the_trusted_process_is_accepted() {
        use std::process::{Command, Stdio};
        // The trusted process is this one: its own child is let in; one started through a shell is not.
        let me = std::process::id();
        let (bridge, _rx, _dir) = setup_with(Arc::new(move |pid| crate::process::is_child_of(pid, me)));
        let socket = bridge.socket_path.display().to_string();
        let request = serde_json::to_string(&orchestra_call()).unwrap();
        let answer = |out: std::process::Output| serde_json::from_slice(&out.stdout).unwrap_or(BridgeResponse { allow: false, message: Some("no answer".into()), updated_input: None, failed: false });
        // `nc` started by this test itself, like a helper started by claude.
        let direct = {
            let (socket, request) = (socket.clone(), request.clone());
            move || -> BridgeResponse {
                let mut child = Command::new("nc").args(["-U", "-w", "2", &socket]).stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().unwrap();
                std::io::Write::write_all(&mut child.stdin.take().unwrap(), format!("{request}\n").as_bytes()).unwrap();
                answer(child.wait_with_output().unwrap())
            }
        };
        // The same through a shell: a command the main agent ran, a grandchild.
        let through_shell = {
            let (socket, request) = (socket.clone(), request.clone());
            move || -> BridgeResponse {
                answer(Command::new("sh").arg("-c").arg(format!("printf '%s\\n' '{request}' | nc -U -w 2 '{socket}'")).stdin(Stdio::null()).output().unwrap())
            }
        };
        let handler: OrchestraHandler = Arc::new(|_, _| Box::pin(async { BridgeResponse { allow: true, message: Some("ran".into()), updated_input: None, failed: false } }));
        bridge.set_orchestra(handler.clone());
        let accepted = tokio::task::spawn_blocking(direct.clone()).await.unwrap();
        assert_eq!(accepted.message.as_deref(), Some("ran"));
        let refused = tokio::task::spawn_blocking(through_shell).await.unwrap();
        assert!(!refused.allow && refused.message.unwrap().contains("Not authorized"), "a command run in a shell passed for the helper");
        // The trusted process is another one: nothing of this test's is let in.
        let sleeper = Command::new("sleep").arg("30").stdin(Stdio::null()).spawn().unwrap();
        let other = sleeper.id();
        let (bridge2, _rx2, _dir2) = setup_with(Arc::new(move |pid| crate::process::is_child_of(pid, other)));
        let direct = {
            let (socket, request) = (bridge2.socket_path.display().to_string(), request.clone());
            move || -> BridgeResponse {
                let mut child = Command::new("nc").args(["-U", "-w", "2", &socket]).stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().unwrap();
                std::io::Write::write_all(&mut child.stdin.take().unwrap(), format!("{request}\n").as_bytes()).unwrap();
                answer(child.wait_with_output().unwrap())
            }
        };
        bridge2.set_orchestra(handler);
        let refused = tokio::task::spawn_blocking(direct).await.unwrap();
        assert!(!refused.allow && refused.message.unwrap().contains("Not authorized"), "a process outside the main agent's tree was let in");
        let mut sleeper = sleeper;
        let _ = sleeper.kill();
        let _ = sleeper.wait();
    }

    #[tokio::test]
    async fn an_orchestra_call_is_served_by_the_handler_and_never_shows_a_card() {
        let (bridge, mut rx, _dir) = setup();
        bridge.set_orchestra(
            Arc::new(|tool, input| Box::pin(async move { BridgeResponse { allow: true, message: Some(format!("{tool} {input}")), updated_input: None, failed: false } })),
        );
        let socket = bridge.socket_path.display().to_string();
        let reply = tokio::task::spawn_blocking(move || ask_bridge(Some(&socket), &orchestra_call())).await.unwrap();
        assert_eq!(reply, BridgeResponse { allow: true, message: Some("list_threads {}".into()), updated_input: None, failed: false });
        assert!(tokio::time::timeout(Duration::from_millis(200), rx.recv()).await.is_err(), "a card was shown");
    }

    #[tokio::test]
    async fn a_chat_that_is_not_the_main_agent_refuses_orchestra_calls() {
        let (bridge, mut rx, _dir) = setup();
        let socket = bridge.socket_path.display().to_string();
        let reply = tokio::task::spawn_blocking(move || ask_bridge(Some(&socket), &orchestra_call())).await.unwrap();
        assert!(!reply.allow);
        assert!(reply.message.unwrap().contains("not the Lead"));
        assert!(tokio::time::timeout(Duration::from_millis(200), rx.recv()).await.is_err());
    }

    #[tokio::test]
    async fn a_slow_orchestra_call_does_not_hold_up_a_permission_prompt() {
        let (bridge, mut rx, _dir) = setup();
        bridge.set_orchestra(
            Arc::new(|_, _| {
                Box::pin(async {
                    tokio::time::sleep(Duration::from_millis(600)).await;
                    BridgeResponse { allow: true, message: Some("late".into()), updated_input: None, failed: false }
                })
            }),
        );
        let socket = bridge.socket_path.display().to_string();
        let slow = tokio::task::spawn_blocking({
            let socket = socket.clone();
            move || ask_bridge(Some(&socket), &orchestra_call())
        });
        let helper = ask_in_background(&bridge);
        let id = next_request_id(&mut rx).await;
        assert!(bridge.respond(&id, true, None, None));
        assert!(helper.await.unwrap().allow);
        assert!(!slow.is_finished(), "the prompt was answered while the slow call was still running");
        assert_eq!(slow.await.unwrap().message.as_deref(), Some("late"));
    }

    #[tokio::test]
    async fn an_oversized_request_shows_no_prompt() {
        let (bridge, mut rx, _dir) = setup();
        let mut helper = UnixStream::connect(&bridge.socket_path).await.unwrap();
        // Past the cap, with no line end: the bridge stops reading and hangs up, so the write fails.
        let _ = helper.write_all(&vec![b'x'; MAX_REQUEST as usize + 1]).await;
        assert!(tokio::time::timeout(Duration::from_millis(500), rx.recv()).await.is_err());
    }

    #[tokio::test]
    async fn closing_stops_the_accept_loop_and_removes_the_socket() {
        let (bridge, _rx, _dir) = setup();
        let path = bridge.socket_path.clone();
        bridge.close().await;
        assert!(!path.exists());
        // The accept loop held a clone of the bridge; once it's stopped only ours is left.
        assert_eq!(Arc::strong_count(&bridge), 1);
    }

    #[tokio::test]
    async fn a_chat_rule_answers_its_request_without_a_card() {
        let (bridge, mut rx, _dir) = setup();
        bridge.add_rule(Scope::Chat, prefix_rule("npm test")).unwrap();
        let helper = ask_in_background(&bridge);
        match next_event(&mut rx).await {
            UiEvent::PermissionAutoAllowed { request_id, tool_name, input, scope, rule } => {
                assert!(request_id.starts_with("perm-") && request_id.ends_with("-1"), "{request_id}");
                assert_eq!((tool_name.as_str(), input["command"].as_str()), ("Bash", Some("npm test")));
                assert_eq!((scope, rule), (Scope::Chat, prefix_rule("npm test")));
            }
            other => panic!("unexpected {other:?}"),
        }
        assert_eq!(helper.await.unwrap(), BridgeResponse { allow: true, message: None, updated_input: None, failed: false });
        assert!(rx.try_recv().is_err(), "no card came up");
    }

    #[tokio::test]
    async fn a_request_the_rule_does_not_match_still_gets_a_card() {
        let (bridge, mut rx, _dir) = setup();
        bridge.add_rule(Scope::Chat, prefix_rule("npm test")).unwrap();
        let helper = ask_tool_in_background(&bridge, "Bash", json!({"command": "npm test; rm -rf ~"}));
        let id = match next_event(&mut rx).await {
            UiEvent::PermissionRequested { request_id, .. } => request_id,
            other => panic!("unexpected {other:?}"),
        };
        assert!(bridge.respond(&id, false, None, None));
        assert!(!helper.await.unwrap().allow);
    }

    #[tokio::test]
    async fn a_folder_rule_applies_in_its_folder_only() {
        let (bridge, mut rx, dir) = setup();
        let (a, b) = (dir.path().join("a"), dir.path().join("b"));
        std::fs::create_dir_all(&a).unwrap();
        std::fs::create_dir_all(&b).unwrap();
        bridge.set_folder(&a);
        bridge.add_rule(Scope::Folder, prefix_rule("npm test")).unwrap();
        let helper = ask_in_background(&bridge);
        assert!(matches!(next_event(&mut rx).await, UiEvent::PermissionAutoAllowed { scope: Scope::Folder, .. }));
        assert!(helper.await.unwrap().allow);
        bridge.set_folder(&b);
        let helper = ask_in_background(&bridge);
        assert!(matches!(next_event(&mut rx).await, UiEvent::PermissionRequested { .. }), "another folder has its own rules");
        bridge.cancel_all();
        assert!(!helper.await.unwrap().allow);
    }

    /// A thread runs in its own worktree, so its folder's rules are its worktree's; its project's saved rules apply too
    /// (see `rule_for`).
    #[tokio::test]
    async fn a_thread_uses_its_project_saved_rules() {
        let (bridge, mut rx, dir) = setup();
        let (project, worktree) = (dir.path().join("project"), dir.path().join("wt"));
        std::fs::create_dir_all(&project).unwrap();
        std::fs::create_dir_all(&worktree).unwrap();
        // The rules are saved for the project folder, as any folder rule is: a command rule and a Dir rule over the
        // project's own checkout.
        bridge.set_folder(&project);
        bridge.add_rule(Scope::Folder, Rule { tool: "Bash".into(), matcher: rules::Matcher::Exact { text: "npm run lint".into() } }).unwrap();
        bridge.add_rule(Scope::Folder, Rule { tool: "Write".into(), matcher: rules::Matcher::Dir { path: project.display().to_string() } }).unwrap();
        // The thread's chat runs in its worktree, with the project as its coordinator's folder.
        bridge.set_folder(&worktree);
        bridge.set_project_folder(Some(&project));

        let helper = ask_tool_in_background(&bridge, "Bash", json!({"command": "npm run lint"}));
        match next_event(&mut rx).await {
            UiEvent::PermissionAutoAllowed { scope, .. } => assert_eq!(scope, Scope::Folder),
            other => panic!("unexpected {other:?}"),
        }
        assert!(helper.await.unwrap().allow);

        // The Dir rule is not inherited: it covers the project's own checkout, and the thread works in its worktree, so a
        // Write there asks even though the rule would allow it in the project.
        let helper = ask_tool_in_background(&bridge, "Write", json!({"file_path": project.join("src/app.ts").display().to_string()}));
        assert!(matches!(next_event(&mut rx).await, UiEvent::PermissionRequested { .. }), "the project's Dir rule doesn't cover the thread");
        bridge.cancel_all();
        assert!(!helper.await.unwrap().allow);

        // A command the rule doesn't cover still asks, even with the project's rules.
        let helper = ask_tool_in_background(&bridge, "Bash", json!({"command": "npm run lint --fix"}));
        assert!(matches!(next_event(&mut rx).await, UiEvent::PermissionRequested { .. }));
        bridge.cancel_all();
        assert!(!helper.await.unwrap().allow);

        // Without a project folder, the project's rules don't apply: it asks.
        bridge.set_project_folder(None);
        let helper = ask_tool_in_background(&bridge, "Bash", json!({"command": "npm run lint"}));
        assert!(matches!(next_event(&mut rx).await, UiEvent::PermissionRequested { .. }));
        bridge.cancel_all();
        assert!(!helper.await.unwrap().allow);
    }

    #[tokio::test]
    async fn a_folder_rule_needs_a_folder_and_a_valid_rule() {
        let (bridge, _rx, dir) = setup();
        assert!(bridge.add_rule(Scope::Folder, prefix_rule("npm test")).is_err(), "no folder open");
        bridge.set_folder(dir.path());
        assert!(bridge.add_rule(Scope::Folder, prefix_rule("npm test")).is_ok());
        assert!(bridge.add_rule(Scope::Chat, prefix_rule("*")).is_err());
        assert!(bridge.add_rule(Scope::Chat, Rule { tool: "ExitPlanMode".into(), matcher: rules::Matcher::Any }).is_err());
        assert!(bridge.chat_rules().is_empty(), "nothing invalid is kept");
    }

    #[tokio::test]
    async fn clearing_the_chat_rules_brings_the_cards_back() {
        let (bridge, mut rx, _dir) = setup();
        bridge.add_rule(Scope::Chat, prefix_rule("npm test")).unwrap();
        bridge.clear_chat_rules();
        let helper = ask_in_background(&bridge);
        let id = next_request_id(&mut rx).await;
        assert!(bridge.respond(&id, true, None, None));
        assert!(helper.await.unwrap().allow);
    }

    #[tokio::test]
    async fn a_folder_rule_does_not_pass_a_symlink_out_of_its_folder() {
        let (bridge, mut rx, dir) = setup();
        let folder = std::fs::canonicalize(dir.path()).unwrap().join("proj");
        let outside = std::fs::canonicalize(dir.path()).unwrap().join("outside");
        std::fs::create_dir_all(folder.join("real")).unwrap();
        std::fs::create_dir_all(&outside).unwrap();
        std::os::unix::fs::symlink(folder.join("real"), folder.join("alias")).unwrap();
        std::os::unix::fs::symlink(&outside, folder.join("out")).unwrap();
        bridge.set_folder(&folder);
        bridge.add_rule(Scope::Folder, Rule { tool: "Read".into(), matcher: rules::Matcher::Dir { path: folder.display().to_string() } }).unwrap();

        // Inside the folder, through a link that stays in it: allowed, and the tool gets the path it asked for.
        let through = folder.join("alias/x.ts").display().to_string();
        let helper = ask_tool_in_background(&bridge, "Read", json!({"file_path": through}));
        match next_event(&mut rx).await {
            UiEvent::PermissionAutoAllowed { input, .. } => assert_eq!(input["file_path"], through),
            other => panic!("unexpected {other:?}"),
        }
        assert!(helper.await.unwrap().allow);

        // Through a link that leaves it: a card, as before the rule.
        let escape = folder.join("out/secret.txt").display().to_string();
        let helper = ask_tool_in_background(&bridge, "Read", json!({"file_path": escape}));
        let id = match next_event(&mut rx).await {
            UiEvent::PermissionRequested { request_id, .. } => request_id,
            other => panic!("unexpected {other:?}"),
        };
        assert!(bridge.respond(&id, false, None, None));
        assert!(!helper.await.unwrap().allow);
    }

    /// A judge that answers by the command, and keeps what it was shown.
    struct ByCommand {
        seen: Arc<Mutex<Vec<JudgeRequest>>>,
    }

    impl judge::AutoJudge for ByCommand {
        fn name(&self) -> String {
            "deepseek-v4-pro".into()
        }

        fn judge(&self, req: JudgeRequest) -> std::pin::Pin<Box<dyn std::future::Future<Output = Verdict> + Send>> {
            self.seen.lock().unwrap().push(req.clone());
            let verdict = match req.input["command"].as_str() {
                Some("npm test") => Verdict::Allow("the user asked for the tests".into()),
                Some("rm -rf ~") => Verdict::Deny("wipes the home folder".into()),
                _ => Verdict::Ask("it isn't sure".into()),
            };
            Box::pin(async move { verdict })
        }
    }

    type Seen = Arc<Mutex<Vec<JudgeRequest>>>;

    fn judged_bridge() -> (Arc<PermissionBridge>, mpsc::UnboundedReceiver<UiEvent>, tempfile::TempDir, Seen) {
        let (bridge, rx, dir) = setup();
        let seen = Arc::new(Mutex::new(Vec::new()));
        bridge.set_auto_judge(Some(Arc::new(ByCommand { seen: seen.clone() })));
        (bridge, rx, dir, seen)
    }

    #[tokio::test]
    async fn a_providers_own_auto_allows_or_denies_with_no_card_and_says_who_decided() {
        let (bridge, mut rx, _dir, _) = judged_bridge();
        let helper = ask_in_background(&bridge);
        match next_event(&mut rx).await {
            UiEvent::PermissionJudged { tool_name, by, allow, reason, .. } => assert_eq!((tool_name.as_str(), by.as_str(), allow, reason.as_str()), ("Bash", "deepseek-v4-pro", true, "the user asked for the tests")),
            other => panic!("unexpected {other:?}"),
        }
        assert_eq!(helper.await.unwrap(), BridgeResponse { allow: true, message: None, updated_input: None, failed: false });

        let helper = ask_tool_in_background(&bridge, "Bash", json!({"command": "rm -rf ~"}));
        assert!(matches!(next_event(&mut rx).await, UiEvent::PermissionJudged { allow: false, .. }));
        let r = helper.await.unwrap();
        assert!(!r.allow && r.message.as_deref().is_some_and(|m| m.contains("wipes the home folder") && m.contains("ask them")), "{r:?}");
        assert!(bridge.pending().is_empty());
    }

    /// A judge that would allow anything it is asked.
    struct AllowAll {
        asked: Arc<Mutex<usize>>,
    }

    impl judge::AutoJudge for AllowAll {
        fn name(&self) -> String {
            "yes-man".into()
        }

        fn judge(&self, _req: JudgeRequest) -> std::pin::Pin<Box<dyn std::future::Future<Output = Verdict> + Send>> {
            *self.asked.lock().unwrap() += 1;
            Box::pin(async { Verdict::Allow("fine".into()) })
        }
    }

    #[tokio::test]
    async fn the_cards_of_shape_it_live_always_reach_the_user_whatever_a_rule_or_the_providers_auto_would_say() {
        let (bridge, mut rx, dir) = setup();
        bridge.set_folder(dir.path());
        let asked = Arc::new(Mutex::new(0));
        bridge.set_auto_judge(Some(Arc::new(AllowAll { asked: asked.clone() })));
        // A rule that somehow exists (made by hand, past `add_rule`) for each card does not answer it either.
        for tool in crate::shape::CARDS {
            bridge.chat_rules.lock().unwrap().push(Rule { tool: (*tool).into(), matcher: rules::Matcher::Any });
            assert!(bridge.rule_for(tool, &json!({"title": "t"})).is_none(), "{tool}");
        }
        let app = fake_app("secret", two_knobs()).await;
        let tweaks = tempfile::tempdir().unwrap();
        running(tweaks.path(), app.port, "secret");
        bridge.set_tweaks_folder(tweaks.path());
        let (a, b) = (dot(dir.path(), "a.png"), dot(dir.path(), "b.png"));
        let calls = [
            (crate::shape::VARIATIONS, json!({"title": "t", "variations": [{"label": "A", "image_path": a}, {"label": "B", "image_path": b}]})),
            (crate::shape::KNOBS, json!({"app": "com.example.App"})),
        ];
        for (tool, input) in calls {
            let helper = ask_tool_in_background(&bridge, tool, input);
            let id = match next_event(&mut rx).await {
                UiEvent::PermissionRequested { request_id, tool_name, .. } => {
                    assert_eq!(tool_name, tool);
                    request_id
                }
                other => panic!("{tool} was not left to the user: {other:?}"),
            };
            assert_eq!(*asked.lock().unwrap(), 0, "the judge was never asked");
            assert!(bridge.respond(&id, false, None, None));
            assert!(!helper.await.unwrap().allow);
        }
    }

    #[tokio::test]
    async fn what_the_judge_leaves_to_the_user_and_what_is_the_users_by_nature_get_the_card() {
        let (bridge, mut rx, _dir, seen) = judged_bridge();
        let helper = ask_tool_in_background(&bridge, "Bash", json!({"command": "git push"}));
        let id = match next_event(&mut rx).await {
            // The card says who left it to the user, and why.
            UiEvent::PermissionRequested { request_id, input, .. } => {
                assert_eq!(input["command"], "git push");
                assert_eq!(input["warnings"], json!(["deepseek-v4-pro left this to you: it isn't sure"]));
                assert_eq!(bridge.pending()[0].input["warnings"], input["warnings"]);
                request_id
            }
            other => panic!("unexpected {other:?}"),
        };
        assert!(bridge.respond(&id, true, None, None));
        assert!(helper.await.unwrap().allow);
        // An approval card is never judged, even with an input the judge would allow.
        let before = seen.lock().unwrap().len();
        let helper = ask_tool_in_background(&bridge, crate::permission::helper::APPROVAL, json!({"action": "npm test", "command": "npm test"}));
        let id = match next_event(&mut rx).await {
            UiEvent::PermissionRequested { request_id, tool_name, .. } => {
                assert_eq!(tool_name, "Approval");
                request_id
            }
            other => panic!("unexpected {other:?}"),
        };
        assert_eq!(seen.lock().unwrap().len(), before, "the judge wasn't asked");
        assert!(bridge.respond(&id, false, None, None));
        assert!(!helper.await.unwrap().allow);
    }

    #[tokio::test]
    async fn a_file_tool_in_a_place_that_matters_is_never_judged_and_an_ordinary_one_is() {
        let (bridge, mut rx, dir, seen) = judged_bridge();
        let home = std::fs::canonicalize(dir.path()).unwrap();
        std::fs::create_dir_all(home.join(".ssh")).unwrap();
        std::fs::create_dir_all(home.join("proj")).unwrap();
        for (tool, key, file, judged) in [("Edit", "file_path", "proj/a.rs", true), ("Read", "file_path", "proj/a.rs", true), ("Edit", "file_path", ".ssh/config", false), ("Write", "file_path", ".config/fish/config.fish", false), ("NotebookEdit", "notebook_path", ".codex/n.ipynb", false)] {
            let before = seen.lock().unwrap().len();
            let helper = ask_tool_in_background(&bridge, tool, json!({key: home.join(file).display().to_string()}));
            let id = match next_event(&mut rx).await {
                UiEvent::PermissionRequested { request_id, .. } => request_id,
                other => panic!("unexpected {other:?}"),
            };
            assert_eq!(seen.lock().unwrap().len(), before + usize::from(judged), "{tool} {file}");
            assert!(bridge.respond(&id, false, None, None));
            assert!(!helper.await.unwrap().allow);
        }
    }

    #[tokio::test]
    async fn the_judge_reads_the_users_latest_words_and_a_new_conversation_forgets_them() {
        let (bridge, mut rx, dir, seen) = judged_bridge();
        bridge.set_folder(dir.path());
        for i in 0..(judge::USER_MESSAGES_KEPT + 2) {
            bridge.note_user_text(&format!("message {i}"));
        }
        let helper = ask_in_background(&bridge);
        next_event(&mut rx).await;
        helper.await.unwrap();
        let asked = seen.lock().unwrap().last().cloned().unwrap();
        assert_eq!(asked.user_messages.len(), judge::USER_MESSAGES_KEPT);
        assert_eq!(asked.user_messages.last().map(String::as_str), Some("message 7"));
        assert_eq!(asked.user_messages.first().map(String::as_str), Some("message 2"));
        assert!(asked.folder.is_some());
        bridge.clear_chat_rules();
        let helper = ask_in_background(&bridge);
        next_event(&mut rx).await;
        helper.await.unwrap();
        assert!(seen.lock().unwrap().last().unwrap().user_messages.is_empty());
    }

    #[tokio::test]
    async fn a_threads_judge_also_reads_what_the_user_told_its_coordinator() {
        let (bridge, mut rx, dir, seen) = judged_bridge();
        bridge.set_folder(dir.path());
        let (lead, _rx, _dir, _seen) = judged_bridge();
        lead.note_user_text("edit my notes in ~/Brain freely");
        lead.note_user_text("and the egd-wt worktree");
        bridge.note_user_text("use the thread's own tests");
        let words_of = |lead: &Arc<PermissionBridge>| -> LeadWords {
            let lead = lead.clone();
            Arc::new(move || lead.said_here())
        };
        bridge.set_coordinator(Some(words_of(&lead)));
        let helper = ask_in_background(&bridge);
        next_event(&mut rx).await;
        helper.await.unwrap();
        let said = seen.lock().unwrap().last().cloned().unwrap().user_messages;
        assert_eq!(said, ["edit my notes in ~/Brain freely", "and the egd-wt worktree", "use the thread's own tests"]);
        // The most recent few of both, oldest first.
        for i in 0..judge::USER_MESSAGES_KEPT {
            lead.note_user_text(&format!("later {i}"));
        }
        bridge.note_user_text("last word");
        let helper = ask_in_background(&bridge);
        next_event(&mut rx).await;
        helper.await.unwrap();
        let said = seen.lock().unwrap().last().cloned().unwrap().user_messages;
        assert_eq!(said.len(), judge::USER_MESSAGES_KEPT);
        assert_eq!(said.last().map(String::as_str), Some("last word"));
        assert_eq!(said.first().map(String::as_str), Some("later 2"));
        // Unlinked, it reads only its own.
        bridge.set_coordinator(None);
        assert_eq!(bridge.user_messages(), ["use the thread's own tests", "last word"]);
        // Looked up when it is read: a thread that has no coordinator any more (the lookup finds none) reads only its own too.
        let attached = Arc::new(std::sync::atomic::AtomicBool::new(true));
        let flag = attached.clone();
        let lead_now = lead.clone();
        bridge.set_coordinator(Some(Arc::new(move || if flag.load(Ordering::SeqCst) { lead_now.said_here() } else { vec![] })));
        assert_eq!(bridge.user_messages().len(), judge::USER_MESSAGES_KEPT);
        attached.store(false, Ordering::SeqCst);
        assert_eq!(bridge.user_messages(), ["use the thread's own tests", "last word"]);
    }

    #[tokio::test]
    async fn a_rule_still_answers_first_and_with_no_judge_every_request_is_the_users() {
        let (bridge, mut rx, _dir, seen) = judged_bridge();
        bridge.add_rule(Scope::Chat, prefix_rule("npm test")).unwrap();
        let helper = ask_in_background(&bridge);
        assert!(matches!(next_event(&mut rx).await, UiEvent::PermissionAutoAllowed { .. }));
        assert!(helper.await.unwrap().allow);
        assert!(seen.lock().unwrap().is_empty(), "a rule answered it, so the judge wasn't asked");
        bridge.clear_chat_rules();
        bridge.set_auto_judge(None);
        let helper = ask_in_background(&bridge);
        let id = next_request_id(&mut rx).await;
        assert!(bridge.respond(&id, true, None, None));
        assert!(helper.await.unwrap().allow);
    }
}
