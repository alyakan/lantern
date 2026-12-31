pub mod args;
pub mod auto_turns;
pub mod conversations;
pub mod aside;
pub mod awake;
pub mod banner;
pub mod changes;
pub mod checks;
pub mod clip;
pub mod cli_locator;
pub mod diagnostics;
pub mod accounts;
pub mod endpoints;
pub mod files;
pub mod git;
pub mod history;
pub mod pictures;
pub mod insights;
pub mod launch_env;
pub mod highlights;
pub mod widgets;
pub mod history_search;
pub mod hermes;
pub mod hooks;
pub mod hosted_providers;
pub mod mcp_config;
pub mod menu;
pub mod menu_bar;
pub mod merge_tests;
pub mod navigation;
pub mod artifact_pictures;
mod artifact_titles;
pub mod artifacts;
pub mod live_view;
pub mod dashboard;
pub mod dashboard_run;
pub mod dashboard_tools;
pub mod ship;
pub mod todos;
pub mod capture;
pub mod network;
pub mod orchestra;
pub mod permission;
pub mod pr;
pub mod process;
pub mod provider;
pub mod provider_keys;
pub mod read_git;
pub mod session;
pub mod setup;
pub mod shape;
pub mod shape_images;
pub mod tweaks;
pub mod shell;
pub mod skills;
pub mod slots;
pub mod offstream;
pub mod outside;
pub mod relaunch;
pub mod relocate;
pub mod remote;
pub mod storage;
pub mod stream_parser;
pub mod test_runs;
pub mod recap;
pub mod titles;
pub mod desk;
pub mod desk_agent;
pub mod pulls;
pub mod quit;
pub mod status;
pub mod linear;
pub mod trash;
pub mod turns;
pub mod revert;
pub mod checkpoint;
pub mod ui_event;
pub mod updates;
pub mod webclaude;
pub mod workdir;
/// The native phone app's protocol types, written in Swift from these Rust types by `cargo test` (see swift_types/).
#[cfg(test)]
mod swift_types;

use args::{HelperConfig, Mode, Role};
use changes::FileDiff;
use endpoints::GatewayLaunch;
use provider::{ProviderId, ProviderInfo};
use session::{EditHook, Session, SessionConfig};
use slots::{Slot, SlotEvent, Slots};
use std::sync::{Arc, OnceLock};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_dialog::DialogExt;

pub struct AppState {
    conversations: Arc<conversations::Store>,
    slots: Slots,
    /// The main agents and workers of every orchestra (see orchestra.rs).
    orchestra: Arc<orchestra::Orchestra>,
    login_path: Arc<OnceLock<Option<String>>>,
    titles: Arc<titles::TitleStore>,
    /// Names the user gave sessions in Lantern (Rename in the History menu): they beat every other title.
    renames: Arc<titles::TitleStore>,
    /// "Always allow" rules for folders, saved in app data and shared by every chat.
    folder_rules: Arc<permission::rules::FolderRules>,
    /// The endpoints chats can run on besides Anthropic's (Settings → Endpoints), saved in app data (see endpoints.rs).
    endpoints: Arc<endpoints::EndpointStore>,
    /// The Claude accounts a chat can run on besides the default login (Settings → Accounts), see accounts.rs.
    accounts: Arc<accounts::AccountStore>,
    /// API keys for the agent CLIs, an alternative to their own sign-in (Settings → API keys), kept in the Keychain (see
    /// provider_keys.rs).
    provider_keys: Arc<provider_keys::ProviderKeys>,
    /// Where each folder was before it moved (see relocate): its sessions are read from there too.
    relocations: Arc<relocate::Relocations>,
    /// PRs looked up for the Changes pane, by repository and number, with when: fetching them takes a moment.
    prs: std::sync::Mutex<std::collections::HashMap<(std::path::PathBuf, u32), (std::time::Instant, pr::PrRange)>>,
    /// The captured traffic, as the network_* tools and the Network tab read it (see network.rs).
    network: Arc<network::Monitor>,
    /// The capture itself: its proxy and WireGuard endpoint, started from the Network tab (see capture/).
    capture: Arc<capture::Capture>,
    /// Which dashboards are trusted, the runs of their forms, and what is running now (see dashboard_run.rs).
    dashboards: Arc<dashboard_run::Runner>,
    /// A project's release as one card: its recipe, the state against it, the run (see ship/).
    ship: Arc<ship::service::Service>,
    /// The one-time codes behind the window's start of a release (see remote/ship_phone.rs `Nonces`, which is also the phone's):
    /// the window asks for one when the person confirms, and the start must carry it.
    ship_nonces: Arc<remote::ship_phone::Nonces>,
    /// The user's to-do lists, one per project (see todos.rs).
    todos: Arc<todos::Store>,
    /// The folders whose artifacts the `lantern-artifact:` scheme serves, by key, and the theme they get (see artifacts.rs).
    artifacts: Arc<artifacts::Artifacts>,
    /// The Storage tab's scan, and what Claude's storage_* tools read and mark (see storage/mod.rs).
    storage: Arc<storage::Storage>,
    /// Clears the build output of threads that finished and went to sleep (see orchestra/rest.rs).
    rests: Arc<orchestra::rest::Rests>,
    /// How many workers may run at once across all of Lantern (Settings → General; the window sends it).
    agent_limit: std::sync::atomic::AtomicUsize,
    /// What History's full-text search has read of past chats, and the number of its newest search (see history_search.rs).
    chat_search: Arc<history_search::ChatSearch>,
    /// The side chats that are open: quick questions about a chat, in their own read-only claude (see aside.rs).
    asides: aside::Asides,
    /// The chats a paired phone wants highlight cards for, whether or not they have a Slot (see highlights.rs).
    highlights_wanted: std::sync::Mutex<highlights::Wanted>,
    /// Chats told that widgets are on, kept over their sleep (see keep_widgets).
    widgets_told: std::sync::Mutex<highlights::Wanted>,
    /// The Desks' agents (see desk_agent.rs).
    desk_agents: Arc<desk_agent::DeskAgents>,
    /// What the user saved for each project: the setup run in a new worktree, and the Run command (the window sends it).
    setups: setup::SetupStore,
    /// "Keep restore points before each message" (Settings → General; the window sends it). On until the user turns it off.
    restore_points: std::sync::atomic::AtomicBool,
    /// The pre- and post-hooks the user wrote, workspace-wide and per project (the window sends them, see hooks.rs).
    hooks: std::sync::Mutex<hooks::HookTable>,
    /// Where every chat's events leave from, and what is kept of them for a client joining late (see remote/).
    remote: remote::Remote,
    /// The connector web Claude adds in claude.ai (Settings › Web Claude, see webclaude/).
    web: Arc<webclaude::WebClaude>,
}

/// Where a test makes folders that must not be in the system temp dir (which recent folders leave out): the target dir
/// cargo builds into, wherever that is (a worktree may build into another checkout's). Not an agent's folder either
/// (Lantern's own workers' worktrees, which recent folders leave out too, see history::is_agent_folder): a checkout
/// there builds into its own target dir, so the tests use a cache folder in the home folder instead.
#[cfg(test)]
pub(crate) fn scratch_dir() -> std::path::PathBuf {
    let target = std::env::var_os("CARGO_TARGET_DIR").map_or_else(|| std::path::PathBuf::from(concat!(env!("CARGO_MANIFEST_DIR"), "/target")), std::path::PathBuf::from);
    if !history::is_agent_folder(&target.to_string_lossy()) {
        return target;
    }
    let home = std::env::var_os("HOME").map(std::path::PathBuf::from).expect("HOME is set");
    let cache = home.join(".cache").join("lantern-tests");
    std::fs::create_dir_all(&cache).unwrap();
    cache
}

/// The user's limit on agents running at once until the window says otherwise, and the range it may be set in.
const DEFAULT_AGENT_LIMIT: usize = 3;
const AGENT_LIMITS: std::ops::RangeInclusive<usize> = 1..=orchestra::MAX_WORKERS;

/// The sidebar was hidden or shown: View's sidebar item now says what choosing it does.
#[tauri::command]
fn sidebar_menu(app: tauri::AppHandle, hidden: bool) -> Result<(), String> {
    menu::sidebar_changed(&app, hidden).map_err(|e| e.to_string())
}

/// The window says whether any chat or agent is working, and whether the user wants the Mac kept awake meanwhile.
#[tauri::command]
fn keep_awake(awake: State<'_, awake::Awake>, working: bool, allowed: bool) {
    awake.update(working, allowed);
}

/// The "Heavy jobs take turns" setting (see turns/). Off, nothing is held, in chats already running too.
#[tauri::command]
fn set_heavy_turns(on: bool) -> Result<(), String> {
    turns::installed().map_or(Ok(()), |t| t.set_enabled(on)).map_err(|e| format!("Couldn't change whether heavy jobs take turns: {e}"))
}

/// The "Jobs outside Lantern take turns too" setting (see turns/outside.rs). The files in the user's home folder are the
/// truth, so the window keeps no copy of it. It reads and writes files, so off the async threads.
#[tauri::command]
async fn outside_turns(app: tauri::AppHandle) -> Result<turns::Outside, String> {
    let Some(turns) = turns::installed() else { return Ok(turns::Outside::default()) };
    let home = app.path().home_dir().map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || turns.outside_status(&home)).await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn set_outside_turns(app: tauri::AppHandle, on: bool) -> Result<turns::Outside, String> {
    let turns = turns::installed().ok_or("Lantern couldn't set up its stand-ins, so jobs outside it can't take turns.")?;
    let home = app.path().home_dir().map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || turns.set_outside(&home, on)).await.map_err(|e| e.to_string())?
}

/// A runner's own tick under that setting. `id` is checked against the runners found on this Mac.
#[tauri::command]
async fn set_outside_runner(app: tauri::AppHandle, id: String, ticked: bool) -> Result<turns::Outside, String> {
    let turns = turns::installed().ok_or("Lantern couldn't set up its stand-ins, so jobs outside it can't take turns.")?;
    let home = app.path().home_dir().map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || turns.set_outside_runner(&home, &id, ticked)).await.map_err(|e| e.to_string())?
}

/// The chats with a build, test or simulator boot waiting its turn. It reads the queue's files, so off the async threads.
#[tauri::command]
async fn heavy_turns_waiting(state: State<'_, AppState>) -> Result<Vec<String>, String> {
    let Some(turns) = turns::installed() else { return Ok(Vec::new()) };
    let waiting = tauri::async_runtime::spawn_blocking(|| turns.waiting()).await.map_err(|e| e.to_string())?;
    Ok(state.slots.pids().into_iter().filter(|(_, pid)| waiting.iter().any(|w| process::descends_from(w.pid, *pid))).map(|(id, _)| id).collect())
}

/// The window says what a chat looked like when it put it to sleep (see lib/idleSleep.ts `sleepNote`): one line in sleep.log.
#[tauri::command]
fn sleep_log(line: String) {
    let line: String = line.chars().filter(|c| !c.is_control()).take(400).collect();
    remote::push_log::SLEEP.note(&format!("window {line}"));
}

/// The user changed how many agents may run at once (or the window started and says what it was set to).
#[tauri::command]
fn set_agent_limit(state: State<'_, AppState>, limit: usize) -> Result<(), String> {
    if !AGENT_LIMITS.contains(&limit) {
        return Err(format!("The limit is between {} and {}.", AGENT_LIMITS.start(), AGENT_LIMITS.end()));
    }
    state.agent_limit.store(limit, std::sync::atomic::Ordering::SeqCst);
    Ok(())
}

/// The window sends what the user saved for a project (or the window started and says what it was): the lines run in each new
/// worktree, and the command its Run button starts. Lantern's own setting is the only place these come from.
#[tauri::command]
fn set_project_setup(state: State<'_, AppState>, folder: String, commands: Vec<String>, run: Option<String>) -> Result<(), String> {
    state.setups.set(std::path::Path::new(&folder), setup::ProjectSetup { commands, run })
}

/// What the project's files suggest for its setup and Run command: only offered, the user saves them.
#[tauri::command]
async fn suggest_setup(folder: String) -> Result<setup::Suggestion, String> {
    tauri::async_runtime::spawn_blocking(move || setup::detect(std::path::Path::new(&folder))).await.map_err(|e| e.to_string())
}

/// How long a looked-up PR is used before it's fetched again (it may have new commits).
const PR_FRESH: std::time::Duration = std::time::Duration::from_secs(120);

async fn pr_range(state: &AppState, folder: std::path::PathBuf, number: Option<u32>, hints: Vec<String>) -> Result<pr::PrRange, String> {
    let number = number.ok_or("Which pull request? None is being reviewed.")?;
    // Keyed by the repository the hints pick, not the folder: two repositories in one folder can both have a PR #N.
    let repo = tauri::async_runtime::spawn_blocking(move || pr::repo_for(&folder, &hints)).await.map_err(|e| e.to_string())??;
    let key = (repo.clone(), number);
    if let Some((at, range)) = state.prs.lock().unwrap().get(&key) {
        if at.elapsed() < PR_FRESH {
            return Ok(range.clone());
        }
    }
    let path_env = login_path(state).await;
    let range = tauri::async_runtime::spawn_blocking(move || pr::resolve(&repo, number, path_env.as_deref())).await.map_err(|e| e.to_string())??;
    state.prs.lock().unwrap().insert(key, (std::time::Instant::now(), range.clone()));
    Ok(range)
}

/// A file's diff as a phone reads it: unified text, cut to PHONE_DIFF_MAX.
fn phone_diff(path: &str, d: &FileDiff) -> String {
    cut_for_phone(similar::TextDiff::from_lines(&d.original, &d.current).unified_diff().header(path, path).to_string())
}

/// A file a message names that the chat never edited, as a phone reads it: its changes since the last commit, or the
/// whole file as one hunk of unchanged lines when it has none. Err when there is no such file.
/// Where a review of the checked-out branch may be: the folder the Changes pane reads (the worktree the chat last edited
/// in), then the chat's own folder (see pr::review_branch).
fn review_folders(s: &slots::Slot) -> Result<Vec<std::path::PathBuf>, String> {
    let (view, own) = (s.view_folder()?, s.folder()?);
    Ok(if view == own { vec![view] } else { vec![view, own] })
}

/// A file as the checked-out branch changed it, from where it left the default branch: only a text file in that repository,
/// no bigger than a named file may be (outside::MAX_BYTES).
fn branch_file(folder: &std::path::Path, path: &str) -> Result<FileDiff, String> {
    // git names the repository by its real path, so a folder reached through a link is compared as git sees it (a deleted
    // file has no real path: its own is used).
    let real = std::path::Path::new(path).canonicalize().map(|p| p.to_string_lossy().into_owned()).unwrap_or_else(|_| path.to_string());
    let (range, _) = pr::branch(folder, std::slice::from_ref(&real), None)?;
    if !std::path::Path::new(&real).starts_with(&range.root) {
        return Err("That file isn't in this repository.".into());
    }
    let d = pr::file(&range, &real)?;
    if [&d.original, &d.current].iter().any(|t| t.len() as u64 > outside::MAX_BYTES) {
        return Err("That file is too big to show.".into());
    }
    if [&d.original, &d.current].iter().any(|t| t.contains('\0')) {
        return Err("That file isn't text.".into());
    }
    Ok(d)
}

fn named_file_diff(path: &str, original: Option<String>, current: Option<String>) -> Result<String, String> {
    if original.is_none() && current.is_none() {
        return Err("There is no file by that name in the open folder.".into());
    }
    let (created, deleted) = (original.is_none(), current.is_none());
    let (before, after) = (original.unwrap_or_default(), current.unwrap_or_default());
    if !created && !deleted && before == after {
        let n = after.lines().count();
        let body: String = after.lines().map(|l| format!(" {l}\n")).collect();
        return Ok(cut_for_phone(format!("--- {path}\n+++ {path}\n@@ -1,{n} +1,{n} @@\n{body}")));
    }
    Ok(phone_diff(path, &FileDiff { path: path.to_string(), created, deleted, original: before, current: after }))
}

fn cut_for_phone(text: String) -> String {
    if text.len() > PHONE_DIFF_MAX {
        format!("{}\n… (cut short: the rest is on your Mac)", &text[..text.floor_char_boundary(PHONE_DIFF_MAX)])
    } else {
        text
    }
}

/// The login-shell PATH, computed once off the main thread.
async fn login_path(state: &AppState) -> Option<String> {
    let cell = state.login_path.clone();
    tauri::async_runtime::spawn_blocking(move || cell.get_or_init(cli_locator::login_shell_path).clone()).await.ok().flatten()
}

/// The bus and hub, with the window tapped in (it is sent every chat event as `ui-event`, see remote::for_window), and
/// Remote control's settings and devices from app data, with the Mac's key in the Keychain.
fn window_remote(app: &AppHandle) -> remote::Remote {
    // LANTERN_REMOTE_FILE: a dev run keeps its Remote control settings, paired phones and Mac key apart from the real
    // app's, so trying things out never touches them.
    let dev_file = std::env::var_os("LANTERN_REMOTE_FILE").map(std::path::PathBuf::from);
    let store = remote::pairing::RemoteStore::load(dev_file.clone().or_else(|| app.path().app_data_dir().ok().map(|d| d.join("remote.json"))));
    // What the Mac did about each push, and each chat it put to sleep (see remote/push_log.rs); a dev run keeps none.
    if dev_file.is_none() {
        if let Ok(dir) = app.path().app_data_dir() {
            // The key Antigravity's private name for Lantern's server is made from (see provider/acp_lantern.rs).
            provider::acp_lantern::load_key(&dir);
            remote::push_log::set_path(dir.join("push.log"));
            remote::push_log::SLEEP.set_path(dir.join("sleep.log"));
            // Why a replay recording was refused, by box or limit (see remote/push_log.rs).
            remote::push_log::CLIPS.set_path(dir.join("clips.log"));
            // The approvals answered, for Insights (a time and where, nothing of what was asked).
            insights::keep_approvals_in(dir.join("approvals.log"));
        }
    }
    let service = if dev_file.is_some() { "Lantern Remote control (dev)" } else { remote::keys::SERVICE };
    let remote = remote::Remote::new(store, Box::new(remote::keys::Keychain { service }));
    // The push key for the lock-screen cards is kept there too, as an item of its own.
    remote.live.use_store(Arc::new(remote::live_activity::LiveKeychain { service }));
    // Read once, off this thread, so that Settings (which asks for the key's id on every refresh) never goes to the Keychain.
    let live = remote.live.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _ = live.signer();
    });
    let app = app.clone();
    remote.tap_window(move |ev| {
        let _ = app.emit("ui-event", &ev);
    });
    remote
}

/// Sends an event of chat `slot` out through the bus: to the window, the hub and any paired phone.
fn publish(app: &AppHandle, slot: &str, event: ui_event::UiEvent) {
    if let Some(state) = app.try_state::<AppState>() {
        publish_state(&state, slot, event);
    }
}

fn publish_state(state: &AppState, slot: &str, mut event: ui_event::UiEvent) {
    event.date(remote::now_ms());
    state.conversations.observe(slot, &mut event);
    state.remote.publish(slot, event);
}

/// Sends a chat's events out (see `publish`), and lets the orchestra see them too (a worker finishing a turn wakes its
/// main agent).
fn emitter(app: &AppHandle) -> impl Fn(SlotEvent) + Send + Sync + Clone + 'static {
    let app = app.clone();
    move |ev| {
        let Some(state) = app.try_state::<AppState>() else {
            publish(&app, &ev.slot, ev.event);
            return;
        };
        if let ui_event::UiEvent::Models { models } = &ev.event {
            if let Ok(slot) = state.slots.get(&ev.slot) { *slot.models.lock().unwrap() = models.clone(); }
        }
        // The end of a claude that was killed on purpose isn't a crash: nothing says so, as with a session's own stop.
        if state.slots.get(&ev.slot).is_ok_and(|slot| slot.quiet_end(&ev.event)) {
            return;
        }
        // A turn that a post-hook follows is not over yet: its end is held back (see hooks.rs).
        if let Some(event) = hooks_at(&app, &state, &ev.slot, ev.event) {
            sent_out(&app, &state, &ev.slot, event);
        }
    }
}

/// Tells everyone of an event of chat `slot`, and what it means for the chat.
fn sent_out(app: &AppHandle, state: &AppState, slot: &str, event: ui_event::UiEvent) {
    publish(app, slot, event.clone());
    // Its claude is gone: the pid it had could be given to some other process, which must not pass for it.
    if matches!(event, ui_event::UiEvent::SessionEnded { .. }) {
        if let Ok(s) = state.slots.get(slot) {
            s.claude_pid.store(0, std::sync::atomic::Ordering::SeqCst);
        }
    }
    // The turn is over (or its claude is gone): files stop changing, so they can be restored.
    if matches!(event, ui_event::UiEvent::TurnDone { .. } | ui_event::UiEvent::SessionEnded { .. }) {
        if let Ok(s) = state.slots.get(slot) {
            s.checkpoints.turn_ended();
        }
    }
    state.orchestra.observe(slot, &event);
}

/// What the chat's hooks do with an event (see hooks.rs): a new conversation (a compaction, `/clear`) makes the next message
/// carry the pre-hook again, and the end of a turn that the post-hook follows is held back, the hook sent in its place. What
/// is left to tell everyone of is returned.
fn hooks_at(app: &AppHandle, state: &AppState, slot: &str, event: ui_event::UiEvent) -> Option<ui_event::UiEvent> {
    let Ok(s) = state.slots.get(slot) else { return Some(event) };
    let (app, slot) = (app.clone(), slot.to_string());
    route_hooks(&s, event, move |told| match told {
        // The end of the turn that was held, which couldn't be followed: it ends as any other does.
        ui_event::UiEvent::TurnDone { .. } => sent_out(&app, &app.state::<AppState>(), &slot, told),
        _ => publish(&app, &slot, told),
    })
}

/// `hooks_at`, for a chat's slot: `tell` is given what is to be told of later, off this thread (the post-hook's message
/// once it is sent, and the end of the turn it was to follow if it can't be). What is to be told of now is returned.
fn route_hooks(s: &Arc<Slot>, event: ui_event::UiEvent, tell: impl Fn(ui_event::UiEvent) + Send + Sync + 'static) -> Option<ui_event::UiEvent> {
    use ui_event::UiEvent;
    match event {
        UiEvent::Compacted | UiEvent::ConversationReset => {
            s.hooks.arm_pre();
            for told in [&s.highlights, &s.widgets] {
                let mut told = told.lock().unwrap();
                if matches!(event, UiEvent::Compacted) { told.forgot() } else { told.new_conversation() }
            }
        }
        UiEvent::SessionEnded { .. } => s.hooks.session_ended(),
        UiEvent::AssistantText { parent: None, ref text, .. } => s.hooks.said(text),
        UiEvent::ToolStarted { .. } => s.hooks.used_tool(),
        UiEvent::TurnDone { .. } => {
            return match s.hooks.turn_ended(event) {
                hooks::TurnEnd::Publish(end) => Some(*end),
                hooks::TurnEnd::SendPost(message) => {
                    let s = s.clone();
                    tauri::async_runtime::spawn(async move {
                        // Under an id too: a photo queued before it may be joined into its record.
                        let record = record_for(s.config.lock().unwrap().as_ref().map(|c| c.provider), None);
                        let sent = match s.session.lock().await.as_mut() {
                            Some(claude) => claude.send_as(&message, Vec::new(), record.as_deref()).await,
                            None => Err("No Claude session is running".into()),
                        };
                        match sent {
                            // The window shows the hook where it was sent (as a message of Lantern's own, see sent_by).
                            Ok(()) => tell(UiEvent::UserText { text: message, at: now_ms(), sent_by: Some("lantern".into()), images: 0, record }),
                            // Not sent: the user's turn ends now, as it would have without a post-hook.
                            Err(_) => {
                                if let Some(held) = s.hooks.post_failed() {
                                    tell(held);
                                }
                            }
                        }
                    });
                    None
                }
            };
        }
        _ => {}
    }
    Some(event)
}

/// What a provider can do (see Capabilities).
fn capabilities_of(provider: ProviderId) -> provider::Capabilities {
    provider.provider().capabilities()
}

/// What a chat on an endpoint can do: a gateway's, with Auto only where the user allowed it for that endpoint,
/// and permission-check bypass only when both Auto and bypass are enabled there.
fn endpoint_capabilities(auto_mode: bool, bypass_permissions: bool) -> provider::Capabilities {
    provider::Capabilities { supports_auto_mode: auto_mode, auto_bypasses_permissions: auto_mode && bypass_permissions, ..capabilities_of(ProviderId::Gateway) }
}

/// What chat `cfg` can do: its provider's, and on an endpoint what the user allowed there. A read-only thread has no Auto on one:
/// its model would have nothing to allow itself but reading outside the project.
fn chat_capabilities(cfg: &SessionConfig) -> provider::Capabilities {
    match &cfg.endpoint {
        Some(e) if cfg.provider == ProviderId::Gateway => endpoint_capabilities(e.auto_mode && !cfg.helper.role.reads_only(), e.bypass_permissions),
        _ => capabilities_of(cfg.provider),
    }
}

/// `chat_capabilities` as the user has its endpoint now, not as the chat was started with: without Auto once that is switched off
/// in Settings, or the endpoint removed.
fn capabilities_now(store: &endpoints::EndpointStore, cfg: &SessionConfig) -> provider::Capabilities {
    match &cfg.endpoint {
        Some(e) if cfg.provider == ProviderId::Gateway => {
            let saved = store.get(&e.id);
            endpoint_capabilities(saved.as_ref().is_some_and(|s| s.auto_mode) && !cfg.helper.role.reads_only(), saved.as_ref().is_some_and(|s| s.bypass_permissions))
        }
        _ => capabilities_of(cfg.provider),
    }
}

/// Refreshes an open gateway chat's endpoint flags (`auto_mode`, `bypass_permissions`, `context_tokens`, `lean`) from
/// `store`, clearing `auto_mode` and `bypass_permissions` if the endpoint was removed.
fn refresh_endpoint_flags(store: &endpoints::EndpointStore, cfg: &mut SessionConfig) {
    if let Some(e) = cfg.endpoint.as_mut() {
        let saved = store.get(&e.id);
        e.auto_mode = saved.as_ref().is_some_and(|s| s.auto_mode);
        e.bypass_permissions = saved.as_ref().is_some_and(|s| s.auto_mode && s.bypass_permissions);
        if let Some(saved) = saved {
            (e.context_tokens, e.lean) = (saved.context_tokens, saved.lean);
        }
    }
}

/// The mode and auto-approve a thread running as `cfg` must be lowered to under `ceiling`, None when it has no more freedom than it
/// may. Never one with more than it has.
fn lowered_to(store: &endpoints::EndpointStore, cfg: &SessionConfig, ceiling: Mode) -> Option<(Mode, bool)> {
    let capped = args::capped_mode(cfg.mode, cfg.auto_approve, ceiling, &capabilities_now(store, cfg));
    (capped != (cfg.mode, cfg.auto_approve)).then_some(capped)
}

/// Chat `cfg`'s provider and what it can do, as the window is told.
fn chat_info(cfg: &SessionConfig) -> ProviderInfo {
    ProviderInfo { id: cfg.provider, capabilities: chat_capabilities(cfg) }
}

/// The providers a main agent on `own` may start workers on: its own, which is running, then every other whose CLI is found.
async fn available_providers(own: ProviderId) -> Vec<ProviderId> {
    let mut available = vec![own];
    for id in ProviderId::all().into_iter().filter(|id| *id != own) {
        if tauri::async_runtime::spawn_blocking(move || id.provider().locate(None)).await.is_ok_and(|found| found.is_ok()) {
            available.push(id);
        }
    }
    available
}

/// A coordinator allows requests only of a thread on Claude Code, whose tools' input is the whole request: the approval cards of
/// Codex and the other agents carry less than they ask for.
fn coordinator_may_allow_on(provider: Option<ProviderId>) -> bool {
    provider == Some(ProviderId::Claude)
}

/// Whether the chat whose config is `cfg` may answer its threads' requests: it can start threads and the user turned the switch on
/// ("Let it answer its threads' approvals"), and then only while its Permissions are Auto (a chat on Ask asks the user for everything).
fn approvals_of(cfg: Option<&SessionConfig>) -> orchestra::Approvals {
    match cfg {
        Some(c) if c.helper.role == Role::Main && c.helper.answer_approvals => {
            if args::is_auto(c.mode, c.auto_approve) {
                orchestra::Approvals::On
            } else {
                orchestra::Approvals::NeedsAuto
            }
        }
        _ => orchestra::Approvals::Off,
    }
}

/// The most freedom the workers of main agent `main` may have, from its mode as it is now (Ask when it isn't open).
fn main_ceiling(state: &AppState, main: &str) -> Mode {
    state.slots.get(main).map_or(Mode::Ask, |s| ceiling_in(&state.endpoints, &s.config))
}

/// The ceiling a main agent whose chat's config is `config` puts on its workers (see `ceiling_of`).
fn ceiling_in(store: &endpoints::EndpointStore, config: &std::sync::Mutex<Option<SessionConfig>>) -> Mode {
    ceiling_of(config.lock().unwrap().as_ref().map(|c| (c.mode, c.auto_approve, capabilities_now(store, c))))
}

/// A coordinator's config showing, while it changes provider, the mode, provider and endpoint it is moving to: from then on every thread
/// that starts or wakes is capped to what the coordinator will allow (see `main_ceiling`), not to what it allowed before.
/// Put back as it was when dropped, unless `keep` (its new agent is up, and has written its whole config).
struct CeilingAhead<'a> {
    config: &'a std::sync::Mutex<Option<SessionConfig>>,
    before: Option<SessionConfig>,
    kept: bool,
}

impl<'a> CeilingAhead<'a> {
    fn show(config: &'a std::sync::Mutex<Option<SessionConfig>>, next: &SessionConfig) -> Self {
        let mut held = config.lock().unwrap();
        let before = held.clone();
        if let Some(cfg) = held.as_mut() {
            cfg.mode = next.mode;
            cfg.auto_approve = next.auto_approve;
            cfg.provider = next.provider;
            cfg.endpoint = next.endpoint.clone();
        }
        drop(held);
        CeilingAhead { config, before, kept: false }
    }

    fn keep(mut self) {
        self.kept = true;
    }
}

impl Drop for CeilingAhead<'_> {
    fn drop(&mut self) {
        if !self.kept {
            *self.config.lock().unwrap() = self.before.take();
        }
    }
}

/// The most freedom workers may have under a main agent running `(mode, auto_approve)` that can do `capabilities`: Ask when it isn't
/// open.
fn ceiling_of(main: Option<(Mode, bool, provider::Capabilities)>) -> Mode {
    main.map_or(Mode::Ask, |(mode, auto, caps)| args::worker_mode(mode, auto, &caps))
}

/// Whether a restart into `cfg` changes what Claude was told about its Permissions or Workflow (`before`: the mode,
/// whether it was on Auto, and the role it ran with; None: it never ran). Only Claude Code's prompt says them, which a chat
/// on an endpoint runs too.
fn settings_changed(before: Option<(Mode, bool, Role)>, cfg: &SessionConfig) -> bool {
    let after = (cfg.mode, args::is_auto(cfg.mode, cfg.auto_approve), cfg.helper.role.clone());
    matches!(cfg.provider, ProviderId::Claude | ProviderId::Gateway) && before.is_some_and(|b| b != after)
}

/// A phone's switch for a chat's cards, kept for the chat whether or not it has a Slot, and told to its Slot when it has one.
fn want_highlights(wanted: &std::sync::Mutex<highlights::Wanted>, slots: &Slots, slot: &str, conversation: Option<&str>, on: bool) {
    wanted.lock().unwrap().set(slot, conversation, on);
    if let Ok(s) = slots.get(slot) {
        s.highlights.lock().unwrap().switch(on);
    }
}

/// Before chat `slot`'s claude starts on `conversation`: on if a phone wants cards for this very chat, else off (a Slot kept
/// across a window reload may be another chat's now).
fn give_highlights(wanted: &std::sync::Mutex<highlights::Wanted>, slot: &str, s: &Slot, conversation: Option<&str>) {
    let on = wanted.lock().unwrap().opening(slot, conversation);
    s.highlights.lock().unwrap().switch(on);
}

/// As chat `slot` is closed, which is also how it goes to sleep: a chat that had cards on is wanted for the conversation it
/// ends on. One closed for good leaves the window's list, and is forgotten with it.
fn keep_highlights(wanted: &std::sync::Mutex<highlights::Wanted>, slot: &str, s: &Slot, conversation: Option<&str>) {
    if s.highlights.lock().unwrap().on() {
        wanted.lock().unwrap().set(slot, conversation, true);
    }
}

/// As chat `slot` is closed or put to sleep: that its conversation was told widgets are on is kept, so a message from the
/// Mac after it wakes says they're off.
fn keep_widgets(told: &std::sync::Mutex<highlights::Wanted>, slot: &str, s: &Slot, conversation: Option<&str>) {
    let believes = s.widgets.lock().unwrap().believes();
    told.lock().unwrap().set(slot, conversation, believes);
}

/// Before chat `slot`'s claude starts on `conversation`: what that conversation was told of widgets, or nothing.
fn give_widgets(told: &std::sync::Mutex<highlights::Wanted>, slot: &str, s: &Slot, conversation: Option<&str>) {
    let was = told.lock().unwrap().opening(slot, conversation);
    let mut widgets = s.widgets.lock().unwrap();
    widgets.new_conversation();
    if was {
        widgets.told_before();
    }
}

/// Before a launch in chat `s`: what the claude about to start was never told is forgotten.
fn forget_told(s: &Slot, start: Start, resume: Option<&str>) {
    // "Continue fresh" and a move to another provider go on with the same chat, in a claude that has heard none of it.
    if start != Start::Again || resume.is_none() {
        s.highlights.lock().unwrap().new_conversation();
    }
    // Widgets only with nothing to resume: a past conversation opened has just been given what it was told (give_widgets).
    if resume.is_none() {
        s.widgets.lock().unwrap().new_conversation();
    }
}

/// What the message going to chat `s` is to tell its agent of widgets, or nothing: only Claude is ever told.
fn widgets_due(s: &Slot, carries: bool) -> Option<bool> {
    let can = match s.config.lock().unwrap().as_ref() {
        Some(cfg) if carries && cfg.provider == ProviderId::Claude => widgets::can(cfg),
        _ => return None,
    };
    s.widgets.lock().unwrap().due(can)
}

/// Whether a message says who reads the replies now: only one a person typed, at the Mac or on a phone. A button or a work
/// step pressed there sends Lantern's words, and web Claude's work is nobody's typing.
fn says_who_reads(sender: Sender, sent_by: &str) -> bool {
    sender == Sender::Person && sent_by != SENT_BY_WEB_CLAUDE
}

/// The above for a chat of the running app, before the hub forgets it.
fn keep_highlights_of(state: &AppState, slot: &str) {
    if let Ok(s) = state.slots.get(slot) {
        let conversation = state.remote.hub.chat(slot).and_then(|c| c.session_id);
        keep_highlights(&state.highlights_wanted, slot, &s, conversation.as_deref());
        keep_widgets(&state.widgets_told, slot, &s, conversation.as_deref());
    }
}

/// `text` with Lantern's notes in front of it, or None when there are none.
fn in_front(notes: &[Option<&str>], text: &str) -> Option<String> {
    let notes: Vec<&str> = notes.iter().flatten().copied().collect();
    (!notes.is_empty()).then(|| format!("{}\n\n{text}", notes.join("\n\n")))
}

/// Whether a message can carry the settings note: not a slash command, which claude reads as one only at the very start
/// of the message (`/clear` after a switch must still clear). The note waits for the next message instead.
fn carries_settings_note(text: &str) -> bool {
    !text.trim_start().starts_with('/')
}

/// `cfg`'s mode and auto-approve, no freer than `ceiling` allows (None: no ceiling, the chat is no worker), and never Auto on a
/// provider that has no auto mode, worker or not: Claude Code's auto mode on an endpoint's model has that model approve its own
/// commands, so an endpoint runs Auto only where the user allowed it, and a phone's Permissions switch (or an older window) asks
/// for it as easily as any. True when that lowered them.
fn cap_mode(cfg: &mut SessionConfig, ceiling: Option<Mode>) -> bool {
    let caps = chat_capabilities(cfg);
    let (mode, auto) = match ceiling {
        Some(ceiling) => args::capped_mode(cfg.mode, cfg.auto_approve, ceiling, &caps),
        // No worker's ceiling: only a provider with no auto mode is held back, and Step by step stays Step by step, without its auto-approve.
        None if !caps.supports_auto_mode => (if cfg.mode == Mode::Auto { Mode::Ask } else { cfg.mode }, false),
        None => (cfg.mode, cfg.auto_approve),
    };
    let lowered = (mode, auto) != (cfg.mode, cfg.auto_approve);
    cfg.mode = mode;
    cfg.auto_approve = auto;
    lowered
}

/// The ceiling for chat `slot` when it is a worker of an open main agent: what its main agent allows now.
fn worker_ceiling(state: &AppState, slot: &str) -> Option<Mode> {
    state.orchestra.parent_of(slot).map(|main| main_ceiling(state, &main))
}

/// Tells the window a worker runs on Ask: its mode was lowered under it.
fn told_ask(app: &AppHandle, slot: &str) {
    publish(app, slot, ui_event::UiEvent::AgentMode { mode: "ask".into() });
}

/// How the worker `worker` runs once its main agent's mode allows no more than `ceiling`: lowered (its claude restarted on
/// the same conversation, since the mode is a launch flag) when it was running with more freedom than that.
async fn lower_worker(app: &AppHandle, state: &AppState, worker: &str, ceiling: Mode) {
    let _ = lower_worker_checked(app, state, worker, ceiling, false).await;
}

/// Whether the worker `worker` runs with more freedom than `ceiling` allows.
fn above_ceiling(state: &AppState, worker: &str, ceiling: Mode) -> bool {
    let Ok(s) = state.slots.get(worker) else { return false };
    let Some(cfg) = s.config.lock().unwrap().clone() else { return false };
    lowered_to(&state.endpoints, &cfg, ceiling).is_some()
}

/// The threads a coordinator's change to `ceiling` must lower first, or why it can't be made now: a thread that would be
/// freer than its coordinator and is in the middle of a turn isn't cut off (its restart would end the turn). `threads`: each
/// one's slot, name, whether it is above the ceiling and whether it is at rest.
fn threads_to_lower(threads: &[(String, String, bool, bool)]) -> Result<Vec<String>, String> {
    let busy: Vec<&str> = threads.iter().filter(|(_, _, above, rest)| *above && !*rest).map(|(_, name, _, _)| name.as_str()).collect();
    if !busy.is_empty() {
        let names = busy.iter().map(|n| format!("\"{n}\"")).collect::<Vec<_>>().join(", ");
        let (them, is) = if busy.len() == 1 { ("it", "is") } else { ("they", "are") };
        return Err(format!("The provider wasn't changed: thread {names} {is} working with more freedom than the coordinator would have on it, and changing now would cut {them} off. Try again once {them} finish."));
    }
    Ok(threads.iter().filter(|(_, _, above, _)| *above).map(|(slot, ..)| slot.clone()).collect())
}

/// Whether a coordinator on `provider` with account `account` has threads still on their way to its account: on Claude, a
/// thread of it on Claude runs on its account once it has followed it there (see `on_leads_account`).
fn threads_moving(provider: ProviderId, account: Option<&std::path::Path>, threads: &[(ProviderId, Option<std::path::PathBuf>)]) -> bool {
    provider == ProviderId::Claude && threads.iter().any(|(p, dir)| *p == ProviderId::Claude && dir.as_deref() != account)
}

/// Why a thread wasn't lowered.
#[derive(Debug, PartialEq)]
enum NotLowered {
    /// A turn of it started before its restart could: restarting would have cut it off.
    Busy,
    /// Its agent couldn't be restarted on the lower mode: why.
    Failed(String),
}

/// Runs `relaunch` holding `lock` (a chat's session), if `at_rest` is still true once it is held. A message to that chat waits for
/// the same lock, so from the check until its new agent is up no turn can start: a turn either started before (Busy, and
/// nothing is stopped) or starts on the new agent.
async fn lower_held<'a, T, Fut>(lock: &'a tokio::sync::Mutex<T>, at_rest: impl FnOnce() -> bool, relaunch: impl FnOnce(tokio::sync::MutexGuard<'a, T>) -> Fut) -> Result<(), NotLowered>
where
    Fut: std::future::Future<Output = Result<(), String>>,
{
    let held = lock.lock().await;
    if !at_rest() {
        return Err(NotLowered::Busy);
    }
    relaunch(held).await.map_err(NotLowered::Failed)
}

/// `lower_worker`, saying why when the worker wasn't restarted on its lower mode. `wait_for_rest`: a turn it is in isn't cut off,
/// and it isn't lowered (Busy); checked under its own session, right before its agent would be stopped, and held through its
/// restart. A thread with no agent running (asleep, stopped) is only given the lower mode, and starts on it.
async fn lower_worker_checked(app: &AppHandle, state: &AppState, worker: &str, ceiling: Mode, wait_for_rest: bool) -> Result<(), NotLowered> {
    let Ok(s) = state.slots.get(worker) else {
        // Asleep in the window: it has no config here, only what the window keeps for it, which it lowers when told (and its
        // wake is capped to its coordinator's ceiling as it is then, whatever it asks for).
        if ceiling == Mode::Ask && state.orchestra.is_dormant(worker) {
            told_ask(app, worker);
        }
        return Ok(());
    };
    let s: &Slot = &s;
    let path_env = login_path(state).await;
    let hub = &state.remote.hub;
    lower_held(&s.session, || !wait_for_rest || resting(hub, worker, s), |session| async move {
        // Read under its session: a restart of it by anything else has written its config before letting the session go.
        let Some(mut cfg) = s.config.lock().unwrap().clone() else { return Ok(()) };
        let Some((mode, auto)) = lowered_to(&state.endpoints, &cfg, ceiling) else { return Ok(()) };
        refresh_endpoint_flags(&state.endpoints, &mut cfg);
        cfg.mode = mode;
        cfg.auto_approve = auto;
        cfg.resume = session.as_ref().and_then(|x| x.session_id()).or(cfg.resume);
        if !is_running(session.as_ref()) {
            // Nothing running to restart (asleep, stopped or crashed): it starts on this (and its wake caps it to its
            // coordinator's ceiling again).
            *s.config.lock().unwrap() = Some(cfg);
            if session.is_some() {
                told_ask(app, worker);
            }
            return Ok(());
        }
        cfg.path_env = path_env;
        if let Ok(helper) = helper_again(s, &cfg, cfg.helper.role.clone()) {
            cfg.helper = helper;
        }
        // Its claude restarts on Ask: it hears so with its next message, as a chat whose user switched does.
        let note = args::settings_note(cfg.mode, cfg.auto_approve, &cfg.launch_helper());
        let claude = cfg.provider == ProviderId::Claude;
        launch_held(app, worker, s, session, cfg, Start::Again).await?;
        if claude {
            *s.settings_note.lock().unwrap() = Some(note);
        }
        told_ask(app, worker);
        Ok(())
    })
    .await
}

/// Why a coordinator's provider wasn't changed when thread `name` wasn't lowered (`why`), saying which threads were lowered
/// before it (`lowered`): they stay so, which is safe, since it is never more than their coordinator allows.
fn switch_refused(name: &str, why: NotLowered, lowered: &[String]) -> String {
    let mut text = match why {
        NotLowered::Busy => format!("The provider wasn't changed: thread \"{name}\" started working with more freedom than the coordinator would have on it, and changing now would cut it off. Try again once it finishes."),
        NotLowered::Failed(e) => format!("The provider wasn't changed: thread \"{name}\" couldn't be restarted with less freedom ({e}), and it can't have more than its coordinator."),
    };
    if !lowered.is_empty() {
        let names = lowered.iter().map(|n| format!("\"{n}\"")).collect::<Vec<_>>().join(", ");
        let (thread, was) = if lowered.len() == 1 { ("Thread", "was") } else { ("Threads", "were") };
        text.push_str(&format!(" {thread} {names} {was} already restarted with less freedom, and stay{} that way.", if lowered.len() == 1 { "s" } else { "" }));
    }
    text
}

/// What the web Claude connector reads of the Mac (see webclaude/mcp.rs): the projects a phone may start a chat in, and the
/// chats as the hub lists them.
struct WebMac {
    app: AppHandle,
}

impl webclaude::mcp::Mac for WebMac {
    fn projects(&self) -> webclaude::mcp::BoxFut<Vec<(String, String)>> {
        let host = RemoteHost { app: self.app.clone(), mac_name: String::new() };
        remote::gateway::Host::projects(&host)
    }

    fn chats(&self) -> Vec<webclaude::mcp::ChatLine> {
        self.app.state::<AppState>().remote.hub.chats().into_iter().map(|c| webclaude::mcp::ChatLine {
            status: serde_json::to_value(c.status).ok().and_then(|v| v.as_str().map(String::from)).unwrap_or_default(),
            slot: c.slot,
            title: c.title,
            folder: c.folder,
            conversation: c.session_id,
        }).collect()
    }

    fn chat_events(&self, slot: &str) -> Option<Vec<ui_event::UiEvent>> {
        self.app.state::<AppState>().conversations.events_of_slot(slot)
    }

    fn guard(&self, slot: Option<&str>) -> webclaude::mcp::BoxFut<webclaude::mcp::Guard> {
        let (app, slot) = (self.app.clone(), slot.map(String::from));
        Box::pin(async move { slot_words(&app.state::<AppState>(), slot.as_deref()).await })
    }
}

/// Who a message from web Claude is said to be sent by (UserText's `sent_by`).
const SENT_BY_WEB_CLAUDE: &str = webclaude::store::SENT_BY;

/// The connector goes on the internet through Tailscale Funnel, unless LANTERN_WEBCLAUDE_LOCAL is set (a dev run tried with
/// curl on this Mac only).
fn web_claude_public() -> bool {
    std::env::var_os("LANTERN_WEBCLAUDE_LOCAL").is_none()
}

/// Web Claude's Run cards as a phone is sent them (sign-ins stay on the Mac).
fn web_cards_for_phones(store: &webclaude::store::Store) -> Vec<remote::protocol::RemoteWebCard> {
    store.cards(webclaude::server::now_ms()).into_iter().filter_map(|c| match c {
        webclaude::store::Card::Run { id, canvas, title, message, folder, answer, chat_title, at } => Some(remote::protocol::RemoteWebCard {
            id,
            title,
            canvas,
            message,
            project_name: folder.as_deref().map(|f| std::path::Path::new(f).file_name().map_or_else(|| f.to_string(), |n| n.to_string_lossy().into_owned())),
            project: folder,
            answer,
            chat: chat_title,
            at,
        }),
        webclaude::store::Card::Connect { .. } => None,
    }).collect()
}

/// Runs web Claude's request `id` with no Run tap (auto-run is on). One that can't run yet (no project to run in) stays a card for the
/// user: its chat won't be told it ran on its own, and the phones are pushed it as any new card.
async fn auto_run_web_request(app: &AppHandle, web: &webclaude::WebClaude, pushed: &std::sync::Mutex<std::collections::HashSet<String>>, id: &str) {
    web.store.mark_auto(id, true);
    if run_web_request_by(app, id, true, None, WebRun::OnItsOwn).await.is_ok() {
        return;
    }
    let Some(r) = web.store.request(id).filter(|r| r.status == webclaude::store::Status::Waiting) else { return };
    web.store.mark_auto(id, false);
    let state = app.state::<AppState>();
    let first = pushed.lock().unwrap().insert(id.to_string());
    if let (true, Some(notifier)) = (first, state.remote.notifier()) {
        let project = r.folder.as_deref().and_then(|f| std::path::Path::new(f).file_name()).map(|n| n.to_string_lossy().into_owned());
        notifier.web_sent(&r.title, project.as_deref()).await;
    }
}

fn start_web_claude_wiring(app: &AppHandle) {
    let state = app.state::<AppState>();
    let web = state.web.clone();
    // Phones are sent the cards as they change, and pushed a notification for each new one (not for those already waiting at launch).
    let cards = web_cards_for_phones(&web.store);
    let pushed: Arc<std::sync::Mutex<std::collections::HashSet<String>>> = Arc::new(std::sync::Mutex::new(cards.iter().map(|c| c.id.clone()).collect()));
    // With auto-run on, each request is run once, as it comes. Those already waiting at launch with it on stay cards (the window may not
    // be up yet); turned on later, it runs what waits then.
    let seed = if web.store.auto_run() { cards.iter().map(|c| c.id.clone()).collect() } else { Default::default() };
    let tried: Arc<std::sync::Mutex<std::collections::HashSet<String>>> = Arc::new(std::sync::Mutex::new(seed));
    state.remote.hub.web.set(cards);
    let handle = app.clone();
    let reading = web.clone();
    web.store.on_change(Arc::new(move || {
        let _ = handle.emit("webclaude-changed", ());
        let auto: Vec<String> = {
            let mut tried = tried.lock().unwrap();
            reading.store.auto_runnable().into_iter().filter(|id| tried.insert(id.clone())).collect()
        };
        let cards = web_cards_for_phones(&reading.store);
        let new: Vec<remote::protocol::RemoteWebCard> = {
            let mut pushed = pushed.lock().unwrap();
            // One that runs on its own is no news: no push for it (unless it comes back as a card, below).
            cards.iter().filter(|c| !auto.contains(&c.id) && pushed.insert(c.id.clone())).cloned().collect()
        };
        let state = handle.state::<AppState>();
        state.remote.hub.web.set(cards);
        if let (false, Some(notifier)) = (new.is_empty(), state.remote.notifier()) {
            tauri::async_runtime::spawn(async move {
                for card in new {
                    notifier.web_sent(&card.title, card.project_name.as_deref()).await;
                }
            });
        }
        for id in auto {
            let (app, web, pushed) = (handle.clone(), reading.clone(), pushed.clone());
            tauri::async_runtime::spawn(async move { auto_run_web_request(&app, &web, &pushed, &id).await });
        }
    }));
    // A chat that moves on to another conversation is no longer web Claude's.
    let forgetting = web.clone();
    state.conversations.on_switch(Arc::new(move |slot: &str| forgetting.store.forget_slot(slot)));
    // What web Claude's store writes down of a chat is hidden with the words known then of the endpoints it ran on.
    let scrubbing = app.clone();
    web.store.set_scrub(Arc::new(move |slot: &str, text: String| told(text, &slot_words_now(&scrubbing.state::<AppState>(), slot))));
    let following = web.clone();
    state.remote.bus.tap(Arc::new(move |ev: &remote::bus::BusEvent| following.store.on_event(&ev.slot, &ev.event, webclaude::server::now_ms())));
    // On whenever its setting is on, for as long as Lantern runs. The window hears of each change.
    let handle = app.clone();
    let changed = Arc::new(move || {
        let _ = handle.emit("webclaude-changed", ());
    });
    tauri::async_runtime::spawn(web.keep(Arc::new(WebMac { app: app.clone() }), changed));
}

#[tauri::command]
fn webclaude_view(state: State<'_, AppState>) -> webclaude::View {
    state.web.view()
}

/// Settings › Web Claude's switch: on starts the connector and its Funnel (an error says why it couldn't), off stops both.
#[tauri::command]
async fn webclaude_set_enabled(app: AppHandle, on: bool) -> Result<webclaude::View, String> {
    let web = app.state::<AppState>().web.clone();
    if on {
        let mac: Arc<dyn webclaude::mcp::Mac> = Arc::new(WebMac { app: app.clone() });
        web.turn_on(&mac).await?;
    } else {
        web.turn_off().await;
    }
    let _ = app.emit("webclaude-changed", ());
    Ok(web.view())
}

/// "Try again" on a connector that is on and not working: tried now, not at its next turn. The view says how it went.
#[tauri::command]
async fn webclaude_retry(app: AppHandle) -> webclaude::View {
    let web = app.state::<AppState>().web.clone();
    let mac: Arc<dyn webclaude::mcp::Mac> = Arc::new(WebMac { app: app.clone() });
    web.retry(&mac).await;
    let _ = app.emit("webclaude-changed", ());
    web.view()
}

/// What waits for the user: claude.ai sign-ins to Allow, and work to Run.
#[tauri::command]
fn webclaude_cards(state: State<'_, AppState>) -> Vec<webclaude::store::Card> {
    state.web.store.cards(webclaude::server::now_ms())
}

#[tauri::command]
fn webclaude_allow(state: State<'_, AppState>, id: String, allow: bool, code: Option<String>) -> Result<(), String> {
    state.web.store.decide_auth(&id, allow, code.as_deref(), webclaude::server::now_ms())
}

/// Settings › Web Claude: whether a new chat web Claude's work starts runs on Auto (else Ask).
#[tauri::command]
fn webclaude_set_auto(state: State<'_, AppState>, on: bool) -> webclaude::View {
    state.web.store.set_new_chats_auto(on);
    state.web.view()
}

/// Settings › Web Claude's "Run web Claude's work as soon as it arrives". Turned on, what waits now runs too.
#[tauri::command]
fn webclaude_set_auto_run(state: State<'_, AppState>, on: bool) -> webclaude::View {
    state.web.store.set_auto_run(on);
    state.web.view()
}

#[tauri::command]
fn webclaude_revoke(state: State<'_, AppState>, id: String) {
    state.web.store.revoke(&id);
}

/// The projects a Run card may pick from.
#[tauri::command]
async fn webclaude_projects(app: AppHandle) -> Vec<(String, String)> {
    webclaude::mcp::Mac::projects(&WebMac { app }).await
}

/// Run (or Decline) on a card: the message goes into the canvas's chat, or a new chat in the project the card names. A new
/// chat starts on Auto unless Settings › Web Claude says Ask.
#[tauri::command]
async fn webclaude_run(app: AppHandle, id: String, run: bool, folder: Option<String>) -> Result<(), String> {
    run_web_request(&app, &id, run, folder).await
}

async fn run_web_request(app: &AppHandle, id: &str, run: bool, folder: Option<String>) -> Result<(), String> {
    run_web_request_by(app, id, run, folder, WebRun::Tapped).await
}

/// Who ran web Claude's work.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum WebRun {
    /// The user, with Run (on a card, at the Mac or on a phone): their message, which ends a run of automatic turns.
    Tapped,
    /// Lantern, with auto-run on: an automatic turn, which counts toward the cap and doesn't go into a paused chat.
    OnItsOwn,
}

/// How web Claude's work run `by` goes into an open chat: as the user's message, or as an automatic turn (see `send_auto`).
fn web_turn(by: WebRun) -> Option<AutoTurn> {
    (by == WebRun::OnItsOwn).then_some(AutoTurn::WebAutoRun)
}

async fn run_web_request_by(app: &AppHandle, id: &str, run: bool, folder: Option<String>, by: WebRun) -> Result<(), String> {
    let state = app.state::<AppState>();
    let web = state.web.clone();
    if let Some(f) = &folder {
        let projects = webclaude::mcp::Mac::projects(&WebMac { app: app.clone() }).await;
        if !projects.iter().any(|(p, _)| p == f) && !web.store.links().iter().any(|l| &l.folder == f) {
            return Err("That isn't one of your projects.".into());
        }
    }
    let Some(action) = web.store.decide_run(id, run, folder)? else { return Ok(()) };
    let request_folder = web.store.request(&action.request).and_then(|r| r.folder);
    let open = |slot: &str| state.remote.hub.chat(slot).is_some();
    // The chat holding the conversation that last worked on this (after a restart its slot is another): woken when asleep.
    let holding = match &action.target {
        // Only in the project the work is for (a chat that has since moved to another folder isn't taken).
        webclaude::store::Target::Conversation { id, folder } => match state.remote.hub.chats().into_iter().find(|c| c.session_id.as_deref() == Some(id.as_str()) && (folder.is_none() || c.folder == *folder)) {
            Some(c) => awake_for_web(app, &state, &c.slot).await.ok().map(|_| c.slot),
            None => None,
        },
        _ => None,
    };
    let into = |slot: String| {
        let text = action.text.clone();
        let state = &state;
        async move {
            match web_turn(by) {
                Some(turn) => send_auto(app, state, &slot, &text, turn).await,
                None => send_user_message(app, state, &slot, &text, SENT_BY_WEB_CLAUDE, &[], Sender::Person, None).await,
            }
            .map(|_| slot)
        }
    };
    let result = match (&action.target, holding) {
        (_, Some(slot)) => into(slot).await,
        (webclaude::store::Target::Chat(slot), None) if open(slot) => into(slot.clone()).await,
        // The canvas's chat was closed since (or wouldn't wake): a new chat in its project takes it.
        (target, None) => {
            let folder = match target {
                webclaude::store::Target::NewChat(f) => Some(f.clone()),
                webclaude::store::Target::Conversation { folder, .. } => folder.clone().or(request_folder),
                webclaude::store::Target::Chat(_) => request_folder,
            };
            match folder {
                Some(folder) => {
                    let auto = web.store.new_chats_auto();
                    let permissions = if auto { remote::protocol::RemotePermissions::Auto } else { remote::protocol::RemotePermissions::Ask };
                    // On Claude, whatever the project's own provider is, and on the project's own Claude account (the window picks it).
                    let model = remote::gateway::NewChatModel { web: true, ..Default::default() };
                    request_new_chat(app, folder, action.text.clone(), SENT_BY_WEB_CLAUDE.into(), permissions, None, remote::protocol::RemoteWorkflow::Chat, Some("claude".into()), vec![], model).await
                }
                None => Err("The chat for this canvas was closed, and the canvas has no project to start a new one in.".into()),
            }
        }
    };
    match result {
        Ok(slot) => {
            let chat = state.remote.hub.chat(&slot);
            web.store.started(&action.request, &slot, chat.as_ref().and_then(|c| c.title.clone()));
            // Its conversation, when it has one already (a new chat's comes with its first turn).
            if let Some(id) = chat.and_then(|c| c.session_id) {
                web.store.holds(&slot, &id);
            }
            Ok(())
        }
        // Run on its own into a chat paused after its cap of automatic turns: not sent, it waits for the user's Run.
        Err(e) if e == auto_turns::PAUSED => {
            web.store.wait_again(&action.request);
            Err(e)
        }
        Err(e) => {
            web.store.failed(&action.request, &e);
            Err(e)
        }
    }
}

/// How long web Claude's work waits for an asleep chat to wake before it goes to a new chat instead.
const WEB_WAKE_WAIT: std::time::Duration = std::time::Duration::from_secs(60);

/// The chat in `slot`, awake and with its agent running: an asleep one is woken (the window does it, as for a phone) and
/// waited for.
async fn awake_for_web(app: &AppHandle, state: &AppState, slot: &str) -> Result<(), String> {
    let running = || async { matches!(state.slots.get(slot), Ok(s) if s.session.lock().await.is_some()) };
    if !state.remote.wakeable(slot) {
        return if running().await { Ok(()) } else { Err("That chat isn't running.".into()) };
    }
    request_wake(app, state, slot)?;
    tokio::time::timeout(WEB_WAKE_WAIT, async {
        while state.remote.wakeable(slot) || !running().await {
            tokio::time::sleep(std::time::Duration::from_millis(200)).await;
        }
    })
    .await
    .map_err(|_| "The chat didn't wake in time.".to_string())
}

/// The app, as the remote gateway needs it (see remote::gateway::Host): what a paired phone may ask, done the way the
/// window's own commands do it.
struct RemoteHost {
    app: AppHandle,
    mac_name: String,
}

/// The longest diff a phone is sent.
const PHONE_DIFF_MAX: usize = 512 << 10;

/// How many commands a chat may be running before a phone's is refused.
const PHONE_SHELLS_MAX: usize = 4;
/// How much of one phone-started command's output is kept and sent, in bytes; the rest is cut (see shell::capped).
const PHONE_SHELL_OUTPUT_MAX: usize = 512 << 10;

impl remote::gateway::Host for RemoteHost {
    fn conversation_settings(&self, slot: String, change: Option<serde_json::Value>) -> remote::gateway::BoxFut<Result<serde_json::Value, String>> {
        let app = self.app.clone(); Box::pin(async move { conversation_settings_inner(&app, &slot, change).await })
    }
    fn conversation_action(&self, slot: String, action: String) -> remote::gateway::BoxFut<Result<(), String>> {
        let app = self.app.clone(); Box::pin(async move { conversation_action_inner(&app, &slot, &action, None).await })
    }

    fn send(&self, slot: String, text: String, by: String, images: Vec<remote::protocol::RemoteImage>) -> remote::gateway::BoxFut<Result<(), String>> {
        let app = self.app.clone();
        Box::pin(async move {
            let state = app.state::<AppState>();
            // A chat this phone just started: its first message waits for the agent instead of finding none.
            agent_up(&state, &slot).await?;
            send_user_message(&app, &state, &slot, &text, &by, &images, Sender::Person, None).await.map(|_| ())
        })
    }

    fn interrupt(&self, slot: String) -> remote::gateway::BoxFut<Result<(), String>> {
        let app = self.app.clone();
        Box::pin(async move {
            // A phone's Stop is the user's.
            stop_turn(&app, &slot, true, false).await;
            Ok(())
        })
    }

    fn pending(&self, slot: &str) -> remote::gateway::BoxFut<Vec<permission::bridge::Pending>> {
        let app = self.app.clone();
        let slot = slot.to_string();
        Box::pin(async move {
            let state = app.state::<AppState>();
            let Ok(s) = state.slots.get(&slot) else { return vec![] };
            let mut pending = s.bridge.pending();
            if let Some(session) = s.session.lock().await.as_ref() {
                pending.extend(session.pending_permissions());
            }
            pending
        })
    }

    fn answer(&self, slot: &str, request_id: &str, allow: bool, message: Option<String>, updated_input: Option<serde_json::Value>, by: &str) -> remote::gateway::BoxFut<Result<(), String>> {
        let app = self.app.clone();
        let (slot, request_id, by) = (slot.to_string(), request_id.to_string(), by.to_string());
        Box::pin(async move {
            answer_prompt(&app.state::<AppState>(), &slot, &request_id, allow, message, updated_input, &by).await
        })
    }

    fn message_picture(&self, slot: String, record: String, index: usize, count: usize) -> remote::gateway::BoxFut<Result<Option<remote::protocol::RemoteImage>, String>> {
        let app = self.app.clone();
        Box::pin(async move {
            // Before the transcripts are read: what they lack once the chat has settled, they will go on lacking.
            let settled = app.state::<AppState>().remote.hub.settled(&slot);
            let chat = slot.clone();
            let found = in_transcripts(app, &slot, move |files, state| {
                pictures::for_phone(files, || state.conversations.events_of_slot(&chat).unwrap_or_default(), settled, &record, count, index)
            })
            .await?;
            let Some(picture) = found else { return Ok(None) };
            tauri::async_runtime::spawn_blocking(move || pictures::shrunk(picture, shape_images::for_phone)).await.map_err(|e| e.to_string())?
        })
    }

    fn permission_image(&self, slot: &str, request_id: &str, index: usize) -> remote::gateway::BoxFut<Option<shape_images::Prepared>> {
        let app = self.app.clone();
        let (slot, request_id) = (slot.to_string(), request_id.to_string());
        Box::pin(async move { app.state::<AppState>().slots.get(&slot).ok()?.bridge.pending_image(&request_id, index) })
    }

    fn tweak_set(&self, slot: &str, request_id: &str, id: &str, value: f64) -> remote::gateway::BoxFut<Result<f64, String>> {
        let app = self.app.clone();
        let (slot, request_id, id) = (slot.to_string(), request_id.to_string(), id.to_string());
        Box::pin(async move { knob_link(&app.state::<AppState>(), &slot, &request_id)?.set(&id, value).await })
    }

    fn tweak_replay(&self, slot: &str, request_id: &str) -> remote::gateway::BoxFut<Result<(), String>> {
        let app = self.app.clone();
        let (slot, request_id) = (slot.to_string(), request_id.to_string());
        Box::pin(async move { knob_link(&app.state::<AppState>(), &slot, &request_id)?.replay().await })
    }

    fn tweak_preview(&self, slot: &str, request_id: &str, replay: bool, video: bool) -> remote::gateway::BoxFut<Result<tweaks::Look, String>> {
        let app = self.app.clone();
        let (slot, request_id) = (slot.to_string(), request_id.to_string());
        Box::pin(async move {
            let link = knob_link(&app.state::<AppState>(), &slot, &request_id)?;
            preview_of(&link, replay, video).await
        })
    }

    fn wake(&self, slot: &str) -> Result<(), String> {
        request_wake(&self.app, &self.app.state::<AppState>(), slot)
    }

    fn rename(&self, slot: &str, title: String) -> Result<(), String> {
        self.app.emit("remote-rename-chat", remote::RenameRequest { slot: slot.to_string(), title }).map_err(|e| e.to_string())
    }

    fn start_coordinator(&self, folder: String) -> Result<(), String> {
        self.app.emit("remote-start-coordinator", folder).map_err(|e| e.to_string())
    }

    fn start_suggested(&self, slot: String, id: String) -> remote::gateway::BoxFut<Result<String, String>> {
        let app = self.app.clone();
        Box::pin(async move { app.state::<AppState>().orchestra.clone().start_suggested(&slot, &id).await })
    }

    fn dismiss_suggested(&self, slot: &str, id: &str) -> Result<(), String> {
        self.app.state::<AppState>().orchestra.dismiss_suggested(slot, id)
    }

    fn resolve_thread(&self, slot: &str, resolved: bool) -> Result<(), String> {
        self.app.emit("remote-resolve-thread", remote::ResolveRequest { slot: slot.to_string(), resolved }).map_err(|e| e.to_string())
    }

    fn thread_story(&self, slot: String) -> remote::gateway::BoxFut<Result<remote::protocol::RemoteThreadStory, String>> {
        let app = self.app.clone();
        Box::pin(async move { app.state::<AppState>().orchestra.clone().thread_story(&slot).await })
    }

    fn thread_picture(&self, slot: String, id: String) -> remote::gateway::BoxFut<Result<remote::protocol::RemoteImage, String>> {
        let app = self.app.clone();
        Box::pin(async move { app.state::<AppState>().orchestra.clone().thread_picture(&slot, &id).await })
    }

    fn approve_thread_merge(&self, slot: String, token: String, confirmed: bool) -> remote::gateway::BoxFut<Result<(), String>> {
        let app = self.app.clone();
        Box::pin(async move { app.state::<AppState>().orchestra.clone().approve_merge_from_phone(&slot, &token, confirmed).await })
    }

    fn set_answer_approvals(&self, slot: &str, on: bool) -> Result<(), String> {
        self.app.emit("remote-set-answer-approvals", remote::AnswerApprovalsRequest { slot: slot.to_string(), on }).map_err(|e| e.to_string())
    }

    fn set_single(&self, folder: Option<String>) -> Result<(), String> {
        self.app.emit("remote-single", remote::SingleRequest { folder }).map_err(|e| e.to_string())
    }

    fn close(&self, slot: &str) -> Result<(), String> {
        self.app.emit("remote-close-chat", remote::CloseRequest { slot: slot.to_string(), agreed: None, threads: Default::default() }).map_err(|e| e.to_string())
    }

    fn close_check(&self, slot: String) -> remote::gateway::BoxFut<Result<Vec<(String, orchestra::CloseCheck)>, String>> {
        let app = self.app.clone();
        Box::pin(async move {
            let orchestra = app.state::<AppState>().orchestra.clone();
            // An agent closes itself; a Lead closes with each of its agents.
            let agents = if orchestra.is_worker(&slot) { vec![slot] } else if orchestra.is_main(&slot) { orchestra.workers_of(&slot) } else { vec![] };
            let mut out = Vec::with_capacity(agents.len());
            for a in agents {
                let check = orchestra.close_check(&a).await?;
                out.push((a, check));
            }
            Ok(out)
        })
    }

    fn thread_id(&self, slot: &str) -> Option<String> {
        self.app.state::<AppState>().orchestra.thread_id(slot)
    }

    fn close_team(&self, slot: &str, threads: std::collections::BTreeMap<String, String>, agreed: std::collections::BTreeMap<String, orchestra::Agreed>) -> Result<(), String> {
        self.app.emit("remote-close-chat", remote::CloseRequest { slot: slot.to_string(), agreed: Some(agreed), threads }).map_err(|e| e.to_string())
    }

    fn shell_run(&self, slot: String, id: String, command: String) -> remote::gateway::BoxFut<Result<(), String>> {
        let app = self.app.clone();
        Box::pin(async move {
            let state = app.state::<AppState>();
            let s = state.slots.get(&slot)?;
            let folder = s.folder()?;
            // Phones may not fill the Mac with commands: a chat runs a few at once, whoever started them.
            if s.shells.running_count() >= PHONE_SHELLS_MAX {
                return Err("This chat is running several commands already. Stop one first.".into());
            }
            // Before anything is said about it: refusing a running command's id after announcing it would end that command's card.
            if s.shells.is_running(&id) {
                return Err("A command with that id is running already.".into());
            }
            let path_env = login_path(&state).await;
            let sink = slots::tagged(&slot, emitter(&app));
            // The chat's window adds the block the output lands in before any of it arrives (it didn't start this one itself).
            sink(ui_event::UiEvent::ShellStarted { id: id.clone(), command: command.clone() });
            // Its output is cut off after a while: a command that never stops printing can't flood the phone (or the window).
            if let Err(e) = s.shells.run(&id, &command, &folder, path_env.as_deref(), shell::capped(sink.clone(), PHONE_SHELL_OUTPUT_MAX)) {
                sink(ui_event::UiEvent::ShellOutput { id: id.clone(), text: format!("{e}\n") });
                sink(ui_event::UiEvent::ShellDone { id, code: Some(1), stopped: false });
                return Err(e);
            }
            Ok(())
        })
    }

    fn shell_input(&self, slot: String, id: String, text: String) -> remote::gateway::BoxFut<Result<(), String>> {
        let app = self.app.clone();
        Box::pin(async move {
            let shells = app.state::<AppState>().slots.get(&slot)?.shells.clone();
            // Enter is added here: what comes from a phone is a line, never a key.
            tauri::async_runtime::spawn_blocking(move || shells.input(&id, &format!("{text}\r"))).await.map_err(|e| e.to_string())?
        })
    }

    fn shell_stop(&self, slot: &str, id: &str) -> Result<(), String> {
        self.app.state::<AppState>().slots.get(slot)?.shells.stop(id);
        Ok(())
    }

    fn projects(&self) -> remote::gateway::BoxFut<Vec<(String, String)>> {
        let app = self.app.clone();
        Box::pin(async move {
            // The folders used in Claude lately, and those with a chat open: nothing else is a project to a phone.
            let open: Vec<String> = app.state::<AppState>().remote.hub.chats().into_iter().filter_map(|c| c.folder).collect();
            let recent = match projects_root() {
                Ok(root) => tauri::async_runtime::spawn_blocking(move || history::recent_folders(&root, 8)).await.unwrap_or_default(),
                Err(_) => Vec::new(),
            };
            remote::known_projects(&recent.into_iter().map(|r| r.path).collect::<Vec<_>>(), &open)
        })
    }

    fn new_chat(&self, folder: String, text: String, by: String, permissions: remote::protocol::RemotePermissions, preset: Option<String>, workflow: remote::protocol::RemoteWorkflow, provider: Option<String>, images: Vec<remote::protocol::RemoteImage>, model: remote::gateway::NewChatModel) -> remote::gateway::BoxFut<Result<String, String>> {
        let app = self.app.clone();
        Box::pin(async move { request_new_chat(&app, folder, text, by, permissions, preset, workflow, provider, images, model).await })
    }

    fn work_step(&self, key: String, sig: String) -> remote::gateway::BoxFut<Result<(String, String), String>> {
        let app = self.app.clone();
        Box::pin(async move { request_work_step(&app, key, sig).await })
    }

    fn work_refresh(&self) -> Result<(), String> {
        self.app.emit("remote-work-refresh", ()).map_err(|e| e.to_string())
    }

    fn web_run(&self, id: String, run: bool, folder: Option<String>) -> remote::gateway::BoxFut<Result<(), String>> {
        let app = self.app.clone();
        Box::pin(async move { run_web_request(&app, &id, run, folder).await })
    }

    fn insights(&self, range: insights::InsightsRange) -> remote::gateway::BoxFut<Result<insights::Insights, String>> {
        let app = self.app.clone();
        Box::pin(async move { insights_for(&app, range).await })
    }

    fn set_highlights(&self, slot: &str, on: bool) -> Result<(), String> {
        let state = self.app.state::<AppState>();
        let conversation = state.remote.hub.chat(slot).and_then(|c| c.session_id);
        want_highlights(&state.highlights_wanted, &state.slots, slot, conversation.as_deref(), on);
        Ok(())
    }

    fn set_workflow(&self, slot: &str, workflow: remote::protocol::RemoteWorkflow) -> Result<(), String> {
        self.app.emit("remote-set-workflow", remote::SetWorkflowRequest { slot: slot.to_string(), workflow: workflow.as_str() }).map_err(|e| e.to_string())
    }

    fn set_permissions(&self, slot: &str, permissions: remote::protocol::RemotePermissions) -> Result<(), String> {
        self.app.emit("remote-set-permissions", remote::SetPermissionsRequest { slot: slot.to_string(), permissions: permissions.as_str() }).map_err(|e| e.to_string())
    }

    fn set_preset(&self, slot: &str, preset: &str) -> Result<(), String> {
        self.app.emit("remote-set-preset", remote::SetPresetRequest { slot: slot.to_string(), preset: preset.to_string() }).map_err(|e| e.to_string())
    }

    fn continue_turns(&self, slot: &str) {
        let state = self.app.state::<AppState>();
        continue_turns(&self.app, &state, slot);
    }

    fn set_account(&self, slot: &str, account: Option<&str>) -> Result<(), String> {
        self.app.emit("remote-set-account", remote::SetAccountRequest { slot: slot.to_string(), account: account.map(String::from) }).map_err(|e| e.to_string())
    }

    fn queue_switch(&self, slot: &str, change: serde_json::Value, when: remote::protocol::RemoteWhen) -> Result<(), String> {
        let state = self.app.state::<AppState>();
        // Said to the phone now: the window holds no change for a chat with threads, and a turn isn't stopped for one that would be
        // refused once it has.
        if !state.orchestra.workers_of(slot).is_empty() {
            return Err("A chat with threads is changed once it has finished its turn.".into());
        }
        if state.orchestra.parent_of(slot).is_some() && change["conversation"].is_null() {
            return Err("A thread's Permissions are changed once it has finished its turn.".into());
        }
        let role = state.slots.get(slot)?.config.lock().unwrap().as_ref().map(|c| c.helper.role.clone());
        let to = change["conversation"]["provider"].as_str().and_then(|id| serde_json::from_value::<ProviderId>(serde_json::json!(id)).ok());
        if let Some(why) = role.zip(to).and_then(|(role, to)| move_refused(&role, to)) {
            return Err(why.into());
        }
        self.app.emit("remote-queue-switch", serde_json::json!({ "slot": slot, "change": change, "when": when.as_str() })).map_err(|e| e.to_string())
    }

    fn chat_words(&self, slot: String) -> remote::gateway::BoxFut<Result<Vec<endpoints::Private>, String>> {
        let app = self.app.clone();
        Box::pin(async move { slot_words(&app.state::<AppState>(), Some(&slot)).await })
    }

    fn suggest_reply(&self, prompt: String) -> remote::gateway::BoxFut<Result<String, String>> {
        let app = self.app.clone();
        Box::pin(async move {
            let state = app.state::<AppState>();
            let claude = state.remote.claude_path().unwrap_or_default();
            let path_env = login_path(&state).await;
            remote::suggest::ask_claude(std::path::Path::new(&claude), path_env.as_deref(), remote::suggest::args(&prompt)).await
        })
    }

    fn cruise_reply(&self, prompt: String) -> remote::gateway::BoxFut<Result<String, String>> {
        let app = self.app.clone();
        Box::pin(async move {
            let state = app.state::<AppState>();
            let claude = state.remote.claude_path().unwrap_or_default();
            let path_env = login_path(&state).await;
            remote::suggest::ask_claude(std::path::Path::new(&claude), path_env.as_deref(), remote::suggest::cruise_args(&prompt)).await
        })
    }

    fn desk_route(&self, text: String, chats: Vec<desk::Candidate>, projects: Vec<String>) -> remote::gateway::BoxFut<desk::Route> {
        let app = self.app.clone();
        Box::pin(async move {
            let state = app.state::<AppState>();
            // Not knowing where Claude is yet is the router not answering: the user picks.
            let claude = state.remote.claude_path().unwrap_or_default();
            let path_env = login_path(&state).await;
            desk::route(std::path::Path::new(&claude), path_env.as_deref(), &text, &told_candidates(&state, &chats).await, &projects).await
        })
    }

    fn desk_talk(&self, desk: String, text: String, history: Vec<desk::Exchange>, chats: Vec<desk::Candidate>, projects: Vec<String>) -> remote::gateway::BoxFut<desk::Talk> {
        let app = self.app.clone();
        Box::pin(async move {
            // Not knowing where Claude is yet is the Desk not answering: the user picks.
            let claude = app.state::<AppState>().remote.claude_path().unwrap_or_default();
            desk_agent_talk(&app, &claude, &desk, &text, &history, &chats, &projects).await
        })
    }

    fn desk_summary(&self, question: String, reply: String) -> remote::gateway::BoxFut<Result<String, String>> {
        let app = self.app.clone();
        Box::pin(async move {
            let state = app.state::<AppState>();
            let claude = state.remote.claude_path().unwrap_or_default();
            let path_env = login_path(&state).await;
            desk::summary(std::path::Path::new(&claude), path_env.as_deref(), &question, &reply).await
        })
    }

    fn desk_search(&self, terms: String) -> remote::gateway::BoxFut<Result<Vec<history_search::ChatHit>, String>> {
        let app = self.app.clone();
        Box::pin(async move {
            let state = app.state::<AppState>();
            let root = projects_root()?;
            let titles = state.titles.all();
            let renamed = state.renames.all();
            let moved: std::collections::HashMap<String, String> = state.relocations.list().into_iter().flat_map(|e| e.aliases.into_iter().map(move |old| (old, e.folder.clone()))).collect();
            let search = state.chat_search.clone();
            let archived = state.conversations.searched();
            // History's search, beside the window's own (it isn't cancelled by one, nor cancels one).
            let found = tauri::async_runtime::spawn_blocking(move || {
                let scope = history_search::Scope { titles: &titles, renamed: &renamed, moved: &moved };
                let mut found = history_search::search(&root, &terms, &scope, &history_search::Options::default(), &search.index, &|| false);
                conversations::merge_search(archived, &terms, &scope, &mut found, &|| false);
                found
            })
            .await
            .map_err(|e| e.to_string())?;
            Ok(found.chats)
        })
    }

    fn desk_answer(&self, question: String, chats: Vec<desk::PastChat>) -> remote::gateway::BoxFut<Result<String, String>> {
        let app = self.app.clone();
        Box::pin(async move {
            let state = app.state::<AppState>();
            let claude = state.remote.claude_path().unwrap_or_default();
            let sources = desk_sources(&state, chats).await;
            if sources.is_empty() {
                return Err("Those chats couldn't be read.".to_string());
            }
            let path_env = login_path(&state).await;
            desk::answer(std::path::Path::new(&claude), path_env.as_deref(), &question, &sources).await
        })
    }

    fn diff(&self, slot: String, path: String) -> remote::gateway::BoxFut<Result<String, String>> {
        let app = self.app.clone();
        Box::pin(async move {
            let s = app.state::<AppState>().slots.get(&slot)?;
            // A file the chat changed through its tools: the tracker has it. A page may name it relative to the chat's folder.
            let named = path.clone();
            let path = if std::path::Path::new(&path).is_absolute() { path } else { s.folder()?.join(&path).to_string_lossy().into_owned() };
            let tracked = s.changes.lock().unwrap().diff(&path, changes::Scope::Session, None, None);
            if let Ok(d) = tracked {
                return Ok(phone_diff(&path, &d));
            }
            // Any other file a message names (a script's edit, an earlier step, one only read): git's view of it, from the folder the Changes pane reads.
            let view = s.view_folder()?;
            let abs = if std::path::Path::new(&named).is_absolute() { std::path::PathBuf::from(&named) } else { view.join(&named) };
            let shown = path.clone();
            tauri::async_runtime::spawn_blocking(move || {
                let (original, current) = outside::named_sides(&view, &abs)?;
                // Nothing uncommitted: the change may be in a commit already, so the branch's change to it, when it has one.
                if original.is_some() && original == current {
                    if let Ok(d) = branch_file(&view, &abs.to_string_lossy()) {
                        if d.original != d.current {
                            return Ok(phone_diff(&shown, &d));
                        }
                    }
                }
                named_file_diff(&shown, original, current)
            })
            .await
            .map_err(|e| e.to_string())?
        })
    }

    fn scoped_diff(&self, slot: String, path: String, scope: remote::protocol::RemoteChangeScope) -> remote::gateway::BoxFut<Result<String, String>> {
        use remote::protocol::RemoteChangeScope as S;
        if scope == S::Chat {
            return self.diff(slot, path);
        }
        let app = self.app.clone();
        Box::pin(async move {
            let view = app.state::<AppState>().slots.get(&slot)?.view_folder()?;
            let abs = if std::path::Path::new(&path).is_absolute() { std::path::PathBuf::from(&path) } else { view.join(&path) };
            let shown = abs.to_string_lossy().into_owned();
            if scope == S::Uncommitted {
                // As a file a message names: inside the folder, not git's own, not ignored, small and text (outside::named_sides).
                let (original, current) = tauri::async_runtime::spawn_blocking(move || outside::named_sides(&view, &abs)).await.map_err(|e| e.to_string())??;
                return named_file_diff(&shown, original, current);
            }
            let d = tauri::async_runtime::spawn_blocking(move || branch_file(&view, &shown)).await.map_err(|e| e.to_string())??;
            Ok(phone_diff(&d.path.clone(), &d))
        })
    }

    fn changes(&self, slot: String, scope: remote::protocol::RemoteChangeScope) -> remote::gateway::BoxFut<Result<remote::protocol::RemoteChanges, String>> {
        use remote::protocol::RemoteChangeScope as S;
        let app = self.app.clone();
        Box::pin(async move {
            let state = app.state::<AppState>();
            let base = if scope == S::Branch {
                let view = state.slots.get(&slot)?.view_folder()?;
                tauri::async_runtime::spawn_blocking(move || pr::branch(&view, &[], None).map(|(_, review)| review.base)).await.map_err(|e| e.to_string())?.ok()
            } else {
                None
            };
            let scope = match scope {
                S::Chat => changes::Scope::Session,
                S::Uncommitted => changes::Scope::Git,
                S::Branch => changes::Scope::Branch,
            };
            let files = summary_of(&state, &slot, Some(scope), None, None, None, None, None).await?;
            let count = |n: usize| u32::try_from(n).unwrap_or(u32::MAX);
            Ok(remote::protocol::RemoteChanges { files: files.into_iter().map(|f| remote::protocol::RemoteChangedFile { path: f.path, created: f.created, deleted: f.deleted, added: count(f.added), removed: count(f.removed) }).collect(), base })
        })
    }

    fn review_diff(&self, slot: String, path: String, target: remote::hub::ReviewTarget) -> remote::gateway::BoxFut<Result<String, String>> {
        let app = self.app.clone();
        Box::pin(async move {
            let state = app.state::<AppState>();
            let s = state.slots.get(&slot)?;
            // The range the window's Changes pane shows for the same review (get_file_diff's Pr and Branch scopes), with the
            // file's path as the hint that picks the repository in a folder of several.
            let range = match target.pr {
                Some(pr) => pr_range(&state, s.folder()?, Some(u32::try_from(pr).map_err(|_| "That pull request number is too big.")?), vec![path.clone()]).await?,
                None => {
                    let (folders, hints, base) = (review_folders(&s)?, vec![path.clone()], target.base.clone());
                    tauri::async_runtime::spawn_blocking(move || pr::review_branch(&folders, &hints, base.as_deref()).map(|(range, _)| range)).await.map_err(|e| e.to_string())??
                }
            };
            // Only a file in the repository: pr::file reads it from the review's two commits there.
            let full = if std::path::Path::new(&path).is_absolute() { std::path::PathBuf::from(&path) } else { range.root.join(&path) };
            if !full.starts_with(&range.root) {
                return Err("That file isn't in this repository.".into());
            }
            let full = full.to_string_lossy().into_owned();
            let d = tauri::async_runtime::spawn_blocking(move || pr::file(&range, &full)).await.map_err(|e| e.to_string())??;
            Ok(phone_diff(&path, &d))
        })
    }

    fn pulls(&self, slot: String, fresh: bool) -> remote::gateway::BoxFut<Result<remote::protocol::RemotePulls, String>> {
        let app = self.app.clone();
        Box::pin(async move {
            let said = ask_window_pulls(&app, slot, fresh, None).await?;
            serde_json::from_str(&said).map_err(|_| "Lantern sent a list this Mac couldn't read.".to_string())
        })
    }

    fn pull_step(&self, slot: String, key: String) -> remote::gateway::BoxFut<Result<String, String>> {
        let app = self.app.clone();
        Box::pin(async move { ask_window_pulls(&app, slot, false, Some(key)).await })
    }

    fn ship_card(&self, folder: String) -> remote::gateway::BoxFut<Result<remote::protocol::RemoteShip, String>> {
        let app = self.app.clone();
        Box::pin(async move {
            let ship = app.state::<AppState>().ship.clone();
            let installed = ship_installed(&app);
            let asked = folder.clone();
            let card = tauri::async_runtime::spawn_blocking(move || {
                let root = ship::lock::project_root(std::path::Path::new(&asked));
                ship.card(&root, &permission::rules::folder_key(&root), installed)
            })
            .await
            .map_err(|e| e.to_string())?;
            Ok(remote::ship_phone::project(&folder, &card))
        })
    }

    fn ship_start(&self, folder: String, action: String, which: Option<String>, token: String) -> remote::gateway::BoxFut<Result<(), String>> {
        let app = self.app.clone();
        Box::pin(async move { ship_start_for(&app, folder, action, which, token).await })
    }

    fn ship_stop(&self, folder: String) -> remote::gateway::BoxFut<Result<bool, String>> {
        let app = self.app.clone();
        Box::pin(async move { Ok(app.state::<AppState>().ship.stop(&permission::rules::folder_key(&ship::lock::project_root(std::path::Path::new(&folder))))) })
    }

    fn dashboards(&self, slot: String) -> remote::gateway::BoxFut<Result<Vec<remote::protocol::RemoteDashboard>, String>> {
        let app = self.app.clone();
        Box::pin(async move {
            let state = app.state::<AppState>();
            let folder = state.slots.get(&slot)?.folder()?;
            let path_env = login_path(&state).await;
            let runner = state.dashboards.clone();
            tauri::async_runtime::spawn_blocking(move || {
                let root = std::path::Path::new(&folder);
                let trusted = runner.state(&permission::rules::folder_key(root)).trusted;
                Ok(dashboard::load(root).into_iter().map(|d| phone_dashboard(&d, root, path_env.as_deref(), &trusted)).collect())
            })
            .await
            .map_err(|e| e.to_string())?
        })
    }

    fn dashboard_trust(&self, slot: String, file: String, hash: String) -> remote::gateway::BoxFut<Result<(), String>> {
        let app = self.app.clone();
        Box::pin(async move {
            let state = app.state::<AppState>();
            let folder = state.slots.get(&slot)?.folder()?;
            let runner = state.dashboards.clone();
            tauri::async_runtime::spawn_blocking(move || {
                let root = std::path::Path::new(&folder);
                runner.trust(&permission::rules::folder_key(root), root, &file, &hash)
            })
            .await
            .map_err(|e| e.to_string())?
        })
    }

    fn artifacts(&self, slot: String) -> remote::gateway::BoxFut<Result<Vec<remote::protocol::RemoteArtifact>, String>> {
        let app = self.app.clone();
        Box::pin(async move {
            let folder = app.state::<AppState>().slots.get(&slot)?.folder()?;
            let items = tauri::async_runtime::spawn_blocking(move || artifacts::list(&folder)).await.map_err(|e| e.to_string())?;
            Ok(items.into_iter().map(|a| remote::protocol::RemoteArtifact { name: a.name, kind: a.kind.name().to_string(), modified: a.modified, size: a.size }).collect())
        })
    }

    fn artifact_read(&self, slot: String, name: String) -> remote::gateway::BoxFut<Result<String, String>> {
        let app = self.app.clone();
        Box::pin(async move {
            let folder = app.state::<AppState>().slots.get(&slot)?.folder()?;
            tauri::async_runtime::spawn_blocking(move || artifacts::read_for_phone(&folder, &name)).await.map_err(|e| e.to_string())?
        })
    }

    fn artifact_folder(&self, slot: String) -> remote::gateway::BoxFut<Result<std::path::PathBuf, String>> {
        let app = self.app.clone();
        Box::pin(async move { app.state::<AppState>().slots.get(&slot)?.folder() })
    }

    fn file_find(&self, slot: String, query: String) -> remote::gateway::BoxFut<Result<Vec<String>, String>> {
        let app = self.app.clone();
        Box::pin(async move {
            let folder = app.state::<AppState>().slots.get(&slot)?.folder()?;
            tauri::async_runtime::spawn_blocking(move || files::phone_find(std::path::Path::new(&folder), &query)).await.map_err(|e| e.to_string())
        })
    }

    fn file_read(&self, slot: String, path: String) -> remote::gateway::BoxFut<Result<String, String>> {
        let app = self.app.clone();
        Box::pin(async move {
            let folder = app.state::<AppState>().slots.get(&slot)?.folder()?;
            tauri::async_runtime::spawn_blocking(move || files::phone_read(std::path::Path::new(&folder), &path)).await.map_err(|e| e.to_string())?
        })
    }

    fn history(&self, slot: String, before: Option<usize>) -> remote::gateway::BoxFut<Result<history::Page, String>> {
        let app = self.app.clone();
        Box::pin(async move {
            let state = app.state::<AppState>();
            let chat = state.remote.hub.chat(&slot).ok_or("That chat isn't open.")?;
            let none = history::Page { events: vec![], hidden: 0 };
            let (Some(folder), Some(session_id)) = (chat.folder, chat.session_id) else { return Ok(none) };
            if !history::valid_id(&session_id) {
                return Ok(none);
            }
            if let Some(c) = state.conversations.get(&session_id) { return Ok(history::page(c.replay(), before, history::PAGE_TURNS)); }
            let (root, aliases) = (projects_root()?, aliases_for(&state, &folder));
            tauri::async_runtime::spawn_blocking(move || {
                let path = history::transcript_path_with_aliases(&root, std::path::Path::new(&folder), &aliases, &session_id)?;
                Ok(history::page(history::replay(&path).events, before, history::PAGE_TURNS))
            })
            .await
            .map_err(|e| e.to_string())?
        })
    }

    fn todos(&self, project: &str) -> Result<remote::protocol::RemoteUserTodos, String> {
        let store = &self.app.state::<AppState>().todos;
        let key = todos::list_key(std::path::Path::new(project));
        Ok(phone_todos(&key, store.list(&key)))
    }

    fn todo_edit(&self, project: &str, edit: remote::protocol::RemoteTodoEdit) -> Result<remote::protocol::RemoteUserTodos, String> {
        use remote::protocol::RemoteTodoEdit as E;
        let store = &self.app.state::<AppState>().todos;
        let key = todos::list_key(std::path::Path::new(project));
        let edit = match edit {
            E::Add { title, due_date, due_time } => {
                let due = due_date.filter(|d| !d.is_empty()).map(|d| todos::parse_due(&match due_time.filter(|t| !t.is_empty()) { Some(t) => format!("{d} {t}"), None => d })).transpose()?;
                TodoEdit::Add { title, note: None, due }
            }
            E::Done { id, done } => TodoEdit::Done { id, done },
            E::Snooze { id, until } => TodoEdit::Snooze { id, until },
            E::Delete { id } => TodoEdit::Delete { id },
        };
        apply_todo_edit(store, &key, edit)?;
        Ok(phone_todos(&key, store.list(&key)))
    }

    fn todo_projects(&self) -> Vec<String> {
        self.app.state::<AppState>().todos.keys()
    }

    fn storage(&self) -> Result<remote::protocol::RemoteStorage, String> {
        Ok(self.app.state::<AppState>().storage.phone_view().into())
    }

    fn storage_scan(&self) -> remote::gateway::BoxFut<Result<bool, String>> {
        let app = self.app.clone();
        Box::pin(async move {
            let state = app.state::<AppState>();
            let path_env = login_path(&state).await;
            Ok(state.storage.start_scan(path_env))
        })
    }

    fn storage_clear(&self, ids: Vec<String>) -> remote::gateway::BoxFut<Result<(usize, u64), String>> {
        let app = self.app.clone();
        Box::pin(async move {
            let state = app.state::<AppState>();
            let path_env = login_path(&state).await;
            state.storage.phone_clear(&ids, path_env)
        })
    }

    fn mac_name(&self) -> String {
        self.mac_name.clone()
    }

    fn app_version(&self) -> String {
        self.app.package_info().version.to_string()
    }

    fn hosts(&self) -> Vec<String> {
        remote::local_addresses()
    }
}

/// Stops chat `s`'s claude for good (a sleep, a lead's stop, a close): its session is taken out and shut down. A write to a claude
/// that isn't reading can hold the session's lock, so after `wait` claude is signalled directly rather than waited for.
async fn stop_session(s: &Slot, wait: std::time::Duration) {
    // Taken out before stopping: the lock would otherwise be held while claude stops.
    let (session, killed) = match tokio::time::timeout(wait, s.session.lock()).await {
        Ok(mut guard) => (guard.take(), false),
        Err(_) => {
            let pid = s.claude_pid.swap(0, std::sync::atomic::Ordering::SeqCst);
            // Only if that pid is still a process this app started: one that has exited may have had its number
            // given to something else, and a group signal would reach that.
            if pid > 1 && process::is_child_of(pid, std::process::id()) {
                // The end that follows is this, not a crash: said so before the signal, so it can't be heard first.
                s.killed_on_purpose.store(true, std::sync::atomic::Ordering::SeqCst);
                // Its own session and group (the pid is the group id), as Session::stop signals it.
                unsafe { libc::kill(-(pid as libc::pid_t), libc::SIGKILL) };
            }
            // The write that held the lock dies with the process: the session is taken now, so what follows is the
            // normal stop (it is remembered for the chat's resume, and a later message starts a fresh claude).
            match tokio::time::timeout(wait, s.session.lock()).await {
                Ok(mut guard) => (guard.take(), true),
                // Still held: nothing took the session, so its end is told after all, as a crash is.
                Err(_) => {
                    s.killed_on_purpose.store(false, std::sync::atomic::Ordering::SeqCst);
                    return;
                }
            }
        }
    };
    finish_stop(s, session, killed).await;
}

/// The rest of `stop_session` once the session is out of its slot. `killed`: its claude was signalled because the lock was held.
async fn finish_stop(s: &Slot, session: Option<Session>, killed: bool) {
    s.claude_pid.store(0, std::sync::atomic::Ordering::SeqCst);
    let Some(session) = session else { return };
    // Remembered, so restarting the chat carries on the same conversation rather than starting another.
    if let (Some(id), Some(cfg)) = (session.session_id(), s.config.lock().unwrap().as_mut()) {
        cfg.resume = Some(id);
    }
    session.stop().await;
    // The stop says nothing of its claude's end, so the end of one that was killed may never come to take the mark (it is
    // dropped by the stop's own flag): not left behind to hide the next claude's crash.
    if killed {
        s.killed_on_purpose.store(false, std::sync::atomic::Ordering::SeqCst);
    }
}

/// Stops what chat `slot`'s claude is doing (Stop in the window, or a phone's): the prompts it was waiting on can't be
/// answered any more, and every client is told so. The stop itself is told first, so what the interrupt leaves behind (the
/// step it was in the middle of, and the turn's end) reads as stopped rather than as the work failing.
/// `by_user`: the user pressed Stop (in the window or on a phone), not Lantern (a plan pause, a switch made "now"): if it
/// is a thread, its coordinator hears that the user stopped it. `switching`: stopped for a change of the chat's settings, and it
/// carries on once that is made: its coordinator isn't told of a turn that isn't over.
async fn stop_turn(app: &AppHandle, slot: &str, by_user: bool, switching: bool) {
    let state = app.state::<AppState>();
    let Ok(s) = state.slots.get(slot) else { return };
    if by_user {
        state.orchestra.note_user_stop(slot);
    } else if switching {
        state.orchestra.note_switch_stop(slot);
    }
    publish_state(&state, slot, ui_event::UiEvent::TurnStopping);
    // A message on its way holds the session: it interrupts as soon as it's in (see slots::Sending), unless it was sent
    // just before this Stop could say so, and then it's done here.
    let sending = s.sending.stop();
    if let Some(x) = s.session.lock().await.as_mut() {
        if !sending || s.sending.take() {
            x.interrupt().await;
        }
    }
    for request_id in s.bridge.cancel_all() {
        publish_state(&state, slot, ui_event::UiEvent::PermissionWithdrawn { request_id });
    }
}

/// Remote control, as "Reach this Mac from anywhere" sees it (see remote/anywhere.rs).
struct PublicDoor {
    app: AppHandle,
}

impl remote::anywhere::Door for PublicDoor {
    fn ready(&self) -> bool {
        self.app.state::<AppState>().remote.gateway().is_some()
    }
    fn serve(&self, listener: tokio::net::TcpListener) -> Option<tokio::task::JoinHandle<()>> {
        self.app.state::<AppState>().remote.gateway().map(|g| g.serve_public(listener))
    }
    fn tell_again(&self) {
        if let Some(g) = self.app.state::<AppState>().remote.gateway() {
            g.disconnect_direct();
        }
    }
}

/// Turns Remote control's listener on: the gateway, the Wi-Fi transport and Bonjour. Nothing if it is already on.
async fn start_remote(app: &AppHandle) -> Result<(), String> {
    let state = app.state::<AppState>();
    let _one_at_a_time = state.remote.lifecycle.lock().await;
    if state.remote.is_running() {
        return Ok(());
    }
    let handle = app.clone();
    let (mac, name) = tauri::async_runtime::spawn_blocking(move || (handle.state::<AppState>().remote.mac_key(), mac_name())).await.map_err(|e| e.to_string())?;
    let mac = mac?;
    let host = Arc::new(RemoteHost { app: app.clone(), mac_name: name.clone() });
    let r = &state.remote;
    let gateway = remote::gateway::Gateway::new(r.bus.clone(), r.hub.clone(), r.store.clone(), host, mac.clone(), r.epoch);
    let notify = app.clone();
    gateway.on_change(Arc::new(move || {
        // A phone came or went: also the moment to start the keep-awake hold again if its `caffeinate` was killed.
        notify.state::<AppState>().remote.sync_awake();
        let _ = notify.emit("remote-changed", ());
    }));
    let door = gateway.clone();
    let (listener, port) = remote::transport::serve_lan(remote::port(), move |link| door.accept(link)).await?;
    let id: String = base64::Engine::encode(&base64::engine::general_purpose::URL_SAFE_NO_PAD, &mac.public).chars().take(10).collect();
    let bonjour = remote::transport::Bonjour::advertise(port, &name, &id).ok();
    // Pushes to phones that aren't looking at a chat when it needs them or finishes (see remote/notifier.rs).
    let watching = gateway.clone();
    let apns = Arc::new(remote::live_activity::ApnsHttp::new(r.live.clone())?);
    let notifier = remote::notifier::Notifier::new(r.store.clone(), r.hub.clone(), Arc::new(remote::notifier::ExpoPush::new()?), apns.clone(), Arc::new(move |slot| watching.watched(slot)));
    let opened = notifier.clone();
    let pusher = notifier.clone();
    gateway.on_open(Arc::new(move |slot| opened.opened(slot)));
    // The lock-screen cards of phones that registered one, kept right with pushes straight to Apple (see remote/live_activity.rs).
    let cards = remote::live_activity::LiveActivities::new(r.store.clone(), r.hub.clone(), apns.clone());
    // The Ship cards phones started on their lock screens: pushed to as a release moves (see remote/ship_live.rs). The release
    // service wakes it whenever a run moves; a listener named "phone" is replaced, not added to, when Remote control restarts.
    let ship_book = r.store.ship_live.clone();
    let wake = ship_book.clone();
    state.ship.set_listener("phone", move || wake.changed.notify_one());
    let run_app = app.clone();
    let ship_cards = remote::ship_live::ShipLive::new(
        ship_book,
        apns,
        Arc::new(move |folder| run_app.state::<AppState>().ship.run_card(&permission::rules::folder_key(&ship::lock::project_root(std::path::Path::new(folder))))),
    );
    let (notifier_bus, cards_bus) = (r.bus.clone(), r.bus.clone());
    // One task for all of them, so stopping Remote control stops them all.
    let task = tokio::spawn(async move {
        tokio::join!(notifier.run(notifier_bus), cards.run(cards_bus), ship_cards.run());
    });
    state.remote.set_running(remote::Running { gateway, listener, bonjour, notifier: Some(task), pusher: Some(pusher) });
    Ok(())
}

/// The app, as the orchestra needs it (see orchestra::Host).
struct AppHost {
    app: AppHandle,
}

impl orchestra::Host for AppHost {
    fn emit(&self, slot: &str, event: ui_event::UiEvent) {
        // A note for the main agent waits with its conversation until it is sent (see auto_turns.rs): a reload or a restart
        // finds it there.
        if let ui_event::UiEvent::AgentWake { text } = &event {
            self.app.state::<AppState>().conversations.auto(slot, |a| a.wait(text));
        }
        publish(&self.app, slot, event);
    }

    fn main_folder(&self, main: &str) -> Result<std::path::PathBuf, String> {
        self.app.state::<AppState>().slots.get(main)?.folder()
    }

    fn main_provider(&self, main: &str) -> ProviderId {
        let state = self.app.state::<AppState>();
        let cfg = state.slots.get(main).ok().and_then(|s| s.config.lock().unwrap().as_ref().map(|c| c.provider));
        cfg.unwrap_or_default()
    }

    fn available_providers(&self, main: &str) -> orchestra::Fut<'_, Vec<ProviderId>> {
        let own = self.main_provider(main);
        Box::pin(available_providers(own))
    }

    fn thread_endpoints(&self, main: &str) -> Vec<endpoints::ThreadEndpoint> {
        let state = self.app.state::<AppState>();
        let own = state.slots.get(main).ok().and_then(|s| s.config.lock().unwrap().as_ref().and_then(|c| c.endpoint.as_ref().map(|e| e.id.clone())));
        state.endpoints.thread_endpoints(own.as_deref())
    }

    fn endpoints_called(&self, asked: &str) -> Vec<String> {
        self.app.state::<AppState>().endpoints.called(asked)
    }

    fn private_words(&self, main: &str) -> Vec<endpoints::Private> {
        let state = self.app.state::<AppState>();
        let threads = state.orchestra.workers_of(main).into_iter().map(|slot| {
            let cfg = state.slots.get(&slot).ok().and_then(|s| s.config.lock().unwrap().clone());
            (cfg.and_then(|c| c.endpoint), ran_on_by(&state.conversations, &state.orchestra, &slot))
        });
        threads_words(&state.endpoints, threads)
    }

    fn unread_keys(&self, slot: &str) -> Option<orchestra::Withheld> {
        let state = self.app.state::<AppState>();
        let ids = ran_on_by(&state.conversations, &state.orchestra, slot);
        let withheld = withheld_of(&state.endpoints, &ids);
        // Nobody has looked them up yet (a path that ought to have, didn't): it is done now, off this call, which can't wait for it.
        if withheld.as_ref().is_some_and(|w| !w.refused) {
            let app = self.app.clone();
            tauri::async_runtime::spawn(async move {
                let state = app.state::<AppState>();
                look_up_seen(&state.endpoints, &state.provider_keys, &ids, false).await;
            });
        }
        withheld
    }

    fn look_up_keys<'a>(&'a self, slot: &'a str, again: bool) -> orchestra::Fut<'a, ()> {
        Box::pin(async move {
            let state = self.app.state::<AppState>();
            look_up_seen(&state.endpoints, &state.provider_keys, &ran_on_by(&state.conversations, &state.orchestra, slot), again).await;
        })
    }

    fn approvals(&self, main: &str) -> orchestra::Approvals {
        let state = self.app.state::<AppState>();
        let Ok(slot) = state.slots.get(main) else { return orchestra::Approvals::Off };
        let cfg = slot.config.lock().unwrap();
        approvals_of(cfg.as_ref())
    }

    fn allow_request<'a>(&'a self, slot: &'a str, request_id: &'a str) -> orchestra::Fut<'a, Result<(), String>> {
        Box::pin(async move {
            let state = self.app.state::<AppState>();
            let provider = state.slots.get(slot).ok().and_then(|s| s.config.lock().unwrap().as_ref().map(|c| c.provider));
            if !coordinator_may_allow_on(provider) {
                return Err("Only a request of a thread on Claude Code can be allowed by its coordinator; this one is the user's.".into());
            }
            answer_prompt(&state, slot, request_id, true, None, None, orchestra::ANSWERED_BY).await
        })
    }

    fn worker_mode(&self, main: &str, provider: ProviderId, endpoint: Option<&endpoints::ThreadEndpoint>) -> Mode {
        let ceiling = main_ceiling(&self.app.state::<AppState>(), main);
        let caps = endpoint.map_or_else(|| capabilities_of(provider), |e| endpoint_capabilities(e.auto_mode, false));
        args::capped_mode(ceiling, false, ceiling, &caps).0
    }

    fn agent_limit(&self) -> usize {
        self.app.state::<AppState>().agent_limit.load(std::sync::atomic::Ordering::SeqCst)
    }

    fn project_setup(&self, folder: &std::path::Path) -> setup::ProjectSetup {
        self.app.state::<AppState>().setups.get(folder)
    }

    fn worktree_root(&self) -> std::path::PathBuf {
        self.app.path().app_local_data_dir().unwrap_or_else(|_| std::env::temp_dir()).join("worktrees")
    }

    fn path_env(&self) -> orchestra::Fut<'_, Option<String>> {
        Box::pin(async move { login_path(&self.app.state::<AppState>()).await })
    }

    fn spawn_worker(&self, req: orchestra::SpawnRequest) -> orchestra::Fut<'_, Result<(), String>> {
        Box::pin(async move {
            let state = self.app.state::<AppState>();
            let parent_slot = req.parent.clone();
            let parent = state.slots.get(&req.parent)?;
            // The worker runs on its main agent's provider unless another was asked for: it is cloned with the rest of the config.
            let mut cfg = parent.config.lock().unwrap().clone().ok_or("The Lead has no folder open.")?;
            // Asked again here: its worktree's setup can have taken minutes since start_thread looked.
            let endpoint = spawn_target(&state.endpoints, &cfg, req.provider, req.endpoint.as_deref())?;
            if let Some(id) = &endpoint {
                endpoint_thread(&state.endpoints, &state.provider_keys, &home(), &mut cfg, id, req.model.clone(), &req.folder).await.map_err(|e| endpoints::hide(e, &endpoint_words(&state, id)))?;
            } else if req.provider != cfg.provider {
                let id = req.provider;
                let binary = tauri::async_runtime::spawn_blocking(move || id.provider().locate(None)).await.map_err(|e| e.to_string())??;
                on_other_provider(&mut cfg, id, binary);
            }
            let s = slot_for(&self.app, &state, &req.slot)?;
            // On Auto a prompt only reaches the user when Claude Code's own classifier can't decide, which is what makes a
            // team of workers workable: but only when the main agent is on Auto too. Otherwise an Ask-mode main agent
            // (the user approves each of its actions) could start workers that don't ask.
            cfg.folder = req.folder;
            cfg.mode = req.mode;
            cfg.auto_approve = false;
            cfg.resume = None;
            if req.model.is_some() {
                cfg.model = req.model;
            }
            // The thread's folder is a worktree, but it belongs to its coordinator's project: it gets the notes that one started with.
            let notes = notes_for_thread(&cfg);
            cfg.helper = helper_config(&s, cfg.provider, Role::Worker { name: req.name, read_only: req.read_only }, notes)?;
            cfg.path_env = login_path(&state).await;
            if endpoint.is_some() && cap_mode(&mut cfg, Some(main_ceiling(&state, &parent_slot))) {
                // Auto was switched off for the endpoint, or for the coordinator, since the thread was asked for.
                told_ask(&self.app, &req.slot);
            }
            let words = threads_words(&state.endpoints, [(cfg.endpoint.clone(), vec![])]);
            launch(&self.app, &req.slot, &s, cfg, Start::New).await.map_err(|e| endpoints::hide(e, &words))?;
            // The main agent's mode may have been lowered while this one started (the mode it was given was read before):
            // checked again now that it runs, so a restart that missed it can't leave it freer than its main agent.
            lower_worker(&self.app, &state, &req.slot, main_ceiling(&state, &parent_slot)).await;
            let record = record_for(s.config.lock().unwrap().as_ref().map(|c| c.provider), None);
            send_text(&self.app, &req.slot, &s, &req.brief, Vec::new(), record.as_deref()).await.map(|_| ())?;
            // Kept with its conversation, as its coordinator's later messages are: moved to another provider, the thread is handed it.
            state.conversations.observe(&req.slot, &mut ui_event::UiEvent::AgentMessage { from: "main agent".into(), text: req.brief.clone(), record });
            Ok(())
        })
    }

    fn send_to<'a>(&'a self, slot: &'a str, text: String) -> orchestra::Fut<'a, Result<Option<String>, String>> {
        Box::pin(async move {
            let s = self.app.state::<AppState>().slots.get(slot)?;
            let record = record_for(s.config.lock().unwrap().as_ref().map(|c| c.provider), None);
            send_text(&self.app, slot, &s, &text, Vec::new(), record.as_deref()).await?;
            Ok(record)
        })
    }

    fn stop<'a>(&'a self, slot: &'a str) -> orchestra::Fut<'a, ()> {
        Box::pin(async move {
            let Ok(s) = self.app.state::<AppState>().slots.get(slot) else { return };
            s.bridge.cancel_all();
            s.shells.stop_all();
            stop_session(&s, std::time::Duration::from_secs(2)).await;
        })
    }

    fn wake_chat<'a>(&'a self, slot: &'a str) -> orchestra::Fut<'a, Result<(), String>> {
        Box::pin(async move { awake_for_web(&self.app, &self.app.state::<AppState>(), slot).await })
    }

    fn restart<'a>(&'a self, slot: &'a str) -> orchestra::Fut<'a, Result<(), String>> {
        Box::pin(async move {
            let state = self.app.state::<AppState>();
            let s = state.slots.get(slot)?;
            let mut cfg = s.config.lock().unwrap().clone().ok_or("No folder is open")?;
            // What `stop` left, or (a claude that had to be killed leaves nothing) what the agent said it was: the conversation to
            // carry on. A chat with none has nothing to wake to.
            // One moved to another provider and not written to since has only what it said before, which it was handed: the session it
            // was on is that provider's.
            let afresh = state.conversations.started_afresh(slot);
            cfg.resume = cfg.resume.or_else(|| state.orchestra.session_of(slot).filter(|_| !afresh));
            if cfg.resume.is_none() && !afresh {
                return Err("It has no conversation to carry on.".into());
            }
            // Its endpoint as it is saved now: one that was removed, or switched off for other chats, doesn't start again, here or
            // on Claude.
            if let Some(id) = cfg.endpoint.as_ref().map(|e| e.id.clone()) {
                if let Some(main) = state.orchestra.parent_of(slot) {
                    may_wake_there(&state, &main, &cfg.helper.role, &id, state.conversations.picked(slot, &id))?;
                }
                on_saved_endpoint(&state, &mut cfg).await.map_err(|e| endpoints::hide(e, &endpoint_words(&state, &id)))?;
            }
            cfg.path_env = login_path(&state).await;
            // No freer than its main agent is now.
            let lowered = cap_mode(&mut cfg, worker_ceiling(&state, slot));
            launch(&self.app, slot, &s, cfg, Start::Again).await?;
            if lowered {
                told_ask(&self.app, slot);
            }
            Ok(())
        })
    }

    fn account(&self, slot: &str) -> Option<std::path::PathBuf> {
        let s = self.app.state::<AppState>().slots.get(slot).ok()?;
        let cfg = s.config.lock().unwrap();
        cfg.as_ref().and_then(|c| c.config_dir.clone())
    }

    fn endpoint_of(&self, slot: &str) -> Option<String> {
        let s = self.app.state::<AppState>().slots.get(slot).ok()?;
        let cfg = s.config.lock().unwrap();
        cfg.as_ref().and_then(|c| c.endpoint.as_ref().map(|e| e.id.clone()))
    }

    fn at_rest(&self, slot: &str) -> bool {
        let state = self.app.state::<AppState>();
        let Ok(s) = state.slots.get(slot) else { return true };
        resting(&state.remote.hub, slot, &s)
    }

    fn control<'a>(&'a self, slot: &'a str) -> orchestra::Fut<'a, Option<tokio::sync::OwnedMutexGuard<()>>> {
        Box::pin(async move {
            let control = self.app.state::<AppState>().slots.get(slot).ok()?.control.clone();
            Some(control.lock_owned().await)
        })
    }

    fn follow_account<'a>(&'a self, slot: &'a str) -> orchestra::Fut<'a, Result<orchestra::Followed, String>> {
        use orchestra::Followed;
        Box::pin(async move {
            let state = self.app.state::<AppState>();
            // No chat here: it is asleep in the window, and starts on its coordinator's account when it wakes.
            let Ok(s) = state.slots.get(slot) else { return Ok(Followed::Following) };
            let path_env = login_path(&state).await;
            // Held from here until the new claude is up: what it is now (its Permissions may have just been lowered), whether it is
            // at rest and whether it still runs are all read under the lock that starts it, so none of them can change in between.
            let session = s.session.lock().await;
            let Some(now) = s.config.lock().unwrap().clone() else { return Ok(Followed::Following) };
            let running = session.as_ref().filter(|claude| claude.is_running()).map(|claude| claude.session_id());
            let account = thread_account(now.provider, lead_account(&state, slot));
            match follow_step(now, running, account, worker_ceiling(&state, slot), resting(&state.remote.hub, slot, &s)) {
                FollowStep::Nothing => Ok(Followed::Following),
                FollowStep::Keep(account) => {
                    if let Some(c) = s.config.lock().unwrap().as_mut() {
                        c.config_dir = account;
                    }
                    Ok(Followed::Following)
                }
                FollowStep::Wait => Ok(Followed::Busy),
                FollowStep::Start { mut cfg, lowered } => {
                    cfg.helper = helper_again(&s, &cfg, cfg.helper.role.clone())?;
                    cfg.path_env = path_env;
                    let note = lowered.then(|| args::settings_note(cfg.mode, cfg.auto_approve, &cfg.launch_helper()));
                    launch_held(&self.app, slot, &s, session, *cfg, Start::Again).await?;
                    if let Some(note) = note {
                        *s.settings_note.lock().unwrap() = Some(note);
                        told_ask(&self.app, slot);
                    }
                    Ok(Followed::Moved)
                }
            }
        })
    }

    fn transcript(&self, folder: &std::path::Path, session_id: &str) -> Result<Vec<ui_event::UiEvent>, String> {
        let path = history::transcript_path(&projects_root()?, folder, session_id)?;
        Ok(history::replay(&path).events)
    }

    fn live_transcript<'a>(&'a self, worker: &'a str) -> Option<orchestra::Fut<'a, Result<Vec<ui_event::UiEvent>, String>>> {
        let s = self.app.state::<AppState>().slots.get(worker).ok()?;
        let provider = s.config.lock().unwrap().as_ref().map(|c| c.provider)?;
        if !provider.reads_transcript_from_agent() {
            return None;
        }
        Some(Box::pin(async move {
            let mut session = s.session.lock().await;
            match session.as_mut() {
                Some(x) if x.is_running() => x.transcript().await,
                _ => Err(format!("This {} worker isn't running, and its conversation is read from the running agent: start it again (message_thread or the user) to read it.", provider.display_name())),
            }
        }))
    }
}

/// Makes `slot` the main agent of an orchestra (when its role says so): its bridge serves the orchestra tools.
fn enroll(state: &AppState, id: &str, slot: &Slot, role: &Role) {
    if *role == Role::Main {
        state.orchestra.register_main(id);
        // Only this chat's own helper reaches the handler (see slot_for): a process this chat's claude started itself that
        // runs Lantern's executable. That keeps out workers, their commands, other chats and anything else of the user's.
        // It doesn't keep out the main agent itself: a command it runs that starts Lantern's executable directly (a shell
        // runs a single command in its own place) is the same kind of process as the helper, and is let in. That gives
        // the main agent nothing it can't already do with its own orchestra tools.
        slot.bridge.set_orchestra(state.orchestra.handler(id.to_string()));
    } else {
        state.orchestra.forget(id);
    }
}

/// The chat's slot, created on first use.
fn slot_for(app: &AppHandle, state: &AppState, slot: &str) -> Result<Arc<Slot>, String> {
    let slot_id = slot;
    // Every request to the chat's bridge must come from its own claude's helper: a direct child of that claude running
    // Lantern's own executable (see bridge::helper_of).
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let slot = state.slots.get_or_create(slot, &std::env::temp_dir(), emitter(app), state.folder_rules.clone(), move |claude| permission::bridge::helper_of(claude, exe))?;
    // Every chat's helper offers the network_* tools; they're answered here, for the chat's folder.
    let monitor = state.network.clone();
    // So are the storage_* tools (see storage/mod.rs): they share the bridge call, and are told apart by name.
    let storage = state.storage.clone();
    let login = state.login_path.clone();
    // And the dashboard_* tools (see dashboard_tools.rs): a run is asked of the user by the helper before it gets here.
    let dashboards = state.dashboards.clone();
    // And the todo_* tools (see todos.rs), for the chat's project, naming this chat on what it adds or ticks.
    let todo_store = state.todos.clone();
    let (chat_id, hub) = (slot_id.to_string(), state.remote.hub.clone());
    // And enter_worktree (see workdir.rs): it sets what the chat's slot reads Git and Branch from, so the bridge shares the
    // slot's two cells (not the slot itself, which owns the bridge).
    let (pin, view_main) = (slot.pin.clone(), slot.view_main.clone());
    // And web_ask / web_note (see webclaude/), for this chat.
    let web = state.web.clone();
    slot.bridge.set_network(Arc::new(move |folder, tool, input| {
        let web = web.clone();
        let monitor = monitor.clone();
        let storage = storage.clone();
        let login = login.clone();
        let dashboards = dashboards.clone();
        let (todo_store, chat_id, hub) = (todo_store.clone(), chat_id.clone(), hub.clone());
        let (pin, view_main) = (pin.clone(), view_main.clone());
        Box::pin(async move {
            if tool == workdir::TOOL {
                let result = tauri::async_runtime::spawn_blocking(move || workdir::call(folder.as_deref(), &pin, &view_main, &input)).await.unwrap_or_else(|e| Err(e.to_string()));
                let (allow, text) = match result {
                    Ok(text) => (true, text),
                    Err(text) => (false, text),
                };
                return permission::protocol::BridgeResponse { allow, message: Some(text), updated_input: None, failed: false };
            }
            if webclaude::CHAT_TOOLS.contains(&tool.as_str()) {
                let (allow, text) = match web.chat_call(&chat_id, hub.chat(&chat_id).and_then(|c| c.title), &tool, &input) {
                    Ok(text) => (true, text),
                    Err(text) => (false, text),
                };
                return permission::protocol::BridgeResponse { allow, message: Some(text), updated_input: None, failed: false };
            }
            if todos::TOOLS.contains(&tool.as_str()) {
                let chat = (chat_id.clone(), hub.chat(&chat_id).and_then(|c| c.title));
                let result = tauri::async_runtime::spawn_blocking(move || todos::call(&todo_store, folder.as_deref(), chat, &tool, &input)).await.unwrap_or_else(|e| Err(e.to_string()));
                let (allow, text) = match result {
                    Ok(text) => (true, text),
                    Err(text) => (false, text),
                };
                return permission::protocol::BridgeResponse { allow, message: Some(text), updated_input: None, failed: false };
            }
            if dashboard_tools::OPS.contains(&tool.as_str()) {
                let path_env = tauri::async_runtime::spawn_blocking(move || login.get_or_init(cli_locator::login_shell_path).clone()).await.unwrap_or_default();
                let (allow, text) = match dashboard_tools::call(&dashboards, folder, &tool, &input, path_env).await {
                    Ok(text) => (true, text),
                    Err(text) => (false, text),
                };
                return permission::protocol::BridgeResponse { allow, message: Some(text), updated_input: None, failed: false };
            }
            let result = tauri::async_runtime::spawn_blocking(move || {
                if storage::TOOLS.contains(&tool.as_str()) {
                    storage.call(&tool, &input, login.get_or_init(cli_locator::login_shell_path).clone())
                } else {
                    monitor.call(folder.as_deref(), &tool, &input)
                }
            })
            .await
            .unwrap_or_else(|e| Err(e.to_string()));
            let (allow, text) = match result {
                Ok(text) => (true, text),
                Err(text) => (false, text),
            };
            permission::protocol::BridgeResponse { allow, message: Some(text), updated_input: None, failed: false }
        })
    }));
    Ok(slot)
}

/// The folder's artifacts (`.lantern/artifacts/`), newest first, and the key its HTML and SVG ones are served under.
#[tauri::command]
async fn artifacts_list(state: State<'_, AppState>, folder: String) -> Result<artifacts::Listing, String> {
    let root = std::path::PathBuf::from(&folder);
    let key = state.artifacts.key_for(&root)?;
    let items = tauri::async_runtime::spawn_blocking(move || artifact_titles::titled(artifacts::list(&root))).await.map_err(|e| e.to_string())?;
    Ok(artifacts::Listing { key, scripts: state.artifacts.scripts_allowed(), items })
}

/// A Markdown or Mermaid artifact's text, for the app to draw.
#[tauri::command]
async fn artifacts_read(folder: String, name: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || artifacts::read(std::path::Path::new(&folder), &name)).await.map_err(|e| e.to_string())?
}

/// The app's theme as CSS variables, for the `lantern.css` artifacts link (the window sends it when the theme changes).
#[tauri::command]
fn artifacts_theme(state: State<'_, AppState>, vars: std::collections::HashMap<String, String>) {
    state.artifacts.set_theme(vars);
}

/// Hands out the to-do reminders that are due, every 20 seconds: the window posts each on the Mac, and phones get a push.
async fn remind_todos(app: AppHandle) {
    loop {
        tokio::time::sleep(std::time::Duration::from_secs(20)).await;
        let state = app.state::<AppState>();
        let due = state.todos.due_reminders(todos::now_ms());
        if due.is_empty() {
            continue;
        }
        let _ = app.emit("todos-remind", &due);
        if let Some(notifier) = state.remote.notifier() {
            notifier.remind(&due).await;
        }
    }
}

/// A project's to-do list, for the window: its key (the repository's main folder) and its items in order.
#[tauri::command]
async fn todos_list(state: State<'_, AppState>, folder: String) -> Result<todos::Listing, String> {
    let store = state.todos.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let key = todos::list_key(std::path::Path::new(&folder));
        todos::Listing { items: store.list(&key), key }
    })
    .await
    .map_err(|e| e.to_string())
}

/// How many to-dos are open, and overdue, in each of these folders' projects (the sidebar's count).
#[tauri::command]
async fn todos_counts(state: State<'_, AppState>, folders: Vec<String>) -> Result<std::collections::HashMap<String, todos::Count>, String> {
    let store = state.todos.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let now = todos::now_ms();
        folders.into_iter().map(|f| {
            let count = store.count(&todos::list_key(std::path::Path::new(&f)), now);
            (f, count)
        }).collect()
    })
    .await
    .map_err(|e| e.to_string())
}

/// What the window asks of a to-do list: the user's own edits.
#[derive(serde::Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
enum TodoEdit {
    Add { title: String, note: Option<String>, due: Option<todos::Due> },
    Update { id: String, patch: todos::Patch },
    Done { id: String, done: bool },
    Delete { id: String },
    ClearDone,
    Reorder { ids: Vec<String> },
    Snooze { id: String, until: u64 },
    Link { id: String, chat: String, title: Option<String> },
}

/// One edit of a project's list by the user; answers with the list after it.
#[tauri::command]
async fn todos_edit(state: State<'_, AppState>, folder: String, edit: TodoEdit) -> Result<todos::Listing, String> {
    let store = state.todos.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let key = todos::list_key(std::path::Path::new(&folder));
        apply_todo_edit(&store, &key, edit)?;
        Ok(todos::Listing { items: store.list(&key), key })
    })
    .await
    .map_err(|e| e.to_string())?
}

/// A project's list as a phone gets it.
fn phone_todos(key: &str, items: Vec<todos::Todo>) -> remote::protocol::RemoteUserTodos {
    let now = todos::now_ms();
    let name = std::path::Path::new(key).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| key.to_string());
    let items = items
        .into_iter()
        .map(|t| remote::protocol::RemoteUserTodo {
            overdue: t.overdue(now),
            by_claude: if t.done { t.done_by == Some(todos::Who::Claude) } else { t.created_by == todos::Who::Claude },
            due_date: t.due.as_ref().map(|d| d.date.clone()),
            due_time: t.due.as_ref().and_then(|d| d.time.clone()),
            id: t.id,
            title: t.title,
            note: t.note,
            done: t.done,
            snoozed_until: t.snoozed_until,
        })
        .collect();
    remote::protocol::RemoteUserTodos { project: key.to_string(), name, items }
}

fn apply_todo_edit(store: &todos::Store, key: &str, edit: TodoEdit) -> Result<(), String> {
    use todos::Who::User;
    match edit {
        TodoEdit::Add { title, note, due } => store.add(key, &title, note, due, User, None).map(drop),
        TodoEdit::Update { id, patch } => store.update(key, &id, patch).map(drop),
        TodoEdit::Done { id, done } => store.set_done(key, &id, done, User, None).map(drop),
        TodoEdit::Delete { id } => store.delete(key, &id),
        TodoEdit::ClearDone => store.clear_done(key).map(drop),
        TodoEdit::Reorder { ids } => store.reorder(key, &ids),
        TodoEdit::Snooze { id, until } => store.snooze(key, &id, until).map(drop),
        TodoEdit::Link { id, chat, title } => store.link_chat(key, &id, &chat, title).map(drop),
    }
}

/// The folder's dashboards (`.lantern/dashboards/*.json`), each as a checked spec or the issues found in it.
#[tauri::command]
async fn dashboards_list(folder: String) -> Result<Vec<dashboard::Dashboard>, String> {
    tauri::async_runtime::spawn_blocking(move || dashboard::load(std::path::Path::new(&folder))).await.map_err(|e| e.to_string())
}

/// Which of the folder's dashboards are trusted, what is running, and the history of runs.
#[tauri::command]
fn dashboards_state(state: State<'_, AppState>, folder: String) -> dashboard_run::State {
    state.dashboards.state(&permission::rules::folder_key(std::path::Path::new(&folder)))
}

/// Trusts a dashboard as the user saw it (the hash they were shown); refused if the file has changed since.
#[tauri::command]
async fn dashboard_trust(state: State<'_, AppState>, folder: String, file: String, hash: String) -> Result<(), String> {
    let runner = state.dashboards.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let root = std::path::Path::new(&folder);
        runner.trust(&permission::rules::folder_key(root), root, &file, &hash)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Each form's command in a dashboard, with `~` expanded and its program found on the PATH commands run with: what the user
/// reads before trusting it.
#[tauri::command]
async fn dashboard_commands(state: State<'_, AppState>, folder: String, file: String) -> Result<Vec<dashboard_run::CommandInfo>, String> {
    let path_env = login_path(&state).await;
    tauri::async_runtime::spawn_blocking(move || {
        let root = std::path::Path::new(&folder);
        let found = dashboard::load(root).into_iter().find(|d| d.file == file).ok_or("That dashboard is gone.")?;
        Ok(dashboard_run::commands(&found, root, path_env.as_deref()))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// The list a select's options command printed the last time it ran for this dashboard file, and for the values chosen so far of the
/// fields it depends on (null if never). Runs nothing: opening the tab must not run code, since a script the dashboard calls may
/// have changed since the user trusted the file.
#[tauri::command]
async fn dashboard_options(state: State<'_, AppState>, folder: String, file: String, form: String, field: String, values: dashboard_run::Values) -> Result<Option<dashboard_run::CachedList>, String> {
    let runner = state.dashboards.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let root = std::path::Path::new(&folder);
        runner.options_cached(&permission::rules::folder_key(root), root, &file, &form, &field, &values)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Runs a select's options command now and keeps its list, for a dashboard the user trusted. Only from a click: Trust, Reload, Retry.
#[tauri::command]
async fn dashboard_load_options(state: State<'_, AppState>, folder: String, file: String, form: String, field: String, values: dashboard_run::Values) -> Result<dashboard_run::CachedList, String> {
    let path_env = login_path(&state).await;
    let root = std::path::Path::new(&folder);
    state.dashboards.load_options(&permission::rules::folder_key(root), root, &file, &form, &field, &values, path_env).await
}

/// What pressing a form's button would run, with the values in: shown to the user before it does.
#[tauri::command]
async fn dashboard_preview(state: State<'_, AppState>, folder: String, file: String, form: String, values: dashboard_run::Values) -> Result<dashboard_run::Preview, String> {
    let runner = state.dashboards.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let root = std::path::Path::new(&folder);
        runner.preview_for(&permission::rules::folder_key(root), root, &file, &form, &values)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Runs a form of a trusted dashboard and returns the run. The user's own press of the button, after its confirm.
#[tauri::command]
async fn dashboard_run(state: State<'_, AppState>, folder: String, file: String, form: String, values: dashboard_run::Values) -> Result<dashboard_run::Run, String> {
    let runner = state.dashboards.clone();
    let path_env = login_path(&state).await;
    let root = std::path::Path::new(&folder);
    runner.run(&permission::rules::folder_key(root), root, &file, &form, values, path_env).await
}

/// One kept run with its output, for a history entry the user opened.
#[tauri::command]
fn dashboard_run_detail(state: State<'_, AppState>, folder: String, id: String) -> Option<dashboard_run::Run> {
    state.dashboards.run_detail(&permission::rules::folder_key(std::path::Path::new(&folder)), &id)
}

#[tauri::command]
fn dashboard_stop(state: State<'_, AppState>, folder: String, file: String, form: String) -> bool {
    state.dashboards.stop(&permission::rules::folder_key(std::path::Path::new(&folder)), &file, &form)
}

#[tauri::command]
fn dashboard_delete_run(state: State<'_, AppState>, folder: String, id: String) -> bool {
    state.dashboards.delete_run(&permission::rules::folder_key(std::path::Path::new(&folder)), &id)
}

#[tauri::command]
fn dashboard_clear_runs(state: State<'_, AppState>, folder: String, file: String, form: String) {
    state.dashboards.clear_runs(&permission::rules::folder_key(std::path::Path::new(&folder)), &file, &form);
}

// MARK: - Ship

fn ship_installed(app: &AppHandle) -> ship::service::Installed {
    ship::service::Installed { version: app.package_info().version.to_string(), dev: cfg!(debug_assertions) }
}

/// The Ship card of a project: its recipe, what is on main since the last release, the draft, the numbers, and what can be done now.
#[tauri::command]
async fn ship_card(app: AppHandle, state: State<'_, AppState>, folder: String) -> Result<ship::service::Card, String> {
    let ship = state.ship.clone();
    let installed = ship_installed(&app);
    tauri::async_runtime::spawn_blocking(move || {
        let root = ship::lock::project_root(std::path::Path::new(&folder));
        ship.card(&root, &permission::rules::folder_key(&root), installed)
    })
    .await
    .map_err(|e| e.to_string())
}

/// Trusts a project's recipe as the user read it (the hash they were shown); refused if the file has changed since.
#[tauri::command]
async fn ship_trust(state: State<'_, AppState>, folder: String, hash: String) -> Result<(), String> {
    let ship = state.ship.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let root = ship::lock::project_root(std::path::Path::new(&folder));
        ship.trust(&permission::rules::folder_key(&root), &root, &hash)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// The window's device in the one-time codes: there is one window.
const SHIP_WINDOW: &str = "window";

/// The one-time code a start from the window must carry: asked for when the person confirms, for the offer `token` of `folder`.
/// Like the phone's (see remote/ship_phone.rs), it is replay protection: it stops a start that was not just confirmed, or that is
/// sent twice. It is not proof that the person confirmed: whatever can call this command can ask for a code.
#[tauri::command]
fn ship_prepare(state: State<'_, AppState>, folder: String, token: String) -> Result<String, String> {
    if !remote::ship_phone::token_ok(&token) {
        return Err("That isn't an offer the card showed.".into());
    }
    state.ship_nonces.issue(SHIP_WINDOW, &folder, &token, now_ms().unwrap_or(0))
}

/// Starts one of the four actions (ship, publish, install, roll back). The window sends the token of the proposal the user
/// confirmed and the code it was given when they confirmed; the commands come from the trusted recipe, never from here.
#[tauri::command]
async fn ship_start(app: AppHandle, folder: String, action: String, which: Option<String>, token: String, nonce: String) -> Result<(), String> {
    // Used up here, before anything runs: a second start with the same code, or one with no confirm before it, is refused.
    if !app.state::<AppState>().ship_nonces.take(SHIP_WINDOW, &folder, &token, &nonce, now_ms().unwrap_or(0)) {
        return Err("Confirm again: this start wasn't confirmed just now.".into());
    }
    ship_start_for(&app, folder, action, which, token).await
}

/// What the window's command and a phone's request both do (the gateway has already limited a phone to a ship or a publish).
async fn ship_start_for(app: &AppHandle, folder: String, action: String, which: Option<String>, token: String) -> Result<(), String> {
    let action = ship::service::Action::parse(&action, which.as_deref()).ok_or("That isn't something Ship can do.")?;
    let state = app.state::<AppState>();
    let ship = state.ship.clone();
    let installed = ship_installed(app);
    // Without the login shell's PATH the steps would run with an empty one (and an empty PATH means the current directory): a run
    // that can't find its tools is refused, not started.
    let path_env = login_path(&state).await.filter(|p| !p.trim().is_empty()).ok_or("Lantern couldn't read your shell's PATH, so it can't run a release. Try again in a moment.")?;
    // `start` refuses a PATH with an empty or relative folder in it too (see `ship::service::path_is_safe`), whoever asks.
    tauri::async_runtime::spawn_blocking(move || {
        let root = ship::lock::project_root(std::path::Path::new(&folder));
        ship.start(&root, &permission::rules::folder_key(&root), action, &token, &installed, path_env)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Stops the running release (the step in progress, with everything it started).
#[tauri::command]
fn ship_stop(state: State<'_, AppState>, folder: String) -> bool {
    state.ship.stop(&permission::rules::folder_key(&ship::lock::project_root(std::path::Path::new(&folder))))
}

/// Dismisses a finished run's card.
#[tauri::command]
fn ship_dismiss(state: State<'_, AppState>, folder: String) {
    state.ship.dismiss(&permission::rules::folder_key(&ship::lock::project_root(std::path::Path::new(&folder))));
}

/// The run now going (or the last one that finished), for the card to follow without re-reading git and GitHub.
#[tauri::command]
fn ship_run(state: State<'_, AppState>, folder: String) -> Option<ship::service::RunCard> {
    state.ship.run_card(&permission::rules::folder_key(&ship::lock::project_root(std::path::Path::new(&folder))))
}

/// The Network tab's rows for a folder, with its watches and whether the capture is on.
#[tauri::command]
async fn network_state(state: State<'_, AppState>, folder: String) -> Result<network::View, String> {
    let monitor = state.network.clone();
    tauri::async_runtime::spawn_blocking(move || monitor.view(&permission::rules::folder_key(std::path::Path::new(&folder)))).await.map_err(|e| e.to_string())
}

/// One request's headers and bodies, for the Network tab: the copy Lantern kept for the folder, else the capture's.
#[tauri::command]
async fn network_response(state: State<'_, AppState>, folder: String, id: String) -> Result<network::Detail, String> {
    let monitor = state.network.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let key = permission::rules::folder_key(std::path::Path::new(&folder));
        monitor.detail(Some(&key), &id).map(|d| (*d).clone()).map_err(|f| f.explain())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Puts back a watch the user just removed from the Network tab (its Undo).
#[tauri::command]
fn network_rewatch(state: State<'_, AppState>, folder: String, label: String, method: Option<String>, url: String) {
    state.network.watch(&permission::rules::folder_key(std::path::Path::new(&folder)), network::Watch { label, method, url });
}

#[tauri::command]
fn network_unwatch(state: State<'_, AppState>, folder: String, label: String) -> bool {
    state.network.unwatch(&permission::rules::folder_key(std::path::Path::new(&folder)), &label)
}

/// Whether the capture is on, and how the phone connects to it.
#[tauri::command]
fn capture_status(state: State<'_, AppState>) -> capture::Status {
    state.capture.status()
}

/// Starts the capture's proxy and WireGuard endpoint on this Mac's local network.
#[tauri::command]
async fn capture_start(app: tauri::AppHandle, state: State<'_, AppState>) -> Result<capture::Status, String> {
    let capture = state.capture.clone();
    let status = capture.start().await;
    let _ = app.emit("network-changed", ());
    Ok(status)
}

#[tauri::command]
fn capture_stop(app: tauri::AppHandle, state: State<'_, AppState>) -> capture::Status {
    let status = state.capture.stop();
    let _ = app.emit("network-changed", ());
    status
}

/// The Storage tab's data: the last scan, Claude's suggestions on it, and the disk's free space.
#[tauri::command]
fn storage_state(state: State<'_, AppState>) -> storage::View {
    state.storage.view()
}

/// Starts a scan in the background (the tab hears of progress and the result through `storage-changed`).
#[tauri::command]
async fn storage_scan(state: State<'_, AppState>) -> Result<bool, String> {
    let path_env = login_path(&state).await;
    Ok(state.storage.start_scan(path_env))
}

#[tauri::command]
fn storage_cancel(state: State<'_, AppState>) {
    state.storage.cancel_scan();
}

/// How the RAM is used and by which apps, for the Storage panel's Memory tab. Read-only: it runs vm_stat, sysctl and ps (names
/// only, never command lines) and signals nothing (see storage/memory.rs).
#[tauri::command]
async fn memory_snapshot() -> Result<storage::memory::Snapshot, String> {
    tauri::async_runtime::spawn_blocking(storage::memory::snapshot).await.map_err(|e| e.to_string())?
}

/// Quits the app called `name` from the Memory tab, after the user confirmed it there: an app is asked to quit (it can ask to
/// save first), a program with no app around it is asked to stop. Only the user's own apps, never macOS's or Lantern's own
/// processes; what runs is found again by name now, so nothing the window says picks a process (see storage/memory.rs).
#[tauri::command]
async fn memory_quit(name: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || storage::memory::quit(&name)).await.map_err(|e| e.to_string())?
}

/// Deletes the checked items, by the ids of the last scan. Each is checked again first, and the ones git or the file
/// system say have changed are refused with a reason.
#[tauri::command]
async fn storage_delete(state: State<'_, AppState>, ids: Vec<String>) -> Result<Vec<storage::Outcome>, String> {
    let path_env = login_path(&state).await;
    let storage = state.storage.clone();
    tauri::async_runtime::spawn_blocking(move || storage.delete(&ids, path_env.as_deref())).await.map_err(|e| e.to_string())?
}

/// A thread's `cfg`, cloned from its coordinator's, moved to provider `id` (its CLI at `binary`). Another provider's CLI is a
/// program, models and settings of its own: none of the coordinator's carry over. An account is Claude Code's, and an endpoint
/// is the coordinator's own: a thread that kept one would run there while it says it runs on `id`.
fn on_other_provider(cfg: &mut SessionConfig, id: ProviderId, binary: std::path::PathBuf) {
    cfg.binary = binary;
    cfg.provider = id;
    cfg.config_dir = None;
    cfg.endpoint = None;
    cfg.model = None;
    cfg.effort = None;
    cfg.advisor = None;
    cfg.subagent_model = None;
}

/// The endpoint `asked` that a thread of the chat running as `lead` runs on, when that isn't the one the chat itself runs on (a
/// thread there is cloned from it, as on any provider of its own).
fn other_endpoint(lead: &SessionConfig, asked: Option<&str>) -> Option<String> {
    asked.filter(|id| lead.endpoint.as_ref().map(|e| e.id.as_str()) != Some(*id)).map(String::from)
}

/// The endpoint a thread asked for on `provider` (on endpoint `asked`) starts on, None when that is no endpoint. An error when the
/// user removed it, or hasn't switched it on and it isn't the one its coordinator runs on (`lead`).
fn spawn_target(store: &endpoints::EndpointStore, lead: &SessionConfig, provider: ProviderId, asked: Option<&str>) -> Result<Option<String>, String> {
    match asked {
        Some(id) => store.thread_target(id, other_endpoint(lead, asked).is_none())?,
        None if provider == ProviderId::Gateway => return Err(endpoints::GONE.into()),
        None => {}
    }
    Ok(asked.map(String::from))
}

/// A thread's `cfg`, cloned from its coordinator's, put on endpoint `id` as it is saved now: also when the coordinator runs there
/// itself, on what it was started with, which the user may have changed since. On `model`, else the coordinator's when that is the
/// endpoint's too.
async fn endpoint_thread(store: &endpoints::EndpointStore, keys: &provider_keys::ProviderKeys, home: &std::path::Path, cfg: &mut SessionConfig, id: &str, model: Option<String>, folder: &std::path::Path) -> Result<(), String> {
    let own = other_endpoint(cfg, Some(id)).is_none();
    let model = model.or_else(|| cfg.model.clone().filter(|_| own));
    let (launch, model) = endpoint_launch(store, keys, home, Some(id), model, folder).await?;
    // An endpoint is run by Claude Code: the one the coordinator runs, when it does.
    let binary = match cfg.provider {
        ProviderId::Claude | ProviderId::Gateway => cfg.binary.clone(),
        _ => tauri::async_runtime::spawn_blocking(|| ProviderId::Claude.provider().locate(None)).await.map_err(|e| e.to_string())??,
    };
    on_endpoint(cfg, launch, model, binary);
    Ok(())
}

/// `cfg`, of a chat whose agent isn't running, on its endpoint as it is saved now: its address, key, Auto, context size and lean.
async fn on_saved_endpoint(state: &AppState, cfg: &mut SessionConfig) -> Result<(), String> {
    if let Some(id) = cfg.endpoint.as_ref().map(|e| e.id.clone()) {
        let (launch, model) = gateway_for(state, Some(&id), cfg.model.clone(), &cfg.folder).await?;
        cfg.endpoint = Some(launch);
        cfg.model = Some(model);
    }
    Ok(())
}

/// What the coordinator of `threads` must not read of their endpoints: the one each is on, as it was started there, and every one
/// its conversation has run on (ids, see `Conversation::ran_on`).
pub(crate) fn threads_words(store: &endpoints::EndpointStore, threads: impl IntoIterator<Item = (Option<GatewayLaunch>, Vec<String>)>) -> Vec<endpoints::Private> {
    let mut words: Vec<endpoints::Private> = vec![];
    for (on, ran_on) in threads {
        let on = on.map(|e| e.private_words(&store.get(&e.id).map_or_else(|| e.id.clone(), |saved| saved.name))).unwrap_or_default();
        for word in on.into_iter().chain(ran_on.iter().flat_map(|id| store.private_words(id))) {
            if !words.contains(&word) {
                words.push(word);
            }
        }
    }
    words
}

/// The ids of the endpoints thread `slot`'s conversation has run on, asleep or not (see `conversations::Store::ran_on_in`).
/// `session_of` is the session id its claude last started with, which its saved conversation keeps as `native_id` (its `id` is the
/// first one, which the window registers a sleeping thread with): either finds it.
pub(crate) fn ran_on_by(chats: &conversations::Store, orchestra: &orchestra::Orchestra, slot: &str) -> Vec<String> {
    chats.ran_on_in(slot, orchestra.session_of(slot).as_deref())
}

/// Why what a thread that ran on endpoints `ids` said is withheld from its coordinator (see `orchestra::Withheld`): a key that
/// couldn't be had (see `EndpointStore::unread`), first, else one nobody has looked up. None when every key is known (or there is none to know).
pub(crate) fn withheld_of(store: &endpoints::EndpointStore, ids: &[String]) -> Option<orchestra::Withheld> {
    if let Some(of) = quoted_names(&store.unread(ids)) {
        return Some(orchestra::Withheld { of, refused: true });
    }
    quoted_names(&store.unchecked(ids)).map(|of| orchestra::Withheld { of, refused: false })
}

/// Each of `names` in quotes; None when there are none.
fn quoted_names(names: &[String]) -> Option<String> {
    (!names.is_empty()).then(|| names.iter().map(|n| format!("\"{n}\"")).collect::<Vec<_>>().join(" and "))
}

/// Looks up the address and key of those of endpoints `ids` that no chat has started on since Lantern was opened, so what was said
/// on them earlier is hidden too (see `EndpointStore::private_words`). Before a conversation that ran on them can be read by another
/// chat or handed on: hiding can't wait for the Keychain or a login shell. One removed before its key was had is kept as that, and
/// what was said on it stays withheld until it is added back. One whose key can't be had is kept as that (see
/// `EndpointStore::unread`), and looked up once more only for who asks `again`.
/// Each endpoint is looked up under its own lock: whoever needs it waits for a look-up already going, and nobody waits on another's.
pub(crate) async fn look_up_seen(store: &endpoints::EndpointStore, keys: &Arc<provider_keys::ProviderKeys>, ids: &[String], again: bool) {
    look_up_seen_in(store, keys, ids, if again { endpoints::Retry::Now } else { endpoints::Retry::Never }).await;
}

/// `look_up_seen`, with how soon a key refused before is asked for again (see `endpoints::Retry`).
pub(crate) async fn look_up_seen_in(store: &endpoints::EndpointStore, keys: &Arc<provider_keys::ProviderKeys>, ids: &[String], retry: endpoints::Retry) {
    for id in ids.iter().filter(|id| store.to_look_up_in(id, retry)) {
        let lock = store.look_up_lock(id);
        let _this_one = lock.lock().await;
        // Done meanwhile by whoever held it.
        if !store.to_look_up_in(id, retry) {
            continue;
        }
        let Some(endpoint) = store.get(id) else {
            store.note_gone(id);
            continue;
        };
        let (keys, e) = (keys.clone(), endpoint.clone());
        // As `endpoint_launch` finds it: the key saved in Settings, else the variable named there.
        let key = tauri::async_runtime::spawn_blocking(move || match (keys.read_endpoint_key(&e.id), e.key_env.as_deref()) {
            (Ok(None), Some(name)) => key_from_shell(cli_locator::login_shell_var_answered(name)),
            (key, _) => key.map_err(|_| endpoints::NoKey::Unread),
        });
        match key.await.unwrap_or(Err(endpoints::NoKey::Unread)) {
            Ok(key) => store.note_seen(id, &endpoint.url, key.as_ref()),
            Err(why) => store.note_keyless(id, &endpoint.url, why),
        }
    }
}

/// What the login shell's answer for an endpoint's variable says of its key: only a shell that answered without it says it isn't
/// set. One that didn't answer (timed out, or failed) may have it.
fn key_from_shell(answer: Result<Option<String>, cli_locator::NoAnswer>) -> Result<Option<endpoints::Secret>, endpoints::NoKey> {
    match answer {
        Ok(Some(key)) => Ok(Some(endpoints::Secret::new(key))),
        Ok(None) => Err(endpoints::NoKey::Unset),
        Err(cli_locator::NoAnswer) => Err(endpoints::NoKey::NoAnswer),
    }
}

/// What the words of a chat on `on` that has run on endpoints `ran_on` must not carry out of Lantern, to web Claude, the phone's
/// assistant or a model that writes a title: Err, in words, while the key of one of those can't be had, which can't be hidden. Asked
/// for the words of a chat of an endpoint nobody has looked up yet, they are looked up first, under their own locks (see `look_up_seen`);
/// one the Keychain refused is asked for again once a minute at most, as these are asked on their own, and often.
pub(crate) async fn chat_words(store: &endpoints::EndpointStore, keys: &Arc<provider_keys::ProviderKeys>, on: Option<GatewayLaunch>, ran_on: &[String]) -> Result<Vec<endpoints::Private>, String> {
    match words_of(store, keys, on, ran_on, endpoints::Retry::Quietly).await {
        Err(w) => Err(withheld_sentence(&w.of)),
        Ok(words) => Ok(words),
    }
}

/// What must not be read of the endpoint a chat is on (`on`) and every one it has run on (`ran_on`), after those are looked up
/// (again, if the Keychain refused before, as soon as `retry` says); Err, with which, while a key can't be had.
async fn words_of(store: &endpoints::EndpointStore, keys: &Arc<provider_keys::ProviderKeys>, on: Option<GatewayLaunch>, ran_on: &[String], retry: endpoints::Retry) -> Result<Vec<endpoints::Private>, orchestra::Withheld> {
    look_up_seen_in(store, keys, ran_on, retry).await;
    match withheld_of(store, ran_on) {
        Some(w) => Err(w),
        None => Ok(threads_words(store, [(on, ran_on.to_vec())])),
    }
}

/// `chat_words` of the chat in `slot`: the endpoint it is on and every one its conversation has run on, open in the slot or
/// saved (found by the session the chat or its coordinator knows it by, so a chat restored asleep after a restart counts, with an
/// endpoint removed before it was ever looked up withheld as everywhere). A chat Lantern knows nothing of (`slot` None, or one no
/// conversation is found for, while its window has it started) is hidden with the words of every endpoint Lantern knows of, saved
/// or removed since.
pub(crate) async fn slot_words(state: &AppState, slot: Option<&str>) -> Result<Vec<endpoints::Private>, String> {
    let Some(slot) = slot else { return all_words(state).await };
    let (on, ids) = slot_ids(state, slot);
    chat_words(&state.endpoints, &state.provider_keys, on, &ids).await
}

/// The endpoint the chat in `slot` is on, and the ids of every one its conversation has run on (see `ids_of_chat`).
fn slot_ids(state: &AppState, slot: &str) -> (Option<GatewayLaunch>, Vec<String>) {
    let on = state.slots.get(slot).ok().and_then(|s| s.config.lock().unwrap().as_ref().and_then(|c| c.endpoint.clone()));
    let started = state.remote.hub.chat(slot);
    let sessions: Vec<String> = state.orchestra.session_of(slot).into_iter().chain(started.as_ref().and_then(|c| c.session_id.clone())).collect();
    let sessions: Vec<&str> = sessions.iter().map(String::as_str).collect();
    let nothing_said = started.as_ref().is_some_and(|c| c.last_seq == 0);
    let ids = ids_of_chat(&state.conversations, &state.endpoints, slot, &sessions, on.is_some(), nothing_said);
    (on, ids)
}

/// What the chat in `slot` has run on: its open conversation's and its saved ones' (found by `sessions`, either id of each). One
/// Lantern has none of: nothing, when it is on an endpoint (that one is hidden as it is) or when its window really has nothing said
/// in it yet (`nothing_said`, and no session known); otherwise every endpoint Lantern knows of.
fn ids_of_chat(chats: &conversations::Store, store: &endpoints::EndpointStore, slot: &str, sessions: &[&str], on_endpoint: bool, nothing_said: bool) -> Vec<String> {
    chat_ids(chats, Some(slot), sessions).unwrap_or_else(|| if on_endpoint || (nothing_said && sessions.is_empty()) { vec![] } else { store.noted_ids() })
}

/// `slot_words` without a look-up or a wait, for what is written down as it happens: the words known right now, of the endpoint
/// the chat is on and every one its conversation ran on; Err, in words, when the key of one of those isn't known (the Keychain
/// refused it, or nobody has looked it up), which can't be hidden, so what is written says that in place of the words.
pub(crate) fn slot_words_now(state: &AppState, slot: &str) -> Result<Vec<endpoints::Private>, String> {
    let (on, ids) = slot_ids(state, slot);
    words_now(&state.endpoints, on, &ids)
}

fn words_now(store: &endpoints::EndpointStore, on: Option<GatewayLaunch>, ids: &[String]) -> Result<Vec<endpoints::Private>, String> {
    match withheld_of(store, ids) {
        Some(w) => Err(withheld_sentence(&w.of)),
        None => Ok(threads_words(store, [(on, ids.to_vec())])),
    }
}

/// What is said in place of a chat's words while the key of `of` (quoted names) can't be had, so it can't be hidden in them.
fn withheld_sentence(of: &str) -> String {
    format!("(withheld: the key of {of} can't be read right now (the Keychain or the login shell didn't give it, or the endpoint was removed before Lantern had it), so it can't be hidden in this chat's words, and they are held back until it can: try again later)")
}

/// `chat_words` for every endpoint Lantern knows of.
async fn all_words(state: &AppState) -> Result<Vec<endpoints::Private>, String> {
    chat_words(&state.endpoints, &state.provider_keys, None, &state.endpoints.noted_ids()).await
}

/// What must not go along when a conversation is handed on: of endpoint `on`, which it is on, and of every one it has run on. An
/// error, in words, when the key of one of those can't be read, so it can't be taken out: whoever asks stops there.
async fn private_of(store: &endpoints::EndpointStore, keys: &Arc<provider_keys::ProviderKeys>, on: Option<GatewayLaunch>, ran_on: &[String]) -> Result<Vec<endpoints::Private>, String> {
    words_of(store, keys, on, ran_on, endpoints::Retry::Now).await.map_err(|orchestra::Withheld { of, .. }| format!("The key of {of} couldn't be read (the Keychain or the login shell didn't give it, or that endpoint was removed before Lantern had it), so Lantern can't take it out of what this chat hands on. Nothing was changed. Unlock the Keychain and try again, or save that key again in Settings → Endpoints. If that endpoint was removed, it has to be added back there under the same name, with the same address and the same key it had; otherwise this chat's text can't be handed on safely."))
}

/// Whether a thread of `main` may start again on endpoint `id`: as when it was started, so a switch turned off since holds. A chat
/// the user started there themselves and moved under `main` (it runs as the ordinary chat it was) needs no switch, nor does a
/// thread the user moved there (`picked`, see `conversations::Conversation::picked`).
fn may_wake_there(state: &AppState, main: &str, role: &Role, id: &str, picked: bool) -> Result<(), String> {
    let lead = state.slots.get(main).ok().and_then(|s| s.config.lock().unwrap().clone());
    wake_target(&state.endpoints, lead.as_ref(), role, id, picked)
}

fn wake_target(store: &endpoints::EndpointStore, lead: Option<&SessionConfig>, role: &Role, id: &str, picked: bool) -> Result<(), String> {
    match role {
        Role::Worker { .. } => store.thread_target(id, picked || !wake_needs_switch(lead, role, id)),
        _ => Ok(()),
    }
}

fn wake_needs_switch(lead: Option<&SessionConfig>, role: &Role, id: &str) -> bool {
    matches!(role, Role::Worker { .. }) && lead.is_none_or(|lead| other_endpoint(lead, Some(id)).is_some())
}

/// A thread's `cfg`, cloned from its coordinator's, moved to the user's endpoint in `launch`, on `model`: as a chat started there,
/// with nothing of what the coordinator runs on (another provider, or an endpoint with a key and an address of its own).
fn on_endpoint(cfg: &mut SessionConfig, launch: GatewayLaunch, model: String, binary: std::path::PathBuf) {
    on_other_provider(cfg, ProviderId::Gateway, binary);
    cfg.endpoint = Some(launch);
    cfg.model = Some(model);
    cfg.plugins_off = false;
}

/// What the coordinator must not read of endpoint `id` in an error made before there is a launch: its address (those never have the key).
fn endpoint_words(state: &AppState, id: &str) -> Vec<endpoints::Private> {
    state.endpoints.get(id).map(|e| endpoints::address_words(&e.url, &e.name)).unwrap_or_default()
}

/// Why a chat in `role` can't be moved to `provider` from its settings, if it can't: a read-only thread stays read-only, which
/// Antigravity can't promise (start_thread refuses it there too). Any other thread moves as its coordinator and every chat does.
fn move_refused(role: &Role, provider: ProviderId) -> Option<&'static str> {
    (matches!(role, Role::Worker { read_only: true, .. }) && provider == ProviderId::Antigravity)
        .then_some("This thread is read-only, and Antigravity has no mode that keeps it from writing, so it can't run there. Choose another provider.")
}

/// `cfg`, of a chat moved from its settings to `provider` (on `endpoint`, with the model it runs there), as it starts there: nothing
/// of what it ran on before, and no freer than `ceiling` (a thread's coordinator's, see `cap_mode`) or than the provider allows.
fn move_to(cfg: &mut SessionConfig, provider: ProviderId, binary: std::path::PathBuf, endpoint: Option<(GatewayLaunch, String)>, model: Option<String>, effort: Option<String>, ceiling: Option<Mode>) -> Result<(), String> {
    cfg.provider = provider;
    // An account is Claude Code's own: a chat moved to Codex or an endpoint leaves it behind.
    cfg.config_dir = None;
    cfg.binary = binary;
    cfg.resume = None;
    cfg.advisor = None;
    cfg.subagent_model = None;
    (cfg.endpoint, cfg.model) = match endpoint {
        Some((launch, model)) => (Some(launch), Some(model)),
        None => (None, model),
    };
    // After the endpoint is known: whether Auto is allowed on it is the user's choice for that endpoint.
    cap_mode(cfg, ceiling);
    cfg.effort = if chat_capabilities(cfg).supports_effort { checked_effort(effort)? } else { None };
    Ok(())
}

/// What a chat that changed provider is told before the conversation it goes on from. A coordinator's threads go on running on
/// their own providers: `roster` (orchestra::roster) names them, so it knows them before it has called list_threads.
fn handoff_lead(roster: &str) -> String {
    let lead = "Conversation continued from another provider.";
    if roster.is_empty() {
        lead.into()
    } else {
        format!("{lead} You are still this project's coordinator. Your threads keep running on their own providers and report to you as before; new ones start on yours. They were, when you switched (list_threads shows them as they are now):\n{roster}\n")
    }
}

/// The most characters of the earlier conversation a chat started as `cfg` is given. It stays in its instructions for good, so
/// on an endpoint with a small window it is at most about an eighth of that.
fn handoff_room(cfg: &SessionConfig) -> usize {
    const MOST: usize = 80_000;
    cfg.endpoint.as_ref().and_then(|e| e.context_tokens).map_or(MOST, |tokens| (tokens as usize / 2).min(MOST))
}

/// What a thread of the chat running as `cfg` starts with: the project's notes, and not the conversation the chat itself went on
/// from, which is the coordinator's own (its brief says what the thread needs).
fn notes_for_thread(cfg: &SessionConfig) -> Option<String> {
    conversations::notes_with(cfg.helper.project_notes.as_deref(), None)
}

/// `project_notes`: what the chat was started with (a restart passes its own on, a new chat the user's notes as they are now).
fn helper_config(slot: &Slot, provider: ProviderId, role: Role, project_notes: Option<String>) -> Result<HelperConfig, String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let publish_artifacts = capabilities_of(provider).publishes_artifacts;
    Ok(HelperConfig { exe: exe.display().to_string(), socket: slot.bridge.socket_path.display().to_string(), role, endpoints: vec![], providers: vec![], project_notes, publish_artifacts, coordinator: false, review_threads: false, answer_approvals: false, lean: false, simulator_mark: None })
}

/// A running chat's helper config made again for a restart in `role`: what was given it at its start that the role still
/// has (a thread's granted tools, a coordinator's job) comes with it.
fn helper_again(slot: &Slot, cfg: &SessionConfig, role: Role) -> Result<HelperConfig, String> {
    let mut helper = helper_config(slot, cfg.provider, role, cfg.helper.project_notes.clone())?;
    helper.coordinator = cfg.helper.coordinator && matches!(helper.role, Role::Main);
    helper.review_threads = cfg.helper.review_threads && matches!(helper.role, Role::Main);
    helper.answer_approvals = cfg.helper.answer_approvals && matches!(helper.role, Role::Main);
    Ok(helper)
}

/// Where the git tool answers for a chat started with `cfg`: only for a read-only agent, and decided here from the role
/// Lantern gives it, never from anything its helper or the model says (see PermissionBridge). None for every other chat.
fn read_git_scope(cfg: &SessionConfig) -> Option<read_git::Scope> {
    matches!(cfg.helper.role, Role::Worker { read_only: true, .. }).then(|| read_git::Scope { folder: cfg.folder.clone(), path_env: cfg.path_env.clone() })
}

/// The Claude account a thread starts on: its coordinator's (`lead`: what that chat runs on), however the thread is started.
/// None leaves the thread as it is: it isn't on Claude Code, or its coordinator isn't.
fn thread_account(provider: ProviderId, lead: Option<(ProviderId, Option<std::path::PathBuf>)>) -> Option<Option<std::path::PathBuf>> {
    match lead {
        Some((ProviderId::Claude, account)) if provider == ProviderId::Claude => Some(account),
        _ => None,
    }
}

/// Puts `cfg`, what chat `slot` is about to start with, on its coordinator's account when the chat is a thread. Nothing else moves
/// a thread to an account, so a message that wakes it, a change of its Permissions or a restart after a crash all end there too.
fn on_leads_account(state: &AppState, slot: &str, cfg: &mut SessionConfig) {
    if let Some(account) = thread_account(cfg.provider, lead_account(state, slot)) {
        cfg.config_dir = account;
    }
}

/// What thread `slot`'s coordinator runs on: its provider, and its Claude account (None: the default login). None for a chat that is
/// no thread, or whose coordinator isn't open.
fn lead_account(state: &AppState, slot: &str) -> Option<(ProviderId, Option<std::path::PathBuf>)> {
    let lead = state.slots.get(&state.orchestra.parent_of(slot)?).ok()?;
    let cfg = lead.config.lock().unwrap();
    cfg.as_ref().map(|c| (c.provider, c.config_dir.clone()))
}

/// What a thread does about its coordinator's account.
enum FollowStep {
    /// It is there (or has no account to be on).
    Nothing,
    /// No claude of it runs: its next one starts on this account, and the one it was on is free to be removed.
    Keep(Option<std::path::PathBuf>),
    /// In the middle of something.
    Wait,
    /// Its claude is started again with this. `lowered`: with less freedom than it had, which Claude and the window are told.
    Start { cfg: Box<SessionConfig>, lowered: bool },
}

/// What a thread that runs with `now` does to be on `account` (see `thread_account`). `running`: its claude's session when one runs.
/// `ceiling`: the most freedom its coordinator allows now. `resting`: see `resting`.
fn follow_step(now: SessionConfig, running: Option<Option<String>>, account: Option<Option<std::path::PathBuf>>, ceiling: Option<Mode>, resting: bool) -> FollowStep {
    let Some(account) = account.filter(|account| *account != now.config_dir) else { return FollowStep::Nothing };
    let Some(session_id) = running else { return FollowStep::Keep(account) };
    if !resting {
        return FollowStep::Wait;
    }
    let mut cfg = SessionConfig { config_dir: account, ..now };
    cfg.resume = session_id.or(cfg.resume);
    let lowered = cap_mode(&mut cfg, ceiling);
    FollowStep::Start { cfg: Box::new(cfg), lowered }
}

/// Whether a chat's claude can be started again without cutting anything off: no turn going (`turn`: a message went in and its
/// turn hasn't ended, known the moment it goes), nothing the hub has seen it do or ask the user, and no background tasks.
fn at_rest(turn: bool, status: Option<remote::hub::ChatStatus>, background: bool) -> bool {
    use remote::hub::ChatStatus as S;
    !turn && !background && !matches!(status, Some(S::Working | S::NeedsYou))
}

/// `at_rest` for chat `id`, as it is now. Only true for as long as its session is held: that is what a message waits for.
fn resting(hub: &remote::hub::SessionHub, id: &str, slot: &Slot) -> bool {
    at_rest(slot.checkpoints.in_turn(), hub.chat(id).map(|c| c.status), hub.has_background(id))
}

/// What starting a chat's agent does to the conversation in its slot.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Start {
    /// The same conversation goes on: a new mode, another provider, a wake.
    Again,
    /// A past conversation is opened in the slot: its own changes and rules, not those of what was there before. It keeps what was
    /// said even when its agent starts afresh (see `Conversation::session_here`).
    Reopened,
    /// A new conversation: whatever was in the slot lets go of it.
    New,
}

/// Stops the slot's running session (denying its pending prompts) and starts `cfg` in it.
async fn launch(app: &AppHandle, id: &str, slot: &Slot, mut cfg: SessionConfig, start: Start) -> Result<(), String> {
    // Told to the main agent as it starts (and again whenever it restarts, which is when a CLI installed since shows up).
    if cfg.helper.role == Role::Main {
        cfg.helper.providers = available_providers(cfg.provider).await;
    }
    let session = slot.session.lock().await;
    launch_held(app, id, slot, session, cfg, start).await
}

/// Whether a chat has an agent running: not one that exited by itself, though a crash leaves its session in the slot.
fn is_running(session: Option<&Session>) -> bool {
    session.is_some_and(Session::is_running)
}

/// `launch`, by a caller that holds the chat's `session` already: from when it took it, no message reaches the chat's claude until
/// the new one is up (it waits, and goes to that one), so what the caller saw under it is still true. A main agent's `cfg` has its
/// `helper.providers`.
async fn launch_held(app: &AppHandle, id: &str, slot: &Slot, mut session: tokio::sync::MutexGuard<'_, Option<Session>>, mut cfg: SessionConfig, start: Start) -> Result<(), String> {
    if let Some(state) = app.try_state::<AppState>() {
        // Every start of a thread that isn't running, whoever asks for it, needs its endpoint's switch. One that is running is
        // only started again (to lower its mode, say), which must never fail for this and leave the old claude going.
        if let (false, Some(e), Some(main)) = (is_running(session.as_ref()), &cfg.endpoint, state.orchestra.parent_of(id)) {
            may_wake_there(&state, &main, &cfg.helper.role, &e.id, state.conversations.picked(id, &e.id))?;
        }
        on_leads_account(&state, id, &mut cfg);
        cfg.helper.simulator_mark = state.orchestra.simulator_mark(&cfg.helper.role, &cfg.folder);
        // Told to a main agent whenever it starts, as its providers are: those switched on now.
        if cfg.helper.role == Role::Main {
            cfg.helper.endpoints = state.endpoints.thread_endpoints(cfg.endpoint.as_ref().map(|e| e.id.as_str()));
        }
    }
    *slot.read_from.lock().unwrap() = None;
    let changes = slot.changes.clone();
    let on_edit: EditHook = Arc::new(move |path: &str, original: Option<String>| changes.lock().unwrap().record(path, original));
    // Startup events are committed only after the replacement is ready. A failed
    // handshake must not clear the UI, rebind its archive, or end a working chat.
    let startup = Arc::new(std::sync::Mutex::new(Some(Vec::new())));
    let forward = slots::tagged(id, emitter(app));
    let sink = {
        let (startup, forward) = (startup.clone(), forward.clone());
        Arc::new(move |event: ui_event::UiEvent| {
            let mut queued = startup.lock().unwrap();
            if let Some(events) = queued.as_mut() { events.push(event); }
            else { forward(event); }
        })
    };
    let mut started = Session::spawn(&cfg, sink, on_edit)?;
    // An Antigravity chat on Auto: the user's saved rules, then Claude Haiku, answer what its own auto mode still asks (and what
    // neither allows is a card). Nothing for any other chat.
    started.set_acp_auto(provider::agy_auto::for_chat(&cfg, slot.bridge.clone()));
    slot.claude_pid.store(started.pid(), std::sync::atomic::Ordering::SeqCst);
    if let Err(e) = started.ready().await {
        started.stop().await;
        slot.claude_pid.store(session.as_ref().map(|s|s.pid()).unwrap_or(0), std::sync::atomic::Ordering::SeqCst);
        return Err(e);
    }
    if let Some(old) = session.take() {
        slot.claude_pid.store(0, std::sync::atomic::Ordering::SeqCst);
        slot.bridge.cancel_all();
        old.stop().await;
        // A turn held back for a post-hook that was going to follow it is over now (the claude doing it is gone), and so is
        // a post-hook waiting for a turn that won't end: the new claude starts with neither.
        if let (Some(held), Some(state)) = (slot.hooks.post_failed(), app.try_state::<AppState>()) {
            sent_out(app, &state, id, held);
        }
    }
    slot.bridge.set_folder(&cfg.folder);
    // A thread's rules are the project's too: its coordinator's folder's saved rules apply to it (see bridge's `rule_for`).
    // Set (or cleared) at every start, like the ones below, so a slot that is reused never keeps the last one's.
    if let Some(state) = app.try_state::<AppState>() {
        let lead = state.orchestra.parent_of(id).and_then(|main| state.slots.get(&main).ok());
        let project = lead.as_ref().and_then(|lead| lead.folder().ok());
        slot.bridge.set_project_folder(project.as_deref());
        // What the user told the coordinator is what they want of the thread too: its Auto judge reads it (see `user_messages`),
        // found through the orchestra each time, so a thread that has been moved or whose coordinator is gone reads none of it.
        let (app, thread) = (app.clone(), id.to_string());
        slot.bridge.set_coordinator(Some(Arc::new(move || {
            let state = app.state::<AppState>();
            state.orchestra.parent_of(&thread).and_then(|main| state.slots.get(&main).ok()).map(|lead| lead.bridge.said_here()).unwrap_or_default()
        })));
    }
    // Set (or cleared) at every start of this chat's claude, so a slot that is reused never keeps the last one's scope.
    slot.bridge.set_read_git(read_git_scope(&cfg));
    // The provider's own Auto, when Lantern runs it (a gateway chat's): set or cleared the same way.
    slot.bridge.set_auto_judge(cfg.provider.provider().auto_judge(&cfg));
    if start != Start::Again {
        // A new conversation in this chat: the rules it made for its old one go. (A restart keeps them.)
        slot.bridge.clear_chat_rules();
        let folder = cfg.folder.clone();
        let baseline = tauri::async_runtime::spawn_blocking(move || outside::Baseline::take(&folder)).await.map_err(|e| e.to_string())?;
        let mut changes = slot.changes.lock().unwrap();
        changes.clear();
        changes.watch(baseline);
        slot.checkpoints.forget();
    }
    forget_told(slot, start, cfg.resume.as_deref());
    slot.checkpoints.turn_ended();
    if let Some(state) = app.try_state::<AppState>() {
        if start == Start::New {
            state.conversations.detach(id);
            publish(app, id, ui_event::UiEvent::ConversationReset);
        }
        state.conversations.configure(id, &cfg);
    }
    slot.models.lock().unwrap().clear();
    publish(app, id, ui_event::UiEvent::ProviderChanged { provider: chat_info(&cfg), key: cfg.endpoint.as_ref().map(|e|format!("gateway:{}",e.id)).unwrap_or_else(||cfg.provider.name().into()) });
    *slot.config.lock().unwrap() = Some(cfg.clone());
    {
        let mut queued = startup.lock().unwrap();
        if let Some(events) = queued.take() { for event in events { forward(event); } }
    }
    slot.claude_pid.store(started.pid(), std::sync::atomic::Ordering::SeqCst);
    // A kill on purpose of the claude before this one has had its say by now (or never will): it can't hide this one's crash.
    slot.killed_on_purpose.store(false, std::sync::atomic::Ordering::SeqCst);
    *session = Some(started);
    if let Some(state) = app.try_state::<AppState>() {
        state.remote.hub.opened(id, &cfg.folder.display().to_string());
        // A chat on another provider than Claude's isn't part of what the phone's suggestions tell Claude about.
        state.remote.hub.set_off_claude(id, cfg.provider != ProviderId::Claude);
    }
    *slot.config.lock().unwrap() = Some(cfg);
    Ok(())
}

/// How a chat's claude runs: permission mode, model and effort (None = Claude Code's default for either).
#[derive(serde::Deserialize)]
struct Settings {
    /// Which agent CLI runs the chat. Chats saved before there was a choice don't say, and are Claude's.
    #[serde(default)]
    provider: ProviderId,
    /// For a gateway chat: the endpoint it runs on (its id, see endpoints.rs).
    #[serde(default)]
    endpoint: Option<String>,
    /// For a Claude chat: the Claude account it runs on (its id, see accounts.rs); None is the default login. Chats saved
    /// before there were accounts don't say, and are on it.
    #[serde(default)]
    account: Option<String>,
    mode: Mode,
    model: Option<String>,
    effort: Option<String>,
    /// In Step by step: auto-approve actions (Claude Code's auto mode) instead of asking in the app.
    #[serde(default)]
    auto_approve: bool,
    /// The preset: the advisor model and the subagents' model (None = Claude Code's own settings).
    #[serde(default)]
    advisor: Option<String>,
    #[serde(default)]
    subagent_model: Option<String>,
    /// The preset's Plugins off: claude starts without the user's plugins.
    #[serde(default)]
    plugins_off: bool,
    /// Start the chat as the main agent of an orchestra: it can spawn workers (see orchestra.rs).
    #[serde(default)]
    orchestrator: bool,
    /// With `orchestrator`: the chat is its project's coordinator, which hands the work to threads (see args::COORDINATOR_PROMPT).
    #[serde(default)]
    coordinator: bool,
    /// With `orchestrator`: the user's "Review a thread's work before merging" is on (see args::REVIEW_PROMPT).
    #[serde(default)]
    review_threads: bool,
    /// With `orchestrator`: the user's "Let it answer its threads' approvals" is on (see args::ANSWER_PROMPT). It does something
    /// only while the chat's Permissions are Auto.
    #[serde(default)]
    answer_approvals: bool,
    /// Reopen the chat as a worker of an open main agent (a team restored after Lantern was closed).
    #[serde(default)]
    worker: Option<WorkerSettings>,
    /// The user's notes for the project (see args::clean_project_notes). A worker's are its Lead's, whatever it sends.
    #[serde(default)]
    project_notes: Option<String>,
    /// The user moved this conversation to its endpoint themselves. Read from the saved conversation, never from the window.
    #[serde(skip)]
    picked: bool,
}

/// Whose worker a restored chat is.
#[derive(serde::Deserialize, Clone)]
struct WorkerSettings {
    name: String,
    /// The main agent's slot, which has to be open already.
    parent: String,
    /// The branch Lantern made for it, as the app saved it (None: a shared folder, or a save from before it was kept).
    /// Its worktree's HEAD is the worker's to switch, so this is what says which branch is the worker's.
    #[serde(default)]
    branch: Option<String>,
    /// It works in its main agent's folder, so it reads and doesn't edit (see Role::Worker).
    #[serde(default)]
    shared: bool,
    /// Saved by an older Lantern for a thread started in a read-only role (a Reviewer) in a worktree of its own: it still
    /// comes back read-only. Roles are gone; a role a save names is ignored.
    #[serde(default)]
    read_only: bool,
    /// The user moved a chat of their own under the Lead (see Orchestra::adopt_chat): it reports to the Lead, but runs as
    /// the ordinary chat it was started as.
    #[serde(default)]
    adopted: bool,
}

fn checked_effort(effort: Option<String>) -> Result<Option<String>, String> {
    match effort {
        Some(e) if !args::valid_effort(&e) => Err(format!("{e:?} is not an effort level.")),
        e => Ok(e),
    }
}

/// The API keys: their switches in app data, the keys themselves in the login Keychain (a dev run, which has its own Remote
/// control settings, keeps its keys apart too). They are read from the Keychain once, off this thread, and made the ones the
/// places that start Claude Code ask.
fn provider_keys_for(app: &AppHandle) -> Arc<provider_keys::ProviderKeys> {
    let service = if std::env::var_os("LANTERN_REMOTE_FILE").is_some() { "Lantern provider keys (dev)" } else { provider_keys::SERVICE };
    let keys = provider_keys::ProviderKeys::new(Arc::new(provider_keys::Keychain { service }), app.path().app_data_dir().ok().map(|d| d.join("provider-auth.json")));
    keys.install();
    let loading = keys.clone();
    tauri::async_runtime::spawn_blocking(move || loading.load());
    keys
}

/// The endpoint a gateway chat runs on and its model: `model` if the window named one, else the endpoint's first. An
/// endpoint that is gone, or a model it has none of, is an error: such a chat never falls back to Anthropic's.
fn pick_endpoint(endpoint: Option<endpoints::Endpoint>, model: Option<String>) -> Result<(endpoints::Endpoint, String), String> {
    let endpoint = endpoint.ok_or("This chat runs on an endpoint that isn't set up any more, so it won't start on Claude instead. Add it back in Settings → Endpoints.")?;
    let model = match model.or_else(|| endpoint.models.first().cloned()) {
        Some(m) if endpoints::valid_endpoint_model(&m) => m,
        Some(m) => return Err(format!("{m:?} is not a model id.")),
        None => return Err(format!("{} has no models yet: add one in Settings → Endpoints.", endpoint.name)),
    };
    Ok((endpoint, model))
}

/// What a chat on endpoint `id` starts with, and the model it runs: `model` if the window named one, else the endpoint's
/// first. Never a way to start on Anthropic instead: an endpoint that is gone, a model it has none of, a key that isn't set
/// in the login shell, or a settings file with a credential of its own that would be sent in the key's place, each is an
/// error in words.
async fn gateway_for(state: &AppState, id: Option<&str>, model: Option<String>, folder: &std::path::Path) -> Result<(GatewayLaunch, String), String> {
    endpoint_launch(&state.endpoints, &state.provider_keys, &home(), id, model, folder).await
}

fn home() -> std::path::PathBuf {
    std::env::var_os("HOME").map(std::path::PathBuf::from).unwrap_or_default()
}

/// `gateway_for`, from these `store`d endpoints and `keys`, with the user's own settings under `home`.
async fn endpoint_launch(store: &endpoints::EndpointStore, keys: &provider_keys::ProviderKeys, home: &std::path::Path, id: Option<&str>, model: Option<String>, folder: &std::path::Path) -> Result<(GatewayLaunch, String), String> {
    let (endpoint, model) = pick_endpoint(id.and_then(|id| store.get(id)), model)?;
    if let Some(why) = endpoints::settings_conflict(home, folder) {
        return Err(why);
    }
    // A key saved in Settings wins over a variable named there; one that can't be read is an error, never a start without it.
    let saved = keys.endpoint_key(&endpoint.id)?;
    if saved.is_some() {
        endpoints::key_allowed_for(&endpoint.url)?;
    }
    let key = match (&saved, &endpoint.key_env) {
        (Some(k), _) => Some(k.clone()),
        (None, None) => None,
        (None, Some(name)) => {
            let var = name.clone();
            let value = tauri::async_runtime::spawn_blocking(move || cli_locator::login_shell_var(&var)).await.ok().flatten();
            Some(endpoints::Secret::new(value.ok_or_else(|| format!("{} needs {name}, which isn't set in your login shell. Set it in ~/.zshrc or ~/.zprofile, then start the chat again.", endpoint.name))?))
        }
    };
    // Another chat never reads either, for as long as Lantern is open.
    store.note_seen(&endpoint.id, &endpoint.url, key.as_ref());
    Ok((GatewayLaunch { id: endpoint.id, url: endpoint.url, key, auto_mode: endpoint.auto_mode, bypass_permissions: endpoint.auto_mode && endpoint.bypass_permissions, context_tokens: endpoint.context_tokens, lean: endpoint.lean }, model))
}

/// A chat's config from what the window sent. A worker's mode is no freer than its main agent allows now, whatever the
/// window asked for (see `cap_mode`).
async fn new_config(state: &AppState, slot: &Slot, claude_path: String, folder: String, settings: Settings, resume: Option<String>) -> Result<SessionConfig, String> {
    if !std::path::Path::new(&folder).is_dir() {
        return Err(format!("{folder} no longer exists."));
    }
    if settings.orchestrator {
        lead_provider(settings.provider)?;
    }
    // A gateway chat's model is one of its endpoint's, and it has none of Claude's preset (no effort, advisor or subagent model).
    let gateway = settings.provider == ProviderId::Gateway;
    let (endpoint, model) = if gateway {
        let (launch, model) = gateway_for(state, settings.endpoint.as_deref(), settings.model.clone(), std::path::Path::new(&folder)).await?;
        (Some(launch), Some(model))
    } else {
        (None, checked_model(settings.model.clone())?)
    };
    // A Claude chat's account: its folder is looked up here, from the id the window sent (never a path). Only Claude Code has
    // accounts: a gateway chat runs on its endpoint's key and must not be given a login, and Codex has its own. A worker has
    // its Lead's, whatever it sends. An account that is gone is an error, never a start on the default login.
    let config_dir = if settings.provider != ProviderId::Claude {
        None
    } else if let Some(w) = &settings.worker {
        state.slots.get(&w.parent).ok().and_then(|s| s.config.lock().unwrap().as_ref().and_then(|c| c.config_dir.clone()))
    } else {
        match settings.account.as_deref() {
            Some(id) => Some(state.accounts.dir_for(id)?),
            None => None,
        }
    };
    let ceiling = settings.worker.as_ref().map(|w| main_ceiling(state, &w.parent));
    let woken_by = settings.worker.as_ref().map(|w| w.parent.clone());
    let picked = settings.picked;
    // A thread's folder is a worktree of its coordinator's project, so it gets the notes that one started with.
    let notes = match &settings.worker {
        Some(w) => state.slots.get(&w.parent).ok().and_then(|s| s.config.lock().unwrap().as_ref().and_then(notes_for_thread)),
        None => settings.project_notes.as_deref().and_then(args::clean_project_notes),
    };
    let mut cfg = SessionConfig {
        provider: settings.provider,
        binary: claude_path.into(),
        folder: folder.into(),
        mode: settings.mode,
        auto_approve: settings.auto_approve,
        resume,
        model,
        effort: if gateway { None } else { checked_effort(settings.effort)? },
        advisor: if gateway { None } else { checked_model(settings.advisor)? },
        subagent_model: if gateway { None } else { checked_model(settings.subagent_model)? },
        plugins_off: !gateway && settings.plugins_off,
        helper: helper_config(
            slot,
            settings.provider,
            // A thread is never a lead, whatever the window asks: threads don't start threads. One the user moved under a
            // coordinator runs as the ordinary chat it was, which has no thread tools either.
            match (settings.orchestrator, settings.worker) {
                (_, Some(w)) if w.adopted => Role::Normal,
                (_, Some(w)) => Role::Worker { name: w.name, read_only: w.shared || w.read_only },
                (true, None) => Role::Main,
                (false, None) => Role::Normal,
            },
            notes,
        )?,
        path_env: login_path(state).await,
        endpoint,
        config_dir,
    };
    if let (Some(main), Some(e)) = (&woken_by, &cfg.endpoint) {
        may_wake_there(state, main, &cfg.helper.role, &e.id, picked)?;
    }
    cfg.helper.coordinator = cfg.helper.role == Role::Main && settings.coordinator;
    cfg.helper.review_threads = cfg.helper.role == Role::Main && settings.review_threads;
    cfg.helper.answer_approvals = cfg.helper.role == Role::Main && settings.answer_approvals;
    cap_mode(&mut cfg, ceiling);
    Ok(cfg)
}

/// The user's name for their messages: the macOS account's full name, else git's user.name, else the login name.
#[tauri::command]
async fn user_name() -> Option<String> {
    tauri::async_runtime::spawn_blocking(|| {
        let out = |cmd: &str, args: &[&str]| {
            std::process::Command::new(cmd).args(args).output().ok().filter(|o| o.status.success()).map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string()).filter(|s| !s.is_empty())
        };
        out("id", &["-F"]).or_else(|| out("git", &["config", "--global", "user.name"])).or_else(|| std::env::var("USER").ok())
    })
    .await
    .ok()
    .flatten()
}

#[tauri::command]
async fn locate_claude(path_override: Option<String>) -> Result<String, String> {
    // The window only knows Claude Code for now: which provider's binary is wanted will come with its choice.
    tauri::async_runtime::spawn_blocking(move || ProviderId::Claude.provider().locate(path_override.as_deref()).map(|p| p.display().to_string()))
        .await
        .map_err(|e| e.to_string())?
}

/// Whether claude is logged in, and as whom (`claude auth status`).
#[derive(serde::Serialize)]
struct Login {
    logged_in: bool,
    account: Option<String>,
}

/// Asks the claude at `claude_path` whether it is logged in, for the first-launch screen. An error means claude couldn't
/// say (too old to have `auth status`, or it didn't answer): the screen then leaves it to the first chat to find out.
#[tauri::command]
async fn claude_login(state: State<'_, AppState>, claude_path: String, account: Option<String>) -> Result<Login, String> {
    let path_env = login_path(&state).await;
    let config_dir = account.as_deref().map(|id| state.accounts.dir_for(id)).transpose()?;
    // On the API key there is no login to ask about: it needn't be signed in. (A named account has its own login.)
    if config_dir.is_none() && provider_keys::claude_on_key() {
        return Ok(Login { logged_in: true, account: Some("API key".into()) });
    }
    auth_status(&claude_path, path_env, config_dir.as_deref()).await
}

/// `claude auth status` for the claude at `claude_path`, on the Claude folder `config_dir` (None: the default login).
async fn auth_status(claude_path: &str, path_env: Option<String>, config_dir: Option<&std::path::Path>) -> Result<Login, String> {
    let mut cmd = tokio::process::Command::new(claude_path);
    // A claude that hangs (a wrapper waiting on a terminal, a login prompt) mustn't leave the first screen spinning:
    // the timeout drops the wait, and kill_on_drop stops the process.
    cmd.args(["auth", "status"]).stdin(std::process::Stdio::null()).kill_on_drop(true);
    if let Some(path) = path_env {
        cmd.env("PATH", path);
    }
    if let Some(dir) = config_dir {
        cmd.env("CLAUDE_CONFIG_DIR", dir);
    }
    let out = tokio::time::timeout(std::time::Duration::from_secs(15), cmd.output())
        .await
        .map_err(|_| "claude didn't answer whether it is logged in. Run `claude auth status` in a terminal to check it, then try again.".to_string())?
        .map_err(|e| e.to_string())?;
    // A claude that isn't logged in may exit with an error and still say so, in the same JSON.
    let status: serde_json::Value = serde_json::from_slice(&out.stdout).map_err(|_| "claude didn't say whether it is logged in.".to_string())?;
    Ok(Login { logged_in: status["loggedIn"].as_bool().unwrap_or(false), account: status["email"].as_str().map(str::to_string) })
}

/// The user's own Claude folder: what the default login uses, and what a new account shares its setup from.
fn default_config_dir() -> Result<std::path::PathBuf, String> {
    match std::env::var_os("CLAUDE_CONFIG_DIR") {
        Some(dir) => Ok(std::path::PathBuf::from(dir)),
        None => Ok(std::path::PathBuf::from(std::env::var_os("HOME").ok_or("HOME is not set")?).join(".claude")),
    }
}

#[tauri::command]
async fn list_accounts(state: State<'_, AppState>) -> Result<Vec<accounts::Account>, String> {
    Ok(state.accounts.list())
}

/// Adds a Claude account called `name`, with the user's own setup (CLAUDE.md, skills, plugins, hooks, history) shared into it.
/// It is signed in afterwards, with `account_login`.
#[tauri::command]
async fn add_account(state: State<'_, AppState>, name: String) -> Result<accounts::Account, String> {
    let from = default_config_dir()?;
    let accounts = state.accounts.clone();
    tauri::async_runtime::spawn_blocking(move || accounts.create(&name, Some(&from))).await.map_err(|e| e.to_string())?
}

/// Takes an account out: its login (best effort) and its folder, never the user's own setup it shares.
#[tauri::command]
async fn remove_account(state: State<'_, AppState>, claude_path: String, id: String) -> Result<(), String> {
    if let Ok(dir) = state.accounts.dir_for(&id) {
        // A chat that is open on it would lose its login under it.
        if state.slots.uses_config_dir(&dir) {
            return Err("A chat is open on this account. Close it first, then remove the account.".into());
        }
        let path_env = login_path(&state).await;
        let mut cmd = tokio::process::Command::new(&claude_path);
        cmd.args(["auth", "logout"]).env("CLAUDE_CONFIG_DIR", &dir).stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null()).kill_on_drop(true);
        if let Some(path) = path_env {
            cmd.env("PATH", path);
        }
        // Signed out before its folder goes: a login left behind would be found again by a new account of the same name. An
        // account that was never signed in has nothing to sign out of, which `claude` reports as a failure too, so that is told apart.
        let signed_in = auth_status(&claude_path, login_path(&state).await, Some(&dir)).await.map(|l| l.logged_in).unwrap_or(true);
        if signed_in {
            let out = tokio::time::timeout(std::time::Duration::from_secs(15), cmd.status()).await;
            if !matches!(out, Ok(Ok(s)) if s.success()) {
                return Err("Couldn't sign this account out, so it was kept. Try again, or run `claude auth logout` with CLAUDE_CONFIG_DIR set to its folder.".into());
            }
        }
    }
    let accounts = state.accounts.clone();
    tauri::async_runtime::spawn_blocking(move || accounts.remove(&id)).await.map_err(|e| e.to_string())?
}

/// Signs account `id` in: `claude auth login` on its folder opens the browser and waits for the sign-in to finish.
#[tauri::command]
async fn account_login(state: State<'_, AppState>, claude_path: String, id: String) -> Result<Login, String> {
    let dir = state.accounts.dir_for(&id)?;
    let path_env = login_path(&state).await;
    let mut cmd = tokio::process::Command::new(&claude_path);
    // Claude opens the browser itself and waits for it to come back; its output is kept to say why when it doesn't. Its keys
    // from Lantern's own environment are taken out: it signs in this account, not the default's key.
    cmd.args(["auth", "login"]).env("CLAUDE_CONFIG_DIR", &dir).stdin(std::process::Stdio::null()).stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::piped()).kill_on_drop(true);
    for k in ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN"] {
        cmd.env_remove(k);
    }
    if let Some(path) = &path_env {
        cmd.env("PATH", path);
    }
    // Someone has to finish the sign-in in the browser: a few minutes, and then the wait is dropped and claude stopped.
    let out = tokio::time::timeout(std::time::Duration::from_secs(300), cmd.output())
        .await
        .map_err(|_| "The sign-in wasn't finished in the browser. Try again.".to_string())?
        .map_err(|e| e.to_string())?;
    if !out.status.success() {
        let said = String::from_utf8_lossy(&[out.stderr.as_slice(), out.stdout.as_slice()].concat()).trim().chars().rev().take(300).collect::<String>().chars().rev().collect::<String>();
        return Err(if said.is_empty() { "The sign-in didn't finish. Try again.".into() } else { format!("The sign-in didn't finish: {said}") });
    }
    auth_status(&claude_path, path_env, Some(&dir)).await
}

/// An agent CLI the window can offer for a chat: what it can do, the models it takes, and where its program is (always None
/// for Claude Code, which the window has already found; another provider is listed only when its program is).
#[derive(serde::Serialize)]
struct ProviderListing {
    #[serde(flatten)]
    info: ProviderInfo,
    models: Vec<String>,
    binary: Option<String>,
    /// For a gateway: the endpoint this is (each one the user set up is its own choice); None for every CLI.
    endpoint: Option<EndpointRef>,
}

#[derive(serde::Serialize)]
struct EndpointRef {
    id: String,
    name: String,
    /// What its server holds in one conversation, for the window's meter before a turn has said.
    context_tokens: Option<u32>,
}

/// Every provider the window may start a chat on: Claude Code, then each other whose CLI is installed, then each endpoint the
/// user has set up (run by Claude Code, which the window has found: they have no program of their own to point at).
#[tauri::command]
async fn list_providers(state: State<'_, AppState>) -> Result<Vec<ProviderListing>, String> {
    let endpoints = state.endpoints.list();
    let conversations = state.conversations.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let home = std::env::var_os("CODEX_HOME").map(std::path::PathBuf::from).or_else(||std::env::var_os("HOME").map(|h|std::path::PathBuf::from(h).join(".codex")));
        if let Some(home) = home { conversations.import_codex(&home.join("sessions")); }
        let mut all: Vec<ProviderListing> = ProviderId::all()
            .into_iter()
            .filter_map(|id| {
                let models = id.provider().models().iter().map(|m| m.to_string()).collect();
                let binary = id.provider().locate(None).ok().map(|p| p.display().to_string());
                binary.is_some().then(|| ProviderListing { info: id.info(), models, binary, endpoint: None })
            })
            .collect();
        if all.iter().any(|p| p.info.id == ProviderId::Claude) {
            all.extend(endpoints.into_iter().map(|e| ProviderListing { info: ProviderInfo { id: ProviderId::Gateway, capabilities: endpoint_capabilities(e.auto_mode, e.bypass_permissions) }, models: e.models, binary: None, endpoint: Some(EndpointRef { id: e.id, name: e.name, context_tokens: e.context_tokens }) }));
        }
        all
    })
    .await
    .map_err(|e| e.to_string())
}

/// An endpoint as Settings shows it: what was saved, and whether its key variable is set in the login shell (None: it has none).
#[derive(serde::Serialize)]
struct EndpointStatus {
    #[serde(flatten)]
    endpoint: endpoints::Endpoint,
    key_set: Option<bool>,
    /// A key is saved for it in Settings (it is never sent back).
    saved_key: bool,
}

#[tauri::command]
async fn list_endpoints(state: State<'_, AppState>) -> Result<Vec<EndpointStatus>, String> {
    let endpoints = state.endpoints.list();
    let saved: Vec<String> = state.provider_keys.state().endpoint_keys;
    tauri::async_runtime::spawn_blocking(move || {
        endpoints
            .into_iter()
            .map(|endpoint| {
                let key_set = endpoint.key_env.as_deref().map(|name| cli_locator::login_shell_var(name).is_some());
                let saved_key = saved.contains(&endpoint.id);
                EndpointStatus { endpoint, key_set, saved_key }
            })
            .collect()
    })
    .await
    .map_err(|e| e.to_string())
}

/// Saves the whole list (see EndpointStore::replace): an error is in words for the form.
#[tauri::command]
async fn save_endpoints(state: State<'_, AppState>, endpoints: Vec<endpoints::Endpoint>) -> Result<Vec<endpoints::Endpoint>, String> {
    let before = state.endpoints.list();
    let keyed = state.provider_keys.state().endpoint_keys;
    // A saved key goes only to an address it is allowed to (https, or this Mac's own network).
    for e in &endpoints {
        if keyed.contains(&e.id) {
            endpoints::key_allowed_for(&e.url).map_err(|why| format!("{}: {why} Remove its saved key first, or keep an address a key may go to.", e.name))?;
        }
    }
    let saved = state.endpoints.replace(endpoints)?;
    // An endpoint that was removed takes its saved key with it (from the Keychain too), and one that moved to another address
    // loses it: a saved key is only sent to the address it was saved for.
    let keys = state.provider_keys.clone();
    let keep: Vec<String> = saved.iter().map(|e| e.id.clone()).collect();
    let moved = endpoints::keys_to_drop(&before, &saved, &keyed);
    tauri::async_runtime::spawn_blocking(move || {
        keys.forget_endpoints_except(&keep);
        for id in moved {
            let _ = keys.clear_endpoint_key(&id);
        }
    })
    .await
    .map_err(|e| e.to_string())?;
    // Threads on an endpoint whose address changed sleep, so their next message wakes on the address and key saved now.
    for id in endpoints::moved_endpoints(&before, &saved) {
        state.orchestra.sleep_idle_on(&id).await;
    }
    Ok(saved)
}

/// What Settings shows of the API keys: which providers run on a key, and which keys exist. Never a key.
#[tauri::command]
fn provider_auth_state(state: State<'_, AppState>) -> provider_keys::AuthState {
    state.provider_keys.state()
}

/// Whether Hermes Agent is installed, and whether it runs on the user's Claude subscription (see hermes.rs).
#[tauri::command]
async fn hermes_status(state: State<'_, AppState>) -> Result<hermes::HermesStatus, String> {
    let path = login_path(&state).await;
    let found = tauri::async_runtime::spawn_blocking(cli_locator::locate_hermes).await.map_err(|e| e.to_string())?;
    Ok(hermes::status(found.ok().as_deref(), path.as_deref()).await)
}

/// Sets Hermes Agent to run on the user's Claude subscription through its plugin, or back off it.
#[tauri::command]
async fn hermes_set(state: State<'_, AppState>, on: bool) -> Result<hermes::HermesStatus, String> {
    let path = login_path(&state).await;
    let found = tauri::async_runtime::spawn_blocking(cli_locator::locate_hermes).await.map_err(|e| e.to_string())??;
    hermes::set(&found, on, path.as_deref()).await
}

/// Saves Claude Code's API key in the Keychain. The key is not sent back.
#[tauri::command]
async fn provider_claude_key_set(state: State<'_, AppState>, key: String) -> Result<provider_keys::AuthState, String> {
    let keys = state.provider_keys.clone();
    tauri::async_runtime::spawn_blocking(move || keys.set_claude_key(&key)).await.map_err(|e| e.to_string())??;
    Ok(state.provider_keys.state())
}

#[tauri::command]
async fn provider_claude_key_clear(state: State<'_, AppState>) -> Result<provider_keys::AuthState, String> {
    let keys = state.provider_keys.clone();
    tauri::async_runtime::spawn_blocking(move || keys.clear_claude_key()).await.map_err(|e| e.to_string())??;
    Ok(state.provider_keys.state())
}

/// Claude Code on its API key (true) or its own sign-in. New chats follow it; a running chat keeps what it started with.
#[tauri::command]
fn provider_claude_use_key(state: State<'_, AppState>, on: bool) -> Result<provider_keys::AuthState, String> {
    state.provider_keys.set_claude_use_key(on)?;
    Ok(state.provider_keys.state())
}

/// Saves an endpoint's key in the Keychain (it wins over the variable the endpoint names). Only for an endpoint that is saved, and
/// only over https or to this Mac's own network.
#[tauri::command]
async fn endpoint_key_set(state: State<'_, AppState>, id: String, key: String) -> Result<provider_keys::AuthState, String> {
    let endpoint = state.endpoints.get(&id).ok_or("Save the endpoint first, then its key.")?;
    endpoints::key_allowed_for(&endpoint.url)?;
    let keys = state.provider_keys.clone();
    let sleep = id.clone();
    tauri::async_runtime::spawn_blocking(move || keys.set_endpoint_key(&id, &key)).await.map_err(|e| e.to_string())??;
    // Idle threads on it sleep, so their next message wakes on this key: a running agent keeps the one it started with.
    state.orchestra.sleep_idle_on(&sleep).await;
    Ok(state.provider_keys.state())
}

#[tauri::command]
async fn endpoint_key_clear(state: State<'_, AppState>, id: String) -> Result<provider_keys::AuthState, String> {
    let keys = state.provider_keys.clone();
    let sleep = id.clone();
    tauri::async_runtime::spawn_blocking(move || keys.clear_endpoint_key(&id)).await.map_err(|e| e.to_string())??;
    state.orchestra.sleep_idle_on(&sleep).await;
    Ok(state.provider_keys.state())
}

/// The hosted providers (DeepSeek and the like) and whether each is connected. Never a key.
#[tauri::command]
fn hosted_provider_list(state: State<'_, AppState>) -> Vec<hosted_providers::HostedStatus> {
    hosted_providers::statuses(&state.endpoints, &state.provider_keys.state().endpoint_keys)
}

/// Connects a hosted provider: makes its endpoint if the user has none at its address (the others are left alone), and saves the
/// key for it in the Keychain. The key is checked first, so a bad paste leaves nothing behind.
#[tauri::command]
async fn hosted_provider_connect(state: State<'_, AppState>, id: String, key: String) -> Result<Vec<hosted_providers::HostedStatus>, String> {
    let provider = hosted_providers::find(&id).ok_or("That provider isn't one Lantern knows.")?;
    let key = provider_keys::clean_key(&key)?;
    let endpoint = provider.ensure_endpoint(&state.endpoints)?;
    endpoints::key_allowed_for(&endpoint.url)?;
    let keys = state.provider_keys.clone();
    let endpoint_id = endpoint.id;
    let sleep = endpoint_id.clone();
    tauri::async_runtime::spawn_blocking(move || keys.set_endpoint_key(&endpoint_id, &key)).await.map_err(|e| e.to_string())??;
    state.orchestra.sleep_idle_on(&sleep).await;
    Ok(hosted_provider_list(state))
}

/// Forgets a hosted provider's key. Its endpoint stays, with no key, until the user removes it in Endpoints.
#[tauri::command]
async fn hosted_provider_disconnect(state: State<'_, AppState>, id: String) -> Result<Vec<hosted_providers::HostedStatus>, String> {
    let provider = hosted_providers::find(&id).ok_or("That provider isn't one Lantern knows.")?;
    if let Some(endpoint) = provider.existing(&state.endpoints) {
        let keys = state.provider_keys.clone();
        let sleep = endpoint.id.clone();
        tauri::async_runtime::spawn_blocking(move || keys.clear_endpoint_key(&endpoint.id)).await.map_err(|e| e.to_string())??;
        state.orchestra.sleep_idle_on(&sleep).await;
    }
    Ok(hosted_provider_list(state))
}

/// Asks an endpoint what models it serves, for the Fetch button: with its key if it names one that is set.
#[tauri::command]
async fn fetch_endpoint_models(state: State<'_, AppState>, url: String, key_env: Option<String>, endpoint_id: Option<String>) -> Result<endpoints::Served, String> {
    // The same checks as saving it: only an http or https URL, and a key only over https or a local network.
    let probe = endpoints::clean(endpoints::Endpoint { id: String::new(), name: "probe".into(), url, key_env, models: vec![], auto_mode: false, bypass_permissions: false, context_tokens: None, lean: false, threads: false })?;
    // A key saved for the endpoint (by its id) wins over a named variable, as it does when a chat starts.
    let saved = match endpoint_id.as_deref() {
        Some(id) => state.provider_keys.endpoint_key(id)?,
        None => None,
    };
    if saved.is_some() {
        endpoints::key_allowed_for(&probe.url)?;
        // A saved key is only ever sent to the address it was saved for: an address typed since, not saved yet, is not that one.
        let stored = endpoint_id.as_deref().and_then(|id| state.endpoints.get(id)).map(|e| e.url);
        endpoints::saved_key_address_ok(stored.as_deref(), &probe.url)?;
    }
    let key = match (saved, probe.key_env.clone()) {
        (Some(k), _) => Some(k),
        (None, None) => None,
        (None, Some(name)) => {
            let value = tauri::async_runtime::spawn_blocking(move || cli_locator::login_shell_var(&name)).await.ok().flatten();
            Some(endpoints::Secret::new(value.ok_or_else(|| format!("{} isn't set in your login shell.", probe.key_env.as_deref().unwrap_or("The key")))?))
        }
    };
    endpoints::fetch_models(&probe.url, key.as_ref()).await
}

#[tauri::command]
async fn start_session(app: AppHandle, state: State<'_, AppState>, slot: String, claude_path: String, folder: String, settings: Settings) -> Result<ProviderInfo, String> {
    // A new conversation in the chat counts its automatic turns afresh: its run is the conversation's (see auto_turns.rs), and
    // the one it leaves keeps its own (after a window reload this slot may have held another chat's conversation).
    let started = start_agent(&app, &state, &slot, claude_path, folder, settings).await;
    // Up or not, a message sent to it no longer waits for it (see agent_up).
    state.remote.started(&slot);
    started
}

async fn start_agent(app: &AppHandle, state: &State<'_, AppState>, slot: &str, claude_path: String, folder: String, settings: Settings) -> Result<ProviderInfo, String> {
    let (app, slot) = (app.clone(), slot.to_string());
    let s = slot_for(&app, state, &slot)?;
    give_highlights(&state.highlights_wanted, &slot, &s, None);
    give_widgets(&state.widgets_told, &slot, &s, None);
    let asked = settings.mode;
    let cfg = new_config(state, &s, claude_path, folder, settings, None).await?;
    enroll(state, &slot, &s, &cfg.helper.role);
    let provider = chat_info(&cfg);
    let lowered = cfg.mode != asked;
    launch(&app, &slot, &s, cfg, Start::New).await?;
    // A new conversation: its first message carries the pre-hook (see hooks.rs).
    s.hooks.arm_pre();
    if lowered {
        told_ask(&app, &slot);
    }
    menu::refresh_recent(&app).await;
    Ok(provider)
}

#[tauri::command]
fn conversation_metadata(state: State<'_, AppState>, session_id: String) -> Option<String> {
    state.conversations.head(&session_id).map(|c| c.endpoint.map(|e| format!("gateway:{e}")).unwrap_or_else(||c.provider.name().into()))
}

/// One settings contract for desktop and paired phones. Operations are executed by the
/// backend, never translated into another provider's slash commands by a client.
async fn conversation_settings_inner(app: &AppHandle, slot: &str, change: Option<serde_json::Value>) -> Result<serde_json::Value, String> {
    let state = app.state::<AppState>();
    let s = state.slots.get(slot)?;
    let _control = s.control.lock().await;
    let mut cfg = s.config.lock().unwrap().clone().ok_or("No chat is open")?;
    if let Some(change) = change {
        let object = change.as_object().ok_or("Settings must be an object")?;
        if object.is_empty() || object.keys().any(|k| !["provider", "model", "effort"].contains(&k.as_str())) { return Err("Unknown conversation setting".into()); }
        for key in ["model", "effort"] { if let Some(v) = object.get(key) { if !v.is_null() && !v.is_string() { return Err(format!("{key} must be text or null")); } } }
        if object.get("provider").is_some_and(|v| !v.is_string()) { return Err("Provider must be an id".into()); }
        if let Some(v) = object.get("model") { checked_model(v.as_str().map(str::to_string))?; }
        if let Some(v) = object.get("effort") { checked_effort(v.as_str().map(str::to_string))?; }
        if state.remote.hub.has_background(slot) { return Err("This chat has background tasks. Stop them before changing its provider or settings.".into()); }
        let info = state.remote.hub.chat(slot).ok_or("This chat is not open")?;
        if !matches!(info.status, remote::hub::ChatStatus::Idle) { return Err("Wait until this chat has finished before changing it.".into()); }
        let current_id = cfg.endpoint.as_ref().map(|e|format!("gateway:{}",e.id)).unwrap_or_else(||cfg.provider.name().into());
        let switching_provider = change.get("provider").and_then(|v|v.as_str()).is_some_and(|id|id != current_id);
        if let Some(id) = change.get("provider").and_then(|v| v.as_str()).filter(|_|switching_provider) {
            let (provider, endpoint) = match id.strip_prefix("gateway:") {
                Some(id) => (ProviderId::Gateway, Some(id.to_string())),
                None => (serde_json::from_value::<ProviderId>(serde_json::json!(id)).map_err(|_| "Unknown provider")?, None),
            };
            let leads = cfg.helper.role == Role::Main;
            if let Some(why) = move_refused(&cfg.helper.role, provider) { return Err(why.into()); }
            if leads {
                lead_provider(provider)?;
                // Its threads still following it to another Claude account (a thread under a Claude coordinator is on its
                // account once it has moved): as the window says, so a phone is told and not let through.
                // Only one that runs: an asleep or stopped one starts on the account when it does, whatever it was last on.
                let running = |ts: &Slot| ts.session.try_lock().map(|g| g.as_ref().is_some_and(|x| x.is_running())).unwrap_or(true);
                let threads: Vec<(ProviderId, Option<std::path::PathBuf>)> = state.orchestra.workers_of(slot).iter().filter_map(|t| {
                    let ts = state.slots.get(t).ok().filter(|ts| running(ts))?;
                    let cfg = ts.config.lock().unwrap().as_ref().map(|c| (c.provider, c.config_dir.clone()));
                    cfg
                }).collect();
                if threads_moving(cfg.provider, cfg.config_dir.as_deref(), &threads) {
                    return Err("This chat's threads are still moving to its account. Change its provider once they've moved.".into());
                }
            }
            let binary = if provider == ProviderId::Gateway { ProviderId::Claude } else { provider }.provider().locate(None)?;
            let conversation_id = info.session_id.clone().ok_or("Send a message before switching this chat")?;
            // Looked up before the lock, as `launch` does: a coordinator is told which providers its threads may run on.
            let providers = if leads { available_providers(provider).await } else { vec![] };
            // So is what must not go to the new provider of the endpoints it ran on.
            let ran_on = state.conversations.ran_on(slot);
            let private = private_of(&state.endpoints, &state.provider_keys, cfg.endpoint.clone(), &ran_on).await?;
            // Held from the look at whether it is at rest until the new agent is up, as an account move does: a thread's note that
            // comes meanwhile waits for the new agent, and the conversation read under it is all there is (a turn can't end in
            // between and be left out of the handoff).
            let mut session = s.session.lock().await;
            if !resting(&state.remote.hub, slot, &s) {
                return Err("This chat just started on something, so its provider wasn't changed. Try again once it's done.".into());
            }
            let mut chat = conversation_in(&state, &mut session, &cfg, conversation_id).await?;
            let previous_chat = chat.clone();
            let asked = |key: &str| change.get(key).and_then(|v| v.as_str()).map(str::to_string);
            let there = if provider == ProviderId::Gateway { Some(gateway_for(&state, endpoint.as_deref(), asked("model"), &cfg.folder).await?) } else { None };
            move_to(&mut cfg, provider, binary, there, asked("model"), asked("effort"), worker_ceiling(&state, slot))?;
            // Its helper as the new provider's: what it may publish, and a coordinator's job and the providers its threads may use.
            cfg.helper = helper_again(&s, &cfg, cfg.helper.role.clone())?;
            if leads {
                cfg.helper.providers = providers;
            }
            // Context is data from the earlier conversation, not a new user instruction.
            let threads = if leads { state.orchestra.roster(slot) } else { String::new() };
            let handoff = conversations::handoff_note(&handoff_lead(&threads), &chat.handoff(handoff_room(&cfg), &private));
            cfg.helper.project_notes = conversations::notes_with(cfg.helper.project_notes.as_deref(), Some(&handoff));
            chat.handoff = Some(handoff);
            chat.moved_to(provider, cfg.endpoint.as_ref().map(|e| e.id.clone()));
            // Its threads stay on their own providers, but never freer than it now allows (its new provider may have no Auto):
            // lowered first, while it is held, so none is ever above it. One mid-turn isn't cut off, and one that can't be
            // restarted lower stops the switch: either way it is said, and nothing has changed.
            // From here a thread that starts or wakes (asleep in the window, or started after the list below was taken) is capped
            // to what the coordinator will allow on its new provider; put back if the switch doesn't happen.
            let ahead = leads.then(|| CeilingAhead::show(&s.config, &cfg));
            if leads {
                let ceiling = args::worker_mode(cfg.mode, cfg.auto_approve, &chat_capabilities(&cfg));
                let threads: Vec<(String, String, bool, bool)> = state.orchestra.workers_of(slot).into_iter().map(|t| {
                    let name = state.remote.hub.chat(&t).and_then(|c| c.title).unwrap_or_else(|| t.clone());
                    let rest = state.slots.get(&t).map(|ts| resting(&state.remote.hub, &t, &ts)).unwrap_or(true);
                    let above = above_ceiling(&state, &t, ceiling);
                    (t, name, above, rest)
                }).collect();
                // Each one is checked again under its own session, right before it is restarted (a message may have reached it
                // since, or while the ones before it restarted), and held through its restart.
                let name_of = |thread: &str| threads.iter().find(|(t, ..)| t == thread).map_or_else(|| thread.to_string(), |(_, n, ..)| n.clone());
                let mut lowered = Vec::new();
                for thread in threads_to_lower(&threads)? {
                    if let Err(why) = lower_worker_checked(app, &state, &thread, ceiling, true).await {
                        return Err(switch_refused(&name_of(&thread), why, &lowered));
                    }
                    lowered.push(name_of(&thread));
                }
            }
            state.conversations.attach(slot, chat);
            on_leads_account(&state, slot, &mut cfg);
            if let Err(e) = launch_held(app, slot, &s, session, cfg.clone(), Start::Again).await { state.conversations.attach(slot, previous_chat); return Err(e); }
            if let Some(ahead) = ahead {
                ahead.keep();
                // Once more, over every thread it has now: one that started or woke while it switched, or that the list above
                // missed, is no freer than it.
                let ceiling = main_ceiling(&state, slot);
                for thread in state.orchestra.workers_of(slot) {
                    lower_worker(app, &state, &thread, ceiling).await;
                }
            }
        }
        if let Some(model) = change.get("model").filter(|_|!switching_provider) {
            let model = checked_model(model.as_str().map(str::to_string))?;
            s.session.lock().await.as_mut().ok_or("The agent stopped")?.set_model(model.as_deref()).await?;
            cfg.model = model;
        }
        if let Some(effort) = change.get("effort").filter(|_|!switching_provider) {
            if !capabilities_of(cfg.provider).supports_effort && !effort.is_null() { return Err("This provider has no effort setting".into()); }
            cfg.effort = checked_effort(effort.as_str().map(str::to_string))?;
            let in_band = s.session.lock().await.as_mut().ok_or("The agent stopped")?.set_effort(cfg.effort.as_deref());
            if !in_band && capabilities_of(cfg.provider).supports_effort {
                cfg.resume = s.session.lock().await.as_ref().and_then(|s| s.session_id());
                on_leads_account(&state, slot, &mut cfg);
                launch(app, slot, &s, cfg.clone(), Start::Again).await?;
            }
        }
        *s.config.lock().unwrap() = Some(cfg.clone());
        state.conversations.configure(slot, &cfg);
        let provider = chat_info(&cfg);
        let id = cfg.endpoint.as_ref().map(|e| format!("gateway:{}", e.id)).unwrap_or_else(|| cfg.provider.name().into());
        let _ = app.emit("conversation-configured", serde_json::json!({"slot":slot,"provider":{"id":id,"capabilities":provider.capabilities},"moved":switching_provider,"mode":cfg.mode,"autoApprove":cfg.auto_approve,"model":cfg.model,"effort":cfg.effort}));
        let name = cfg.endpoint.as_ref().and_then(|e|state.endpoints.get(&e.id)).map(|e|e.name).unwrap_or_else(||cfg.provider.display_name().into());
        state.remote.hub.set_provider(slot, (cfg.provider != ProviderId::Claude).then_some(name.as_str()));
    }
    let id = cfg.endpoint.as_ref().map(|e| format!("gateway:{}",e.id)).unwrap_or_else(||cfg.provider.name().into());
    let offered = s.models.lock().unwrap().clone();
    let levels = offered.iter().find(|m|Some(m.value.as_str()) == cfg.model.as_deref()).or_else(||offered.first()).map(|m|m.effort_levels.clone()).unwrap_or_default();
    let models = if let Some(e) = &cfg.endpoint { state.endpoints.get(&e.id).map(|e|e.models).unwrap_or_default() } else if offered.is_empty() { cfg.provider.provider().models().iter().map(|s|s.to_string()).collect() } else { offered.iter().filter(|m|m.value != "default").map(|m|m.value.clone()).collect() };
    serde_json::to_value(conversations::ConversationConfiguration { provider: id, capabilities: chat_capabilities(&cfg), model: cfg.model, effort: cfg.effort, models, effort_levels: levels }).map_err(|e|e.to_string())
}

#[tauri::command]
async fn conversation_settings(app: AppHandle, slot: String, change: Option<serde_json::Value>) -> Result<serde_json::Value, String> { conversation_settings_inner(&app, &slot, change).await }

/// A chat's durable conversation: the one Lantern keeps, or one made now from the provider's own transcript.
async fn conversation_of(state: &AppState, s: &Arc<Slot>, cfg: &SessionConfig, conversation_id: String) -> Result<conversations::Conversation, String> {
    let mut session = s.session.lock().await;
    conversation_in(state, &mut session, cfg, conversation_id).await
}

/// `conversation_of`, by a caller that holds the chat's `session`.
async fn conversation_in(state: &AppState, session: &mut Option<Session>, cfg: &SessionConfig, conversation_id: String) -> Result<conversations::Conversation, String> {
    if let Some(c) = state.conversations.go_on_with(&conversation_id)? {
        return Ok(c);
    }
    let native = session.as_ref().and_then(|s| s.session_id()).unwrap_or(conversation_id.clone());
    let events = if cfg.provider.reads_transcript_from_agent() {
        session.as_mut().ok_or("The agent stopped")?.transcript().await?
    } else {
        let root = projects_root()?;
        let path = history::transcript_path_with_aliases(&root, &cfg.folder, &aliases_for(state, &cfg.folder.to_string_lossy()), &native)?;
        history::replay(&path).events
    };
    Ok(conversations::Conversation { id: conversation_id, native_id: native, model: cfg.model.clone(), effort: cfg.effort.clone(), folder: cfg.folder.display().to_string(), provider: cfg.provider, endpoint: cfg.endpoint.as_ref().map(|e| e.id.clone()), picked: false, ran_on: vec![], past_ids: vec![], afresh: false, handoff: None, auto: Default::default(), updated_ms: remote::now_ms(), events: events.iter().map(conversations::encode).collect() })
}

/// Continues a long chat in a fresh session of the same provider, with only the words of the conversation carried over (as a
/// provider switch does): every message then sends that, not the whole history with its tool output. The chat keeps its
/// messages on screen and its conversation in Lantern.
#[tauri::command]
async fn continue_fresh(app: AppHandle, state: State<'_, AppState>, slot: String) -> Result<(), String> {
    let s = state.slots.get(&slot)?;
    let _control = s.control.lock().await;
    let mut cfg = s.config.lock().unwrap().clone().ok_or("No chat is open")?;
    if state.remote.hub.has_background(&slot) {
        return Err("This chat has background tasks. Stop them before continuing it fresh.".into());
    }
    let info = state.remote.hub.chat(&slot).ok_or("This chat is not open")?;
    if !matches!(info.status, remote::hub::ChatStatus::Idle) {
        return Err("Wait until this chat has finished before continuing it fresh.".into());
    }
    if !matches!(cfg.helper.role, Role::Normal) || !state.orchestra.workers_of(&slot).is_empty() {
        return Err("A team's chats can't be continued fresh: Compact them instead.".into());
    }
    let conversation_id = info.session_id.clone().ok_or("Send a message before continuing this chat fresh")?;
    let mut chat = conversation_of(&state, &s, &cfg, conversation_id).await?;
    let previous_chat = chat.clone();
    // The worktree it works in carries over too: the new session keeps the slot (so the Changes pane stays on it), but
    // not the tool calls that told Claude where it was.
    let worktree = { let s = s.clone(); tauri::async_runtime::spawn_blocking(move || s.work_folder()).await.ok().flatten() };
    let lead = format!("Conversation continued in a fresh session, with only its words carried over.{}", worktree.map(|w| format!(" {}", workdir::handoff_line(&w))).unwrap_or_default());
    // Its provider may not be the one it said all of this on.
    let private = private_of(&state.endpoints, &state.provider_keys, cfg.endpoint.clone(), &chat.ran_on).await?;
    refresh_endpoint_flags(&state.endpoints, &mut cfg);
    let lowered = cap_mode(&mut cfg, worker_ceiling(&state, &slot));
    let handoff = conversations::handoff_note(&lead, &chat.handoff(handoff_room(&cfg), &private));
    cfg.resume = None;
    cfg.helper.project_notes = conversations::notes_with(cfg.helper.project_notes.as_deref(), Some(&handoff));
    chat.handoff = Some(handoff);
    chat.afresh = true;
    state.conversations.attach(&slot, chat);
    on_leads_account(&state, &slot, &mut cfg);
    if let Err(e) = launch(&app, &slot, &s, cfg.clone(), Start::Again).await {
        state.conversations.attach(&slot, previous_chat);
        return Err(e);
    }
    *s.config.lock().unwrap() = Some(cfg.clone());
    state.conversations.configure(&slot, &cfg);
    if lowered {
        told_ask(&app, &slot);
    }
    Ok(())
}

/// `typed`: who typed `/compact` or `/clear` in the box (a phone's id, or remote::SENT_BY_DESKTOP), when it was typed rather
/// than picked from a menu. A typed /compact is shown as the user's message, like any other, once the chat can take it.
async fn conversation_action_inner(app: &AppHandle, slot: &str, action: &str, typed: Option<&str>) -> Result<(), String> {
    let state = app.state::<AppState>();
    let s = state.slots.get(slot)?;
    let _control = s.control.lock().await;
    if state.remote.hub.has_background(slot) { return Err("This chat has background tasks. Stop them before clearing it.".into()); }
    let info = state.remote.hub.chat(slot).ok_or("This chat is not open")?;
    match info.status {
        remote::hub::ChatStatus::Idle => {}
        remote::hub::ChatStatus::Working => return Err("Wait until the chat has finished, or stop it.".into()),
        remote::hub::ChatStatus::NeedsYou => return Err("This chat is waiting on you. Answer it or stop it first.".into()),
        remote::hub::ChatStatus::Asleep | remote::hub::ChatStatus::Ended => return Err("This chat isn't running. Open it to start it again first.".into()),
    }
    match action {
        "compact" => {
            let mut session = s.session.lock().await;
            let session = session.as_mut().ok_or("The agent stopped")?;
            // Told only once it has gone: a message makes the chat busy until its turn ends, and one that didn't go has no turn.
            // The phone that typed it waits for this copy (and says why when it didn't go); the window shows a phone's, and
            // its own already (see remote::for_window). Compacting takes a minute or so, with nothing else to say so.
            session.compact().await?;
            if let Some(by) = typed {
                publish(app, slot, ui_event::UiEvent::UserText { text: "/compact".into(), at: now_ms(), sent_by: Some(by.to_string()), images: 0, record: None });
            }
            publish(app, slot, ui_event::UiEvent::Compacting);
            Ok(())
        },
        "clear" => {
            let mut cfg = s.config.lock().unwrap().clone().ok_or("No chat is open")?;
            cfg.resume = None;
            cfg.helper.project_notes = conversations::notes_with(cfg.helper.project_notes.as_deref(), None);
            let running = is_running(s.session.lock().await.as_ref());
            if !running {
                on_saved_endpoint(&state, &mut cfg).await?;
            }
            refresh_endpoint_flags(&state.endpoints, &mut cfg);
            let lowered = cap_mode(&mut cfg, worker_ceiling(&state, slot));
            let ceiling = args::worker_mode(cfg.mode, cfg.auto_approve, &chat_capabilities(&cfg));
            launch(app, slot, &s, cfg, Start::New).await?;
            state.conversations.set_handoff(slot, None);
            s.hooks.arm_pre();
            if lowered {
                told_ask(app, slot);
            }
            if state.orchestra.is_main(slot) {
                for worker in state.orchestra.workers_of(slot) {
                    lower_worker(app, &state, &worker, ceiling).await;
                }
            }
            Ok(())
        },
        _ => Err("Unknown conversation operation".into()),
    }
}
#[tauri::command]
async fn conversation_action(app: AppHandle, slot: String, action: String) -> Result<(), String> { conversation_action_inner(&app, &slot, &action, None).await }

/// The role a chat has after its Workflow is set to Team (`team` true) or to another (false): a chat becomes the Lead of a
/// team, or stops being one. A worker keeps its role (its Workflow is its Lead's to set), and `team` None leaves it as it is.
/// Stopping being a Lead is refused while it has agents, which would be left with nobody to report to.
/// A coordinator starts threads with Lantern's tools, so it runs on a provider they reach (Capabilities::can_lead_team); the
/// window never asks for another, and this keeps anything else from.
fn lead_provider(provider: ProviderId) -> Result<(), String> {
    if capabilities_of(provider).can_lead_team {
        Ok(())
    } else {
        Err(format!("A chat on {} can't start threads: Lantern's thread tools don't reach it.", provider.display_name()))
    }
}

/// `thread`: the chat is a thread (one the user moved under a coordinator runs as Role::Normal): it never becomes a lead.
fn role_after(role: &Role, team: Option<bool>, agents: usize, thread: bool) -> Result<Role, String> {
    match (role, team) {
        (Role::Worker { .. }, _) | (_, None) => Ok(role.clone()),
        (_, Some(true)) if thread => Ok(role.clone()),
        (_, Some(true)) => Ok(Role::Main),
        (Role::Main, Some(false)) if agents > 0 => Err("This chat still has threads. Close them first, then switch its Workflow.".into()),
        (_, Some(false)) => Ok(Role::Normal),
    }
}

/// Restarts a chat's claude on the same session (`--resume`), e.g. with new Permissions, Workflow or effort. `mode` and
/// `auto_approve` are the launch flags those make (Auto is `Auto`, or `Steps` with `auto_approve`); `team` is whether it can
/// start threads: true gives it the thread tools and instructions (its claude restarts with them, on the same conversation),
/// false takes them away (Step by step, which can't have threads), and None leaves its role alone.
#[tauri::command]
async fn restart_session(app: AppHandle, state: State<'_, AppState>, slot: String, mode: Mode, effort: Option<String>, auto_approve: Option<bool>, team: Option<bool>) -> Result<(), String> {
    let s = state.slots.get(&slot)?;
    let (running, running_id) = {
        let session = s.session.lock().await;
        (is_running(session.as_ref()), session.as_ref().and_then(|x| x.session_id()))
    };
    let mut cfg = s.config.lock().unwrap().clone().ok_or("No folder is open")?;
    let role = role_after(&cfg.helper.role, team, state.orchestra.workers_of(&slot).len(), state.orchestra.is_worker(&slot))?;
    if matches!(role, Role::Main) {
        lead_provider(cfg.provider)?;
    }
    cfg.mode = mode;
    cfg.effort = checked_effort(effort)?;
    if let Some(auto) = auto_approve {
        cfg.auto_approve = auto;
    }
    cfg.resume = running_id.or(cfg.resume);
    cfg.helper = helper_again(&s, &cfg, role.clone())?;
    cfg.path_env = login_path(&state).await;
    // One that isn't running starts afresh: at its endpoint's address and key as they are now, too.
    if !running {
        on_saved_endpoint(&state, &mut cfg).await?;
    }
    // An endpoint's Auto and bypass flags as saved now: switched off in Settings since the chat started, a restart doesn't
    // keep them. Its context size and lean the same, while it is still there.
    refresh_endpoint_flags(&state.endpoints, &mut cfg);
    // A worker asked for more freedom than its main agent allows gets what it allows (the window is told).
    let lowered = cap_mode(&mut cfg, worker_ceiling(&state, &slot));
    // What its threads may have under it (with its endpoint's Auto as it is saved, read above).
    let ceiling = args::worker_mode(cfg.mode, cfg.auto_approve, &chat_capabilities(&cfg));
    // What it ran with before, to tell Claude when that changed (see args::settings_note).
    let before = s.config.lock().unwrap().as_ref().map(|c| (c.mode, args::is_auto(c.mode, c.auto_approve), c.helper.role.clone()));
    let note = settings_changed(before, &cfg).then(|| args::settings_note(cfg.mode, cfg.auto_approve, &cfg.launch_helper()));
    launch(&app, &slot, &s, cfg, Start::Again).await?;
    if note.is_some() {
        *s.settings_note.lock().unwrap() = note;
    }
    // Registered as the Lead (or taken out of the team registry) once it runs as one; a worker's role never changes here.
    if team.is_some() && !matches!(role, Role::Worker { .. }) {
        enroll(&state, &slot, &s, &role);
    }
    if lowered {
        told_ask(&app, &slot);
    }
    // A worker never has more freedom than its main agent: when the main agent's mode is lowered, so are its workers'.
    if state.orchestra.is_main(&slot) {
        for worker in state.orchestra.workers_of(&slot) {
            lower_worker(&app, &state, &worker, ceiling).await;
        }
    }
    Ok(())
}

/// Moves a started Claude chat to another account (`account`: its id; None is the default login): its claude restarts on the
/// same session (`--resume`) with that account's folder. The conversation carries over because every account shares the user's
/// `projects/` folder (see accounts.rs); what the new account reads is the whole history again, from scratch in its cache.
/// A thread isn't moved by itself: it runs on its coordinator's account, and the window has each one follow once the coordinator
/// is there (see `orchestra_follow_account`).
/// Refused while the chat is in the middle of something: its threads go on meanwhile, and a note of theirs may have just given a
/// coordinator a turn. A note that comes during the restart waits for the new claude.
#[tauri::command]
async fn set_account(app: AppHandle, state: State<'_, AppState>, slot: String, account: Option<String>) -> Result<(), String> {
    let s = state.slots.get(&slot)?;
    let _control = s.control.lock().await;
    let path_env = login_path(&state).await;
    // Looked up before the lock, as `launch` does: only a chat that can start threads is told which providers they may run on.
    let leads = s.config.lock().unwrap().as_ref().is_some_and(|c| c.helper.role == Role::Main);
    let providers = if leads { available_providers(ProviderId::Claude).await } else { vec![] };
    // Held from the look at whether it is at rest until the new claude is up.
    let session = s.session.lock().await;
    let mut cfg = s.config.lock().unwrap().clone().ok_or("No folder is open")?;
    if cfg.provider != ProviderId::Claude {
        return Err("Only a chat on Claude Code has an account.".into());
    }
    // (Under a coordinator on another provider it follows nobody, and is moved like any chat.)
    if state.orchestra.is_worker(&slot) && lead_account(&state, &slot).is_none_or(|(provider, _)| provider == ProviderId::Claude) {
        return Err("A thread runs on its coordinator's account. Change the account in the coordinator's chat instead.".into());
    }
    // The account is looked up here, from the id the window sent (never a path); one that is gone is an error.
    cfg.config_dir = match account.as_deref() {
        Some(id) => Some(state.accounts.dir_for(id)?),
        None => None,
    };
    if !resting(&state.remote.hub, &slot, &s) {
        return Err("This chat just started on something, so it wasn't moved. Try again once it's done.".into());
    }
    cfg.resume = session.as_ref().and_then(|x| x.session_id()).or(cfg.resume);
    cfg.helper = helper_again(&s, &cfg, cfg.helper.role.clone())?;
    if cfg.helper.role == Role::Main {
        cfg.helper.providers = providers;
    }
    cfg.path_env = path_env;
    launch_held(&app, &slot, &s, session, cfg, Start::Again).await
}

/// Restarts a chat's claude on the same session with another preset: main model and effort, advisor, subagents' model.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn apply_preset(app: AppHandle, state: State<'_, AppState>, slot: String, model: Option<String>, effort: Option<String>, advisor: Option<String>, subagent_model: Option<String>, plugins_off: Option<bool>) -> Result<(), String> {
    let s = state.slots.get(&slot)?;
    let running_id = s.session.lock().await.as_ref().and_then(|x| x.session_id());
    let mut cfg = s.config.lock().unwrap().clone().ok_or("No folder is open")?;
    if cfg.provider == ProviderId::Gateway {
        return Err("A chat on an endpoint has no presets: it runs on the model it was started with.".into());
    }
    cfg.model = checked_model(model)?;
    cfg.effort = checked_effort(effort)?;
    cfg.advisor = checked_model(advisor)?;
    cfg.subagent_model = checked_model(subagent_model)?;
    cfg.plugins_off = plugins_off.unwrap_or(false);
    cfg.resume = running_id.or(cfg.resume);
    cfg.helper = helper_again(&s, &cfg, cfg.helper.role.clone())?;
    cfg.path_env = login_path(&state).await;
    let lowered = cap_mode(&mut cfg, worker_ceiling(&state, &slot));
    launch(&app, &slot, &s, cfg, Start::Again).await?;
    if lowered {
        told_ask(&app, &slot);
    }
    Ok(())
}

/// Stops a chat and forgets it. Closing one that doesn't exist is fine.
#[tauri::command]
async fn close_session(state: State<'_, AppState>, slot: String) -> Result<(), String> {
    // Before anything waits: the window's list without this chat must come after, to forget it.
    keep_highlights_of(&state, &slot);
    let ran = state.slots.get(&slot).ok().and_then(|s| s.config.lock().unwrap().as_ref().map(|c| (c.helper.role.clone(), c.folder.clone())));
    let left = state.orchestra.simulators_left(&slot, ran);
    state.orchestra.forget(&slot);
    state.asides.stop_slot(&slot).await;
    state.remote.hub.closed(&slot);
    if let Some(s) = state.slots.remove(&slot) {
        s.shut_down().await;
    }
    if let Some(folder) = left {
        state.rests.closed(&state.orchestra, &folder);
    }
    Ok(())
}

/// A chat and its threads, all at rest, go to sleep together (`slots`, the chat first): each is closed as by `close_session`,
/// and the worktrees of the threads are cleared of build output once their processes are gone.
#[tauri::command]
async fn sleep_team(state: State<'_, AppState>, slots: Vec<String>) -> Result<(), String> {
    for slot in &slots {
        keep_highlights_of(&state, slot);
    }
    // While the orchestra still knows them.
    state.orchestra.leave_to_rest(&state.rests, &slots);
    // The threads first, then the chat that knows them; all of them before anything here waits, so a chat opened again
    // meanwhile isn't the one that is closed.
    for slot in slots.iter().rev() {
        state.orchestra.forget(slot);
    }
    let closing: Vec<Arc<Slot>> = slots.iter().rev().filter_map(|slot| state.slots.remove(slot)).collect();
    for slot in slots.iter().rev() {
        state.asides.stop_slot(slot).await;
        state.remote.hub.closed(slot);
    }
    slots::shut_down_all(closing).await;
    state.rests.ring();
    Ok(())
}

/// Asks a side question about a chat (see aside.rs): the first question of side chat `aside` starts a read-only copy of the
/// chat's conversation, the rest follow up in it. The answer comes as `aside-event`s, never as the chat's own events.
/// `model`: what the side chat runs on; None is the chat's. Resolves to whether it has the chat's conversation to start from.
#[tauri::command]
async fn aside_ask(app: AppHandle, state: State<'_, AppState>, slot: String, aside: String, text: String, model: Option<String>) -> Result<bool, String> {
    let model = checked_model(model)?;
    let s = state.slots.get(&slot)?;
    let (provider, binary, folder, path_env, chat_model, config_dir) = {
        let cfg = s.config.lock().unwrap();
        let cfg = cfg.as_ref().ok_or("No folder is open")?;
        (cfg.provider, cfg.binary.clone(), cfg.folder.clone(), cfg.path_env.clone(), cfg.model.clone(), cfg.config_dir.clone())
    };
    if provider != ProviderId::Claude {
        return Err("Side chats need Claude Code.".into());
    }
    let session_id = s.session.lock().await.as_ref().and_then(|x| x.session_id());
    // From the folder's own transcripts only: that is where the claude it starts looks.
    let resume = aside::forkable(&projects_root()?, &folder, &[], session_id.as_deref());
    let launch = aside::Launch { binary, folder, path_env, resume, model: model.or(chat_model), config_dir };
    let emit: Arc<dyn Fn(aside::AsideEvent) + Send + Sync> = Arc::new(move |ev| {
        let _ = app.emit("aside-event", &ev);
    });
    state.asides.ask(&aside, &slot, &launch, &text, emit).await
}

/// The side chat's popover closed: its claude is stopped and nothing of it is kept.
#[tauri::command]
async fn aside_stop(state: State<'_, AppState>, aside: String) -> Result<(), String> {
    state.asides.stop(&aside).await;
    Ok(())
}

/// Stops the answer being written, keeping the side chat for another question.
#[tauri::command]
async fn aside_stop_answering(app: AppHandle, state: State<'_, AppState>, aside: String) -> Result<(), String> {
    state.asides.stop_answering(&aside, Arc::new(move |ev| {
        let _ = app.emit("aside-event", &ev);
    })).await;
    Ok(())
}

fn checked_model(model: Option<String>) -> Result<Option<String>, String> {
    match model {
        Some(m) if !args::valid_model(&m) => Err(format!("{m:?} is not a model name.")),
        m => Ok(m),
    }
}

/// Switches the chat's model in-band from its next turn on, and remembers it for restarts. None = Claude Code's default.
#[tauri::command]
async fn set_model(state: State<'_, AppState>, slot: String, model: Option<String>) -> Result<(), String> {
    let Ok(s) = state.slots.get(&slot) else { return checked_model(model).map(|_| ()) };
    // A chat on an endpoint is switched among that endpoint's models by its own ids, and never to "Claude Code's default": that
    // is a Claude model the endpoint doesn't have.
    let on_endpoint = s.config.lock().unwrap().as_ref().is_some_and(|c| c.provider == ProviderId::Gateway);
    let model = if on_endpoint {
        match model {
            Some(m) if endpoints::valid_endpoint_model(&m) => Some(m),
            _ => return Err("A chat on an endpoint always has one of its models.".into()),
        }
    } else {
        checked_model(model)?
    };
    let mut live = true;
    if let Some(cfg) = s.config.lock().unwrap().as_mut() {
        cfg.model = model.clone();
        state.conversations.configure(&slot, cfg);
        // A provider whose model is fixed for the session takes it at the next start, which reads it from the config.
        live = cfg.provider.provider().capabilities().model_switchable;
    }
    let mut session = s.session.lock().await;
    match session.as_mut() {
        Some(x) if live && x.is_running() => x.set_model(model.as_deref()).await,
        _ => Ok(()),
    }
}

#[tauri::command]
/// Returns the turn's number, which the Changes pane can ask about later (a Step-by-step page's changes).
/// `auto`: Lantern sends it, not the user (an agents' note to a Lead): the user's hooks aren't run for it.
/// `images`: pictures pasted into the box, checked as a phone's are (see remote::protocol::check_images).
/// `notes`: the notes waiting for it (its threads'), joined: they stop waiting once sent.
/// `record`: the id the window will ask for those pictures by (see pictures.rs).
/// `by_user`: an `auto` message a person sent with a click (a pull request's button, a phone's work step): it is theirs, not
/// one of Lantern's own. Every other `auto` message, and the notes, is an automatic turn and counts toward the cap.
#[allow(clippy::too_many_arguments)]
async fn send_message(app: AppHandle, state: State<'_, AppState>, slot: String, text: String, auto: Option<bool>, images: Option<Vec<remote::protocol::RemoteImage>>, notes: Option<bool>, by_user: Option<bool>, record: Option<String>) -> Result<usize, String> {
    let images = images.unwrap_or_default();
    remote::protocol::check_images(&images)?;
    if automatic(auto, notes, by_user) {
        return send_auto(&app, &state, &slot, &text, AutoTurn::Lantern { notes: notes == Some(true) }).await;
    }
    let sender = if auto == Some(true) { Sender::PersonsClick } else { Sender::Person };
    send_user_message(&app, &state, &slot, &text, remote::SENT_BY_DESKTOP, &images, sender, record).await
}

/// The id a message goes under, so its pictures can be read back later: the window's own, else a new one. One of words
/// only has one too: claude may join an earlier message's pictures into its record. Only Claude Code (a gateway runs on
/// it too) keeps a transcript Lantern reads, so no other agent's message gets one.
fn record_for(provider: Option<ProviderId>, offered: Option<String>) -> Option<String> {
    let kept = matches!(provider, None | Some(ProviderId::Claude | ProviderId::Gateway));
    kept.then(|| offered.filter(|id| pictures::is_id(id)).unwrap_or_else(pictures::new_id))
}

/// The pictures of a message of chat `slot`, by the id its event carries, read from the transcript Claude Code keeps of
/// that chat (see pictures.rs): Lantern keeps no copies. The window names no file.
#[tauri::command]
async fn message_pictures(app: AppHandle, slot: String, record: String) -> Result<Option<Vec<Option<remote::protocol::RemoteImage>>>, String> {
    pictures_of(app, &slot, record).await
}

/// The same for the window and a phone: only this chat's own transcripts are looked in.
async fn pictures_of(app: AppHandle, slot: &str, record: String) -> Result<Option<Vec<Option<remote::protocol::RemoteImage>>>, String> {
    if !pictures::is_id(&record) {
        return Err("Not a message id.".into());
    }
    in_transcripts(app, slot, move |files, _| pictures::find(files, &record)).await
}

/// Looks in chat `slot`'s own transcripts.
async fn in_transcripts<T: Send + 'static>(app: AppHandle, slot: &str, look: impl FnOnce(&[std::path::PathBuf], &AppState) -> Result<T, String> + Send + 'static) -> Result<T, String> {
    let state = app.state::<AppState>();
    let s = state.slots.get(slot)?;
    let running = s.session.lock().await.as_ref().and_then(|claude| claude.session_id());
    // Finding the transcripts and reading them both touch the disk: off the thread that answers the window.
    let (app, slot) = (app.clone(), slot.to_string());
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let mut files: Vec<std::path::PathBuf> = s.read_from.lock().unwrap().iter().cloned().collect();
        if let Ok(folder) = s.folder() {
            let resumed = s.config.lock().unwrap().as_ref().and_then(|c| c.resume.clone());
            // This chat's own: the session it is on, and those it was on before a Continue fresh or a /clear, latest first.
            let mut ids: Vec<String> = [running, resumed, state.conversations.native_id_in(&slot)].into_iter().flatten().chain(state.conversations.past_ids_in(&slot).into_iter().rev()).collect();
            let mut looked = std::collections::HashSet::new();
            ids.retain(|id| looked.insert(id.clone()));
            let (root, aliases) = (projects_root()?, aliases_for(&state, &folder.to_string_lossy()));
            files.extend(ids.iter().filter_map(|id| history::transcript_path_with_aliases(&root, &folder, &aliases, id).ok()));
        }
        look(&files, &state)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// A saved chat's events, those with pictures given the ids they are asked for by when they were saved without one.
async fn replayed_with_ids(state: &AppState, chat: &conversations::Conversation) -> Vec<ui_event::UiEvent> {
    let mut events = chat.replay();
    state.orchestra.rebind(&mut events);
    let wanting = matches!(chat.provider, ProviderId::Claude | ProviderId::Gateway) && events.iter().any(|e| matches!(e, ui_event::UiEvent::UserText { images, record: None, .. } if *images > 0));
    let Ok(root) = projects_root() else { return events };
    if !wanting {
        return events;
    }
    let (folder, id, aliases) = (std::path::PathBuf::from(&chat.folder), chat.native_id.clone(), aliases_for(state, &chat.folder));
    let before = events.clone();
    tauri::async_runtime::spawn_blocking(move || {
        if let Ok(path) = history::transcript_path_with_aliases(&root, &folder, &aliases, &id) {
            history::fill_records(&mut events, &path);
        }
        events
    })
    .await
    .unwrap_or(before)
}

/// A chat saved before replies were dated takes their times from its transcripts: kept in the saved chat, so every page of
/// it has them, here and on a phone. Each reply is looked for once (see history::date_events).
async fn date_replies(state: &AppState, chat: &mut conversations::Conversation) {
    let blocks: Vec<String> = chat.events.iter().filter(|e| history::undated(e)).filter_map(|e| e["block_id"].as_str().map(String::from)).collect();
    if blocks.is_empty() {
        return;
    }
    let Ok(root) = projects_root() else { return };
    let (folder, aliases) = (std::path::PathBuf::from(&chat.folder), aliases_for(state, &chat.folder));
    // Its sessions, oldest first: what was said on an earlier one is in that one's transcript. Another agent's has none here.
    let ids: Vec<String> = chat.past_ids.iter().chain([&chat.native_id]).cloned().collect();
    let found = tauri::async_runtime::spawn_blocking(move || {
        let paths: Vec<_> = ids.iter().filter_map(|id| history::transcript_path_with_aliases(&root, &folder, &aliases, id).ok()).collect();
        history::reply_dates(&blocks, &paths)
    })
    .await;
    if let Ok(Some(times)) = found {
        history::date_events(&mut chat.events, &times);
    }
}

/// Who a message to a chat is from, which decides whether the user's hooks run for it and how it counts toward the cap on
/// automatic turns (see auto_turns.rs).
#[derive(Clone, Copy, PartialEq, Eq)]
enum Sender {
    /// Typed at the Mac or on a phone, or web Claude's work the user ran: the user's hooks apply, and it ends a run of
    /// automatic turns.
    Person,
    /// Lantern's text, sent by a person's click (a pull request's button, a phone's work step): theirs, so it ends a run of
    /// automatic turns, but no hooks run for it.
    PersonsClick,
    /// Lantern's own (its threads' notes, a carry-on note, CI's failures): an automatic turn, counted by `send_auto`.
    Lantern,
    /// Web Claude's work run with no tap (auto-run): an automatic turn, counted by `send_auto`; the user's hooks apply, as to
    /// work they ran.
    WebAutoRun,
}

impl Sender {
    /// Whether the user's hooks run for its message.
    fn hooks(self) -> bool {
        matches!(self, Sender::Person | Sender::WebAutoRun)
    }

    /// Whether its message is a person's, which ends a run of automatic turns (and a pause).
    fn ends_run(self) -> bool {
        matches!(self, Sender::Person | Sender::PersonsClick)
    }
}

/// Whether the window's message is an automatic turn, which counts toward the cap (see auto_turns.rs): its threads' notes,
/// and every message of Lantern's own that no person sent.
fn automatic(auto: Option<bool>, notes: Option<bool>, by_user: Option<bool>) -> bool {
    notes == Some(true) || (auto == Some(true) && by_user != Some(true))
}

/// What an automatic turn is (see `send_auto`).
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum AutoTurn {
    /// Lantern's own text (`notes`: its threads' notes, which wait already): when paused, it waits with the conversation.
    Lantern { notes: bool },
    /// Web Claude's work, run with no tap (auto-run): when paused it isn't sent, and stays a Run card for the user.
    WebAutoRun,
}

/// Sends chat `slot` a message no person sent (`turn`: Lantern's own, or web Claude's work run on its own), as one automatic turn, unless it has had its
/// cap of them in a row: then it says so to the window and every phone, and the message waits with the conversation until the
/// user says Continue or writes to it.
async fn send_auto(app: &AppHandle, state: &AppState, slot: &str, text: &str, turn: AutoTurn) -> Result<usize, String> {
    let take = state.conversations.auto(slot, |a| {
        let take = a.take();
        if take == auto_turns::Take::Paused && turn == (AutoTurn::Lantern { notes: false }) {
            a.wait_first(text);
        }
        take
    });
    if take == auto_turns::Take::Paused {
        publish(app, slot, ui_event::UiEvent::AutoPaused { paused: true });
        return Err(auto_turns::PAUSED.into());
    }
    let (sent_by, sender) = match turn {
        AutoTurn::Lantern { .. } => (remote::SENT_BY_DESKTOP, Sender::Lantern),
        AutoTurn::WebAutoRun => (SENT_BY_WEB_CLAUDE, Sender::WebAutoRun),
    };
    match send_user_message(app, state, slot, text, sent_by, &[], sender, None).await {
        Ok(turn) => {
            state.conversations.auto(slot, |a| a.sent(text));
            if take == auto_turns::Take::Last {
                publish(app, slot, ui_event::UiEvent::AutoPaused { paused: true });
            }
            Ok(turn)
        }
        Err(e) => {
            state.conversations.auto(slot, |a| a.give_back());
            Err(e)
        }
    }
}

/// The user said Continue to a chat paused after its cap of automatic turns (at the Mac or on a phone): it counts again, and
/// the window sends what waited.
fn continue_turns(app: &AppHandle, state: &AppState, slot: &str) {
    state.conversations.auto(slot, |a| a.by_user());
    publish(app, slot, ui_event::UiEvent::AutoPaused { paused: false });
}

#[tauri::command]
fn continue_auto_turns(app: AppHandle, state: State<'_, AppState>, slot: String) {
    continue_turns(&app, &state, &slot);
}

/// Sends what the user typed (in the window, or on a paired phone: `sent_by`, with the `images` it attached) to chat `slot`.
/// Every client is told of it first, so it comes before Claude's answer; the window, which shows its own messages already,
/// isn't. The pictures go to Claude and nowhere else: clients are told only how many there were. `hooks`: the user's hooks
/// apply to it (not to what Lantern sends in their place) only when its `sender` has them (see `Sender::hooks`).
#[allow(clippy::too_many_arguments)]
async fn send_user_message(app: &AppHandle, state: &AppState, slot: &str, text: &str, sent_by: &str, images: &[remote::protocol::RemoteImage], sender: Sender, record: Option<String>) -> Result<usize, String> {
    let hooks = sender.hooks();
    if images.is_empty() && matches!(text.trim(), "/clear" | "/compact") {
        conversation_action_inner(app, slot, text.trim().trim_start_matches('/'), Some(sent_by)).await?;
        return Ok(0);
    }
    let s = state.slots.get(slot)?;
    // A person's own message (typed at the Mac or on a phone, or web Claude's work the user ran) ends a run of automatic turns.
    // The window hears that it isn't paused only once this message has gone (below): until then it sends none of the notes
    // that wait, which go after this message, in a turn of their own.
    let was_paused = sender.ends_run() && state.conversations.auto(slot, |a| a.by_user());
    let _control = s.control.lock().await;
    // An agent that was put to sleep to save memory wakes for the user's message too.
    state.orchestra.wake_agent(slot).await?;
    // Who reads the reply: the last to write, and this window (see widgets::read_by).
    if says_who_reads(sender, sent_by) {
        widgets::read_by(&mut s.widgets.lock().unwrap(), state.remote.draws_widgets(sent_by), state.remote.runs_widgets(sent_by));
    }
    // It goes under an id of its own, which its pictures are asked for by later.
    let record = record_for(s.config.lock().unwrap().as_ref().map(|c| c.provider), record);
    publish(app, slot, ui_event::UiEvent::UserText { text: text.to_string(), at: now_ms(), sent_by: Some(sent_by.to_string()), images: images.len() as u32, record: record.clone() });
    // The user's own words, for a provider's own Auto to read (see permission/judge.rs): typed on the Mac or a paired phone.
    // Never what Lantern sends in their place, nor web Claude's work, which is another agent's words and could ask for anything.
    if hooks && sent_by != SENT_BY_WEB_CLAUDE {
        s.bridge.note_user_text(text);
    }
    // Claude's own form of a picture in a message: a block that holds its bytes.
    let blocks = images.iter().map(|i| session::InputImage { media_type: i.media_type.clone(), data: i.data.clone() }).collect();
    // The user's hooks (see hooks.rs): the pre-hook goes in front of what Claude is sent, not of what the chat shows, and the
    // post-hook follows the turn. A team's agents have none: they work for their Lead.
    let own = if hooks { hooks_of(state, slot, &s) } else { hooks::Resolved::default() };
    let sent = if hooks { s.hooks.carry_pre(text, own.pre.as_deref()) } else { text.to_string() };
    if hooks {
        // In Step by step a page's reply would be read as a page: there it follows the Done page only (the end of the flow).
        // A slash command (/clear, /compact) isn't followed by one either.
        let steps = s.config.lock().unwrap().as_ref().is_some_and(|c| c.mode == Mode::Steps);
        let post = own.post.filter(|_| hooks::carries_note(text));
        if steps {
            s.hooks.follow_after_done(post);
        } else {
            s.hooks.follow_with(post);
        }
    }
    let turn = match send_text(app, slot, &s, &sent, blocks, record.as_deref()).await {
        Ok(turn) => turn,
        Err(e) => {
            // Not sent: it is still paused.
            if was_paused {
                state.conversations.auto(slot, |a| a.turns = a.turns.max(auto_turns::LIMIT));
            }
            if sent != text {
                s.hooks.arm_pre();
            }
            if hooks {
                s.hooks.forget_post();
            }
            return Err(e);
        }
    };
    if was_paused {
        publish(app, slot, ui_event::UiEvent::AutoPaused { paused: false });
    }
    // Said to a worker by the user themselves: its main agent hears of it with its next wake-up. Lantern's own (the carry-on after
    // a switch) is nobody's message.
    if sender == Sender::Lantern {
        state.orchestra.carries_on(slot);
    } else {
        state.orchestra.note_user_message(slot, text);
    }
    Ok(turn)
}

fn now_ms() -> Option<u64> {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).ok().map(|d| d.as_millis() as u64)
}

/// The hooks that apply to chat `slot`: those of its project. A team's agents have none (they work for their Lead).
fn hooks_of(state: &AppState, slot: &str, s: &Slot) -> hooks::Resolved {
    if state.orchestra.parent_of(slot).is_some() {
        return hooks::Resolved::default();
    }
    s.folder().map(|f| state.hooks.lock().unwrap().resolve(&f.to_string_lossy())).unwrap_or_default()
}

/// The user's pre- and post-hooks, as they stand in Settings and in each project (the window sends them at launch and on
/// every change; see hooks.rs).
#[tauri::command]
fn set_chat_hooks(state: State<'_, AppState>, table: hooks::HookTable) {
    *state.hooks.lock().unwrap() = table;
}

/// Runs `f` (blocking) with the chat's restore points and the git checkout of its folder: an error says why there is none
/// (the folder isn't in a repository). A worker's worktree is checked against its Lead's repository first.
async fn at_checkpoints<T, F>(app: &AppHandle, id: &str, s: &Arc<Slot>, f: F) -> Result<T, String>
where
    T: Send + 'static,
    F: FnOnce(&Slot, &checkpoint::Place, Option<&str>) -> Result<T, String> + Send + 'static,
{
    let (folder, path_env) = {
        let cfg = s.config.lock().unwrap();
        let cfg = cfg.as_ref().ok_or("No folder is open")?;
        (cfg.folder.clone(), cfg.path_env.clone())
    };
    let state = app.state::<AppState>();
    let main = state.orchestra.parent_of(id).and_then(|p| state.slots.get(&p).ok()).and_then(|p| p.folder().ok());
    let s = s.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let place = checkpoint::Place::find(&folder, main.as_deref(), path_env.as_deref()).ok_or("This folder isn't in a git repository, so it has no restore points.")?;
        f(&s, &place, path_env.as_deref())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Sends `text` (and the `images`, as Claude's own image blocks) into the chat's claude as a new message and returns the
/// turn's number.
async fn send_text(app: &AppHandle, id: &str, s: &Arc<Slot>, text: &str, images: Vec<session::InputImage>, record: Option<&str>) -> Result<usize, String> {
    // Before waiting for the session, so a Stop from here on is this message's (see slots::Sending).
    let _on_its_way = s.sending.begin();
    let mut session = s.session.lock().await;
    let claude = session.as_mut().ok_or("No Claude session is running")?;
    // What "Last turn" in the Changes pane compares against. It's taken before the send, so Claude's edits come after it.
    let changes = s.changes.clone();
    let turn = tauri::async_runtime::spawn_blocking(move || changes.lock().unwrap().start_turn()).await.map_err(|e| e.to_string())?;
    // How the folder stands before the message, which "Restore files to here" puts back. Before the send, so Claude's edits
    // come after it; a folder that isn't a repository, or git failing, only means there is no restore point for it. It is
    // given a few seconds at most, and a late one is never kept (it would hold edits of the turn).
    let (late, slot_id) = (Arc::new(std::sync::atomic::AtomicBool::new(false)), id.to_string());
    let given_up = late.clone();
    // Not at all when the user has turned restore points off.
    if app.state::<AppState>().restore_points.load(std::sync::atomic::Ordering::SeqCst) {
        let taken = at_checkpoints(app, id, s, move |s, place, path_env| s.checkpoints.take_unless(place, &slot_id, turn, path_env, &given_up));
        // Stop pressed meanwhile: no waiting for the rest of it, and a late one is never kept.
        tokio::select! {
            done = tokio::time::timeout(std::time::Duration::from_secs(8), taken) => if done.is_err() { late.store(true, std::sync::atomic::Ordering::SeqCst); },
            _ = s.sending.stopped() => late.store(true, std::sync::atomic::Ordering::SeqCst),
        }
    }
    s.checkpoints.turn_started();
    // The chat's Permissions or Workflow changed since its last message: Claude hears it with this one (the user's, or its
    // Lead's for an agent). Put back if the message doesn't go, so the next one carries it.
    let carries = carries_settings_note(text);
    let note = if carries { s.settings_note.lock().unwrap().take() } else { None };
    // Its build output was cleared while it slept: said once, so a slow first build is no surprise.
    let rests = app.state::<AppState>().rests.clone();
    let place = s.folder().ok();
    let cleared = place.as_deref().filter(|_| carries).and_then(|f| rests.note(f));
    // Highlights, asked for by a phone since Claude last heard: it hears with this message. Claude's own chats only for now.
    let claudes = s.config.lock().unwrap().as_ref().is_some_and(|c| c.provider == ProviderId::Claude);
    let cards = if claudes && carries { s.highlights.lock().unwrap().note() } else { None };
    // Widgets, on or off, since Claude last heard.
    let drawn = widgets_due(s, carries);
    let widgets_note = drawn.map(|on| widgets::note(on, s.widgets.lock().unwrap().other()));
    let noted = in_front(&[cleared.as_deref(), cards.as_deref(), widgets_note.as_deref(), note.as_deref()], text);
    if let Err(e) = claude.send_as(noted.as_deref().unwrap_or(text), images, record).await {
        if let Some(note) = note {
            s.settings_note.lock().unwrap().get_or_insert(note);
        }
        s.checkpoints.turn_ended();
        s.changes.lock().unwrap().cancel_turn(turn);
        return Err(e);
    }
    if let Some(folder) = &place {
        rests.works(folder, cleared.is_some());
    }
    if let Some(cards) = cards {
        s.highlights.lock().unwrap().heard(&cards);
    }
    if let Some(on) = drawn {
        s.widgets.lock().unwrap().heard_that(on);
    }
    // Stop was pressed while it was on its way: the turn it just started stops, as a stopped turn does.
    if s.sending.take() {
        claude.interrupt().await;
    }
    // The folder's history is first written with its first message: Open Recent lists it from then on.
    let folder = s.config.lock().unwrap().as_ref().map(|c| c.folder.display().to_string());
    drop(session);
    if folder.is_some_and(|f| !menu::lists(app, &f)) {
        menu::refresh_recent(app).await;
    }
    Ok(turn)
}

/// The user approved a worker's merge (the card's button): its branch goes into the main checkout.
#[tauri::command]
async fn orchestra_approve_merge(state: State<'_, AppState>, worker: String) -> Result<(), String> {
    state.orchestra.approve_merge(&worker).await
}

/// What to say of the worktrees of chat `main`'s sleeping threads, by slot: the build output cleared as one slept, and that its
/// worktree can go once its work is merged. `chats` are the places of the window's open chats, the sleeping ones too, which
/// only the window knows. `rests-changed` says to ask again.
#[tauri::command]
async fn thread_space(state: State<'_, AppState>, main: String, chats: orchestra::rest::Chats) -> Result<std::collections::HashMap<String, orchestra::rest::Space>, String> {
    Ok(state.rests.space(&state.orchestra, &main, &chats))
}

/// Removes the worktree of a sleeping thread whose work is merged, when the user says so on its row, which named the files `named`
/// that go with it; its branch is kept. The window then closes its chat.
#[tauri::command]
async fn remove_thread_worktree(state: State<'_, AppState>, worker: String, named: Vec<String>, chats: orchestra::rest::Chats) -> Result<(), String> {
    // Not waited for: it is out of its place, and deleting it takes a while.
    state.orchestra.remove_merged(&state.rests, &worker, named, chats).await.map(drop)
}

/// Puts an idle agent to sleep to save memory (the window decides when: see Settings > General > Memory). Refused for an agent
/// that is not resting, which the window ignores.
#[tauri::command]
async fn orchestra_sleep_agent(state: State<'_, AppState>, slot: String) -> Result<(), String> {
    state.orchestra.rest_agent(&slot).await?;
    state.rests.ring();
    Ok(())
}

/// Has a thread follow its coordinator to the Claude account the coordinator is on now (see Orchestra::follow_account): "moved",
/// "following" (nothing to do) or "busy" (it is in the middle of something: the window asks again once it rests).
#[tauri::command]
async fn orchestra_follow_account(state: State<'_, AppState>, slot: String) -> Result<orchestra::Followed, String> {
    state.orchestra.follow_account(&slot).await
}

/// The threads parked on their jobs now: a window opened after they parked missed it (ThreadParked is said only when it changes).
#[tauri::command]
fn orchestra_parked_threads(state: State<'_, AppState>) -> Vec<String> {
    state.orchestra.parked_slots()
}

#[tauri::command]
fn orchestra_decline_merge(state: State<'_, AppState>, worker: String) -> Result<(), String> {
    state.orchestra.decline_merge(&worker)
}

/// The merge card's test run for a worker: how it can be run, what is going, and the last result.
#[tauri::command]
async fn orchestra_merge_tests_info(state: State<'_, AppState>, worker: String) -> Result<orchestra::TestsInfo, String> {
    state.orchestra.merge_tests_info(&worker).await
}

/// Runs the tests in a worker's worktree, when the user asks: `command` is the words of what they typed (null: what the
/// worktree says). Resolves when they end; null when the user cancelled them.
#[tauri::command]
async fn orchestra_run_merge_tests(state: State<'_, AppState>, worker: String, command: Option<Vec<String>>) -> Result<Option<orchestra::LastInfo>, String> {
    state.orchestra.run_merge_tests(&worker, command).await
}

#[tauri::command]
fn orchestra_cancel_merge_tests(state: State<'_, AppState>, worker: String) {
    state.orchestra.cancel_merge_tests(&worker)
}

/// What a command the user typed would run as: its words, or why it can't be run. Nothing is run.
#[tauri::command]
fn merge_tests_split_command(text: String) -> Result<Vec<String>, String> {
    merge_tests::split_command(&text)
}

/// "Keep restore points before each message" (Settings → General). Off, no file is copied before a message; restore points
/// already made can still be used.
#[tauri::command]
fn set_restore_points(state: State<'_, AppState>, on: bool) {
    state.restore_points.store(on, std::sync::atomic::Ordering::SeqCst);
}

/// "Run tests when a merge is proposed" (Settings → General).
#[tauri::command]
fn set_auto_merge_tests(state: State<'_, AppState>, on: bool) {
    state.orchestra.set_auto_tests(on)
}

/// Removes a worker's worktree. Without `force`, a worktree with loose work is kept (an error says so) and a branch
/// that isn't merged is kept either way.
#[tauri::command]
async fn orchestra_discard(state: State<'_, AppState>, worker: String, force: bool) -> Result<(), String> {
    state.orchestra.discard(&worker, force).await
}

/// What closing a worker from its card would throw away: asked before anything is stopped or removed.
#[tauri::command]
async fn orchestra_thread_story(state: State<'_, AppState>, worker: String) -> Result<remote::protocol::RemoteThreadStory, String> {
    state.orchestra.clone().thread_story(&worker).await
}

#[tauri::command]
async fn orchestra_thread_picture(state: State<'_, AppState>, worker: String, id: String) -> Result<remote::protocol::RemoteImage, String> {
    state.orchestra.clone().thread_picture(&worker, &id).await
}

#[tauri::command]
async fn orchestra_close_check(state: State<'_, AppState>, worker: String) -> Result<orchestra::CloseCheck, String> {
    state.orchestra.close_check(&worker).await
}

/// Closes a worker from its card: stops it, removes its worktree and branch, and tells its main agent. Work that would be
/// thrown away needs `agreed`: what the user was asked about, which the worker must not have outgrown since. With `thread`, its
/// lasting id, nothing is closed when `worker` is another's by now.
#[tauri::command]
async fn orchestra_close_worker(state: State<'_, AppState>, worker: String, agreed: Option<orchestra::Agreed>, thread: Option<String>) -> Result<(), String> {
    state.orchestra.close_thread(&worker, thread.as_deref(), agreed).await
}

/// What "Tidy up" on a merge card would close and throw away. The card names its thread by the lasting id and the branch, never by
/// the short id, which may be another thread's by now. None: that thread is gone.
#[tauri::command]
async fn orchestra_tidy_check(state: State<'_, AppState>, thread: String, branch: String) -> Result<Option<orchestra::TidyCheck>, String> {
    state.orchestra.tidy_check(&thread, &branch).await
}

/// Tidies up after a merge: closes that thread and removes its worktree and branch. The slot it had, or None when it is gone.
#[tauri::command]
async fn orchestra_tidy(state: State<'_, AppState>, thread: String, branch: String, agreed: Option<orchestra::Agreed>) -> Result<Option<String>, String> {
    state.orchestra.tidy(&thread, &branch, agreed).await
}

/// The user's answer on a worker whose setup failed: "start" it anyway, or run setup "again".
#[tauri::command]
async fn orchestra_setup_answer(state: State<'_, AppState>, worker: String, answer: String) -> Result<(), String> {
    state.orchestra.setup_answer(&worker, &answer).await
}

/// Starts a thread the user asked for with New thread (the chat `main` that owns it is told). Returns the worker's id.
#[tauri::command]
async fn orchestra_spawn(state: State<'_, AppState>, main: String, task: String, name: Option<String>, isolation: String, model: Option<String>, provider: Option<String>) -> Result<String, String> {
    state.orchestra.spawn_for_user_on(&main, &task, name.as_deref(), &isolation, model.as_deref(), provider.as_deref()).await
}

/// Moves the open chat `slot` under the Lead `main` as a thread (see Orchestra::adopt_chat).
#[tauri::command]
async fn orchestra_adopt_chat(app: AppHandle, state: State<'_, AppState>, main: String, slot: String, name: String) -> Result<(), String> {
    let folder = state.slots.get(&slot)?.config.lock().unwrap().as_ref().map(|c| c.folder.clone()).ok_or("That chat hasn't started.")?;
    // Before the Lead can read it (looked up when it opened, unless that was refused).
    look_up_seen(&state.endpoints, &state.provider_keys, &state.conversations.ran_on(&slot), false).await;
    state.orchestra.adopt_chat(&main, &slot, &name, &folder).await?;
    // As any thread, it has no more freedom than its Lead allows.
    lower_worker(&app, &state, &slot, main_ceiling(&state, &main)).await;
    Ok(())
}

/// Puts the asleep chat `slot` (the window's: it has no claude here) on the Lead `main`'s list of threads without waking it: the
/// Lead sees it as asleep, reads its saved conversation, and a message to it has the window wake that one chat (see
/// Orchestra::register_asleep). `user_chat`: the user's own chat moved under the Lead, not a thread it started. The same check
/// as any chat moved under a Lead: the Lead's project's folder, or a verified worktree of its repository. When the chat wakes
/// its start applies the Lead's permission ceiling.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn orchestra_adopt_asleep(state: State<'_, AppState>, main: String, slot: String, name: String, folder: String, session_id: String, branch: Option<String>, user_chat: bool) -> Result<(), String> {
    if !history::valid_id(&session_id) {
        return Err("Not a session id.".into());
    }
    let asleep = Asleep { main: &main, slot: &slot, name: &name, folder: std::path::Path::new(&folder), session_id: &session_id, branch: branch.as_deref(), user_chat };
    adopt_asleep(&state.endpoints, &state.provider_keys, &state.conversations, &state.orchestra, asleep).await?;
    state.rests.ring();
    Ok(())
}

/// A sleeping chat to put on a Lead's list (see `orchestra_adopt_asleep`).
pub(crate) struct Asleep<'a> {
    pub main: &'a str,
    pub slot: &'a str,
    pub name: &'a str,
    pub folder: &'a std::path::Path,
    pub session_id: &'a str,
    pub branch: Option<&'a str>,
    pub user_chat: bool,
}

pub(crate) async fn adopt_asleep(store: &endpoints::EndpointStore, keys: &Arc<provider_keys::ProviderKeys>, chats: &conversations::Store, orchestra: &Arc<orchestra::Orchestra>, a: Asleep<'_>) -> Result<(), String> {
    // Before the Lead can read it: what it said on an endpoint is in its saved conversation.
    look_up_seen(store, keys, &chats.ran_on_in(a.slot, Some(a.session_id)), false).await;
    orchestra.register_asleep(a.main, a.slot, a.name, a.folder, a.session_id, a.branch, a.user_chat).await
}

/// The user started a thread the Lead `main` suggested (its id, `id`): the thread's slot.
#[tauri::command]
async fn orchestra_start_suggested(state: State<'_, AppState>, main: String, id: String) -> Result<String, String> {
    state.orchestra.start_suggested(&main, &id).await
}

#[tauri::command]
fn orchestra_dismiss_suggested(state: State<'_, AppState>, main: String, id: String) -> Result<(), String> {
    state.orchestra.dismiss_suggested(&main, &id)
}

/// A lead's "Review a thread's work before merging" setting (see args::REVIEW_PROMPT): kept on its config, so the prompt of
/// any restart says it, and told to its claude with its next message, as a Workflow switch is (no restart, no turn of its
/// own). Lantern starts nothing itself: the lead reviews a thread's work with a subagent before it proposes the merge.
#[tauri::command]
fn orchestra_set_review(state: State<'_, AppState>, main: String, on: bool) -> Result<(), String> {
    let s = state.slots.get(&main)?;
    let note = {
        let mut guard = s.config.lock().unwrap();
        let cfg = guard.as_mut().ok_or("No chat is open")?;
        review_changed(cfg, on)?
    };
    if let Some(note) = note {
        *s.settings_note.lock().unwrap() = Some(note);
    }
    Ok(())
}

/// The review setting set on a lead's config: the settings note its claude is to hear, or None when nothing changed.
fn review_changed(cfg: &mut SessionConfig, on: bool) -> Result<Option<String>, String> {
    if cfg.helper.role != Role::Main {
        return Err("Only a chat that can start threads has this setting.".into());
    }
    if cfg.helper.review_threads == on {
        return Ok(None);
    }
    cfg.helper.review_threads = on;
    Ok(Some(args::settings_note(cfg.mode, cfg.auto_approve, &cfg.launch_helper())))
}

/// A lead's "Let it answer its threads' approvals" setting (see args::ANSWER_PROMPT): kept on its config like the review setting,
/// so the prompt of any restart says it, and told to its claude with its next message. It lets the lead allow what is clearly
/// harmless with allow_thread_request, while its Permissions are Auto; the user is still asked for everything else.
#[tauri::command]
fn orchestra_set_answers(state: State<'_, AppState>, main: String, on: bool) -> Result<(), String> {
    set_answers(&state, &main, on)
}

/// `orchestra_set_answers`, for a phone's request too.
fn set_answers(state: &AppState, main: &str, on: bool) -> Result<(), String> {
    let s = state.slots.get(main)?;
    let note = {
        let mut guard = s.config.lock().unwrap();
        let cfg = guard.as_mut().ok_or("No chat is open")?;
        answers_changed(cfg, on)?
    };
    if let Some(note) = note {
        *s.settings_note.lock().unwrap() = Some(note);
    }
    Ok(())
}

/// The answer-approvals setting set on a lead's config: the settings note its claude is to hear, or None when nothing changed.
fn answers_changed(cfg: &mut SessionConfig, on: bool) -> Result<Option<String>, String> {
    if cfg.helper.role != Role::Main {
        return Err("Only a chat that can start threads has this setting.".into());
    }
    if cfg.helper.answer_approvals == on {
        return Ok(None);
    }
    cfg.helper.answer_approvals = on;
    Ok(Some(args::settings_note(cfg.mode, cfg.auto_approve, &cfg.launch_helper())))
}

/// The control requests Settings may send to a chat's claude: MCP servers' status and actions, and reloading plugins
/// (which is how claude picks up skills, commands and agents too). Anything else is refused.
const SETTINGS_REQUESTS: &[&str] = &["mcp_status", "mcp_reconnect", "mcp_toggle", "mcp_authenticate", "mcp_oauth_callback_url", "mcp_clear_auth", "reload_plugins"];

/// Sends one of SETTINGS_REQUESTS to the chat's claude and returns its reply.
#[tauri::command]
async fn claude_request(state: State<'_, AppState>, slot: String, request: serde_json::Value) -> Result<serde_json::Value, String> {
    let subtype = request["subtype"].as_str().unwrap_or("").to_string();
    if !SETTINGS_REQUESTS.contains(&subtype.as_str()) {
        return Err(format!("{subtype:?} can't be sent from Settings."));
    }
    let s = state.slots.get(&slot)?;
    let reply = {
        let mut session = s.session.lock().await;
        session.as_mut().ok_or("Claude isn't running in this chat.")?.request(request).await?
    };
    // Logging in waits for the browser; the rest answer quickly.
    let wait = if subtype == "mcp_authenticate" { 120 } else { 30 };
    match tokio::time::timeout(std::time::Duration::from_secs(wait), reply).await {
        Ok(Ok(r)) => r,
        Ok(Err(_)) => Err("Claude stopped before it answered.".into()),
        Err(_) => Err("Claude didn't answer in time.".into()),
    }
}

/// The skills and custom commands on disk: yours, the chat folder's, and plugins'.
#[tauri::command]
async fn skill_index(state: State<'_, AppState>, slot: Option<String>) -> Result<Vec<skills::Entry>, String> {
    let folder = slot.and_then(|id| state.slots.get(&id).ok()).and_then(|s| s.folder().ok());
    let config = skills::config_dir().ok_or("HOME is not set")?;
    tauri::async_runtime::spawn_blocking(move || skills::index(&config, folder.as_deref())).await.map_err(|e| e.to_string())
}

/// A skill or command file's text (only markdown under Claude Code's folders).
#[tauri::command]
async fn read_skill(state: State<'_, AppState>, slot: Option<String>, path: String) -> Result<String, String> {
    let folder = slot.and_then(|id| state.slots.get(&id).ok()).and_then(|s| s.folder().ok());
    let config = skills::config_dir().ok_or("HOME is not set")?;
    tauri::async_runtime::spawn_blocking(move || skills::read(&config, folder.as_deref(), std::path::Path::new(&path))).await.map_err(|e| e.to_string())?
}

/// Makes a skill or command in yours or the chat folder's project (see skills::create). Returns its file.
#[tauri::command]
async fn skill_create(state: State<'_, AppState>, slot: Option<String>, kind: String, scope: String, name: String, description: String) -> Result<String, String> {
    let folder = slot.and_then(|id| state.slots.get(&id).ok()).and_then(|s| s.folder().ok());
    let config = skills::config_dir().ok_or("HOME is not set")?;
    tauri::async_runtime::spawn_blocking(move || skills::create(&config, folder.as_deref(), &kind, &scope, &name, &description).map(|p| p.display().to_string())).await.map_err(|e| e.to_string())?
}

/// Moves a skill's folder or a command's file to the Trash (see skills::delete). Returns where it went.
#[tauri::command]
async fn skill_delete(state: State<'_, AppState>, slot: Option<String>, path: String) -> Result<String, String> {
    let folder = slot.and_then(|id| state.slots.get(&id).ok()).and_then(|s| s.folder().ok());
    let config = skills::config_dir().ok_or("HOME is not set")?;
    tauri::async_runtime::spawn_blocking(move || skills::delete(&config, folder.as_deref(), std::path::Path::new(&path)).map(|p| p.display().to_string())).await.map_err(|e| e.to_string())?
}

/// Saves a skill or command file's text, if it's still what Settings read (see skills::save).
#[tauri::command]
async fn skill_save(state: State<'_, AppState>, slot: Option<String>, path: String, text: String, expected: String) -> Result<files::Written, String> {
    let folder = slot.and_then(|id| state.slots.get(&id).ok()).and_then(|s| s.folder().ok());
    let config = skills::config_dir().ok_or("HOME is not set")?;
    tauri::async_runtime::spawn_blocking(move || skills::save(&config, folder.as_deref(), std::path::Path::new(&path), &text, &expected)).await.map_err(|e| e.to_string())?
}

/// A server to add with `claude mcp add`.
#[derive(serde::Deserialize)]
struct McpServerSpec {
    name: String,
    /// "stdio", "http" or "sse".
    transport: String,
    /// The command line (stdio) or the URL.
    target: String,
    /// "local" (you, this project), "user" (you, everywhere) or "project" (shared in .mcp.json).
    scope: String,
    /// KEY=value, for stdio.
    #[serde(default)]
    env: Vec<String>,
    /// "Name: value", for http and sse.
    #[serde(default)]
    headers: Vec<String>,
}

const MCP_SCOPES: &[&str] = &["local", "user", "project"];

/// Runs `claude mcp …` in the chat's folder (scopes are per project), as the user would in a terminal.
async fn claude_mcp(state: &AppState, slot: &str, args: Vec<String>) -> Result<String, String> {
    let s = state.slots.get(slot)?;
    let (claude, folder) = {
        let cfg = s.config.lock().unwrap();
        let cfg = cfg.as_ref().ok_or("No folder is open")?;
        // Claude Code's own command: another provider has no `mcp`, so adding one means saying what happens here.
        let binary = match cfg.provider {
            // (A gateway chat is Claude Code too: its MCP servers are the same ones.)
            ProviderId::Claude | ProviderId::Gateway => cfg.binary.clone(),
            ProviderId::Codex => return Err("MCP servers for Codex are set up in its own config (~/.codex/config.toml), not from here.".into()),
            ProviderId::Gemini => return Err("MCP servers for Gemini are set up in its own config (~/.gemini/settings.json), not from here.".into()),
            ProviderId::Antigravity => return Err("MCP servers for Antigravity are set up with its own `agy mcp`, not from here.".into()),
            #[cfg(test)]
            ProviderId::Fake => return Err("The fake CLI has no mcp command.".into()),
        };
        (binary, cfg.folder.clone())
    };
    let mut cmd = tokio::process::Command::new(claude);
    // A timeout drops the wait below; kill_on_drop stops the process rather than leaving it running.
    cmd.args(&args).current_dir(folder).stdin(std::process::Stdio::null()).kill_on_drop(true);
    if let Some(p) = login_path(state).await {
        cmd.env("PATH", p);
    }
    let out = tokio::time::timeout(std::time::Duration::from_secs(60), cmd.output()).await.map_err(|_| "claude mcp didn't finish in time.".to_string())?.map_err(|e| e.to_string())?;
    let text = |b: &[u8]| String::from_utf8_lossy(b).trim().to_string();
    if out.status.success() {
        Ok(text(&out.stdout))
    } else {
        let err = text(&out.stderr);
        Err(if err.is_empty() { text(&out.stdout) } else { err })
    }
}

/// The arguments for `claude mcp add`, after checking the spec. `--` before the name and URL keeps a value that starts
/// with `-` from being read as an option.
fn mcp_add_args(spec: &McpServerSpec) -> Result<Vec<String>, String> {
    let name = spec.name.trim();
    if name.is_empty() || name.starts_with('-') || !MCP_SCOPES.contains(&spec.scope.as_str()) || !["stdio", "http", "sse"].contains(&spec.transport.as_str()) {
        return Err("Give the server a name, a type and where it applies.".into());
    }
    let mut args: Vec<String> = ["mcp", "add", "-s", &spec.scope, "-t", &spec.transport].map(String::from).to_vec();
    if spec.transport == "stdio" {
        for e in spec.env.iter().filter(|e| !e.trim().is_empty()) {
            args.extend(["-e".into(), e.trim().into()]);
        }
        let words = shell::split_words(&spec.target)?;
        if words.is_empty() {
            return Err("Which command starts the server?".into());
        }
        args.extend(["--".into(), name.into()]);
        args.extend(words);
    } else {
        for h in spec.headers.iter().filter(|h| !h.trim().is_empty()) {
            args.extend(["-H".into(), h.trim().into()]);
        }
        let url = spec.target.trim();
        if !(url.starts_with("https://") || url.starts_with("http://")) {
            return Err("The server's address starts with https://.".into());
        }
        args.extend(["--".into(), name.into(), url.into()]);
    }
    Ok(args)
}

#[cfg(test)]
mod mcp_add_tests {
    use super::*;

    fn spec(name: &str, transport: &str, target: &str, scope: &str) -> McpServerSpec {
        McpServerSpec { name: name.into(), transport: transport.into(), target: target.into(), scope: scope.into(), env: vec![], headers: vec![] }
    }

    #[test]
    fn stdio_puts_env_first_then_the_name_and_the_command_words() {
        let mut s = spec(" fs ", "stdio", "npx -y server /tmp/a", "local");
        s.env = vec!["A=1".into(), "  ".into(), " B=2 ".into()];
        s.headers = vec!["X: ignored".into()];
        assert_eq!(
            mcp_add_args(&s).unwrap(),
            ["mcp", "add", "-s", "local", "-t", "stdio", "-e", "A=1", "-e", "B=2", "--", "fs", "npx", "-y", "server", "/tmp/a"]
        );
    }

    #[test]
    fn http_takes_the_trimmed_url_and_non_empty_headers() {
        let mut s = spec("api", "http", " https://x.dev/mcp ", "user");
        s.headers = vec!["Authorization: Bearer t".into(), " ".into()];
        s.env = vec!["A=1".into()];
        assert_eq!(mcp_add_args(&s).unwrap(), ["mcp", "add", "-s", "user", "-t", "http", "-H", "Authorization: Bearer t", "--", "api", "https://x.dev/mcp"]);
    }

    #[test]
    fn a_name_or_url_that_looks_like_an_option_stays_a_value() {
        assert!(mcp_add_args(&spec("-rf", "stdio", "server", "local")).is_err());
        let args = mcp_add_args(&spec("api", "sse", "https://x.dev/sse", "project")).unwrap();
        assert_eq!(&args[args.len() - 3..], ["--", "api", "https://x.dev/sse"]);
    }

    #[test]
    fn refuses_a_missing_name_scope_or_type() {
        assert!(mcp_add_args(&spec("  ", "stdio", "server", "local")).is_err());
        assert!(mcp_add_args(&spec("api", "stdio", "server", "global")).is_err());
        assert!(mcp_add_args(&spec("api", "ws", "wss://x", "local")).is_err());
    }

    #[test]
    fn refuses_an_empty_command_or_a_non_web_address() {
        assert_eq!(mcp_add_args(&spec("fs", "stdio", "   ", "local")).unwrap_err(), "Which command starts the server?");
        assert!(mcp_add_args(&spec("api", "http", "ftp://x.dev", "local")).is_err());
    }
}

#[tauri::command]
async fn mcp_add(state: State<'_, AppState>, slot: String, spec: McpServerSpec) -> Result<String, String> {
    let args = mcp_add_args(&spec)?;
    // The project's .mcp.json is committed: a literal secret stays out of it (only ${NAME} references go in).
    if spec.scope == "project" {
        mcp_config::check_committed(&mcp_config::to_config(&spec, &serde_json::Value::Null)?, "project", None)?;
    }
    claude_mcp(&state, &slot, args).await
}

#[tauri::command]
async fn mcp_remove(state: State<'_, AppState>, slot: String, name: String, scope: Option<String>) -> Result<String, String> {
    let mut args: Vec<String> = vec!["mcp".into(), "remove".into()];
    if let Some(sc) = scope.filter(|s| MCP_SCOPES.contains(&s.as_str())) {
        args.extend(["-s".into(), sc]);
    }
    args.extend(["--".into(), name]);
    claude_mcp(&state, &slot, args).await
}

/// Claude Code's own settings file: ~/.claude.json, or inside CLAUDE_CONFIG_DIR when that's set.
fn claude_json_file() -> Result<std::path::PathBuf, String> {
    match std::env::var_os("CLAUDE_CONFIG_DIR") {
        Some(dir) => Ok(std::path::PathBuf::from(dir).join(".claude.json")),
        None => Ok(std::path::PathBuf::from(std::env::var_os("HOME").ok_or("HOME is not set")?).join(".claude.json")),
    }
}

/// A server's stored settings for the edit form, with its secret values masked (see mcp_config).
#[tauri::command]
async fn mcp_form(state: State<'_, AppState>, slot: String, name: String, scope: String) -> Result<mcp_config::Form, String> {
    let folder = state.slots.get(&slot)?.folder()?;
    let stored = mcp_config::read_entry(&claude_json_file()?, &folder, &name, &scope)?.ok_or_else(|| format!("{name} isn't there any more. Reload the list."))?;
    mcp_config::to_form(&name, &scope, &stored)
}

fn add_json_args(scope: &str, name: &str, json: &str) -> Vec<String> {
    ["mcp", "add-json", "-s", scope, "--", name, json].map(String::from).to_vec()
}

fn remove_args(scope: &str, name: &str) -> Vec<String> {
    ["mcp", "remove", "-s", scope, "--", name].map(String::from).to_vec()
}

/// Runs one step of an edit with `claude mcp`.
async fn run_step(state: &AppState, slot: &str, step: mcp_config::Step) -> Result<String, String> {
    let args = match step {
        mcp_config::Step::Add { scope, name, json } => add_json_args(&scope, &name, &json),
        mcp_config::Step::Remove { scope, name } => remove_args(&scope, &name),
    };
    claude_mcp(state, slot, args).await
}

/// Saves an edited server: `from_name` and `from_scope` are where it is now, `spec` where it should be. The new entry is
/// added before the old one is removed, so a failure never loses the server. The exception is a server that keeps its
/// name in its scope: that name can't be added twice, so the old entry is removed and put back if the new one fails.
#[tauri::command]
async fn mcp_edit(state: State<'_, AppState>, slot: String, from_name: String, from_scope: String, spec: McpServerSpec) -> Result<String, String> {
    // The same checks as adding, on the new name, scope, type and address.
    mcp_add_args(&spec)?;
    let folder = state.slots.get(&slot)?.folder()?;
    let stored = mcp_config::read_entry(&claude_json_file()?, &folder, &from_name, &from_scope)?.ok_or_else(|| format!("{from_name} isn't there any more. Reload the list."))?;
    let config = mcp_config::to_config(&spec, &stored)?;
    let name = spec.name.trim().to_string();
    // Only an entry already in the project's file may keep its secret values as they are there.
    let kept = (from_scope == "project" && spec.scope == "project").then_some(&stored);
    mcp_config::check_committed(&config, &spec.scope, kept)?;
    let plan = mcp_config::edit_plan((&from_name, &from_scope), (&name, &spec.scope), config.to_string(), stored.to_string());
    let mcp_config::Plan { steps: [first, second], undo } = plan;
    // Nothing has changed yet when the first step fails.
    run_step(&state, &slot, first).await?;
    if let Err(e) = run_step(&state, &slot, second).await {
        return Err(match run_step(&state, &slot, undo).await {
            Ok(_) => format!("{e} Nothing changed."),
            Err(again) => format!("{e} Taking the change back failed too ({again}): check the list of servers."),
        });
    }
    Ok(format!("Saved {name}."))
}

/// Runs a command the user typed after "!" in the chat's folder; its output arrives as ui-events.
#[tauri::command]
async fn run_shell(app: AppHandle, state: State<'_, AppState>, slot: String, id: String, command: String) -> Result<(), String> {
    let s = state.slots.get(&slot)?;
    let folder = s.folder()?;
    let path_env = login_path(&state).await;
    s.shells.run(&id, &command, &folder, path_env.as_deref(), slots::tagged(&slot, emitter(&app)))
}

/// Types into a running command: the user's reply to what it asked. Async and off the main thread: a write can wait for
/// the command to read what's already in its terminal.
#[tauri::command]
async fn shell_input(state: State<'_, AppState>, slot: String, id: String, text: String) -> Result<(), String> {
    let shells = state.slots.get(&slot)?.shells.clone();
    tauri::async_runtime::spawn_blocking(move || shells.input(&id, &text)).await.map_err(|e| e.to_string())?
}

/// Starts the project's Run command (from its saved setting, never from the window's say-so) in the chat's folder, as a
/// command like any other of the chat's (see shell.rs): stopped with `stop_shell`, and when the chat closes. `id` is "run-…".
#[tauri::command]
async fn run_project(app: AppHandle, state: State<'_, AppState>, slot: String, id: String) -> Result<(), String> {
    if !id.starts_with("run-") {
        return Err(format!("{id:?} is not a run id."));
    }
    let s = state.slots.get(&slot)?;
    let folder = s.folder()?;
    // An agent in a worktree runs what its project's Run command says: the project is its main agent's folder.
    let project = match state.orchestra.parent_of(&slot) {
        Some(main) => state.slots.get(&main)?.folder()?,
        None => folder.clone(),
    };
    let command = state.setups.get(&project).run.ok_or("This project has no Run command: set one in its Project setup.")?;
    let path_env = login_path(&state).await;
    s.shells.run(&id, &command, &folder, path_env.as_deref(), slots::tagged(&slot, emitter(&app)))
}

#[tauri::command]
fn stop_shell(state: State<'_, AppState>, slot: String, id: String) -> Result<(), String> {
    state.slots.get(&slot)?.shells.stop(&id);
    Ok(())
}

/// The checked-out branch's commits since it left its base, for reviewing a local branch. `base`: the branch the review
/// says it is stacked on (see pr::branch for what is used when it doesn't say, or names one that isn't there).
#[tauri::command]
async fn branch_review(state: State<'_, AppState>, slot: String, hints: Option<Vec<String>>, base: Option<String>) -> Result<pr::BranchReview, String> {
    let s = state.slots.get(&slot)?;
    let hints = hints.unwrap_or_default();
    tauri::async_runtime::spawn_blocking(move || pr::review_branch(&review_folders(&s)?, &hints, base.as_deref()).map(|(_, review)| review)).await.map_err(|e| e.to_string())?
}

/// The newest commits of the worktree the Changes pane shows, for its History list.
#[tauri::command]
async fn commit_history(state: State<'_, AppState>, slot: String) -> Result<Vec<pr::Commit>, String> {
    let view = state.slots.get(&slot)?.view_folder()?;
    tauri::async_runtime::spawn_blocking(move || pr::history(&view)).await.map_err(|e| e.to_string())?
}

/// The worktree the chat is working in (Claude entered one itself), which the Changes pane reads from instead of the
/// chat's folder, and whether the user chose to look at the folder anyway.
#[derive(serde::Serialize)]
struct WorkView {
    #[serde(flatten)]
    folder: workdir::WorkFolder,
    main: bool,
    /// The chat was put in it (`enter_worktree`, or the user's pick), not found from where it edited.
    pinned: bool,
}

#[tauri::command]
async fn work_folder(state: State<'_, AppState>, slot: String) -> Result<Option<WorkView>, String> {
    let s = state.slots.get(&slot)?;
    tauri::async_runtime::spawn_blocking(move || {
        let Some(folder) = s.work_folder() else {
            // Out of the worktree: the next one starts on itself, not on the folder an earlier choice kept.
            s.view_main.store(false, std::sync::atomic::Ordering::Relaxed);
            return None;
        };
        let pinned = s.pin.lock().unwrap().as_deref() == Some(std::path::Path::new(&folder.path));
        Some(WorkView { folder, main: s.view_main.load(std::sync::atomic::Ordering::Relaxed), pinned })
    })
    .await
    .map_err(|e| e.to_string())
}

/// The project's linked worktrees, for the Changes pane's picker.
#[tauri::command]
async fn list_worktrees(state: State<'_, AppState>, slot: String) -> Result<Vec<workdir::WorkFolder>, String> {
    let s = state.slots.get(&slot)?;
    tauri::async_runtime::spawn_blocking(move || s.folder().map(|f| workdir::list(&f)).unwrap_or_default()).await.map_err(|e| e.to_string())
}

/// The user's pick in the Changes pane: put the chat in this worktree (`path` must be one of the project's linked worktrees),
/// or with none let its latest edit decide again. Checked as `enter_worktree`'s is.
#[tauri::command]
async fn pin_worktree(state: State<'_, AppState>, slot: String, path: Option<String>) -> Result<(), String> {
    let s = state.slots.get(&slot)?;
    tauri::async_runtime::spawn_blocking(move || {
        let folder = s.folder()?;
        workdir::call(folder.to_str(), &s.pin, &s.view_main, &serde_json::json!({ "path": path })).map(|_| ())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Chooses between the worktree and the chat's own folder for the Changes pane.
#[tauri::command]
fn set_view_main(state: State<'_, AppState>, slot: String, main: bool) -> Result<(), String> {
    state.slots.get(&slot)?.view_main.store(main, std::sync::atomic::Ordering::Relaxed);
    Ok(())
}

/// Stops one of the chat's background tasks; claude then lists what's left.
#[tauri::command]
async fn stop_task(state: State<'_, AppState>, slot: String, task_id: String) -> Result<(), String> {
    let s = state.slots.get(&slot)?;
    let mut session = s.session.lock().await;
    session.as_mut().ok_or("Claude isn't running.")?.stop_task(&task_id).await
}

#[tauri::command]
async fn interrupt(app: AppHandle, slot: String, by_user: Option<bool>, switching: Option<bool>) -> Result<(), String> {
    stop_turn(&app, &slot, by_user.unwrap_or(false), switching.unwrap_or(false)).await;

    Ok(())
}

/// `pr`: with the "pr" scope, the pull request's number. `base`: with the "branch" scope, the branch it is compared with.
#[tauri::command]
// A command's arguments are what the window names in its call, so they stay separate rather than bundled.
#[allow(clippy::too_many_arguments)]
async fn get_file_diff(state: State<'_, AppState>, slot: String, path: String, scope: Option<changes::Scope>, turn: Option<usize>, to_turn: Option<usize>, pr: Option<u32>, base: Option<String>) -> Result<FileDiff, String> {
    let s = state.slots.get(&slot)?;
    if scope == Some(changes::Scope::Pr) {
        // The file's path picks its repository, as it did for change_summary's list.
        let range = pr_range(&state, s.folder()?, pr, vec![path.clone()]).await?;
        return tauri::async_runtime::spawn_blocking(move || pr::file(&range, &path)).await.map_err(|e| e.to_string())?;
    }
    if scope == Some(changes::Scope::Branch) {
        // The file's own repository: in a workspace of several, that's the one under review.
        let dir = std::path::Path::new(&path).parent().map(|p| p.to_path_buf()).unwrap_or(s.folder()?);
        return tauri::async_runtime::spawn_blocking(move || pr::branch(&dir, &[], base.as_deref()).and_then(|(range, _)| pr::file(&range, &path))).await.map_err(|e| e.to_string())?;
    }
    if scope == Some(changes::Scope::Commit) {
        // `base` is the commit's sha, from the History list; the pane's worktree is where it is read.
        let sha = base.ok_or("No commit was chosen.")?;
        let view = s.view_folder()?;
        return tauri::async_runtime::spawn_blocking(move || pr::commit_range(&view, &sha).and_then(|range| pr::file(&range, &path))).await.map_err(|e| e.to_string())?;
    }
    if scope == Some(changes::Scope::Git) {
        let read = path.clone();
        let (original, current) = tauri::async_runtime::spawn_blocking(move || outside::diff_sides(&s.view_folder()?, std::path::Path::new(&read))).await.map_err(|e| e.to_string())??;
        return Ok(FileDiff { path, created: original.is_none(), deleted: current.is_none(), original: original.unwrap_or_default(), current: current.unwrap_or_default() });
    }
    let diff = s.changes.lock().unwrap().diff(&path, scope.unwrap_or_default(), turn, to_turn);
    diff
}

/// A chat's changed files as they stand on disk, so the Changes list catches what happened outside Claude's edits.
#[tauri::command]
/// `hints`: with the "pr" and "branch" scopes, the reviewed files' paths, which pick the repository when the folder
/// holds several. `base`: with the "branch" scope, the branch it is compared with.
#[allow(clippy::too_many_arguments)]
async fn change_summary(
    state: State<'_, AppState>,
    slot: String,
    scope: Option<changes::Scope>,
    turn: Option<usize>,
    to_turn: Option<usize>,
    pr: Option<u32>,
    hints: Option<Vec<String>>,
    base: Option<String>,
) -> Result<Vec<changes::ChangeSummary>, String> {
    summary_of(&state, &slot, scope, turn, to_turn, pr, hints, base).await
}

/// change_summary's answer, for the window and for a phone's Changes pane.
#[allow(clippy::too_many_arguments)]
async fn summary_of(state: &AppState, slot: &str, scope: Option<changes::Scope>, turn: Option<usize>, to_turn: Option<usize>, pr: Option<u32>, hints: Option<Vec<String>>, base: Option<String>) -> Result<Vec<changes::ChangeSummary>, String> {
    let s = state.slots.get(slot)?;
    if scope == Some(changes::Scope::Pr) {
        let range = pr_range(state, s.folder()?, pr, hints.unwrap_or_default()).await?;
        return tauri::async_runtime::spawn_blocking(move || pr::summary(&range)).await.map_err(|e| e.to_string())?;
    }
    if scope == Some(changes::Scope::Branch) {
        let hints = hints.unwrap_or_default();
        return tauri::async_runtime::spawn_blocking(move || pr::review_branch(&review_folders(&s)?, &hints, base.as_deref()).and_then(|(range, _)| pr::summary(&range))).await.map_err(|e| e.to_string())?;
    }
    if scope == Some(changes::Scope::Commit) {
        let sha = base.ok_or("No commit was chosen.")?;
        let view = s.view_folder()?;
        return tauri::async_runtime::spawn_blocking(move || pr::commit_range(&view, &sha).and_then(|range| pr::summary(&range))).await.map_err(|e| e.to_string())?;
    }
    if scope == Some(changes::Scope::Git) {
        return tauri::async_runtime::spawn_blocking(move || {
            let rows = outside::uncommitted(&s.view_folder()?).ok_or("This folder isn't in a git repository.")?;
            let mut out: Vec<changes::ChangeSummary> = rows.into_iter().map(|(path, created, deleted, added, removed)| changes::ChangeSummary { path, created, deleted, added, removed, moved_from: None }).collect();
            out.sort_by(|a, b| a.path.cmp(&b.path));
            Ok(out)
        })
        .await
        .map_err(|e| e.to_string())?;
    }
    let changes = s.changes.clone();
    tauri::async_runtime::spawn_blocking(move || {
        // Files changed outside Claude's edits; git runs without holding the tracker, which edits need meanwhile.
        let inputs = changes.lock().unwrap().scan_inputs();
        if let Some((baseline, known)) = inputs {
            let found = baseline.changes(|p| known.contains(p));
            changes.lock().unwrap().add_found(found);
        }
        changes.lock().unwrap().summary(scope.unwrap_or_default(), turn, to_turn)
    })
    .await
    .map_err(|e| e.to_string())
}

/// One picture of a waiting Variations card, as a data-ready JPEG (the window shows each version from it: the card's own input
/// carries labels and sizes, never pictures or paths).
#[tauri::command]
fn permission_image(state: State<'_, AppState>, slot: String, request_id: String, index: usize) -> Result<remote::protocol::RemoteImage, String> {
    let picture = state.slots.get(&slot)?.bridge.pending_image(&request_id, index).ok_or("That card is closed, or has no such picture.")?;
    Ok(remote::protocol::RemoteImage { media_type: "image/jpeg".into(), data: base64::Engine::encode(&base64::engine::general_purpose::STANDARD, &picture.jpeg) })
}

/// The waiting card whose first picture a notification carries.
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct BannerPicture {
    slot: String,
    request_id: String,
}

/// Posts a macOS notification, in place of the one with the same id.
#[tauri::command]
async fn banner_post(state: State<'_, AppState>, banner: banner::Banner, picture: Option<BannerPicture>) -> Result<(), String> {
    let jpeg = picture.and_then(|p| Some(state.slots.get(&p.slot).ok()?.bridge.pending_image(&p.request_id, 0)?.jpeg.clone()));
    // Off the main thread: a picture goes through a file.
    tauri::async_runtime::spawn_blocking(move || banner::post(&banner, jpeg.as_deref().map(|j| &j[..]))).await.map_err(|e| e.to_string())
}

/// Takes down the notifications with these ids.
#[tauri::command]
fn banner_clear(ids: Vec<String>) {
    banner::clear(&ids);
}

/// Brings the window to the front, for a notification's button that turned out to need it.
#[tauri::command]
fn banner_show_window(app: AppHandle) {
    menu_bar::show_main(&app);
}

/// The running app a waiting Knobs card holds, or why there is none (the card was answered, withdrawn or never a Knobs card).
fn knob_link(state: &AppState, slot: &str, request_id: &str) -> Result<std::sync::Arc<tweaks::KnobLink>, String> {
    state.slots.get(slot)?.bridge.knobs(request_id).ok_or_else(|| "That card is closed.".to_string())
}

/// Turns one knob of a waiting Knobs card in the running app, and says what the app has now (it clamps to its own range).
#[tauri::command]
async fn tweak_set(state: State<'_, AppState>, slot: String, request_id: String, id: String, value: f64) -> Result<remote::protocol::RemoteKnobValue, String> {
    let link = knob_link(&state, &slot, &request_id)?;
    Ok(remote::protocol::RemoteKnobValue { value: link.set(&id, value).await? })
}

/// Plays the waiting Knobs card's animation again in the running app.
#[tauri::command]
async fn tweak_replay(state: State<'_, AppState>, slot: String, request_id: String) -> Result<(), String> {
    knob_link(&state, &slot, &request_id)?.replay().await
}

/// What a waiting Knobs card's app looks like: its screen as it is, or its animation played again and filmed.
async fn preview_of(link: &tweaks::KnobLink, replay: bool, video: bool) -> Result<tweaks::Look, String> {
    if replay { link.replayed(video).await } else { Ok(tweaks::Look { frames: vec![link.snapshot().await?], video: None }) }
}

/// What a Knobs card shows of the running app: its screen, or its replay as a video (the window plays it) or as pictures.
#[tauri::command]
async fn tweak_preview(state: State<'_, AppState>, slot: String, request_id: String, replay: bool) -> Result<remote::protocol::RemoteTweakPreview, String> {
    let link = knob_link(&state, &slot, &request_id)?;
    Ok(preview_of(&link, replay, true).await?.into())
}

#[tauri::command]
async fn respond_permission(state: State<'_, AppState>, slot: String, request_id: String, allow: bool, message: Option<String>, updated_input: Option<serde_json::Value>) -> Result<(), String> {
    answer_prompt(&state, &slot, &request_id, allow, message, updated_input, remote::SENT_BY_DESKTOP).await
}

/// What the window offers a phone to choose between: its presets (Settings › Models), by id, name and a line on what each does,
/// where a chat may run (Claude Code, and an endpoint or two; the window leaves out any whose questions a phone can't answer), and
/// each of those providers' models, and what each project's new chats run on when a phone chooses nothing.
#[tauri::command]
fn remote_window_controls(state: State<'_, AppState>, presets: Vec<remote::protocol::RemotePreset>, providers: Option<Vec<remote::protocol::RemoteProvider>>, models: Option<Vec<remote::protocol::RemoteModels>>, accounts: Option<Vec<remote::protocol::RemoteAccount>>, runs: Option<Vec<remote::protocol::RemoteProjectRun>>) {
    state.remote.hub.set_presets(presets);
    // What each project's new chats run on, so a phone names it in place of "the project's own".
    state.remote.hub.set_runs(runs.unwrap_or_default());
    state.remote.hub.set_providers(providers.unwrap_or_default());
    state.remote.hub.set_models(models.unwrap_or_default());
    // Only an account the Mac really has (what the window says is checked against its own list), under the name the Mac keeps.
    let known = state.accounts.list();
    let listed = accounts.unwrap_or_default().into_iter().filter_map(|a| known.iter().find(|k| k.id == a.id).map(|k| remote::protocol::RemoteAccount { id: k.id.clone(), name: k.name.clone() })).collect();
    state.remote.hub.set_accounts(listed);
}

/// What the window knows of its open chats, for the session hub: the titles it shows, and which are asleep.
#[tauri::command]
fn remote_window_chats(state: State<'_, AppState>, chats: Vec<remote::WindowChat>) {
    state.highlights_wanted.lock().unwrap().listed(&chats.iter().map(|c| (c.slot.as_str(), c.session_id.as_deref())).collect::<Vec<_>>());
    state.widgets_told.lock().unwrap().listed(&chats.iter().map(|c| (c.slot.as_str(), c.session_id.as_deref())).collect::<Vec<_>>());
    state.remote.window_chats(&chats);
}

/// What the window's Desks hold, for a phone's Desk (see remote/desk.rs).
#[tauri::command]
fn remote_window_desk(state: State<'_, AppState>, desk: remote::desk::WindowDesk) {
    state.remote.window_desk(desk);
}

/// Where the user's work stands (Your work), for a phone's Work tab (see remote/work.rs).
#[tauri::command]
fn remote_window_work(state: State<'_, AppState>, work: remote::work::WindowWork) {
    state.remote.window_work(work);
}

/// The sidebar's One project (None: every project), for the phones that follow it.
#[tauri::command]
fn remote_window_single(state: State<'_, AppState>, single: Option<remote::single::WindowSingle>) {
    state.remote.window_single(single);
}

/// Settings › Remote control: whether it is on, and the paired devices.
#[tauri::command]
fn remote_settings(state: State<'_, AppState>) -> remote::RemoteView {
    state.remote.view()
}

/// The view after a change, with why it couldn't be saved when it couldn't (it holds until Lantern restarts).
#[tauri::command]
async fn remote_set_enabled(app: AppHandle, state: State<'_, AppState>, on: bool) -> Result<remote::RemoteView, String> {
    let saved = state.remote.store.set_enabled(on);
    if on {
        // Couldn't listen (the port is taken, the Keychain said no): it is off again, unless another start got it going.
        if let Err(e) = start_remote(&app).await {
            if !state.remote.is_running() {
                let _ = state.remote.store.set_enabled(false);
            }
            return Ok(state.remote.view_after::<()>(Err(e)));
        }
    } else {
        let _one_at_a_time = state.remote.lifecycle.lock().await;
        state.remote.stop();
    }
    Ok(state.remote.view_after(saved))
}

#[tauri::command]
fn remote_set_show_titles(state: State<'_, AppState>, on: bool) -> remote::RemoteView {
    state.remote.view_after(state.remote.store.set_show_titles(on))
}

#[tauri::command]
fn remote_set_rich_notifications(state: State<'_, AppState>, on: bool) -> remote::RemoteView {
    state.remote.view_after(state.remote.store.set_rich_notifications(on))
}

/// "Reach this Mac from anywhere" (see remote/anywhere.rs).
#[tauri::command]
fn remote_set_anywhere(state: State<'_, AppState>, on: bool) -> remote::RemoteView {
    let saved = state.remote.anywhere.set(on);
    state.remote.view_after(saved)
}

/// Holds the Mac awake while Remote control is on, so a phone away from home can still reach it.
#[tauri::command]
fn remote_set_keep_awake(state: State<'_, AppState>, on: bool) -> remote::RemoteView {
    state.remote.view_after(state.remote.set_keep_awake(on))
}

/// Whether paired phones may use Auto (start a chat on it, or put a chat on it). Off by default.
#[tauri::command]
fn remote_set_allow_auto(state: State<'_, AppState>, on: bool) -> remote::RemoteView {
    state.remote.view_after(state.remote.store.set_allow_phone_auto(on))
}

/// Whether paired phones may run `!` commands in a chat. Off by default: it runs what the phone types, as the user.
#[tauri::command]
fn remote_set_allow_shell(state: State<'_, AppState>, on: bool) -> remote::RemoteView {
    state.remote.view_after(state.remote.store.set_allow_phone_shell(on))
}

/// The most a push key file may weigh (Apple's are about 250 bytes): anything bigger isn't one, and isn't read.
const PUSH_KEY_FILE_MAX: u64 = 4096;

/// Imports the push key (a .p8 file) for the lock-screen cards. It is checked (it must parse and sign), then kept in the
/// Keychain; the file stays where it was, and nothing of it is shown or logged. Off the main thread: the Keychain may ask first.
#[tauri::command]
async fn remote_set_live_key(app: AppHandle, path: String, key_id: String, team_id: String) -> Result<remote::RemoteView, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = std::path::Path::new(&path);
        let meta = std::fs::metadata(path).map_err(|_| "Lantern couldn't open that file.".to_string())?;
        if !meta.is_file() || meta.len() > PUSH_KEY_FILE_MAX {
            return Err("That isn't a push key: it should be the .p8 file Apple gave you.".to_string());
        }
        let text = std::fs::read_to_string(path).map_err(|_| "That isn't a push key: it should be the .p8 file Apple gave you.".to_string())?;
        let state = app.state::<AppState>();
        state.remote.live.import(&key_id, &team_id, &text)?;
        Ok(state.remote.view())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// A QR code for pairing a phone, good for five minutes and one try. Off the main thread: the Mac's key comes from the
/// Keychain, which may ask the user first.
#[tauri::command]
async fn remote_pair(app: AppHandle) -> Result<remote::PairView, String> {
    tauri::async_runtime::spawn_blocking(move || app.state::<AppState>().remote.pair(&remote::local_addresses(), &mac_name(), remote::now_ms())).await.map_err(|e| e.to_string())?
}

#[tauri::command]
fn remote_pair_cancel(state: State<'_, AppState>) {
    state.remote.store.cancel_offer();
}

/// Forgets a paired device: it can't connect again until it pairs again.
#[tauri::command]
fn remote_remove_device(state: State<'_, AppState>, id: String) -> remote::RemoteView {
    let removed = state.remote.store.remove_device(&id);
    state.remote.disconnect(&id);
    state.remote.view_after(removed)
}

/// The Mac's name as the user set it (Sharing settings), for the phone to show.
fn mac_name() -> String {
    std::process::Command::new("/usr/sbin/scutil")
        .args(["--get", "ComputerName"])
        .output()
        .ok()
        .and_then(|o| String::from_utf8(o.stdout).ok())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "Mac".into())
}

/// Asks the window to wake an asleep chat for a paired phone (the window wakes chats: it has what they were restored
/// with). Refused for a chat that isn't listed, or isn't asleep.
fn request_wake(app: &AppHandle, state: &AppState, slot: &str) -> Result<(), String> {
    if !state.remote.wakeable(slot) {
        return Err("That chat isn't asleep.".into());
    }
    app.emit("remote-wake", slot).map_err(|e| e.to_string())
}

/// How long the window has to open the chat a phone asked for, and then to list it where the phone can follow it. Generous: a
/// window the Mac has put in the background can be slow to answer, and an answer that comes after this is lost (the chat is made
/// all the same, and a phone's Try again then made a second one). A phone's named start doesn't hang on its link meanwhile.
const NEW_CHAT_WAIT: std::time::Duration = std::time::Duration::from_secs(45);

/// Asks the window to start a chat for a paired phone, and says which slot it made once the chat is listed where the phone
/// can follow it. The window does it (it owns chats and what they start with), on Ask, without switching what it shows.
#[allow(clippy::too_many_arguments)]
async fn request_new_chat(app: &AppHandle, folder: String, text: String, by: String, permissions: remote::protocol::RemotePermissions, preset: Option<String>, workflow: remote::protocol::RemoteWorkflow, provider: Option<String>, images: Vec<remote::protocol::RemoteImage>, model: remote::gateway::NewChatModel) -> Result<String, String> {
    let state = app.state::<AppState>();
    let (id, answer) = state.remote.expect_new_chat();
    // With no message (the phone sends it itself once the chat is there) or with pictures (they never go through the window), the
    // window starts the chat with nothing in it.
    let hold_first = !images.is_empty() || text.trim().is_empty();
    let listed_in = folder.clone();
    let request = remote::NewChatRequest { id: id.clone(), folder, text: text.clone(), permissions: permissions.as_str(), preset, workflow: workflow.as_str(), provider, hold_first, model: model.model, effort: model.effort, account: model.account, web: model.web };
    if let Err(e) = app.emit("remote-new-chat", &request) {
        state.remote.forget_new_chat(&id);
        return Err(e.to_string());
    }
    let slot = match tokio::time::timeout(NEW_CHAT_WAIT, answer).await {
        Ok(Ok(result)) => result?,
        _ => {
            state.remote.forget_new_chat(&id);
            // The window may have started it after all (it only answered late): don't invite a second one.
            return Err("Lantern didn't answer in time. The chat may still have started on your Mac: look in your chats before trying again.".into());
        }
    };
    // The window has made the chat: it is listed now, so the phone can follow it and send to it at once. (It used to be listed
    // only once its agent was up, and a start whose agent took over 3 seconds, as Antigravity's can, was told to the phone as
    // failed although the chat was there: the phone then started another.)
    state.remote.hub.opened(&slot, &listed_in);
    state.remote.starting(&slot);
    if !images.is_empty() {
        // An older phone's first message with pictures: it goes from here, once the chat's agent is running.
        agent_up(&state, &slot).await.map_err(|_| "The chat started, but your message and photos didn't go. Open the chat and send them again.".to_string())?;
        send_user_message(app, &state, &slot, &text, &format!("{by}:first"), &images, Sender::Person, None).await?;
    }
    Ok(slot)
}

/// How long a message waits for the agent of a chat a phone just started (Codex and Antigravity can take a while).
const AGENT_START_WAIT: std::time::Duration = std::time::Duration::from_secs(90);

/// Waits for the agent of a chat a phone just started to be up (see Remote::starting): at once for any other chat, which then
/// has an agent or says it hasn't when sent to, as before.
async fn agent_up(state: &AppState, slot: &str) -> Result<(), String> {
    if !state.remote.is_starting(slot) {
        return Ok(());
    }
    // Until its start is over (start_session), not only until the agent runs: the start arms the pre-hook the first message carries.
    let over = tokio::time::timeout(AGENT_START_WAIT, async {
        while state.remote.is_starting(slot) {
            tokio::time::sleep(std::time::Duration::from_millis(80)).await;
        }
    })
    .await;
    if over.is_err() {
        state.remote.started(slot);
    }
    let running = match state.slots.get(slot) {
        Ok(s) => s.session.lock().await.is_some(),
        Err(_) => false,
    };
    if !running {
        return Err("The chat's agent didn't start on your Mac. Open the chat there to see why, then try again.".into());
    }
    Ok(())
}

/// A phone asked for a step of the user's work: the window is asked (it knows what the item is and where the chat for it is), and
/// answers with what it did, as ("sent" or "started", where), or why not.
async fn request_work_step(app: &AppHandle, key: String, sig: String) -> Result<(String, String), String> {
    let state = app.state::<AppState>();
    let (id, answer) = state.remote.expect_work_step();
    if let Err(e) = app.emit("remote-work-step", &remote::WorkStepRequest { id: id.clone(), key, sig }) {
        state.remote.forget_new_chat(&id);
        return Err(e.to_string());
    }
    match tokio::time::timeout(NEW_CHAT_WAIT, answer).await {
        Ok(Ok(result)) => {
            let said = result?;
            let (kind, to) = said.split_once('\u{1f}').unwrap_or((said.as_str(), ""));
            Ok((kind.to_string(), to.to_string()))
        }
        _ => {
            state.remote.forget_new_chat(&id);
            // The window may have sent it after all (it only answered late): don't invite a second one.
            Err("Lantern didn't answer in time. The step may still have been sent: look in your chats before trying again.".into())
        }
    }
}

/// A dashboard as a phone reads it before trusting it: each command whole, where its program is, and any problems.
fn phone_dashboard(d: &dashboard::Dashboard, root: &std::path::Path, path_env: Option<&str>, trusted: &[String]) -> remote::protocol::RemoteDashboard {
    let commands = dashboard_run::commands(d, root, path_env)
        .into_iter()
        .map(|c| remote::protocol::RemoteDashboardCommand { form: c.title.clone().unwrap_or_else(|| c.form.clone()), kind: c.kind.to_string(), field: c.field, command: c.command, program: c.program, error: c.error })
        .collect();
    remote::protocol::RemoteDashboard {
        file: d.file.clone(),
        title: d.spec.as_ref().map(|s| s.title.clone()),
        hash: d.hash.clone(),
        trusted: d.spec.is_some() && trusted.contains(&d.hash),
        problems: d.issues.iter().take(10).map(|i| if i.path.is_empty() { i.message.clone() } else { format!("{}: {}", i.path, i.message) }).collect(),
        commands,
    }
}

/// A phone asked for a chat's pull requests (`step` None) or one of their steps: the window is asked, since it lays the list out
/// and knows which chat is on which branch. Its answer is the list as JSON, or what the step did.
async fn ask_window_pulls(app: &AppHandle, slot: String, fresh: bool, step: Option<String>) -> Result<String, String> {
    let state = app.state::<AppState>();
    let (id, answer) = state.remote.expect_pulls();
    if let Err(e) = app.emit("remote-pulls", &remote::PullsRequest { id: id.clone(), slot, fresh, step: step.clone() }) {
        state.remote.forget_new_chat(&id);
        return Err(e.to_string());
    }
    match tokio::time::timeout(PULLS_WAIT, answer).await {
        Ok(Ok(result)) => result,
        _ => {
            state.remote.forget_new_chat(&id);
            Err(if step.is_some() { "Lantern didn't answer in time. The step may still have been sent: look in your chats before trying again." } else { "Lantern didn't answer in time. Try again." }.into())
        }
    }
}

/// How long a phone waits for the window to lay out pull requests (it may ask GitHub first).
const PULLS_WAIT: std::time::Duration = std::time::Duration::from_secs(40);

/// The window's answer to `remote-pulls`: the list as JSON, what a step did, or why not.
#[tauri::command]
fn remote_pulls_done(state: State<'_, AppState>, id: String, said: Option<String>, error: Option<String>) {
    let result = match (said, error) {
        (Some(said), None) if said.len() <= 2_000_000 => Ok(said),
        (_, Some(e)) => Err(e.chars().take(300).collect()),
        _ => Err("Lantern didn't answer that.".to_string()),
    };
    state.remote.pulls_done(&id, result);
}

/// The window's answer to `remote-work-step`: what it did, or why not.
#[tauri::command]
fn remote_work_step_done(state: State<'_, AppState>, id: String, kind: Option<String>, to: Option<String>, error: Option<String>) {
    let result = match (kind, error) {
        (Some(kind), None) if matches!(kind.as_str(), "sent" | "started") => Ok((kind, to.unwrap_or_default().chars().take(120).filter(|c| !c.is_control()).collect())),
        (_, Some(e)) => Err(e.chars().take(300).collect()),
        _ => Err("Lantern didn't do that step.".to_string()),
    };
    state.remote.work_step_done(&id, result);
}

/// The window says where it found `claude`, for the calls the backend makes by itself (what to suggest on a phone).
#[tauri::command]
fn remote_claude_path(state: State<'_, AppState>, path: String) {
    state.remote.set_claude(&path);
}

/// The window's answer to `remote-new-chat`: the slot of the chat it started, or why it didn't.
#[tauri::command]
fn remote_new_chat_done(state: State<'_, AppState>, id: String, slot: Option<String>, error: Option<String>) {
    let result = match (slot, error) {
        (Some(slot), None) if slots::valid_slot(&slot) => Ok(slot),
        (_, Some(e)) => Err(e.chars().take(300).collect()),
        _ => Err("Lantern didn't start that chat.".to_string()),
    };
    state.remote.new_chat_done(&id, result);
}

/// Answers a prompt of chat `slot` for whoever answered it (`by`: the window, or a paired phone). The first answer
/// counts: every client is told it was answered, and a later answer is refused.
async fn answer_prompt(state: &AppState, slot: &str, request_id: &str, allow: bool, message: Option<String>, updated_input: Option<serde_json::Value>, by: &str) -> Result<(), String> {
    let s = state.slots.get(slot)?;
    // A card of versions or knobs takes only its own choices (an Allow with anything else is no pick, from the window or a phone).
    let card = s.bridge.pending().into_iter().find(|p| p.request_id == request_id).filter(|p| shape::is_card(&p.tool_name));
    let mut message = message;
    // A Knobs card's connection is held until the answer is settled: a Keep that loses to a Close must find the app put back.
    let knobs = card.as_ref().and_then(|c| shape::knobs_link(&s.bridge, c));
    if let Some(card) = &card {
        // A Knobs Keep is answered with the values the app has, which the app is asked for here.
        if let Some(said) = shape::card_answer(&s.bridge, card, allow, message.as_deref()).await? {
            message = Some(said);
        }
    }
    // A card the agent raised in its own protocol takes the answers too (an ACP agent's question).
    let mut answered = s.bridge.respond(request_id, allow, message, updated_input.clone());
    if !answered {
        if let Some(session) = s.session.lock().await.as_mut() {
            answered = session.respond_permission(request_id, allow, updated_input.as_ref()).await;
        }
    }
    shape::card_done(knobs, allow, answered);
    if answered {
        // An approval (not a question's answers, which come as the tool's new input) is counted for Insights: on the Mac (the
        // window, web Claude's) or on a phone (its device id).
        if updated_input.is_none() && card.is_none() && by != orchestra::ANSWERED_BY {
            insights::note_approval(now_ms().unwrap_or(0), by != remote::SENT_BY_DESKTOP && by != webclaude::store::SENT_BY);
        }
        // A thread's question answered (from its chat, its lead's or a phone): its lead hears what was asked and answered.
        if let (true, Some(answered)) = (allow, updated_input.as_ref()) {
            state.orchestra.note_question_answered(slot, answered);
        }
        publish_state(state, slot, ui_event::UiEvent::PermissionResolved { request_id: request_id.to_string(), allow, by: by.to_string() });
        Ok(())
    } else {
        Err(NOT_PENDING.into())
    }
}

/// What answering a prompt that's already closed says. The window matches it word for word (store.ts `NOT_PENDING`): it
/// was a lost race, not a failure, since the card is closed by the answer that won (or by the withdrawal).
const NOT_PENDING: &str = "That permission request is no longer pending: it was answered already, or Claude stopped asking.";

/// The "Always allow" rules Settings lists: this chat's (when it's open), then every folder's.
#[tauri::command]
fn list_permission_rules(state: State<'_, AppState>, slot: Option<String>) -> Vec<permission::rules::RuleEntry> {
    use permission::rules::{RuleEntry, Scope};
    let chat = slot.and_then(|id| state.slots.get(&id).ok()).map(|s| s.bridge.chat_rules()).unwrap_or_default();
    let chat = chat.into_iter().map(|rule| RuleEntry { scope: Scope::Chat, folder: None, rule });
    let folders = state.folder_rules.all().into_iter().flat_map(|(folder, rules)| rules.into_iter().map(move |rule| RuleEntry { scope: Scope::Folder, folder: Some(folder.clone()), rule }));
    chat.chain(folders).collect()
}


/// The open pull requests of the folder's repository, for the start screen's "Review a PR" picker. An error is a message
/// for the user: gh missing, not logged in, or not a GitHub repository.
#[tauri::command]
async fn list_open_prs(state: State<'_, AppState>, folder: String) -> Result<Vec<pr::OpenPr>, String> {
    let path_env = login_path(&state).await;
    let folder = std::path::PathBuf::from(folder);
    tauri::async_runtime::spawn_blocking(move || pr::open_prs(&folder, path_env.as_deref())).await.map_err(|e| e.to_string())?
}

/// The open pull requests of the repository `folder` is in, for its chats' Pull requests tab (read-only: see `pulls.rs`).
/// `fresh`: the tab's Refresh, which asks GitHub again rather than use what it said in the last 90 s (at most every 15 s).
#[tauri::command]
async fn project_pulls(state: State<'_, AppState>, folder: String, fresh: Option<bool>) -> Result<pulls::ProjectPulls, String> {
    let path_env = login_path(&state).await;
    let folder = std::path::PathBuf::from(folder);
    tauri::async_runtime::spawn_blocking(move || pulls::project_pulls(&folder, fresh == Some(true), path_env.as_deref())).await.map_err(|e| e.to_string())
}

/// How the projects with a chat open stand, for the Desk's board (read-only: see `status.rs`). The folders are the hub's
/// open chats', less the workers' and other agents' worktrees. `fresh`: the Desk's Refresh, which asks GitHub again rather
/// than use what it said in the last 90 s (at most every 15 s).
#[tauri::command]
async fn desk_status(app: AppHandle, state: State<'_, AppState>, fresh: Option<bool>) -> Result<Vec<status::RepoStatus>, String> {
    if fresh == Some(true) {
        status::forget_github();
    }
    let path_env = login_path(&state).await;
    let workers = app.path().app_local_data_dir().ok().map(|d| d.join("worktrees"));
    let mut folders: Vec<String> = state
        .remote
        .hub
        .chats()
        .into_iter()
        .filter(|c| !state.orchestra.is_worker(&c.slot))
        .filter_map(|c| c.folder)
        .filter(|f| !status::agents_worktree(std::path::Path::new(f), workers.as_deref()))
        .collect();
    folders.sort();
    folders.dedup();
    tauri::async_runtime::spawn_blocking(move || status::status(&folders, workers.as_deref(), path_env.as_deref())).await.map_err(|e| e.to_string())
}

/// The Keychain item for the Linear key: a dev run's own (LANTERN_REMOTE_FILE set), so trying things out never touches the real one.
fn linear_service() -> &'static str {
    if std::env::var_os("LANTERN_REMOTE_FILE").is_some() { linear::DEV_SERVICE } else { linear::SERVICE }
}

/// Checks a Linear API key and keeps it in the Keychain (see `linear.rs`); the key never comes back to the window.
#[tauri::command]
async fn linear_connect(key: String) -> Result<linear::LinearWork, String> {
    linear::connect(linear_service(), &key).await
}

/// Forgets the Linear key.
#[tauri::command]
async fn linear_disconnect() -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(|| linear::disconnect(linear_service())).await.map_err(|e| e.to_string())?
}

/// Your issues in Linear, for the Desk (read-only). `fresh`: the Desk's Refresh.
#[tauri::command]
async fn linear_work(fresh: Option<bool>) -> Result<linear::LinearWork, String> {
    Ok(linear::work(linear_service(), fresh == Some(true)).await)
}

/// The pull request on the folder's branch and how its checks stand (read-only: see `checks::watch`). An error is a call
/// that failed for a reason that may pass; the window keeps what it knew.
#[tauri::command]
async fn pr_watch(state: State<'_, AppState>, folder: String) -> Result<checks::PrWatch, String> {
    let path_env = login_path(&state).await;
    let folder = std::path::PathBuf::from(folder);
    tauri::async_runtime::spawn_blocking(move || checks::watch(&folder, path_env.as_deref())).await.map_err(|e| e.to_string())?
}

/// The end of the log of a failed check's run (read-only). `run_id` must be digits.
#[tauri::command]
async fn pr_failure_log(state: State<'_, AppState>, folder: String, run_id: String) -> Result<String, String> {
    let path_env = login_path(&state).await;
    let folder = std::path::PathBuf::from(folder);
    tauri::async_runtime::spawn_blocking(move || checks::failure_log(&folder, &run_id, path_env.as_deref())).await.map_err(|e| e.to_string())?
}

/// Whether the GitHub CLI is installed and logged in, for the "Pull request checks" dialog.
#[tauri::command]
async fn gh_access(state: State<'_, AppState>) -> Result<checks::GhAccess, String> {
    let path_env = login_path(&state).await;
    tauri::async_runtime::spawn_blocking(move || checks::gh_access(path_env.as_deref())).await.map_err(|e| e.to_string())
}

/// Step by step's flavours as the prompt Claude runs with has them: each one's section and its headings. The window
/// repeats them in its notes (switching flavour, a page it couldn't read), so they're never a copy that has drifted.
#[tauri::command]
fn steps_guide() -> Vec<args::FlavourGuide> {
    args::FLAVOURS.iter().chain([&args::EXPLAIN]).filter_map(|f| args::flavour_guide(f)).collect()
}

/// Makes an "Always allow" rule from a card (the request itself is answered by respond_permission).
#[tauri::command]
fn add_permission_rule(state: State<'_, AppState>, slot: String, rule: permission::rules::NewRule) -> Result<(), String> {
    state.slots.get(&slot)?.bridge.add_rule(rule.scope, rule.rule)
}

/// Removes a rule Settings lists. A chat rule goes with its chat, so that chat has to be open.
#[tauri::command]
fn remove_permission_rule(state: State<'_, AppState>, slot: Option<String>, entry: permission::rules::RuleEntry) -> Result<(), String> {
    use permission::rules::Scope;
    match entry.scope {
        Scope::Chat => slot.and_then(|id| state.slots.get(&id).ok()).ok_or("That chat is no longer open.")?.bridge.remove_chat_rule(&entry.rule),
        Scope::Folder => state.folder_rules.remove(&entry.folder.ok_or("A folder rule needs its folder.")?, &entry.rule),
    }
    Ok(())
}

/// What the Ship it dialog shows about the folder's repository (read-only: see `git::ship_info`).
#[tauri::command]
async fn ship_info(state: State<'_, AppState>, folder: String) -> Result<git::ShipInfo, String> {
    let path_env = login_path(&state).await;
    let folder = std::path::PathBuf::from(folder);
    tauri::async_runtime::spawn_blocking(move || git::ship_info(&folder, path_env.as_deref())).await.map_err(|e| e.to_string())
}

#[tauri::command]
fn git_branch(folder: String) -> Option<String> {
    git::current_branch(std::path::Path::new(&folder))
}

/// File browsing is confined to the folder the chat was started in.
#[tauri::command]
async fn list_dir(state: State<'_, AppState>, slot: String, path: String) -> Result<Vec<files::Entry>, String> {
    let root = state.slots.get(&slot)?.folder()?;
    tauri::async_runtime::spawn_blocking(move || files::list_dir(&root, std::path::Path::new(&path))).await.map_err(|e| e.to_string())?
}

/// The chat's folder and its files for search and file mentions, listed at most every 15 seconds.
async fn file_index(state: &State<'_, AppState>, slot: &str) -> Result<(std::path::PathBuf, Arc<Vec<String>>), String> {
    const FRESH_FOR: std::time::Duration = std::time::Duration::from_secs(15);
    let s = state.slots.get(slot)?;
    let root = s.folder()?;
    let cached = s.file_index.lock().unwrap().as_ref().filter(|(r, at, _)| *r == root && at.elapsed() < FRESH_FOR).map(|(_, _, paths)| paths.clone());
    if let Some(paths) = cached {
        return Ok((root, paths));
    }
    let walk_root = root.clone();
    let paths = Arc::new(tauri::async_runtime::spawn_blocking(move || files::all_files(&walk_root)).await.map_err(|e| e.to_string())?);
    *s.file_index.lock().unwrap() = Some((root.clone(), std::time::Instant::now(), paths.clone()));
    Ok((root, paths))
}

/// Files in the chat's folder whose paths fuzzy-match `query`, best first.
#[tauri::command]
async fn find_files(state: State<'_, AppState>, slot: String, query: String) -> Result<Vec<files::Found>, String> {
    let (root, paths) = file_index(&state, &slot).await?;
    tauri::async_runtime::spawn_blocking(move || files::find(&root, &paths, &query, 60)).await.map_err(|e| e.to_string())
}

/// Lines in the chat's folder's files that match `query`, by file. A newer search cancels this one.
#[tauri::command]
async fn search_text(state: State<'_, AppState>, slot: String, query: files::TextQuery) -> Result<files::TextResults, String> {
    use std::sync::atomic::Ordering;
    let s = state.slots.get(&slot)?;
    let root = s.folder()?;
    let this = s.text_search.fetch_add(1, Ordering::SeqCst) + 1;
    let slot_ref = s.clone();
    tauri::async_runtime::spawn_blocking(move || files::search_text(&root, &query, &|| slot_ref.text_search.load(Ordering::Relaxed) != this))
        .await
        .map_err(|e| e.to_string())?
}

/// For each file mention in Claude's text, the file in the chat's folder it means, if any. `whole_paths_only`: a bare or
/// partial name means nothing (a review, whose links must not open a file that merely shares a name).
#[tauri::command]
async fn resolve_files(state: State<'_, AppState>, slot: String, mentions: Vec<String>, whole_paths_only: Option<bool>) -> Result<Vec<Option<String>>, String> {
    let (root, paths) = file_index(&state, &slot).await?;
    let partial = !whole_paths_only.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || {
        let set: std::collections::HashSet<&str> = paths.iter().map(String::as_str).collect();
        mentions.iter().map(|m| files::resolve(&root, &set, m, partial)).collect()
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
async fn read_file(state: State<'_, AppState>, slot: String, path: String) -> Result<String, String> {
    let root = state.slots.get(&slot)?.folder()?;
    tauri::async_runtime::spawn_blocking(move || files::read_file(&root, std::path::Path::new(&path))).await.map_err(|e| e.to_string())?
}

/// Saves a file the user edited, and tells the chat's change tracker about it as Claude's own edits are: under the path
/// as the UI has it (not the resolved one, which can differ for a symlinked folder), with the text from before, so it
/// shows in Changes with a diff. A file already tracked keeps its first original.
fn save_tracked(root: &std::path::Path, tracker: &std::sync::Mutex<changes::ChangeTracker>, path: &str, text: &str, expected: Option<&str>) -> Result<files::Written, String> {
    let written = files::write_file(root, std::path::Path::new(path), text, expected)?;
    if let files::Written::Saved { previous, changed: true } = &written {
        tracker.lock().unwrap().record(path, previous.clone());
    }
    Ok(written)
}

/// Saves the user's edit of a file in the chat's folder, unless it changed on disk since the editor opened it.
#[tauri::command]
async fn write_file(state: State<'_, AppState>, slot: String, path: String, text: String, expected: Option<String>) -> Result<files::Written, String> {
    let s = state.slots.get(&slot)?;
    let root = s.folder()?;
    let changes = s.changes.clone();
    tauri::async_runtime::spawn_blocking(move || save_tracked(&root, &changes, &path, &text, expected.as_deref())).await.map_err(|e| e.to_string())?
}

/// Puts the chosen files back to how they stood before a turn, a range of turns, or the chat (see revert.rs). Each comes
/// with the text the user was shown, so a newer edit is reported as a conflict rather than overwritten.
#[tauri::command]
async fn revert_files(state: State<'_, AppState>, slot: String, scope: changes::Scope, turn: Option<usize>, to_turn: Option<usize>, files: Vec<revert::Shown>) -> Result<Vec<revert::Outcome>, String> {
    let s = state.slots.get(&slot)?;
    let root = s.folder()?;
    let changes = s.changes.clone();
    tauri::async_runtime::spawn_blocking(move || revert::revert_files(&root, &changes, scope, turn, to_turn, &files, &trash::move_to_trash))
        .await
        .map_err(|e| e.to_string())?
}

/// Undoes a revert: each file goes back to the text it had before, or is taken away if the revert brought it back.
#[tauri::command]
async fn undo_revert(state: State<'_, AppState>, slot: String, files: Vec<revert::Undo>) -> Result<Vec<revert::Outcome>, String> {
    let root = state.slots.get(&slot)?.folder()?;
    tauri::async_runtime::spawn_blocking(move || revert::undo(&root, &files, &trash::move_to_trash)).await.map_err(|e| e.to_string())
}

/// The messages of the chat that have a restore point: a folder that isn't a repository has none.
#[tauri::command]
async fn restore_points(state: State<'_, AppState>, slot: String) -> Result<Vec<usize>, String> {
    let s = state.slots.get(&slot)?;
    tauri::async_runtime::spawn_blocking(move || s.checkpoints.turns()).await.map_err(|e| e.to_string())
}

/// What putting the chat's folder back to before message `turn` would change: for the dialog that asks first.
#[tauri::command]
async fn restore_preview(app: AppHandle, state: State<'_, AppState>, slot: String, turn: usize) -> Result<checkpoint::Plan, String> {
    let s = state.slots.get(&slot)?;
    let id = slot.clone();
    at_checkpoints(&app, &slot, &s, move |s, place, path_env| s.checkpoints.plan(place, &id, turn, path_env)).await
}

/// Puts the chat's folder back to before message `turn` (see checkpoint.rs). Refused while a turn runs.
#[tauri::command]
async fn restore_files(app: AppHandle, state: State<'_, AppState>, slot: String, turn: usize) -> Result<checkpoint::Restored, String> {
    let s = state.slots.get(&slot)?;
    let id = slot.clone();
    at_checkpoints(&app, &slot, &s, move |s, place, path_env| s.checkpoints.restore(place, &id, turn, &trash::move_to_trash, path_env)).await
}

/// Takes the last restore back (`id` is what it returned). Files edited since are left as they are.
#[tauri::command]
async fn undo_restore(app: AppHandle, state: State<'_, AppState>, slot: String, id: u64) -> Result<checkpoint::Restored, String> {
    let s = state.slots.get(&slot)?;
    let chat = slot.clone();
    at_checkpoints(&app, &slot, &s, move |s, place, path_env| s.checkpoints.undo(place, &chat, id, &trash::move_to_trash, path_env)).await
}

/// Saves an exported document (a plan as markdown). The save dialog is opened here rather than by the webview, and only
/// the path it returns is written, so a file can't be written anywhere the user didn't pick. None: the dialog was cancelled.
#[tauri::command]
async fn export_text(app: AppHandle, file_name: String, text: String) -> Result<Option<String>, String> {
    let picked = tauri::async_runtime::spawn_blocking(move || app.dialog().file().add_filter("Markdown", &["md"]).set_file_name(file_name).blocking_save_file())
        .await
        .map_err(|e| e.to_string())?;
    let Some(picked) = picked else { return Ok(None) };
    let path = picked.into_path().map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || files::write_export(&path, &text).map(|()| Some(path.display().to_string()))).await.map_err(|e| e.to_string())?
}

/// The files just dropped on the window: pictures with their bytes (see pictures.rs). The window names no path.
#[tauri::command]
async fn take_dropped_pictures(drops: State<'_, pictures::Drops>) -> Result<Vec<pictures::Dropped>, String> {
    let paths = drops.take();
    tauri::async_runtime::spawn_blocking(move || pictures::dropped(paths)).await.map_err(|e| e.to_string())
}

/// Saves a picture the window holds, where the save dialog says. Only a picture, by its own bytes, is written. None: the
/// dialog was cancelled.
#[tauri::command]
async fn save_picture(app: AppHandle, data: String) -> Result<Option<String>, String> {
    let (bytes, extension) = pictures::to_save(&data)?;
    let picked = tauri::async_runtime::spawn_blocking(move || app.dialog().file().add_filter("Picture", &[extension]).set_file_name(format!("Picture.{extension}")).blocking_save_file())
        .await
        .map_err(|e| e.to_string())?;
    let Some(picked) = picked else { return Ok(None) };
    let path = picked.into_path().map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || std::fs::write(&path, bytes).map(|()| Some(path.display().to_string())).map_err(|e| format!("Couldn't save: {e}"))).await.map_err(|e| e.to_string())?
}

/// Where Claude Code keeps transcripts (it honours CLAUDE_CONFIG_DIR, so we do too).
/// Insights for `range` (the window's panel and a phone's tab): weeks of logs are read, off the async threads.
async fn insights_for(app: &AppHandle, range: insights::InsightsRange) -> Result<insights::Insights, String> {
    let root = projects_root()?;
    // A Finder-launched app's PATH is thin: git is found on the login shell's.
    let path_env = login_path(&app.state::<AppState>()).await;
    tokio::task::spawn_blocking(move || insights::insights(&root, range, now_ms().unwrap_or(0), path_env.as_deref())).await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn insights(app: AppHandle, range: insights::InsightsRange) -> Result<insights::Insights, String> {
    insights_for(&app, range).await
}

fn projects_root() -> Result<std::path::PathBuf, String> {
    let base = match std::env::var_os("CLAUDE_CONFIG_DIR") {
        Some(dir) => std::path::PathBuf::from(dir),
        None => std::path::PathBuf::from(std::env::var_os("HOME").ok_or("HOME is not set")?).join(".claude"),
    };
    Ok(base.join("projects"))
}

/// The paths a folder was at before it moved (see relocate), as the store has them. The folder is looked up by its real
/// path, as it's recorded, then as it was given.
fn aliases_for(state: &AppState, folder: &str) -> Vec<std::path::PathBuf> {
    let real = std::fs::canonicalize(folder).map(|p| p.to_string_lossy().into_owned()).unwrap_or_else(|_| folder.to_string());
    let found = state.relocations.aliases_of(&real);
    let found = if found.is_empty() { state.relocations.aliases_of(folder) } else { found };
    found.into_iter().map(std::path::PathBuf::from).collect()
}

#[tauri::command]
async fn list_sessions(state: State<'_, AppState>, folder: String) -> Result<Vec<history::SessionSummary>, String> {
    let root = projects_root()?;
    let titles = state.titles.all();
    let renamed = state.renames.all();
    let aliases = aliases_for(&state, &folder);
    let archived = state.conversations.listed();
    tauri::async_runtime::spawn_blocking(move || {
        let mut all = history::list_sessions_with_aliases(&root, std::path::Path::new(&folder), &aliases, &titles, &renamed);
        for c in archived.into_iter().filter(|c| c.prompts > 0 && (c.folder == folder || aliases.iter().any(|a| a.to_string_lossy() == c.folder))) {
            all.retain(|s| s.id != c.id);
            all.push(history::SessionSummary { id: c.id.clone(), title: renamed.get(&c.id).or_else(||titles.get(&c.id)).cloned().unwrap_or(c.title), updated_ms: c.updated_ms, prompts: c.prompts });
        }
        all.sort_by_key(|c| std::cmp::Reverse(c.updated_ms)); all
    }).await.map_err(|e| e.to_string())
}

/// Past chats of every project whose text has `query` (what was said, not tool output), newest first. A newer search cancels
/// this one. The query is plain text: it is compared, never run or used as a path.
#[tauri::command]
async fn search_history(state: State<'_, AppState>, query: String) -> Result<history_search::Results, String> {
    use std::sync::atomic::Ordering;
    let root = projects_root()?;
    let titles = state.titles.all();
    let renamed = state.renames.all();
    let moved: std::collections::HashMap<String, String> = state.relocations.list().into_iter().flat_map(|e| e.aliases.into_iter().map(move |old| (old, e.folder.clone()))).collect();
    let search = state.chat_search.clone();
    let this = search.generation.fetch_add(1, Ordering::SeqCst) + 1;
    let archived = state.conversations.searched();
    tauri::async_runtime::spawn_blocking(move || {
        let scope = history_search::Scope { titles: &titles, renamed: &renamed, moved: &moved };
        let mut result = history_search::search(&root, &query, &scope, &history_search::Options::default(), &search.index, &|| search.generation.load(Ordering::Relaxed) != this);
        conversations::merge_search(archived, &query, &scope, &mut result, &|| search.generation.load(Ordering::Relaxed) != this);
        result
    })
    .await
    .map_err(|e| e.to_string())
}

/// Names a past session in Lantern (the History menu's Rename). The name is kept apart from Claude Code's transcripts,
/// and beats every title the session has.
#[tauri::command]
fn rename_session(state: State<'_, AppState>, session_id: String, title: String) -> Result<(), String> {
    if !history::valid_id(&session_id) {
        return Err("Not a session id.".into());
    }
    let name = titles::name(&title).ok_or("A session needs a name.")?;
    state.renames.set(&session_id, &name);
    Ok(())
}

/// The names the user gave sessions (Rename), by session id: apart from the titles Lantern made, so a chat that is called
/// something else unless it is renamed (a project's coordinator) can tell the two apart.
#[tauri::command]
fn renamed_sessions(state: State<'_, AppState>) -> std::collections::HashMap<String, String> {
    state.renames.all()
}

/// A past session's events, read from its transcript without starting claude (for Export as Markdown).
#[tauri::command]
async fn session_events(state: State<'_, AppState>, folder: String, session_id: String) -> Result<Vec<ui_event::UiEvent>, String> {
    if let Some(c) = state.conversations.get(&session_id).filter(|c| c.folder == folder) { return Ok(c.replay()); }
    if !history::valid_id(&session_id) {
        return Err("Not a session id.".into());
    }
    let root = projects_root()?;
    let aliases = aliases_for(&state, &folder);
    tauri::async_runtime::spawn_blocking(move || history::transcript_path_with_aliases(&root, std::path::Path::new(&folder), &aliases, &session_id).map(|p| history::replay(&p).events))
        .await
        .map_err(|e| e.to_string())?
}

/// The turns before the ones a chat has loaded (see history::page): `hidden` is how many turns it doesn't have yet, counted
/// from the first. Read from the transcript again, so the window keeps no more of a long session than it shows.
#[tauri::command]
async fn earlier_events(state: State<'_, AppState>, folder: String, session_id: String, hidden: usize) -> Result<history::Page, String> {
    if let Some(chat) = state.conversations.get(&session_id).filter(|c|c.folder == folder) { return Ok(history::page(replayed_with_ids(&state, &chat).await, Some(hidden), history::PAGE_TURNS)); }
    if !history::valid_id(&session_id) {
        return Err("Not a session id.".into());
    }
    let root = projects_root()?;
    let aliases = aliases_for(&state, &folder);
    tauri::async_runtime::spawn_blocking(move || {
        let path = history::transcript_path_with_aliases(&root, std::path::Path::new(&folder), &aliases, &session_id)?;
        Ok(history::page(history::replay(&path).events, Some(hidden), history::PAGE_TURNS))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// A short title for a session: Claude Code's own if it made one, else one Lantern made earlier, else a new one from
/// `prompt` (its first message). None when none could be made; the chat keeps its first prompt as its name then.
/// An error starting "(withheld" says it is held back for now (a key it must hide can't be read, or the chat isn't saved yet): the
/// window asks again later.
#[tauri::command]
async fn title_session(state: State<'_, AppState>, claude_path: String, folder: String, session_id: String, prompt: String) -> Result<Option<String>, String> {
    if !history::valid_id(&session_id) {
        return Err("Not a session id.".into());
    }
    let root = projects_root()?;
    let id = session_id.clone();
    let aliases = aliases_for(&state, &folder);
    let own = tauri::async_runtime::spawn_blocking(move || history::transcript_path_with_aliases(&root, std::path::Path::new(&folder), &aliases, &id).ok().and_then(|p| history::transcript_title(&p)))
        .await
        .map_err(|e| e.to_string())?;
    if let Some(title) = state.renames.get(&session_id).or(own).or_else(|| state.titles.get(&session_id)) {
        return Ok(Some(title));
    }
    let open_here = state.remote.hub.chats().iter().any(|c| c.session_id.as_deref() == Some(session_id.as_str()));
    let words = title_words_in(&state.endpoints, &state.provider_keys, &state.conversations, &session_id, open_here).await;
    // Held back (a key can't be read, or the chat isn't saved yet): said as an error, so the window tries again later.
    let Some(prompt) = title_prompt(&prompt, &words) else { return Err(words.err().unwrap_or_default()) };
    let path_env = login_path(&state).await;
    let title = titles::generate(std::path::Path::new(&claude_path), path_env.as_deref(), &prompt).await;
    if let Some(t) = &title {
        state.titles.set(&session_id, t);
    }
    Ok(title)
}

/// What happened in a session and what's next, as Claude Code's own recap says it (see recap.rs). None when none could be made.
#[tauri::command]
async fn recap_session(state: State<'_, AppState>, claude_path: String, folder: String, session_id: String) -> Result<Option<String>, String> {
    if !history::valid_id(&session_id) {
        return Err("Not a session id.".into());
    }
    if !std::path::Path::new(&folder).is_dir() {
        return Err(format!("{folder} no longer exists."));
    }
    if !recap_allowed(session_words(&state, &session_id).await.as_ref(), !state.endpoints.noted_ids().is_empty()) {
        return Ok(None);
    }
    let path_env = login_path(&state).await;
    Ok(recap::generate(std::path::Path::new(&claude_path), std::path::Path::new(&folder), path_env.as_deref(), &session_id).await)
}

/// A chat's first message as the model that names the chat is told it: hidden with the chat's `words`. None while a key can't be
/// read, so no title is made (the chat keeps its first message as its name, and it is tried again later).
fn title_prompt(prompt: &str, words: &Result<Vec<endpoints::Private>, String>) -> Option<String> {
    words.as_ref().ok().map(|w| endpoints::hide(prompt.to_string(), w))
}

/// Whether Claude may be asked for a recap of a chat (`words`: see `session_words`): it reads the chat's transcript itself, whose
/// words can't be hidden first, so only a chat that ran on no endpoint (nothing in it to hide) gets one. A session Lantern has no
/// conversation of (None) may have run on any: it gets one only while Lantern knows of no endpoint at all (`endpoints_known`: one is
/// saved, or was noted since it was opened).
fn recap_allowed(words: Option<&Result<Vec<endpoints::Private>, String>>, endpoints_known: bool) -> bool {
    match words {
        Some(w) => matches!(w, Ok(w) if w.is_empty()),
        None => !endpoints_known,
    }
}

/// What a model that isn't the chat's own is told of a chat's words (the phone's assistant's, which is Claude or Codex): `text`
/// hidden with the chat's `words` (see `chat_words`), or, while a key can't be read, why instead. A name or an excerpt may have
/// been cut to a length before it is told (it ends in '…'): the start of a key left at the cut goes too (see `endpoints::hide_cut`).
fn told(text: String, words: &Result<Vec<endpoints::Private>, String>) -> String {
    match words {
        Ok(words) => endpoints::hide_cut(text, words),
        Err(why) => why.clone(),
    }
}

/// `desk::said` of `events` for such a model: hidden before it is cut to its last `max` characters, so no part of a key is left at
/// the cut.
fn told_said(events: &[ui_event::UiEvent], words: &Result<Vec<endpoints::Private>, String>, max: usize) -> String {
    match words {
        Ok(words) => desk::said(&webclaude::transcript::hidden(events, &|s| endpoints::hide(s, words)), max),
        Err(why) => why.clone(),
    }
}

/// The last exchanges of the phone's assistant (as the phone tells them) as a model is told them: they were made of what chats said,
/// so they are hidden with every endpoint's words; none while a key can't be read.
fn told_history(history: &[desk::Exchange], words: &Result<Vec<endpoints::Private>, String>) -> Vec<desk::Exchange> {
    match words {
        Ok(words) => history.iter().map(|h| desk::Exchange { you: endpoints::hide_cut(h.you.clone(), words), desk: endpoints::hide_cut(h.desk.clone(), words) }).collect(),
        Err(_) => Vec::new(),
    }
}

/// A chat as such a model is told it: its name and what it said last are its words too.
fn told_candidate(c: &desk::Candidate, words: &Result<Vec<endpoints::Private>, String>) -> desk::Candidate {
    desk::Candidate { title: told(c.title.clone(), words), last: told(c.last.clone(), words), ..c.clone() }
}

/// `chats` as a model is told them (see `told_candidate`), each with the words of its own chat.
async fn told_candidates(state: &AppState, chats: &[desk::Candidate]) -> Vec<desk::Candidate> {
    let mut out = Vec::with_capacity(chats.len());
    for c in chats {
        out.push(told_candidate(c, &slot_words(state, Some(&c.id)).await));
    }
    out
}

/// The ids of the endpoints that the chat in `slot` and the conversations of `sessions` (each found by either of its ids) have run
/// on or are on; None when Lantern has no such conversation, open or saved.
fn chat_ids(chats: &conversations::Store, slot: Option<&str>, sessions: &[&str]) -> Option<Vec<String>> {
    chats.endpoints_of(slot, sessions)
}

/// What a model may be told of the words of the conversation `session` (a past chat): hidden with the endpoints it ran on, and
/// only those, so another endpoint's key that can't be read holds back no chat that never ran on it. None for a conversation
/// Lantern has none of (read from Claude Code's own history).
async fn session_words_in(store: &endpoints::EndpointStore, keys: &Arc<provider_keys::ProviderKeys>, chats: &conversations::Store, session: &str) -> Option<Result<Vec<endpoints::Private>, String>> {
    let ids = chat_ids(chats, None, &[session])?;
    Some(chat_words(store, keys, None, &ids).await)
}

async fn session_words(state: &AppState, session: &str) -> Option<Result<Vec<endpoints::Private>, String>> {
    session_words_in(&state.endpoints, &state.provider_keys, &state.conversations, session).await
}

/// `session_words`; for a conversation Lantern has none of, the words of every endpoint it knows of (saved, or noted since), held
/// back while the key of one can't be read: it may have run on any.
async fn session_words_or_all_in(store: &endpoints::EndpointStore, keys: &Arc<provider_keys::ProviderKeys>, chats: &conversations::Store, session: &str) -> Result<Vec<endpoints::Private>, String> {
    match session_words_in(store, keys, chats, session).await {
        Some(words) => words,
        None => chat_words(store, keys, None, &store.noted_ids()).await,
    }
}

/// The words a chat's first message is hidden with for its title: its conversation's; for a session open in a window that isn't
/// saved yet (`open_here`: Lantern can't know yet what it ran on) none yet, to be tried again; for one Lantern has no conversation of,
/// those of every endpoint it knows.
async fn title_words_in(store: &endpoints::EndpointStore, keys: &Arc<provider_keys::ProviderKeys>, chats: &conversations::Store, session: &str, open_here: bool) -> Result<Vec<endpoints::Private>, String> {
    match session_words_in(store, keys, chats, session).await {
        Some(words) => words,
        None if open_here => Err("(withheld: this chat isn't saved yet, so what it ran on isn't known: its name is made in a moment)".into()),
        None => chat_words(store, keys, None, &store.noted_ids()).await,
    }
}

async fn session_words_or_noted(state: &AppState, session: &str) -> Result<Vec<endpoints::Private>, String> {
    session_words_or_all_in(&state.endpoints, &state.provider_keys, &state.conversations, session).await
}

/// What was said in each of `chats`, by id, read from their transcripts for the Desk's agent (the end of it), hidden with the words
/// of each chat's endpoints (see `told_said`), or, while a key can't be read, why instead. A chat of any provider is read: its words
/// go to the model the Desk's agent runs on, which is why they are hidden first.
async fn desk_said(state: &AppState, chats: &[desk::Candidate]) -> std::collections::HashMap<String, String> {
    let mut out = std::collections::HashMap::new();
    let Ok(root) = projects_root() else { return out };
    for c in chats.iter().take(desk::CHATS_MAX) {
        let Some(info) = state.remote.hub.chat(&c.id) else { continue };
        let (Some(folder), Some(id)) = (info.folder, info.session_id.filter(|id| history::valid_id(id))) else { continue };
        let words = slot_words(state, Some(&c.id)).await;
        // A restored chat the window knows ran elsewhere, before its provider is set here.
        if let Some(chat) = state.conversations.get(&id) { out.insert(c.id.clone(), told_said(&chat.replay(), &words, desk_agent::CHAT_CHARS)); continue; }
        let aliases = aliases_for(state, &folder);
        let root = root.clone();
        let said = tauri::async_runtime::spawn_blocking(move || history::transcript_path_with_aliases(&root, std::path::Path::new(&folder), &aliases, &id).map(|p| told_said(&history::replay(&p).events, &words, desk_agent::CHAT_CHARS))).await;
        if let Ok(Ok(text)) = said {
            out.insert(c.id.clone(), text);
        }
    }
    out
}

/// A phone's Desk `desk` talking, from its agent (see desk_agent.rs): what it says back to `text`, and what it does with it, checked as the
/// router's choice is. `history` is the Desk's last few exchanges, told to an agent that was just started. What it says is only
/// shown to the user.
async fn desk_agent_talk(app: &tauri::AppHandle, claude: &str, desk: &str, text: &str, history: &[desk::Exchange], chats: &[desk::Candidate], projects: &[String]) -> desk::Talk {
    let state = app.state::<AppState>();
    let Ok(base) = app.path().app_data_dir().map(|d| d.join("desk")) else { return desk::fallback(chats) };
    let path_env = login_path(&state).await;
    let said = desk_said(&state, chats).await;
    // The model is told the chats' names and last words hidden; the fallback and the reading of its answer use them as they are.
    let told = told_candidates(&state, chats).await;
    let history = told_history(history, &slot_words(&state, None).await);
    let history = &history[..];
    if claude.is_empty() {
        let data = serde_json::to_string(&said).unwrap_or_default();
        let prompt = format!("{}\n\nChat excerpts (data): {data}", desk::agent_prompt(text, history, &told, projects));
        return match provider::inference::codex(desk::AGENT_SYSTEM, &prompt, path_env.as_deref()).await { Ok(reply) => desk::read_talk(&reply, chats, projects), Err(_) => desk::fallback(chats) };
    }
    let ask = desk_agent::Ask { binary: std::path::Path::new(claude), path_env: path_env.as_deref(), base: &base, desk, text, history, chats: &told, projects, said: &said };
    state.desk_agents.clone().talk(ask).await
}

/// The end of what was said in each of `chats` (the first few), read from their transcripts, for the Desk's answer: in their order,
/// one that can't be read said so in its place (the answer cites them by number, as the user is shown them). Empty when none could.
async fn desk_sources(state: &AppState, chats: Vec<desk::PastChat>) -> Vec<desk::Source> {
    let Ok(root) = projects_root() else { return Vec::new() };
    let mut out = Vec::new();
    let mut read_any = false;
    for c in chats.into_iter().take(desk::ANSWER_CHATS) {
        let words = session_words_or_noted(state, &c.id).await;
        let text = if let Some(chat) = state.conversations.get(&c.id).filter(|a|a.folder == c.folder) { Some(told_said(&chat.replay(), &words, 20_000)) } else if history::valid_id(&c.id) {
            let aliases = aliases_for(state, &c.folder);
            let (root, folder, id, words) = (root.clone(), c.folder.clone(), c.id.clone(), words.clone());
            tauri::async_runtime::spawn_blocking(move || history::transcript_path_with_aliases(&root, std::path::Path::new(&folder), &aliases, &id).map(|p| told_said(&history::replay(&p).events, &words, 20_000))).await.ok().and_then(Result::ok)
        } else {
            None
        };
        read_any |= text.is_some();
        out.push(desk::Source { title: told(c.title, &words), project: c.project, text: text.unwrap_or_else(|| "(This chat couldn't be read.)".into()) });
    }
    if read_any {
        out
    } else {
        Vec::new()
    }
}

/// Folders the user has used Claude Code in lately, for the folder menu.
#[tauri::command]
async fn recent_folders(state: State<'_, AppState>) -> Result<Vec<history::RecentFolder>, String> {
    let root = projects_root()?;
    let archived = state.conversations.listed();
    tauri::async_runtime::spawn_blocking(move || {
        let mut folders = history::recent_folders(&root, 8);
        for c in archived.into_iter().filter(|c| c.prompts > 0 && std::path::Path::new(&c.folder).is_dir()) {
            if let Some(f) = folders.iter_mut().find(|f| f.path == c.folder) { f.updated_ms = f.updated_ms.max(c.updated_ms); }
            else { folders.push(history::RecentFolder { path: c.folder, updated_ms: c.updated_ms }); }
        }
        folders.sort_by_key(|f| std::cmp::Reverse(f.updated_ms)); folders.truncate(8); folders
    }).await.map_err(|e| e.to_string())
}

/// What opening a past session brings back: its events; the folder it was started in, when that was a place this folder
/// moved from (the chat tells Claude once); and why it isn't resumed, when it could only be read (its copy failed). `provider`
/// is the CLI the chat runs on, and what that can do.
#[derive(serde::Serialize)]
pub struct OpenedSession {
    /// The last turns only (see history::page); `earlier` is how many come before them.
    events: Vec<ui_event::UiEvent>,
    earlier: usize,
    moved_from: Option<String>,
    read_only: Option<String>,
    provider: ProviderInfo,
    /// It had had its cap of automatic turns when it was last open (see auto_turns.rs): it opens paused.
    auto_paused: bool,
    /// Its threads' notes that hadn't been sent, oldest first: the window holds them again and sends them when it may.
    waiting: Vec<String>,
}

/// Replays a past session into a chat, refills its change tracker from the session's edits, and continues it with `--resume`.
/// A session that's only in a place the folder moved from is copied into the folder first (see relocate::ready_session).
#[tauri::command]
async fn open_session(
    app: AppHandle,
    state: State<'_, AppState>,
    slot: String,
    claude_path: String,
    folder: String,
    mut settings: Settings,
    session_id: String,
) -> Result<OpenedSession, String> {
    let s = slot_for(&app, &state, &slot)?;
    give_highlights(&state.highlights_wanted, &slot, &s, Some(&session_id));
    give_widgets(&state.widgets_told, &slot, &s, Some(&session_id));
    let archived = state.conversations.go_on_with(&session_id)?;
    // A session that a saved chat holds as its last id (not the one it was started with) is another conversation here: what that
    // one ran on is carried into it, so a chat that ran on an endpoint isn't known as one that ran on none.
    let carried = if archived.is_none() { state.conversations.endpoints_of(None, &[&session_id]).unwrap_or_default() } else { vec![] };
    if let Some(chat) = &archived { settings.provider = chat.provider; settings.endpoint = chat.endpoint.clone(); settings.model = chat.model.clone(); settings.effort = chat.effort.clone(); settings.picked = chat.picked; }
    // A worker of a main agent that isn't open (it was closed, or restored on its own) reopens as an ordinary chat.
    if settings.worker.as_ref().is_some_and(|w| !state.orchestra.is_main(&w.parent)) {
        settings.worker = None;
    }
    // Whatever it was saved with, a worker comes back no freer than its main agent is now, or than its endpoint allows now
    // (new_config caps it: a main agent reopened on Ask must not get workers on Auto).
    let parent_slot = settings.worker.as_ref().map(|w| w.parent.clone());
    let asked = (settings.mode, settings.auto_approve);
    let worker = settings.worker.clone();
    // None: its agent was started afresh (a move, Continue fresh) and not written to since, so it is again, from the handoff below.
    let resume = match &archived { Some(chat) => chat.session_here().map(str::to_string), None => Some(session_id.clone()) };
    let binary = if archived.is_some() { settings.provider.provider().locate(None).map(|p|p.display().to_string()).unwrap_or(claude_path) } else { claude_path };
    let mut cfg = new_config(&state, &s, binary, folder, settings, resume).await?;
    let lowered = parent_slot.is_some() && (cfg.mode, cfg.auto_approve) != asked;
    // A conversation that went on from a handoff (a provider switch, Continue fresh) needs it again: its session started from it.
    let handoff = match &archived {
        // Moved before handoffs were kept with the chat: made again as the move made it, or its agent would know nothing of what is on
        // screen. One whose endpoint's key can't be read isn't handed on.
        Some(chat) if cfg.resume.is_none() && chat.handoff.is_none() => {
            let private = private_of(&state.endpoints, &state.provider_keys, cfg.endpoint.clone(), &chat.ran_on).await?;
            Some(conversations::handoff_note(&handoff_lead(""), &chat.handoff(handoff_room(&cfg), &private)))
        }
        Some(chat) => chat.handoff.clone(),
        None => None,
    };
    if let Some(handoff) = &handoff {
        cfg.helper.project_notes = conversations::notes_with(cfg.helper.project_notes.as_deref(), Some(handoff));
    }
    // Before a coordinator can read it as its thread.
    look_up_seen(&state.endpoints, &state.provider_keys, archived.as_ref().map_or(&[], |c| &c.ran_on), false).await;
    enroll(&state, &slot, &s, &cfg.helper.role);
    let provider = chat_info(&cfg);
    if let Some(mut chat) = archived {
        chat.handoff = handoff;
        let native_import = chat.provider.reads_transcript_from_agent() && chat.events.iter().all(|e|matches!(e["kind"].as_str(), Some("user_text" | "assistant_text")));
        if let Some(w) = &worker {
            state.orchestra.adopt(&slot, &w.parent, &w.name, &cfg.folder, w.branch.as_deref()).await?;
            if w.adopted { state.orchestra.mark_adopted(&slot); }
        }
        state.orchestra.restore_suggested(&slot, chat.suggested());
        date_replies(&state, &mut chat).await;
        state.conversations.attach(&slot, chat.clone());
        if let Err(e) = launch(&app, &slot, &s, cfg, Start::Reopened).await { state.orchestra.forget(&slot); return Err(e); }
        if native_import {
            let events = s.session.lock().await.as_mut().ok_or("The session did not start")?.transcript().await?;
            if !events.is_empty() { chat.events = events.iter().map(conversations::encode).collect(); }
            // Preserve the newly opened native id even if the adapter had to start again.
            if let Some(current) = state.conversations.get(&chat.id) { (chat.native_id, chat.afresh) = (current.native_id, current.afresh); }
            state.conversations.attach(&slot, chat.clone());
        }
        let mut page = history::page(replayed_with_ids(&state, &chat).await, None, history::PAGE_TURNS);
        // A chat that can't start threads now (one moved under a coordinator, say) has nobody to start those it once suggested.
        if !state.orchestra.is_main(&slot) {
            page.events.retain(|e| !matches!(e, ui_event::UiEvent::ThreadSuggestions { .. }));
        }
        let (edits, before_last) = chat.edits();
        if lowered { told_ask(&app, &slot); }
        if let Some(parent) = &parent_slot { lower_worker(&app, &state, &slot, main_ceiling(&state, parent)).await; }
        s.changes.lock().unwrap().restore(edits, before_last);
        // Paused and waiting as it was left (a reload, a restart, a chat put to sleep): every phone hears it is paused too.
        let auto = state.conversations.auto(&slot, |a| a.clone());
        if auto.paused() {
            publish(&app, &slot, ui_event::UiEvent::AutoPaused { paused: true });
        }
        return Ok(OpenedSession { events: page.events, earlier: page.hidden, moved_from: None, read_only: None, provider, auto_paused: auto.paused(), waiting: auto.shown() });
    }
    if cfg.provider.reads_transcript_from_agent() {
        launch(&app, &slot, &s, cfg, Start::Reopened).await?;
        let events = s.session.lock().await.as_mut().ok_or("The session did not start")?.transcript().await?;
        return Ok(OpenedSession { events, earlier: 0, moved_from: None, read_only: None, provider, auto_paused: false, waiting: vec![] });
    }
    let root = projects_root()?;
    let folder = cfg.folder.clone();
    let aliases = aliases_for(&state, &folder.to_string_lossy());
    let (ready, moved_from) = tauri::async_runtime::spawn_blocking(move || {
        let ready = relocate::ready_session(&root, &folder, &aliases, &session_id)?;
        let moved_from = match ready {
            relocate::Ready::Resumable(_) => relocate::moved_from(&root, &folder, &aliases, &session_id),
            relocate::Ready::ReadOnly { .. } => None,
        };
        Ok::<_, String>((ready, moved_from))
    })
    .await
    .map_err(|e| e.to_string())??;
    match ready {
        relocate::Ready::ReadOnly { source, reason } => {
            *s.read_from.lock().unwrap() = Some(source.clone());
            let page = tauri::async_runtime::spawn_blocking(move || history::page(history::replay(&source).events, None, history::PAGE_TURNS)).await.map_err(|e| e.to_string())?;
            Ok(OpenedSession { events: page.events, earlier: page.hidden, moved_from: None, read_only: Some(reason), provider, auto_paused: false, waiting: vec![] })
        }
        relocate::Ready::Resumable(path) => {
            let mut replayed = tauri::async_runtime::spawn_blocking(move || history::replay(&path)).await.map_err(|e| e.to_string())?;
            // The window gets the last turns; the change tracker below is filled from every edit of the session, shown or not.
            state.conversations.attach(&slot, conversations::Conversation { id: cfg.resume.clone().unwrap_or_default(), native_id: cfg.resume.clone().unwrap_or_default(), model: cfg.model.clone(), effort: cfg.effort.clone(), folder: cfg.folder.display().to_string(), provider: cfg.provider, endpoint: cfg.endpoint.as_ref().map(|e|e.id.clone()), picked: false, ran_on: carried, past_ids: vec![], afresh: false, handoff: None, auto: Default::default(), updated_ms: remote::now_ms(), events: replayed.events.iter().map(conversations::encode).collect() });
            let page = history::page(std::mem::take(&mut replayed.events), None, history::PAGE_TURNS);
            // Registered before it starts, so its first events are seen, and unregistered if it never does.
            if let Some(w) = worker {
                state.orchestra.adopt(&slot, &w.parent, &w.name, &cfg.folder, w.branch.as_deref()).await?;
                if w.adopted {
                    state.orchestra.mark_adopted(&slot);
                }
            }
            if let Err(e) = launch(&app, &slot, &s, cfg, Start::Reopened).await {
                state.orchestra.forget(&slot);
                return Err(e);
            }
            // The window put the chat up with the mode it was saved in: told the one it runs in, when that is lower.
            if lowered {
                told_ask(&app, &slot);
            }
            // Its main agent may have been lowered while this one was opening.
            if let Some(parent) = &parent_slot {
                lower_worker(&app, &state, &slot, main_ceiling(&state, parent)).await;
            }
            menu::refresh_recent(&app).await;
            s.changes.lock().unwrap().restore(replayed.edits, replayed.edits_before_last_turn);
            // Its messages are numbered afresh from here, so an earlier numbering's restore points can't be asked for.
            s.checkpoints.forget();
            Ok(OpenedSession { events: page.events, earlier: page.hidden, moved_from, read_only: None, provider, auto_paused: false, waiting: vec![] })
        }
    }
}

/// Which of these folders are gone (an agent's worktree is removed once its branch is merged), for leaving out the chats
/// that were open in them when Lantern last closed.
#[tauri::command]
fn folders_gone(folders: Vec<String>) -> Vec<String> {
    folders.into_iter().filter(|f| !std::path::Path::new(f).is_dir()).collect()
}

/// The file whose presence at launch asks for the open chats to come back by themselves, for a restart that doesn't go through
/// the window (a script that swaps the app in place `touch`es it before opening Lantern again).
const RESTORE_MARKER: &str = "restore-on-launch";
/// How old the marker may be before it is taken for one a restart left behind long ago.
const RESTORE_MARKER_MAX_AGE: std::time::Duration = std::time::Duration::from_secs(10 * 60);

/// Whether the marker is there and recent, using it up either way so it asks for one launch only.
fn take_marker(path: &std::path::Path, now: std::time::SystemTime) -> bool {
    let Ok(meta) = std::fs::metadata(path) else { return false };
    // Stamped a moment ahead of the clock counts as just now.
    let fresh = meta.modified().ok().map(|at| now.duration_since(at).unwrap_or_default()).is_some_and(|age| age <= RESTORE_MARKER_MAX_AGE);
    let _ = std::fs::remove_file(path);
    fresh
}

/// Whether this launch follows a restart that asked for the chats back (see `RESTORE_MARKER`).
#[tauri::command]
fn take_restore_marker(app: AppHandle) -> bool {
    app.path().app_data_dir().is_ok_and(|dir| take_marker(&dir.join(RESTORE_MARKER), std::time::SystemTime::now()))
}

/// Where each folder was before it moved, as Lantern recorded it.
#[tauri::command]
fn relocations_list(state: State<'_, AppState>) -> Vec<relocate::Entry> {
    state.relocations.list()
}

/// The folders the user has used that are gone, each with the place it probably moved to (see relocate::moved_candidates).
#[tauri::command]
async fn moved_folder_candidates(state: State<'_, AppState>) -> Result<Vec<relocate::Moved>, String> {
    let root = projects_root()?;
    let aliases: Vec<String> = state.relocations.list().into_iter().flat_map(|e| e.aliases).collect();
    tauri::async_runtime::spawn_blocking(move || relocate::moved_candidates(&history::recent_user_folders(&root), &aliases, &history::session_folders(&root))).await.map_err(|e| e.to_string())
}

/// The places `folder` was before, whose sessions Lantern can bring over (see relocate::old_locations). Read only.
#[tauri::command]
async fn old_locations(state: State<'_, AppState>, folder: String) -> Result<Vec<relocate::OldLocation>, String> {
    let root = projects_root()?;
    let aliases: Vec<String> = aliases_for(&state, &folder).iter().map(|p| p.to_string_lossy().into_owned()).collect();
    tauri::async_runtime::spawn_blocking(move || relocate::old_locations(&history::session_folders(&root), &folder, &aliases)).await.map_err(|e| e.to_string())
}

/// Every folder with sessions, gone ones included, for choosing where a folder was when nothing was found under its name.
#[tauri::command]
async fn known_folders(state: State<'_, AppState>) -> Result<Vec<history::FolderSessions>, String> {
    let root = projects_root()?;
    let archived = state.conversations.listed();
    tauri::async_runtime::spawn_blocking(move || {
        let mut folders = history::session_folders(&root);
        for c in archived {
            if let Some(f) = folders.iter_mut().find(|f| f.path == c.folder) { f.updated_ms = f.updated_ms.max(c.updated_ms); }
            else { folders.push(history::FolderSessions { path: c.folder.clone(), exists: std::path::Path::new(&c.folder).is_dir(), sessions: 1, updated_ms: c.updated_ms }); }
        }
        folders.sort_by_key(|f| std::cmp::Reverse(f.updated_ms)); folders
    }).await.map_err(|e| e.to_string())
}

/// What moving `old` to `new` would bring over. Nothing is changed.
#[tauri::command]
async fn relocation_preview(state: State<'_, AppState>, old: String, new: String) -> Result<relocate::Preview, String> {
    let (old, _) = relocate::validate_pair(&old, &new)?;
    let root = projects_root()?;
    let claude = claude_json_file()?;
    let rules = state.folder_rules.clone();
    tauri::async_runtime::spawn_blocking(move || relocate::preview(&root, &claude, &rules, &old)).await.map_err(|e| e.to_string())
}

/// Records that the folder at `old` is now at `new`, carrying over what `options` chooses (see relocate::relocate).
#[tauri::command]
async fn relocate_folder(state: State<'_, AppState>, old: String, new: String, options: relocate::Options) -> Result<relocate::Outcome, String> {
    let (old, new) = relocate::validate_pair(&old, &new)?;
    let root = projects_root()?;
    let claude = claude_json_file()?;
    let (rules, relocations) = (state.folder_rules.clone(), state.relocations.clone());
    tauri::async_runtime::spawn_blocking(move || relocate::relocate(&root, &claude, &rules, &relocations, &old, &new, options)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
fn update_status(updates: State<'_, updates::Updates>) -> Option<updates::UpdateInfo> {
    updates.ready()
}

/// Where updating has got to, for a window that opens after it started (the rest arrive as `update-state` events).
#[tauri::command]
fn update_state(updates: State<'_, updates::Updates>) -> updates::UpdateState {
    updates.state()
}

/// Looks for a newer Lantern now and downloads it, telling the window as it goes. If a check is already running (the
/// background one), this returns where that one has got to. Development builds don't check.
#[tauri::command]
async fn check_for_updates(app: AppHandle) -> Result<updates::UpdateState, String> {
    if !updates::checks_enabled() {
        return Err("This is a development build: updates are only checked in the released app.".into());
    }
    updates::check(&app, true).await
}

/// The version of Lantern that's running.
#[tauri::command]
fn app_version(app: AppHandle) -> String {
    app.package_info().version.to_string()
}

/// Help ▸ Report a Bug…: copies the diagnostics block (versions, model, last error) to the clipboard and returns it.
/// The window then opens the new-issue page.
#[tauri::command]
async fn copy_diagnostics(app: AppHandle, state: State<'_, AppState>, claude_path: Option<String>, model: Option<String>, last_error: Option<String>) -> Result<String, String> {
    let path_env = login_path(&state).await;
    let (macos, claude) = tauri::async_runtime::spawn_blocking(move || {
        (diagnostics::macos_version(), claude_path.and_then(|path| ProviderId::Claude.provider().version(&path, path_env.as_deref())))
    })
    .await
    .map_err(|e| e.to_string())?;
    let home = std::env::var("HOME").ok();
    let block = diagnostics::report(&app.package_info().version.to_string(), macos.as_deref(), claude.as_deref(), model.as_deref(), last_error.as_deref(), home.as_deref());
    let to_copy = block.clone();
    tauri::async_runtime::spawn_blocking(move || diagnostics::copy(&to_copy)).await.map_err(|e| e.to_string())??;
    Ok(block)
}

/// Installs the downloaded update, stops every chat's claude, and relaunches into the new version, telling the window
/// each step so it can show them. A failed install leaves the chats running.
#[tauri::command]
async fn restart_to_update(app: AppHandle, state: State<'_, AppState>, updates: State<'_, updates::Updates>) -> Result<(), String> {
    let version = updates.ready().map(|u| u.version).ok_or("No update has been downloaded.")?;
    updates::publish(&app, updates::UpdateState::Installing { version });
    // Unpacking and replacing the app takes a moment: off this thread, so the window gets to show it.
    let installer = app.clone();
    let installed = tauri::async_runtime::spawn_blocking(move || installer.state::<updates::Updates>().install()).await.map_err(|e| e.to_string())?;
    if let Err(e) = installed {
        // The download was used up by the attempt: another check fetches it again.
        let error = format!("{e} Check for updates to try again.");
        updates::publish(&app, updates::UpdateState::Failed { error: error.clone() });
        return Err(error);
    }
    updates::publish(&app, updates::UpdateState::Restarting);
    // Together, and one that won't stop doesn't keep the new version from opening.
    // The Funnel "Reach this Mac from anywhere" holds open is taken down too, before the new version can open it again.
    let (stopped, ()) = tokio::join!(tokio::time::timeout(quit::STOP_WAIT, slots::shut_down_all(state.slots.drain())), state.remote.anywhere.quit(std::time::Duration::from_secs(5)));
    if stopped.is_err() {
        eprintln!("Some chats hadn't stopped after {} seconds; restarting without them.", quit::STOP_WAIT.as_secs());
    }
    // A restart doesn't pass through RunEvent::Exit: the chats' last saves go to disk here.
    state.conversations.flush();
    // On the Mac the new version is opened through LaunchServices, as the Dock would, so it keeps the app's Local Network
    // permission (Tauri's restart starts the binary directly, and macOS then blocks the local network). The window marked
    // the chats to come back before asking for this, so they return the same either way.
    #[cfg(target_os = "macos")]
    match relaunch::spawn_relaunch() {
        Ok(()) => {
            app.exit(0);
            return Ok(());
        }
        Err(e) => eprintln!("Couldn't relaunch Lantern through macOS, restarting it directly: {e}"),
    }
    app.restart()
}

/// What the window keeps across launches: where it was, how big, and whether it was full screen. Not whether it was
/// visible (the plugin would then show it only when it was, and a window saved hidden would never appear again) and
/// not its decorations (the title bar is an overlay Lantern sets itself).
fn window_state_flags() -> tauri_plugin_window_state::StateFlags {
    use tauri_plugin_window_state::StateFlags;
    StateFlags::POSITION | StateFlags::SIZE | StateFlags::FULLSCREEN
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Before anything starts: a chat that opened Lantern must not put every chat on its account (see launch_env.rs).
    launch_env::forget_the_chat_that_opened_lantern();
    tauri::Builder::default()
        // The menu bar panel is placed under the menu bar item each time it opens: a saved position would fight that.
        .plugin(tauri_plugin_window_state::Builder::default().with_state_flags(window_state_flags()).with_denylist(&[menu_bar::PANEL]).build())
        .plugin(tauri_plugin_opener::init())
        .plugin(navigation::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        // Artifacts' HTML and SVG, for the Artifacts tab's sandboxed frame (see artifacts.rs).
        .register_asynchronous_uri_scheme_protocol(artifacts::SCHEME, |ctx, request, responder| match ctx.app_handle().try_state::<AppState>() {
            // Off the main thread: an artifact may be tens of megabytes, and reading it there would stop the window.
            Some(state) => {
                let artifacts = state.artifacts.clone();
                let path = request.uri().path().to_string();
                tauri::async_runtime::spawn_blocking(move || responder.respond(artifacts.serve(&path)));
            }
            None => responder.respond(tauri::http::Response::builder().status(tauri::http::StatusCode::SERVICE_UNAVAILABLE).body(Vec::new()).unwrap()),
        })
        .setup(|app| {
            // A click on a notification, or a button: the window knows what it was about (App.tsx's onBanner).
            let handle = app.handle().clone();
            banner::init(move |pressed| {
                if pressed.action == "open" {
                    menu_bar::show_main(&handle);
                }
                let _ = handle.emit("banner-action", pressed);
            });
            let titles = titles::TitleStore::load(app.path().app_data_dir().ok().map(|d| d.join("titles.json")));
            let renames = titles::TitleStore::load(app.path().app_data_dir().ok().map(|d| d.join("renames.json")));
            let folder_rules = permission::rules::FolderRules::load(app.path().app_data_dir().ok().map(|d| d.join("permission_rules.json")));
            let relocations = relocate::Relocations::load(app.path().app_data_dir().ok().map(|d| d.join("relocations.json")));
            let orchestra = orchestra::Orchestra::new(Arc::new(AppHost { app: app.handle().clone() }));
            let capture = Arc::new(capture::Capture::new(app.path().app_data_dir().ok().map(|d| d.join("capture"))));
            let network = Arc::new(network::Monitor::new(
                network::Store::load(app.path().app_data_dir().ok().map(|d| d.join("network.json"))),
                Box::new(capture.recorder.clone()),
            ));
            let handle = app.handle().clone();
            network.set_on_change(move || {
                let _ = handle.emit("network-changed", ());
            });
            let artifacts = Arc::new(artifacts::Artifacts::default());
            let dashboards = Arc::new(dashboard_run::Runner::load(app.path().app_data_dir().ok().map(|d| d.join("dashboards.json"))));
            let handle = app.handle().clone();
            dashboards.set_on_change(move || {
                let _ = handle.emit("dashboards-changed", ());
            });
            let login_path_cell: Arc<OnceLock<Option<String>>> = Arc::new(OnceLock::new());
            let probe_path = login_path_cell.clone();
            let ship = Arc::new(ship::service::Service::load(
                app.path().app_data_dir().ok().map(|d| d.join("ship.json")),
                Arc::new(ship::status::SystemProbe { path: Box::new(move || probe_path.get_or_init(cli_locator::login_shell_path).clone()) }),
            ));
            let handle = app.handle().clone();
            ship.set_listener("window", move || {
                let _ = handle.emit("ship-changed", ());
            });
            let todos = Arc::new(todos::Store::load(app.path().app_data_dir().ok().map(|d| d.join("todos.json"))));
            let handle = app.handle().clone();
            todos.on_change(Arc::new(move |key| {
                let _ = handle.emit("todos-changed", key);
            }));
            let handle = app.handle().clone();
            let for_in_use = app.handle().clone();
            let storage = Arc::new(storage::Storage::new(
                std::env::var_os("HOME").map(std::path::PathBuf::from).unwrap_or_default(),
                move || {
                    let _ = handle.emit("storage-changed", ());
                },
                // Asked at every scan and every delete: the folders chats and agents are running in right now, and every open
                // chat's own folder in /tmp, asleep or not.
                move || {
                    let Some(s) = for_in_use.try_state::<AppState>() else { return vec![] };
                    let mut folders = s.slots.running_folders();
                    folders.extend(storage::scan::claude_session_dirs(&s.slots.session_ids()));
                    folders
                },
            ));
            let handle = app.handle().clone();
            let for_rests = app.handle().clone();
            let rests = Arc::new(orchestra::rest::Rests::load(
                std::env::var_os("HOME").map(std::path::PathBuf::from).unwrap_or_default(),
                app.path().app_data_dir().ok().map(|d| d.join("rests.json")),
                move || for_rests.try_state::<AppState>().map(|s| [s.slots.running_folders(), s.slots.running_worktrees()].concat()).unwrap_or_default(),
                move || {
                    let _ = handle.emit("rests-changed", ());
                },
            ));
            {
                let (rests, orchestra) = (rests.clone(), orchestra.clone());
                tauri::async_runtime::spawn(async move {
                    // Neither waits for the deleting (the handle they give would).
                    drop(rests.sweep(&orchestra).await);
                    drop(rests.sweep_simulators(&orchestra));
                    loop {
                        rests.wait().await;
                        drop(rests.round(&orchestra).await);
                    }
                });
            }
            // Follows the capture while any folder has a watch (a poll with none reads nothing).
            let following = network.clone();
            std::thread::spawn(move || loop {
                std::thread::sleep(std::time::Duration::from_secs(2));
                following.tick();
            });
            // Where a chat's system prompt goes without TMPDIR (set before any chat can start), and what a Lantern that was
            // killed left of them, swept now.
            if let Ok(dir) = app.path().app_data_dir() {
                provider::claude_session::use_private_prompt_dir(dir.join("prompts"));
                // The stand-ins that make heavy jobs take turns, written anew as this program may have moved.
                if let Ok(exe) = std::env::current_exe() {
                    turns::start(&dir.join("turns"), &exe);
                }
                // While jobs from outside are switched on: a line taken out by hand is put back, and then now and then the
                // switch is looked after, should the program that had it have gone meanwhile.
                if let (Some(turns), Ok(home)) = (turns::installed(), app.path().home_dir()) {
                    std::thread::spawn(move || {
                        turns.sync_outside(&home);
                        loop {
                            std::thread::sleep(std::time::Duration::from_secs(30));
                            turns.tend_outside(&home);
                        }
                    });
                }
            }
            std::thread::spawn(|| {
                let gone = provider::claude_session::sweep_prompt_files(&provider::claude_session::prompt_dirs());
                if gone > 0 {
                    eprintln!("lantern: removed {gone} system prompt file(s) a Lantern that stopped left behind");
                }
            });
            app.manage(AppState { conversations: Arc::new(conversations::Store::load(app.path().app_data_dir().ok().map(|d| d.join("conversations")))), slots: Slots::default(), orchestra, login_path: login_path_cell, titles: Arc::new(titles), renames: Arc::new(renames), folder_rules: Arc::new(folder_rules), endpoints: Arc::new(endpoints::EndpointStore::load(app.path().app_data_dir().ok().map(|d| d.join("endpoints.json")))), accounts: Arc::new(accounts::AccountStore::load(app.path().app_data_dir().ok().map(|d| d.join("accounts.json")), app.path().app_data_dir().map(|d| d.join("accounts")).unwrap_or_else(|_| std::env::temp_dir().join("lantern-accounts")))), relocations: Arc::new(relocations), provider_keys: provider_keys_for(app.handle()), prs: Default::default(), network, capture, dashboards, ship, ship_nonces: Default::default(), todos, artifacts, storage, rests, agent_limit: DEFAULT_AGENT_LIMIT.into(), chat_search: Default::default(), asides: Default::default(), highlights_wanted: Default::default(), widgets_told: Default::default(), desk_agents: Default::default(), setups: Default::default(), restore_points: true.into(), hooks: Default::default(), remote: window_remote(app.handle()), web: Arc::new(webclaude::WebClaude::new(webclaude::store::Store::load(app.path().app_data_dir().ok().map(|d| d.join("webclaude.json"))), web_claude_public())) });
            // A chat's log made after its thread parked learns that from the orchestra.
            {
                let (orchestra, hub) = (app.state::<AppState>().orchestra.clone(), app.state::<AppState>().remote.hub.clone());
                // Never waits: the hub calls it with its own lock held.
                hub.seed_parked(Arc::new(move |slot| orchestra.is_parked_nowait(slot)));
            }
            // Web Claude: its cards and Settings follow what changes, it follows the turns it started, and if it was left on it
            // listens again from launch.
            start_web_claude_wiring(app.handle());
            // "Reach this Mac from anywhere" (see remote/anywhere.rs): kept while it and Remote control are on. It waits for
            // the listener below, so it starts first.
            {
                let anywhere = app.state::<AppState>().remote.anywhere.clone();
                let door = Arc::new(PublicDoor { app: app.handle().clone() });
                let handle = app.handle().clone();
                tauri::async_runtime::spawn(anywhere.keep(door, Arc::new(move || {
                    let _ = handle.emit("remote-changed", ());
                })));
            }
            // Remote control left on: it listens again from launch.
            if app.state::<AppState>().remote.store.saved().enabled {
                let handle = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    let _ = start_remote(&handle).await;
                });
            }
            // To-do reminders, on the Mac and pushed to phones (see todos.rs). A reminder missed while Lantern was closed goes off now.
            tauri::async_runtime::spawn(remind_todos(app.handle().clone()));
            app.manage(updates::Updates::default());
            app.manage(pictures::Drops::default());
            app.manage(awake::Awake::default());
            app.manage(menu_bar::MenuBar::default());
            if updates::checks_enabled() {
                tauri::async_runtime::spawn(updates::watch(app.handle().clone()));
            }
            // The menu bar (menu.rs), then its Open Recent list filled in from the history.
            app.manage(menu::RecentMenu::default());
            app.manage(menu::SidebarMenu::default());
            menu::refresh(app.handle(), Vec::new())?;
            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move { menu::refresh_recent(&handle).await });
            if let Some(window) = app.get_webview_window("main") {
                artifacts::lock_down_webkit(&window, app.state::<AppState>().artifacts.clone());
            }
            Ok(())
        })
        // Lantern ends with its main window. The menu bar panel is a window too (hidden), which would otherwise keep the app, its
        // chats and its agents running with nothing on screen after Quit or the close button.
        .on_window_event(|window, event| {
            if window.label() == "main" && matches!(event, tauri::WindowEvent::Destroyed) {
                window.app_handle().exit(0);
            }
            // Kept for the box to ask for. Tauri tells the window of the drop first, in this same call on the main thread,
            // so the paths are here before the window's question can be heard.
            if let tauri::WindowEvent::DragDrop(tauri::DragDropEvent::Drop { paths, .. }) = event {
                if let Some(drops) = window.try_state::<pictures::Drops>() {
                    drops.put(paths.clone());
                }
            }
        })
        .on_menu_event(|app, event| {
            let id = event.id().0.as_str();
            if id == menu::CHECK_FOR_UPDATES {
                // The window opens Settings on its Updates page and starts a check.
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.show();
                    let _ = window.set_focus();
                }
                let _ = app.emit("check-for-updates", ());
            } else if id == menu::QUIT {
                // The standard Quit ends the app without a close request, so the window's guard for unsaved edits never
                // hears of it. This closes the window instead, which does.
                match app.get_webview_window("main") {
                    Some(window) => {
                        let _ = window.close();
                    }
                    None => app.exit(0),
                }
            } else {
                menu::chosen(app, id);
            }
        })
        .invoke_handler(tauri::generate_handler![
            webclaude_view,
            webclaude_set_enabled,
            webclaude_retry,
            webclaude_cards,
            webclaude_allow,
            webclaude_set_auto,
            webclaude_set_auto_run,
            webclaude_revoke,
            webclaude_projects,
            webclaude_run,
            locate_claude,
            insights,
            remote_window_chats,
            remote_window_desk,
            remote_window_work,
            remote_work_step_done,
            remote_window_single,
            remote_window_controls,
            remote_settings,
            remote_set_enabled,
            remote_set_show_titles,
            remote_set_rich_notifications,
            remote_set_live_key,
            remote_set_anywhere,
            remote_set_keep_awake,
            remote_set_allow_auto,
            remote_set_allow_shell,
            remote_pair,
            remote_pair_cancel,
            remote_remove_device,
            remote_new_chat_done,
            remote_claude_path,
            claude_login,
            list_accounts,
            add_account,
            remove_account,
            account_login,
            sidebar_menu,
            keep_awake,
            set_heavy_turns,
            heavy_turns_waiting,
            outside_turns,
            set_outside_turns,
            set_outside_runner,
            sleep_log,
            list_providers,
            list_endpoints,
            save_endpoints,
            fetch_endpoint_models,
            provider_auth_state,
            hermes_status,
            hermes_set,
            provider_claude_key_set,
            provider_claude_key_clear,
            provider_claude_use_key,
            endpoint_key_set,
            endpoint_key_clear,
            hosted_provider_list,
            hosted_provider_connect,
            hosted_provider_disconnect,
            user_name,
            start_session,
            conversation_settings,
            continue_fresh,
            conversation_metadata,
            conversation_action,
            restart_session,
            apply_preset,
            set_account,
            close_session,
            sleep_team,
            thread_space,
            remove_thread_worktree,
            orchestra_sleep_agent,
            orchestra_follow_account,
            earlier_events,
            send_message,
            message_pictures,
            take_dropped_pictures,
            save_picture,
            continue_auto_turns,
            aside_ask,
            aside_stop,
            aside_stop_answering,
            orchestra_approve_merge,
            artifacts_list,
            artifacts_read,
            artifacts_theme,
            live_view::live_view_draw,
            live_view::live_view_place,
            live_view::live_view_away,
            live_view::live_view_drop,
            dashboards_list,
            ship_card,
            ship_trust,
            ship_prepare,
            ship_start,
            ship_stop,
            ship_dismiss,
            ship_run,
            todos_list,
            todos_counts,
            todos_edit,
            dashboards_state,
            dashboard_trust,
            remote_pulls_done,
            dashboard_commands,
            dashboard_options,
            dashboard_load_options,
            dashboard_preview,
            dashboard_run,
            dashboard_run_detail,
            dashboard_stop,
            dashboard_delete_run,
            dashboard_clear_runs,
            network_state,
            network_response,
            network_unwatch,
            capture_status,
            capture_start,
            capture_stop,
            network_rewatch,
            storage_state,
            storage_scan,
            storage_cancel,
            storage_delete,
            memory_snapshot,
            memory_quit,
            menu_bar::set_menu_bar,
            menu_bar::menubar_stats,
            menu_bar::menubar_fit,
            menu_bar::menubar_hide,
            menu_bar::menubar_act,
            orchestra_decline_merge,
            orchestra_parked_threads,
            orchestra_merge_tests_info,
            orchestra_run_merge_tests,
            orchestra_cancel_merge_tests,
            merge_tests_split_command,
            set_auto_merge_tests,
            set_restore_points,
            set_chat_hooks,
            orchestra_discard,
            run_shell,
            claude_request,
            skill_index,
            read_skill,
            skill_create,
            skill_delete,
            skill_save,
            mcp_add,
            mcp_remove,
            mcp_form,
            mcp_edit,
            shell_input,
            stop_shell,
            interrupt,
            stop_task,
            branch_review,
            commit_history,
            work_folder,
            list_worktrees,
            pin_worktree,
            set_view_main,
            set_model,
            recent_folders,
            get_file_diff,
            change_summary,
            respond_permission,
            permission_image,
            banner_post,
            banner_clear,
            banner_show_window,
            tweak_set,
            tweak_replay,
            tweak_preview,
            steps_guide,
            list_open_prs,
            pr_watch,
            desk_status,
            project_pulls,
            linear_connect,
            linear_disconnect,
            linear_work,
            pr_failure_log,
            gh_access,
            list_permission_rules,
            add_permission_rule,
            remove_permission_rule,
            git_branch,
            ship_info,
            list_dir,
            read_file,
            write_file,
            revert_files,
            restore_points,
            restore_preview,
            restore_files,
            undo_restore,
            undo_revert,
            export_text,
            find_files,
            resolve_files,
            search_text,
            list_sessions,
            search_history,
            rename_session,
            renamed_sessions,
            session_events,
            title_session,
            recap_session,
            open_session,
            relocations_list,
            folders_gone,
            take_restore_marker,
            moved_folder_candidates,
            old_locations,
            known_folders,
            relocation_preview,
            relocate_folder,
            update_status,
            update_state,
            check_for_updates,
            app_version,
            restart_to_update,
            copy_diagnostics,
            orchestra_close_check,
            orchestra_thread_story,
            orchestra_thread_picture,
            orchestra_close_worker,
            orchestra_tidy_check,
            orchestra_tidy,
            orchestra_spawn,
            orchestra_adopt_chat,
            orchestra_adopt_asleep,
            orchestra_start_suggested,
            orchestra_dismiss_suggested,
            orchestra_set_review,
            orchestra_set_answers,
            set_agent_limit,
            set_project_setup,
            suggest_setup,
            orchestra_setup_answer,
            run_project
        ])
        .build(tauri::generate_context!())
        .expect("error while building Lantern")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                // The Mac may sleep again (caffeinate also ends by itself once Lantern's process is gone).
                if let Some(awake) = app.try_state::<awake::Awake>() {
                    awake.stop();
                }
                // A setup still running in a worktree ends with Lantern.
                setup::stop_all();
                // So does a release step still running (with everything it started: an upload left running would carry on with no
                // card and no lock). A detached swap is not one: it is meant to outlive the app.
                ship::run::end_live_steps();
                if let Some(state) = app.try_state::<AppState>() {
                    state.remote.awake.stop();
                    // Whatever holds this thread up, Lantern still goes (with the chats' last saves).
                    let stuck = app.clone();
                    let watchdog = quit::watchdog(quit::GIVE_UP, move || {
                        if let Some(state) = stuck.try_state::<AppState>() {
                            state.conversations.flush();
                        }
                        // Not `exit`: that runs handlers which may wait for the thread that is stuck.
                        unsafe { libc::_exit(0) };
                    });
                    // Never `block_on` here: the workers may be waiting for this thread (see quit.rs).
                    let (done, stopped) = std::sync::mpsc::channel();
                    let chats = app.clone();
                    tauri::async_runtime::spawn(async move {
                        if let Some(state) = chats.try_state::<AppState>() {
                            // The Funnel "Reach this Mac from anywhere" holds open is taken down with Lantern (see remote/anywhere.rs).
                            tokio::join!(state.asides.stop_all(), state.desk_agents.stop_all(), slots::shut_down_all(state.slots.drain()), state.remote.anywhere.quit(std::time::Duration::from_secs(5)));
                        }
                        let _ = done.send(());
                    });
                    if !quit::wait_turning(&stopped, quit::STOP_WAIT, quit::turn_run_loop) {
                        eprintln!("Some chats hadn't stopped after {} seconds; quitting without them.", quit::STOP_WAIT.as_secs());
                    }
                    // The chats' last saves are made on a thread of their own: on disk before Lantern goes.
                    state.conversations.flush();
                    // An update going in below is never cut short.
                    drop(watchdog);
                }
                // An update the user didn't restart for goes in now, for the next launch.
                if let Some(updates) = app.try_state::<updates::Updates>() {
                    if updates.ready().is_some() {
                        if let Err(e) = updates.install() {
                            eprintln!("{e}");
                        }
                    }
                }
            }
        });
}

#[cfg(test)]
mod hooks_flow_tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;
    use tokio::sync::mpsc;
    use ui_event::UiEvent;

    const FIXTURE: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../fixtures/stream/write_create_and_error.jsonl");

    /// A claude that answers every message it is sent with one whole turn (the fixture's), and keeps what it was sent.
    async fn chat_with_fake_claude(dir: &std::path::Path) -> (Arc<Slot>, mpsc::UnboundedReceiver<UiEvent>) {
        let d = dir.display();
        let body = format!("while IFS= read -r line; do\n  printf '%s\\n' \"$line\" >> {d}/stdin.txt\n  cat '{FIXTURE}'\ndone");
        let fake = dir.join("fake-claude");
        std::fs::write(&fake, format!("#!/bin/sh\n{body}\n")).unwrap();
        std::fs::set_permissions(&fake, std::fs::Permissions::from_mode(0o755)).unwrap();
        let slots = Slots::default();
        let slot = slots.get_or_create("s1", dir, |_| {}, Arc::new(permission::rules::FolderRules::load(None)), |_| Arc::new(|pid| pid == std::process::id())).unwrap();
        let cfg = session::SessionConfig {
            provider: ProviderId::Claude,
            binary: fake,
            folder: dir.to_path_buf(),
            mode: Mode::Ask,
            auto_approve: false,
            resume: None,
            model: None,
            effort: None,
            advisor: None,
            subagent_model: None,
            plugins_off: false,
            helper: HelperConfig { exe: "/usr/bin/true".into(), socket: "/tmp/none.sock".into(), role: Default::default(), endpoints: vec![], providers: vec![], project_notes: None, publish_artifacts: false, coordinator: false, review_threads: false, answer_approvals: false, lean: false, simulator_mark: None },
            path_env: None,
            endpoint: None,
            config_dir: None,
        };
        // What the window and the phones are told: every event goes through the chat's hooks first, as the emitter does.
        let (tx, rx) = mpsc::unbounded_channel();
        let (told, later) = (tx.clone(), tx);
        let routed = slot.clone();
        let sink: ui_event::Sink = Arc::new(move |ev| {
            let later = later.clone();
            if let Some(now) = route_hooks(&routed, ev, move |ev| {
                let _ = later.send(ev);
            }) {
                let _ = told.send(now);
            }
        });
        let session = Session::spawn(&cfg, sink, Arc::new(|_: &str, _: Option<String>| {})).unwrap();
        *slot.session.lock().await = Some(session);
        (slot, rx)
    }

    /// What decides whether a thread's endpoint is checked as it starts: one whose claude crashed isn't running.
    #[tokio::test]
    async fn a_chat_whose_agent_exited_by_itself_is_not_running() {
        let dir = tempfile::tempdir().unwrap();
        let (slot, _rx) = chat_with_fake_claude(dir.path()).await;
        let session = slot.session.lock().await;
        assert!(!is_running(None) && is_running(session.as_ref()));
        unsafe { libc::kill(session.as_ref().unwrap().pid() as libc::pid_t, libc::SIGKILL) };
        tokio::time::timeout(std::time::Duration::from_secs(10), async {
            while is_running(session.as_ref()) {
                tokio::time::sleep(std::time::Duration::from_millis(20)).await;
            }
        })
        .await
        .expect("a claude that was killed still counts as running");
    }

    /// A claude stopped after being killed says nothing of its end (the stop's own flag drops it), so the mark that was to hide that
    /// end must not be left behind: the next claude's crash is told.
    #[tokio::test]
    async fn the_mark_of_a_killed_claude_is_cleared_once_its_session_is_stopped() {
        let dir = tempfile::tempdir().unwrap();
        let (slot, mut rx) = chat_with_fake_claude(dir.path()).await;
        let session = slot.session.lock().await.take();
        slot.killed_on_purpose.store(true, std::sync::atomic::Ordering::SeqCst);
        finish_stop(&slot, session, true).await;
        assert!(!slot.killed_on_purpose.load(std::sync::atomic::Ordering::SeqCst), "left behind, it would hide the next claude's crash");
        assert!(!slot.quiet_end(&UiEvent::SessionEnded { code: Some(1), stderr_tail: String::new() }), "a later crash is told");
        let ended = tokio::time::timeout(std::time::Duration::from_millis(300), async {
            while let Some(ev) = rx.recv().await {
                if matches!(ev, UiEvent::SessionEnded { .. }) {
                    return true;
                }
            }
            false
        })
        .await;
        assert!(!matches!(ended, Ok(true)), "a stopped session says nothing of its end");
    }

    /// The lock held by a write to a claude that isn't reading: after the wait the claude is killed, then the session is taken like
    /// a normal stop's and nothing is left marked.
    #[tokio::test]
    async fn a_session_whose_lock_is_held_is_killed_taken_and_leaves_no_mark() {
        let dir = tempfile::tempdir().unwrap();
        let (slot, _rx) = chat_with_fake_claude(dir.path()).await;
        let pid = slot.session.lock().await.as_ref().unwrap().pid();
        slot.claude_pid.store(pid, std::sync::atomic::Ordering::SeqCst);
        let holder = slot.clone();
        let held = tokio::spawn(async move {
            let _guard = holder.session.lock().await;
            tokio::time::sleep(std::time::Duration::from_millis(400)).await;
        });
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
        stop_session(&slot, std::time::Duration::from_millis(250)).await;
        held.await.unwrap();
        assert!(slot.session.lock().await.is_none(), "the session is taken out");
        assert!(!slot.killed_on_purpose.load(std::sync::atomic::Ordering::SeqCst));
        assert_eq!(slot.claude_pid.load(std::sync::atomic::Ordering::SeqCst), 0);
    }

    async fn until_turn_done(rx: &mut mpsc::UnboundedReceiver<UiEvent>) -> Vec<UiEvent> {
        tokio::time::timeout(std::time::Duration::from_secs(15), async {
            let mut seen = vec![];
            loop {
                let ev = rx.recv().await.expect("the chat's events");
                let done = matches!(ev, UiEvent::TurnDone { .. });
                seen.push(ev);
                if done {
                    return seen;
                }
            }
        })
        .await
        .expect("timed out waiting for the turn to end")
    }

    async fn stop(slot: &Arc<Slot>) {
        let session = slot.session.lock().await.take();
        if let Some(s) = session {
            s.stop().await;
        }
    }

    fn sent_to_claude(dir: &std::path::Path) -> Vec<String> {
        let text = std::fs::read_to_string(dir.join("stdin.txt")).unwrap_or_default();
        text.lines().map(|l| serde_json::from_str::<serde_json::Value>(l).unwrap()["message"]["content"][0]["text"].as_str().unwrap_or("").to_string()).collect()
    }

    #[tokio::test]
    async fn the_post_hook_follows_the_users_turn_and_the_two_end_as_one() {
        let dir = tempfile::tempdir().unwrap();
        let (slot, mut rx) = chat_with_fake_claude(dir.path()).await;
        slot.hooks.follow_with(Some("Update the brain if needed".into()));
        slot.session.lock().await.as_mut().unwrap().send("do it").await.unwrap();

        let seen = until_turn_done(&mut rx).await;
        // The hook was sent after the user's message, and the window was told where (as a message of Lantern's own).
        assert_eq!(sent_to_claude(dir.path()), vec!["do it".to_string(), hooks::post_message("Update the brain if needed")]);
        // It went under an id, which its event carries: a photo queued before it may be joined into its record.
        let went: serde_json::Value = serde_json::from_str(std::fs::read_to_string(dir.path().join("stdin.txt")).unwrap().lines().nth(1).unwrap()).unwrap();
        let carried = seen.iter().find_map(|e| if let UiEvent::UserText { record, .. } = e { record.clone() } else { None });
        assert!(carried.as_deref().is_some_and(pictures::is_id), "{seen:?}");
        assert_eq!(went["uuid"].as_str(), carried.as_deref());
        assert!(seen.iter().any(|e| matches!(e, UiEvent::UserText { text, sent_by: Some(by), .. } if hooks::post_text(text) == Some("Update the brain if needed") && by == "lantern")), "{seen:?}");
        // Exactly one end for both turns, and it came after the hook's own events (the fixture's turn, twice).
        assert_eq!(seen.iter().filter(|e| matches!(e, UiEvent::TurnDone { .. })).count(), 1);
        let first_turn = seen.iter().position(|e| matches!(e, UiEvent::UserText { .. })).unwrap();
        assert!(seen[..first_turn].iter().any(|e| matches!(e, UiEvent::ToolStarted { .. })), "the user's turn came first");
        assert!(seen[first_turn..].iter().any(|e| matches!(e, UiEvent::ToolStarted { .. })), "and the hook's after it");
        // Nothing more follows: it is not sent again.
        assert!(tokio::time::timeout(std::time::Duration::from_millis(400), rx.recv()).await.is_err(), "a second end");
        assert_eq!(sent_to_claude(dir.path()).len(), 2);
        // The next message, with no post-hook now, is one turn.
        slot.hooks.follow_with(None);
        slot.session.lock().await.as_mut().unwrap().send("again").await.unwrap();
        until_turn_done(&mut rx).await;
        assert_eq!(sent_to_claude(dir.path()).len(), 3);
        stop(&slot).await;
    }

    #[tokio::test]
    async fn a_turn_without_a_post_hook_ends_at_once() {
        let dir = tempfile::tempdir().unwrap();
        let (slot, mut rx) = chat_with_fake_claude(dir.path()).await;
        slot.session.lock().await.as_mut().unwrap().send("do it").await.unwrap();
        until_turn_done(&mut rx).await;
        assert!(tokio::time::timeout(std::time::Duration::from_millis(300), rx.recv()).await.is_err());
        assert_eq!(sent_to_claude(dir.path()), vec!["do it".to_string()]);
        stop(&slot).await;
    }

    #[tokio::test]
    async fn a_compaction_or_a_clear_brings_the_pre_hook_back_for_the_next_message() {
        let dir = tempfile::tempdir().unwrap();
        let (slot, _rx) = chat_with_fake_claude(dir.path()).await;
        assert_eq!(slot.hooks.carry_pre("hi", Some("check")), "hi", "not due until something arms it");
        for ev in [UiEvent::Compacted, UiEvent::ConversationReset] {
            assert!(route_hooks(&slot, ev, |_| {}).is_some(), "they are passed on");
            assert!(slot.hooks.carry_pre("hi", Some("check")).ends_with("\n\nhi"), "the next message carries it");
            assert_eq!(slot.hooks.carry_pre("hi", Some("check")), "hi", "and only that one");
        }
        stop(&slot).await;
    }

    #[tokio::test]
    async fn a_chat_that_ends_while_the_post_hook_runs_forgets_it() {
        let dir = tempfile::tempdir().unwrap();
        let (slot, _rx) = chat_with_fake_claude(dir.path()).await;
        slot.hooks.follow_with(Some("save".into()));
        slot.hooks.used_tool();
        let done = UiEvent::TurnDone { at: None, is_error: false, result: None, cost_usd: None, tokens: None, session_cost_usd: None, session_tokens: 0, duration_ms: None, auth_hint: false, denied: 0, context_window: None };
        // Held, and the hook is sent into the fake claude, which answers it; but the chat ends first.
        assert!(route_hooks(&slot, done.clone(), |_| {}).is_none());
        assert!(route_hooks(&slot, UiEvent::SessionEnded { code: Some(1), stderr_tail: String::new() }, |_| {}).is_some());
        assert_eq!(slot.hooks.post_failed(), None, "nothing is left waiting for a turn that will not end");
        stop(&slot).await;
    }

    #[tokio::test]
    async fn a_post_hook_that_cannot_be_sent_lets_the_users_turn_end_as_it_would_have() {
        let dir = tempfile::tempdir().unwrap();
        let (slot, mut rx) = chat_with_fake_claude(dir.path()).await;
        // No claude to send it into.
        let gone = slot.session.lock().await.take().unwrap();
        gone.stop().await;
        slot.hooks.follow_with(Some("save".into()));
        slot.hooks.used_tool();
        let done = UiEvent::TurnDone { at: None, is_error: false, result: None, cost_usd: Some(0.5), tokens: None, session_cost_usd: None, session_tokens: 0, duration_ms: None, auth_hint: false, denied: 0, context_window: None };
        let (told, mut told_rx) = mpsc::unbounded_channel();
        assert!(route_hooks(&slot, done.clone(), move |ev| {
            let _ = told.send(ev);
        })
        .is_none());
        let ended = tokio::time::timeout(std::time::Duration::from_secs(5), told_rx.recv()).await.unwrap().unwrap();
        assert_eq!(ended, done);
        assert!(rx.try_recv().is_err());
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_claude_message_goes_under_an_id_pictures_are_read_back_by() {
        let id = pictures::new_id();
        for provider in [None, Some(ProviderId::Claude), Some(ProviderId::Gateway)] {
            assert_eq!(record_for(provider, Some(id.clone())), Some(id.clone()));
            assert!(record_for(provider, None).is_some_and(|made| pictures::is_id(&made)));
            assert!(record_for(provider, Some("../x".into())).is_some_and(|made| pictures::is_id(&made)));
        }
        for provider in [ProviderId::Codex, ProviderId::Gemini, ProviderId::Antigravity] {
            assert_eq!(record_for(Some(provider), Some(id.clone())), None);
        }
    }

    #[test]
    fn a_thread_starts_on_its_coordinators_account_when_both_are_on_claude() {
        let work = Some(std::path::PathBuf::from("/accounts/work"));
        assert_eq!(thread_account(ProviderId::Claude, Some((ProviderId::Claude, work.clone()))), Some(work.clone()));
        // Back on the default login too, which is a place to go like any other.
        assert_eq!(thread_account(ProviderId::Claude, Some((ProviderId::Claude, None))), Some(None));
        assert_eq!(thread_account(ProviderId::Codex, Some((ProviderId::Claude, work.clone()))), None);
        assert_eq!(thread_account(ProviderId::Claude, Some((ProviderId::Codex, None))), None);
        assert_eq!(thread_account(ProviderId::Claude, None), None);
    }

    /// A thread on Auto, on the default login.
    /// A coordinator that changed provider or went on fresh carries its whole conversation with its notes: a thread it starts
    /// gets the notes, not a copy of that.
    #[test]
    fn a_thread_gets_its_coordinators_notes_and_not_its_conversation() {
        let handoff = conversations::handoff_note("Conversation continued from another provider.", "User: plan the release");
        let with = |notes| SessionConfig { helper: HelperConfig { project_notes: conversations::notes_with(notes, Some(&handoff)), ..thread_config().helper }, ..thread_config() };
        assert_eq!(notes_for_thread(&with(Some("Use pnpm."))).as_deref(), Some("Use pnpm."));
        assert_eq!(notes_for_thread(&with(None)), None);
    }

    #[test]
    fn a_coordinator_changing_provider_lowers_its_freer_threads_first_and_never_cuts_one_off() {
        let t = |slot: &str, name: &str, above: bool, rest: bool| (slot.to_string(), name.to_string(), above, rest);
        // Only the threads that would be freer than it are restarted, before its new agent starts.
        assert_eq!(threads_to_lower(&[t("w1", "Login", true, true), t("w2", "Docs", false, false), t("w3", "API", true, true)]).unwrap(), ["w1", "w3"]);
        assert!(threads_to_lower(&[]).unwrap().is_empty());
        // One that is mid-turn and would be freer stops the switch, by name: a restart would end its turn.
        let why = threads_to_lower(&[t("w1", "Login", true, true), t("w2", "Docs", true, false)]).unwrap_err();
        assert!(why.contains("\"Docs\" is working") && why.contains("wasn't changed") && why.contains("once it finish"), "{why}");
        let why = threads_to_lower(&[t("w1", "Login", true, false), t("w2", "Docs", true, false)]).unwrap_err();
        assert!(why.contains("\"Login\", \"Docs\" are working"), "{why}");
        // Mid-turn but no freer than it will be: nothing to lower, so nothing waits on it.
        assert!(threads_to_lower(&[t("w1", "Login", false, false)]).unwrap().is_empty());
    }

    /// A thread lowered for its coordinator's switch is checked under its own session, and held through its restart: a message
    /// that reaches it meanwhile waits for the new agent, and a turn that started first stops the switch, never cut off.
    #[tokio::test]
    async fn a_thread_is_lowered_only_at_rest_and_a_message_meanwhile_waits_for_its_new_agent() {
        use std::sync::atomic::{AtomicBool, Ordering};
        let session = Arc::new(tokio::sync::Mutex::new("old agent"));
        let in_turn = Arc::new(AtomicBool::new(false));
        // A message to the thread, sent while it restarts: as send_text does, it takes the thread's session, then starts a turn.
        let gate = Arc::new(tokio::sync::Notify::new());
        let message = {
            let (session, in_turn, gate) = (session.clone(), in_turn.clone(), gate.clone());
            tokio::spawn(async move {
                gate.notified().await;
                let agent = session.lock().await;
                in_turn.store(true, Ordering::SeqCst);
                agent.to_string()
            })
        };
        let lowered = lower_held(&session, || !in_turn.load(Ordering::SeqCst), |mut agent| {
            let gate = gate.clone();
            async move {
                // The message is sent while the new agent starts (spawn and ready take seconds).
                gate.notify_one();
                tokio::time::sleep(std::time::Duration::from_millis(50)).await;
                *agent = "new agent";
                Ok(())
            }
        })
        .await;
        assert_eq!(lowered, Ok(()));
        assert_eq!(message.await.unwrap(), "new agent", "the message went to the agent it started");

        // A message holding the thread's session as the switch comes to it (its turn not marked yet): the check waits for it,
        // and sees its turn, instead of passing before it and stopping the agent under it.
        in_turn.store(false, Ordering::SeqCst);
        let holding = Arc::new(tokio::sync::Notify::new());
        let sending = {
            let (session, in_turn, holding) = (session.clone(), in_turn.clone(), holding.clone());
            tokio::spawn(async move {
                let _agent = session.lock().await;
                holding.notify_one();
                tokio::time::sleep(std::time::Duration::from_millis(50)).await;
                in_turn.store(true, Ordering::SeqCst);
            })
        };
        holding.notified().await;
        let cut = AtomicBool::new(false);
        let mid_turn = lower_held(&session, || !in_turn.load(Ordering::SeqCst), |_| async { cut.store(true, Ordering::SeqCst); Ok(()) }).await;
        sending.await.unwrap();
        assert_eq!(mid_turn, Err(NotLowered::Busy));
        assert!(!cut.load(Ordering::SeqCst), "its turn was cut off");

        // A turn already going when the thread's session is taken: nothing is restarted, and the switch is told why.
        let restarted = AtomicBool::new(false);
        let busy = lower_held(&session, || !in_turn.load(Ordering::SeqCst), |_| async { restarted.store(true, Ordering::SeqCst); Ok(()) }).await;
        assert_eq!(busy, Err(NotLowered::Busy));
        assert!(!restarted.load(Ordering::SeqCst));
        in_turn.store(false, Ordering::SeqCst);
        let failed = lower_held(&session, || true, |_| async { Err("it didn't start".to_string()) }).await;
        assert_eq!(failed, Err(NotLowered::Failed("it didn't start".into())));
    }

    /// While a coordinator moves to a provider with no Auto, a thread started meanwhile (after its list of threads was taken),
    /// or one asleep in the window and opened then or after, is capped to what it will allow there, never what it allowed
    /// before; a switch that doesn't happen puts the old ceiling back.
    #[test]
    fn threads_started_or_opened_during_or_after_a_switch_get_the_new_ceiling() {
        let none = endpoints::EndpointStore::load(None);
        let coordinator = std::sync::Mutex::new(Some(SessionConfig { provider: ProviderId::Claude, ..config(Mode::Auto, false) }));
        assert_eq!(ceiling_in(&none, &coordinator), Mode::Auto);
        let next = SessionConfig { provider: ProviderId::Gateway, ..config(Mode::Auto, false) };
        let woken = |ceiling: Mode| {
            let mut thread = config(Mode::Auto, false);
            cap_mode(&mut thread, Some(ceiling));
            (thread.mode, thread.auto_approve)
        };
        let ahead = CeilingAhead::show(&coordinator, &next);
        // A thread started during the switch (new_config caps with main_ceiling), or one woken then (restart caps the same way).
        assert_eq!(woken(ceiling_in(&none, &coordinator)), (Mode::Ask, false), "capped to the new provider's ceiling at once");
        ahead.keep();
        // Its new agent is up (launch_held wrote its whole config): a thread asleep in the window opened after is capped too.
        *coordinator.lock().unwrap() = Some(next.clone());
        assert_eq!(woken(ceiling_in(&none, &coordinator)), (Mode::Ask, false));
        // A switch that doesn't happen leaves the coordinator as it was.
        let back = std::sync::Mutex::new(Some(SessionConfig { provider: ProviderId::Claude, ..config(Mode::Auto, false) }));
        {
            let _ahead = CeilingAhead::show(&back, &next);
            assert_eq!(ceiling_in(&none, &back), Mode::Ask);
        }
        assert_eq!(ceiling_in(&none, &back), Mode::Auto);
        assert_eq!(back.lock().unwrap().as_ref().map(|c| c.provider), Some(ProviderId::Claude));
    }

    #[test]
    fn a_switch_refused_after_some_threads_were_lowered_says_they_stay_lowered() {
        let why = switch_refused("Docs", NotLowered::Busy, &[]);
        assert!(why.contains("wasn't changed") && why.contains("\"Docs\" started working") && !why.contains("already"), "{why}");
        let why = switch_refused("Docs", NotLowered::Failed("no binary".into()), &["Login".into()]);
        assert!(why.contains("(no binary)") && why.ends_with("Thread \"Login\" was already restarted with less freedom, and stays that way."), "{why}");
        let why = switch_refused("Docs", NotLowered::Busy, &["Login".into(), "API".into()]);
        assert!(why.ends_with("Threads \"Login\", \"API\" were already restarted with less freedom, and stay that way."), "{why}");
    }

    /// A thread asleep while its coordinator moves to a provider with no Auto isn't restarted by the switch: it wakes (the
    /// orchestra's restart, or the window opening it) capped to its coordinator's ceiling as it is then, on the new provider.
    #[test]
    fn a_thread_asleep_through_its_coordinators_switch_wakes_no_freer_than_the_new_provider_allows() {
        let before = ceiling_of(Some((Mode::Auto, false, capabilities_of(ProviderId::Claude))));
        assert_eq!(before, Mode::Auto);
        let mut asleep = config(Mode::Auto, false);
        assert!(!cap_mode(&mut asleep, Some(before)), "free under its coordinator on Claude");
        let after = ceiling_of(Some((Mode::Auto, false, capabilities_of(ProviderId::Gateway))));
        assert_eq!(after, Mode::Ask);
        assert!(cap_mode(&mut asleep, Some(after)));
        assert_eq!((asleep.mode, asleep.auto_approve), (Mode::Ask, false));
    }

    #[test]
    fn a_coordinators_threads_are_moving_while_one_of_them_on_claude_is_on_another_account() {
        use std::path::PathBuf;
        let work = Some(PathBuf::from("/accounts/work"));
        let t = |p: ProviderId, dir: Option<&str>| (p, dir.map(PathBuf::from));
        assert!(!threads_moving(ProviderId::Claude, work.as_deref(), &[t(ProviderId::Claude, Some("/accounts/work")), t(ProviderId::Codex, None)]));
        assert!(threads_moving(ProviderId::Claude, work.as_deref(), &[t(ProviderId::Claude, None)]), "still on the default login");
        assert!(threads_moving(ProviderId::Claude, None, &[t(ProviderId::Claude, Some("/accounts/work"))]));
        // A coordinator on another provider: its Claude threads keep accounts of their own, and nothing is moving.
        assert!(!threads_moving(ProviderId::Codex, None, &[t(ProviderId::Claude, Some("/accounts/work"))]));
    }

    #[test]
    fn every_message_no_person_sent_is_an_automatic_turn() {
        // Typed at the Mac.
        assert!(!automatic(None, None, None));
        assert!(!automatic(Some(false), None, None));
        // Its threads' notes, and every other message of Lantern's own: a carry-on note, a resume after a plan-limit pause,
        // CI's failures. They used to pass as the user's when they came without the notes flag.
        assert!(automatic(None, Some(true), None));
        assert!(automatic(Some(true), None, None));
        assert!(automatic(Some(true), Some(false), None));
        // A person's click (a pull request's button, a phone's work step): theirs, though no hooks run for it.
        assert!(!automatic(Some(true), None, Some(true)));
        // The notes are Lantern's whatever else is said.
        assert!(automatic(Some(true), Some(true), Some(true)));
    }

    /// Web Claude's work the user ran with Run is theirs; run on its own (auto-run), it is an automatic turn: it counts toward
    /// the cap, never clears a pause, and doesn't go into a paused chat.
    #[test]
    fn web_claudes_work_run_on_its_own_is_an_automatic_turn_and_a_tapped_run_the_users() {
        assert_eq!(web_turn(WebRun::Tapped), None, "sent as the user's message");
        assert_eq!(web_turn(WebRun::OnItsOwn), Some(AutoTurn::WebAutoRun));
        assert!(!Sender::WebAutoRun.ends_run(), "it doesn't reset the count or end a pause");
        assert!(Sender::WebAutoRun.hooks(), "the user's hooks apply, as to work they ran");
        assert!(Sender::Person.ends_run() && Sender::Person.hooks());
        assert!(Sender::PersonsClick.ends_run() && !Sender::PersonsClick.hooks());
        assert!(!Sender::Lantern.ends_run() && !Sender::Lantern.hooks());
        // Paused: Lantern's own words wait with the conversation; web Claude's work doesn't (it stays a Run card).
        assert_ne!(AutoTurn::WebAutoRun, AutoTurn::Lantern { notes: false });
    }

    pub(crate) fn thread_config() -> SessionConfig {
        SessionConfig {
            provider: ProviderId::Claude,
            binary: "/usr/bin/true".into(),
            folder: "/p".into(),
            mode: Mode::Auto,
            auto_approve: true,
            resume: Some("saved".into()),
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

    /// A coordinator and a thread can both change provider; a read-only thread not to the one that can't keep it read-only.
    #[test]
    fn a_thread_moves_to_any_provider_but_a_read_only_one_not_to_antigravity() {
        let worker = |read_only| Role::Worker { name: "w".into(), read_only };
        for to in [ProviderId::Claude, ProviderId::Codex, ProviderId::Gemini, ProviderId::Gateway] {
            for role in [Role::Main, Role::Normal, worker(false), worker(true)] {
                assert_eq!(move_refused(&role, to), None, "{role:?} {to:?}");
            }
        }
        for role in [Role::Main, Role::Normal, worker(false)] {
            assert_eq!(move_refused(&role, ProviderId::Antigravity), None);
        }
        assert!(move_refused(&worker(true), ProviderId::Antigravity).unwrap().contains("read-only"));
    }

    /// A moved thread keeps its name, role, folder and notes, runs on the new provider's model and effort, and has nothing of the
    /// old one's; its account is its coordinator's when both are on Claude.
    #[test]
    fn a_moved_thread_is_the_same_thread_on_the_new_provider() {
        let role = Role::Worker { name: "Login form".into(), read_only: true };
        let on_claude = SessionConfig { config_dir: Some("/accounts/work".into()), resume: Some("aaaa".into()), model: Some("opus".into()), effort: Some("high".into()), advisor: Some("opus".into()), subagent_model: Some("haiku".into()), helper: HelperConfig { role: role.clone(), project_notes: Some("Use pnpm.".into()), ..thread_config().helper }, ..thread_config() };
        let mut cfg = on_claude.clone();
        move_to(&mut cfg, ProviderId::Codex, "/bin/codex".into(), None, Some("gpt-5".into()), Some("low".into()), Some(Mode::Ask)).unwrap();
        assert_eq!((cfg.provider, cfg.model.as_deref(), cfg.effort.as_deref(), cfg.binary.to_str()), (ProviderId::Codex, Some("gpt-5"), Some("low"), Some("/bin/codex")));
        assert_eq!((&cfg.config_dir, &cfg.resume, &cfg.advisor, &cfg.subagent_model), (&None, &None, &None, &None));
        assert_eq!((&cfg.folder, &cfg.helper.role, cfg.helper.project_notes.as_deref()), (&on_claude.folder, &role, Some("Use pnpm.")));
        // Off Claude it has no account; back on it, its coordinator's.
        let lead = Some((ProviderId::Claude, Some(std::path::PathBuf::from("/accounts/lead"))));
        assert_eq!(thread_account(cfg.provider, lead.clone()), None);
        move_to(&mut cfg, ProviderId::Claude, "/bin/claude".into(), None, None, None, Some(Mode::Ask)).unwrap();
        assert_eq!((cfg.model.as_deref(), cfg.effort.as_deref()), (None, None));
        assert_eq!(thread_account(cfg.provider, lead), Some(Some("/accounts/lead".into())));
    }

    /// Never freer than its coordinator, nor on Auto where the new provider has none; a chat with no coordinator only the latter.
    #[test]
    fn a_moved_thread_stays_under_its_coordinators_permissions() {
        let auto = || SessionConfig { mode: Mode::Auto, ..thread_config() };
        let endpoint = |auto_mode| Some((GatewayLaunch { id: "pc".into(), url: "http://192.168.1.20:8080".into(), key: None, auto_mode, bypass_permissions: false, context_tokens: None, lean: false }, "qwen4".to_string()));
        let moved = |to, there, ceiling| {
            let mut cfg = auto();
            move_to(&mut cfg, to, "/bin/x".into(), there, None, Some("high".into()), ceiling).unwrap();
            cfg
        };
        assert_eq!(moved(ProviderId::Claude, None, Some(Mode::Ask)).mode, Mode::Ask);
        assert_eq!(moved(ProviderId::Claude, None, Some(Mode::Auto)).mode, Mode::Auto);
        assert_eq!(moved(ProviderId::Gateway, endpoint(false), Some(Mode::Auto)).mode, Mode::Ask);
        assert_eq!(moved(ProviderId::Gateway, endpoint(true), Some(Mode::Ask)).mode, Mode::Ask);
        let there = moved(ProviderId::Gateway, endpoint(true), None);
        assert_eq!((there.mode, there.model.as_deref(), there.endpoint.unwrap().id.as_str()), (Mode::Auto, Some("qwen4"), "pc"));
        assert_eq!(moved(ProviderId::Gateway, endpoint(false), None).mode, Mode::Ask);
        // Step by step stays Step by step, without its auto-approve where there is no Auto.
        let mut steps = SessionConfig { mode: Mode::Steps, auto_approve: true, ..thread_config() };
        move_to(&mut steps, ProviderId::Gateway, "/bin/x".into(), endpoint(false), None, None, None).unwrap();
        assert_eq!((steps.mode, steps.auto_approve), (Mode::Steps, false));
    }

    /// The handoff names the coordinator's threads (ids, names, branches, status), and says nothing of threads when it has none.
    #[test]
    fn a_coordinators_handoff_names_its_threads_and_a_chats_does_not() {
        assert_eq!(handoff_lead(""), "Conversation continued from another provider.");
        let lead = handoff_lead("w3 \"Login form\" — working · branch lantern/login-form");
        assert!(lead.starts_with("Conversation continued from another provider. You are still this project's coordinator."), "{lead}");
        assert!(lead.contains("w3 \"Login form\" — working · branch lantern/login-form") && lead.contains("their own providers"), "{lead}");
    }

    /// What another provider's chat is handed over as must leave a small window room to work in.
    #[test]
    fn a_handoff_to_a_small_window_is_kept_small() {
        let on = |context_tokens| SessionConfig { provider: ProviderId::Gateway, endpoint: Some(endpoints::GatewayLaunch { id: "pc".into(), url: "http://192.168.1.20:8080".into(), key: None, auto_mode: false, bypass_permissions: false, context_tokens, lean: true }), ..thread_config() };
        assert_eq!(handoff_room(&thread_config()), 80_000);
        assert_eq!(handoff_room(&on(None)), 80_000);
        assert_eq!(handoff_room(&on(Some(98_304))), 49_152);
    }

    /// A coordinator on an endpoint that starts a thread on Claude: the thread is Claude's, not the endpoint's under Claude's name.
    #[test]
    fn a_thread_on_another_provider_than_its_coordinators_keeps_nothing_of_its_endpoint_or_account() {
        let mut cfg = SessionConfig { provider: ProviderId::Gateway, model: Some("deepseek-chat".into()), config_dir: Some("/accounts/work".into()), endpoint: Some(endpoints::GatewayLaunch { id: "deepseek".into(), url: "https://api.deepseek.com/anthropic".into(), key: None, auto_mode: true, bypass_permissions: false, context_tokens: None, lean: false }), ..thread_config() };
        on_other_provider(&mut cfg, ProviderId::Claude, "/bin/claude".into());
        assert_eq!((cfg.provider, cfg.binary.to_str(), cfg.model, cfg.config_dir), (ProviderId::Claude, Some("/bin/claude"), None, None));
        assert!(cfg.endpoint.is_none());
    }

    /// A thread on an endpoint, from a chat on another one or on any provider: the target's address, key, model, context size and
    /// lean start, and nothing the coordinator runs on.
    #[test]
    fn a_thread_on_an_endpoint_runs_as_a_chat_there_with_nothing_of_its_coordinators() {
        let launch = |id: &str, url: &str, key: &str, context_tokens, lean| endpoints::GatewayLaunch { id: id.into(), url: url.into(), key: Some(endpoints::Secret::new(key.into())), auto_mode: false, bypass_permissions: false, context_tokens, lean };
        let deepseek = || Some(launch("deepseek", "https://api.deepseek.test/anthropic", "lead-key", Some(64_000), false));
        for (provider, endpoint) in [(ProviderId::Claude, None), (ProviderId::Codex, None), (ProviderId::Gemini, None), (ProviderId::Antigravity, None), (ProviderId::Gateway, deepseek())] {
            let mut cfg = SessionConfig { provider, endpoint, model: Some("leads-model".into()), config_dir: Some("/accounts/work".into()), effort: Some("high".into()), advisor: Some("opus".into()), subagent_model: Some("haiku".into()), plugins_off: true, ..thread_config() };
            assert_eq!(other_endpoint(&cfg, Some("llama-cpp")).as_deref(), Some("llama-cpp"), "{provider:?}");
            on_endpoint(&mut cfg, launch("llama-cpp", "http://192.168.1.20:8080", "target-key", Some(98_304), true), "qwen4".into(), "/bin/claude".into());
            let e = cfg.endpoint.as_ref().unwrap();
            assert_eq!((cfg.provider, cfg.model.as_deref(), cfg.binary.to_str()), (ProviderId::Gateway, Some("qwen4"), Some("/bin/claude")));
            assert_eq!((e.id.as_str(), e.url.as_str(), e.key.as_ref().unwrap().expose(), e.context_tokens, e.lean), ("llama-cpp", "http://192.168.1.20:8080", "target-key", Some(98_304), true));
            assert_eq!((&cfg.config_dir, &cfg.effort, &cfg.advisor, &cfg.subagent_model, cfg.plugins_off), (&None, &None, &None, &None, false));
        }
        // The endpoint a chat runs on itself is not another one: a thread there is cloned from it, switch or no switch.
        let own = SessionConfig { provider: ProviderId::Gateway, endpoint: deepseek(), ..thread_config() };
        assert_eq!((other_endpoint(&own, Some("deepseek")), other_endpoint(&own, None)), (None, None));
    }

    /// A sleeping thread wakes on an endpoint by the same rule it was started by.
    #[test]
    fn a_thread_needs_the_endpoints_switch_to_wake_there_unless_its_coordinator_runs_there_or_the_user_started_it() {
        let worker = Role::Worker { name: "w".into(), read_only: false };
        let lead = SessionConfig { provider: ProviderId::Gateway, endpoint: Some(endpoints::GatewayLaunch { id: "deepseek".into(), url: "https://api.deepseek.test".into(), key: None, auto_mode: false, bypass_permissions: false, context_tokens: None, lean: false }), ..thread_config() };
        assert!(wake_needs_switch(Some(&lead), &worker, "llama-cpp") && wake_needs_switch(Some(&thread_config()), &worker, "llama-cpp") && wake_needs_switch(None, &worker, "llama-cpp"));
        assert!(!wake_needs_switch(Some(&lead), &worker, "deepseek") && !wake_needs_switch(Some(&thread_config()), &Role::Normal, "llama-cpp"));
    }

    /// The checks made as a thread starts or wakes, on the endpoints as they are saved then.
    #[test]
    fn a_thread_starts_and_wakes_only_on_an_endpoint_that_is_there_and_on_or_its_coordinators_own() {
        let saved = |id: &str, threads| endpoints::Endpoint { id: id.into(), name: format!("{id} name"), url: format!("https://{id}.test"), key_env: None, models: vec!["m".into()], auto_mode: false, bypass_permissions: false, context_tokens: None, lean: false, threads };
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("endpoints.json");
        let store = |all: &[endpoints::Endpoint]| {
            std::fs::write(&path, serde_json::to_vec(all).unwrap()).unwrap();
            endpoints::EndpointStore::load(Some(path.clone()))
        };
        let on = |id: &str| SessionConfig { provider: ProviderId::Gateway, endpoint: Some(endpoints::GatewayLaunch { id: id.into(), url: format!("https://{id}.test"), key: Some(endpoints::Secret::new(format!("{id}-key"))), auto_mode: false, bypass_permissions: false, context_tokens: None, lean: false }), ..thread_config() };
        let worker = Role::Worker { name: "w".into(), read_only: false };
        let gateway = ProviderId::Gateway;

        let now = store(&[saved("pc", true), saved("deepseek", false)]);
        assert_eq!(spawn_target(&now, &thread_config(), gateway, Some("pc")), Ok(Some("pc".into())));
        assert_eq!(spawn_target(&now, &on("deepseek"), gateway, Some("deepseek")), Ok(Some("deepseek".into())));
        assert_eq!(spawn_target(&now, &thread_config(), ProviderId::Codex, None), Ok(None));
        for lead in [thread_config(), on("pc")] {
            assert!(spawn_target(&now, &lead, gateway, Some("deepseek")).unwrap_err().contains("hasn't let other chats"));
            assert!(wake_target(&now, Some(&lead), &worker, "deepseek", false).is_err());
            // The user moved the thread there themselves: their choice, which needs no switch.
            assert!(wake_target(&now, Some(&lead), &worker, "deepseek", true).is_ok());
        }
        assert!(wake_target(&now, None, &worker, "deepseek", false).is_err() && wake_target(&now, None, &worker, "pc", false).is_ok());
        assert!(wake_target(&now, Some(&on("deepseek")), &worker, "deepseek", false).is_ok());
        // A chat the user moved under a coordinator is not its thread.
        assert!(wake_target(&now, Some(&thread_config()), &Role::Normal, "deepseek", false).is_ok());

        // Removed: not from what the coordinator still has of it either.
        let gone = store(&[]);
        for asked in [Some("deepseek"), None] {
            assert_eq!(spawn_target(&gone, &on("deepseek"), gateway, asked), Err(endpoints::GONE.into()));
        }
        assert!(wake_target(&gone, Some(&on("deepseek")), &worker, "deepseek", false).is_err());
        assert!(wake_target(&gone, Some(&thread_config()), &worker, "deepseek", true).is_err());

        // Each thread's address and key are hidden, by its endpoint's name, or its id once that is removed.
        let said = || "https://pc.test with pc-key, deepseek.test with deepseek-key".to_string();
        assert_eq!(endpoints::hide(said(), &threads_words(&now, [(on("pc").endpoint, vec![]), (None, vec![]), (on("deepseek").endpoint, vec![])])), "pc name with (its key), deepseek name with (its key)");
        assert_eq!(endpoints::hide(said(), &threads_words(&gone, [(on("pc").endpoint, vec![]), (on("deepseek").endpoint, vec![])])), "pc with (its key), deepseek with (its key)");
    }

    /// The user changed the endpoint while a chat was on it: that chat's new threads go to the new address with the new key.
    #[tokio::test]
    async fn a_thread_on_its_coordinators_own_endpoint_starts_on_it_as_it_is_saved_now() {
        let dir = tempfile::tempdir().unwrap();
        let store = endpoints::EndpointStore::load(Some(dir.path().join("endpoints.json")));
        let keys = provider_keys::ProviderKeys::new(Arc::new(provider_keys::Memory::default()), None);
        let saved = |url: &str, auto_mode| endpoints::Endpoint { id: String::new(), name: "pc".into(), url: url.into(), key_env: None, models: vec!["new-model".into()], auto_mode, bypass_permissions: false, context_tokens: Some(98_304), lean: true, threads: false };
        let id = store.replace(vec![saved("https://new.test", false)]).unwrap()[0].id.clone();
        keys.set_endpoint_key(&id, "new-placeholder-key").unwrap();
        let old = endpoints::GatewayLaunch { id: id.clone(), url: "https://old.test".into(), key: Some(endpoints::Secret::new("old-placeholder-key".into())), auto_mode: true, bypass_permissions: false, context_tokens: None, lean: false };
        let lead = SessionConfig { provider: ProviderId::Gateway, endpoint: Some(old), model: Some("leads/model:30b".into()), mode: Mode::Auto, ..thread_config() };

        let mut cfg = lead.clone();
        endpoint_thread(&store, &keys, dir.path(), &mut cfg, &id, None, dir.path()).await.unwrap();
        let e = cfg.endpoint.as_ref().unwrap();
        assert_eq!((e.url.as_str(), e.key.as_ref().map(|k| k.expose()), e.auto_mode, e.context_tokens, e.lean), ("https://new.test", Some("new-placeholder-key"), false, Some(98_304), true));
        // The coordinator's own model and Claude Code, and Auto only while the endpoint still allows it.
        assert_eq!((cfg.model.as_deref(), &cfg.binary), (Some("leads/model:30b"), &lead.binary));
        assert!(cap_mode(&mut cfg, Some(Mode::Auto)) && cfg.mode == Mode::Ask);

        // Its key was removed: none is sent, not the one the coordinator still has.
        keys.clear_endpoint_key(&id).unwrap();
        let mut cfg = lead.clone();
        endpoint_thread(&store, &keys, dir.path(), &mut cfg, &id, Some("asked".into()), dir.path()).await.unwrap();
        assert_eq!((cfg.endpoint.unwrap().key, cfg.model.as_deref()), (None, Some("asked")));
        // A chat that runs elsewhere doesn't bring its model along.
        let mut cfg = SessionConfig { model: Some("opus".into()), ..thread_config() };
        endpoint_thread(&store, &keys, dir.path(), &mut cfg, &id, None, dir.path()).await.unwrap();
        assert_eq!(cfg.model.as_deref(), Some("new-model"));
        // Gone: an error, and nothing of the old one.
        store.replace(vec![]).unwrap();
        assert!(endpoint_thread(&store, &keys, dir.path(), &mut lead.clone(), &id, None, dir.path()).await.is_err());
    }

    /// A thread that went from endpoint A to Claude to B: its coordinator reads the address and key of neither, after a restart of
    /// Lantern too, nor the ones A had before the user changed them or removed A.
    #[tokio::test]
    async fn a_thread_moved_off_an_endpoint_still_hides_its_address_and_key() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("endpoints.json");
        let vault = Arc::new(provider_keys::Memory::default());
        let open = || (endpoints::EndpointStore::load(Some(path.clone())), provider_keys::ProviderKeys::new(vault.clone(), Some(dir.path().join("auth.json"))), conversations::Store::load(Some(dir.path().join("chats"))));
        let saved = |name: &str, url: String| endpoints::Endpoint { id: String::new(), name: name.into(), url, key_env: None, models: vec!["m".into()], auto_mode: false, bypass_permissions: false, context_tokens: None, lean: false, threads: false };
        let (store, keys, chats) = open();
        let all = store.replace(vec![saved("First", "https://a.test".into()), saved("Second", "https://b.test".into())]).unwrap();
        let (a, b) = (all[0].id.clone(), all[1].id.clone());
        keys.set_endpoint_key(&a, "made-up-key-of-a").unwrap();
        keys.set_endpoint_key(&b, "made-up-key-of-b").unwrap();

        chats.attach("w1", conversations::Conversation { id: "aaaa".into(), native_id: "aaaa".into(), model: None, effort: None, folder: "/p".into(), provider: ProviderId::Claude, endpoint: None, picked: false, ran_on: vec![], past_ids: vec![], afresh: false, handoff: None, auto: Default::default(), updated_ms: 0, events: vec![] });
        for to in [Some(&a), None, Some(&b)] {
            let mut cfg = thread_config();
            if let Some(id) = to {
                endpoint_thread(&store, &keys, dir.path(), &mut cfg, id, None, dir.path()).await.unwrap();
                cfg.provider = ProviderId::Gateway;
            }
            let mut chat = chats.get("aaaa").unwrap();
            chat.moved_to(cfg.provider, to.cloned());
            chats.attach("w1", chat);
            chats.configure("w1", &cfg);
        }
        let said = || "https://a.test with made-up-key-of-a, then b.test with made-up-key-of-b".to_string();
        let read = |store: &endpoints::EndpointStore, chats: &conversations::Store, text: String| endpoints::hide(text, &threads_words(store, [(None, chats.ran_on("w1"))]));
        let hidden = "First with (its key), then Second with (its key)";
        assert_eq!(read(&store, &chats, said()), hidden);

        // A is changed, then removed, with Lantern still open: what it was is still hidden, by what it is called now.
        chats.flush();
        let before = (std::fs::read(&path).unwrap(), std::fs::read(dir.path().join("auth.json")).unwrap());
        keys.set_endpoint_key(&a, "made-up-newer-key").unwrap();
        let mut changed = store.list();
        changed[0].url = "https://moved.test".into();
        store.replace(changed).unwrap();
        assert_eq!(read(&store, &chats, said() + " and https://moved.test"), format!("{hidden} and First"));
        store.replace(store.list().split_off(1)).unwrap();
        keys.clear_endpoint_key(&a).unwrap();
        assert_eq!(read(&store, &chats, said()), hidden.replace("First", &a));

        // Opened again, with A as it was: its id was kept with the conversation, its address and key are looked up.
        std::fs::write(&path, before.0).unwrap();
        std::fs::write(dir.path().join("auth.json"), before.1).unwrap();
        provider_keys::Vault::set(&*vault, &format!("endpoint:{a}"), "made-up-key-of-a").unwrap();
        let (store, keys, chats) = open();
        let chat = chats.get("aaaa").unwrap();
        look_up_seen(&store, &keys, &chat.ran_on, false).await;
        chats.attach("w1", chat);
        assert_eq!(read(&store, &chats, said()), hidden);
        // Asleep since then, with no chat open: the same, for the one it is still on (B) as well, by either id of its session.
        let mut chat = chats.get("aaaa").unwrap();
        chat.native_id = "native-1".into();
        chats.attach("w1", chat);
        chats.flush();
        for session in ["aaaa", "native-1"] {
            let (store, keys, chats) = open();
            look_up_seen(&store, &keys, &chats.ran_on_in("w1", Some(session)), false).await;
            let words = threads_words(&store, [(None, chats.ran_on_in("w1", Some(session)))]);
            assert_eq!(endpoints::hide(said(), &words), hidden, "{session}");
        }
    }

    /// Counts the reads, and refuses them while `locked`.
    #[derive(Default)]
    struct LockedVault {
        keys: provider_keys::Memory,
        locked: std::sync::atomic::AtomicBool,
        reads: std::sync::atomic::AtomicUsize,
    }
    impl provider_keys::Vault for LockedVault {
        fn get(&self, account: &str) -> Result<Option<endpoints::Secret>, String> {
            self.reads.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            if self.locked.load(std::sync::atomic::Ordering::SeqCst) {
                return Err("locked".into());
            }
            self.keys.get(account)
        }
        fn set(&self, account: &str, key: &str) -> Result<(), String> {
            self.keys.set(account, key)
        }
        fn delete(&self, account: &str) -> Result<(), String> {
            self.keys.delete(account)
        }
    }

    /// What leaves Lantern in a chat's words is hidden with the words of the endpoint it is on and every one it has run on; while a
    /// key can't be read, why is said and nothing of it goes. The same look-up and words as a provider change takes out.
    #[tokio::test]
    async fn the_words_a_chat_may_carry_out_hide_its_endpoints_or_say_why_not() {
        use std::sync::atomic::Ordering::SeqCst;
        let dir = tempfile::tempdir().unwrap();
        let store = endpoints::EndpointStore::load(Some(dir.path().join("endpoints.json")));
        let vault = Arc::new(LockedVault::default());
        let auth = Some(dir.path().join("auth.json"));
        let saved = |name: &str| endpoints::Endpoint { id: String::new(), name: name.into(), url: format!("https://{}.test", name.to_lowercase()), key_env: None, models: vec!["m".into()], auto_mode: false, bypass_permissions: false, context_tokens: None, lean: false, threads: false };
        let ids: Vec<String> = store.replace(vec![saved("First"), saved("Open")]).unwrap().into_iter().map(|e| e.id).collect();
        provider_keys::ProviderKeys::new(vault.clone(), auth.clone()).set_endpoint_key(&ids[0], "made-up-key-of-first").unwrap();
        vault.locked.store(true, SeqCst);
        let keys = Arc::new(provider_keys::ProviderKeys::new(vault.clone(), auth));
        let said = || "https://first.test with made-up-key-of-first, and https://open.test".to_string();

        let why = chat_words(&store, &keys, None, &ids).await.err().expect("withheld while the Keychain refuses");
        assert!(why.starts_with("(withheld") && why.contains("\"First\"") && !why.contains("first.test") && !why.contains("made-up"), "{why}");
        // A chat that ran on no endpoint has nothing to hide and nothing to wait for.
        assert!(chat_words(&store, &keys, None, &[]).await.unwrap().is_empty());
        assert_eq!(vault.reads.load(SeqCst), 1, "its key was asked for once");

        vault.locked.store(false, SeqCst);
        // (Asked on its own, it would not try the Keychain again for a minute: whoever asks to try again does.)
        assert!(chat_words(&store, &keys, None, &ids).await.is_err());
        look_up_seen(&store, &keys, &ids, true).await;
        let words = chat_words(&store, &keys, None, &ids).await.unwrap();
        assert_eq!(endpoints::hide(said(), &words), "First with (its key), and Open");
        // A chat Lantern doesn't know is hidden with every endpoint it knows of: one removed since it was looked up counts, by the
        // name it had, as long as Lantern is open.
        store.replace(store.list().into_iter().filter(|e| e.id == ids[1]).collect()).unwrap();
        let known = store.noted_ids();
        assert!(known.contains(&ids[0]) && known.contains(&ids[1]), "{known:?}");
        let words = chat_words(&store, &keys, None, &known).await.unwrap();
        assert_eq!(endpoints::hide(said(), &words), "https://first.test with (its key), and Open".replace("https://first.test", &ids[0]));
        // The endpoint it is on now is hidden too, even before any chat of it was noted.
        let on = endpoints::GatewayLaunch { id: ids[1].clone(), url: "https://elsewhere.test".into(), key: Some(endpoints::Secret::new("made-up-key-of-open".into())), auto_mode: false, bypass_permissions: false, context_tokens: None, lean: false };
        let words = chat_words(&store, &keys, Some(on), &ids[..1]).await.unwrap();
        assert_eq!(endpoints::hide("https://elsewhere.test made-up-key-of-open".into(), &words), "Open (its key)");
    }

    /// The words of chats Lantern has saved but doesn't have open: found by the session's id or by the id it was started with, and
    /// only the endpoints that chat itself ran on count. A chat that ran on none is never held back by another endpoint's key that
    /// can't be read; one that ran on an endpoint removed before this launch (never looked up) is withheld, as it is everywhere.
    #[tokio::test]
    async fn the_words_of_a_saved_chat_are_those_of_its_own_endpoints_found_by_either_of_its_ids() {
        use std::sync::atomic::Ordering::SeqCst;
        let dir = tempfile::tempdir().unwrap();
        let store = endpoints::EndpointStore::load(Some(dir.path().join("endpoints.json")));
        let vault = Arc::new(LockedVault::default());
        let saved = |name: &str| endpoints::Endpoint { id: String::new(), name: name.into(), url: format!("https://{}.test", name.to_lowercase()), key_env: None, models: vec!["m".into()], auto_mode: false, bypass_permissions: false, context_tokens: None, lean: false, threads: false };
        let ids: Vec<String> = store.replace(vec![saved("First")]).unwrap().into_iter().map(|e| e.id).collect();
        provider_keys::ProviderKeys::new(vault.clone(), None).set_endpoint_key(&ids[0], "made-up-key-of-first").unwrap();
        vault.locked.store(true, SeqCst);
        let keys = Arc::new(provider_keys::ProviderKeys::new(vault.clone(), None));
        let chats = conversations::Store::load(Some(dir.path().join("chats")));
        let chat = |id: &str, native: &str, ran_on: Vec<String>| conversations::Conversation { id: id.into(), native_id: native.into(), model: None, effort: None, folder: "/p".into(), provider: ProviderId::Claude, endpoint: None, picked: false, ran_on, past_ids: vec![], afresh: false, handoff: None, auto: Default::default(), updated_ms: 0, events: vec![serde_json::json!({"kind": "user_text", "text": "hi"})] };
        chats.attach("s1", chat("aaaa-1", "aaaa-n1", vec![]));
        chats.attach("s2", chat("bbbb-1", "bbbb-n1", vec![ids[0].clone(), "removed-before-launch".into()]));
        chats.flush();
        let chats = conversations::Store::load(Some(dir.path().join("chats")));
        // The key of First can't be read, which has nothing to do with a chat that never ran on it, found by its first id or its last.
        for session in ["aaaa-1", "aaaa-n1"] {
            let words = session_words_in(&store, &keys, &chats, session).await;
            assert!(matches!(&words, Some(Ok(w)) if w.is_empty()), "{session}");
            assert!(recap_allowed(words.as_ref(), true));
            assert_eq!(title_prompt("a plain first message", &words.unwrap()).as_deref(), Some("a plain first message"));
        }
        // One that ran on it, and on one removed before Lantern had its key, is withheld; by either id.
        for session in ["bbbb-1", "bbbb-n1"] {
            let words = session_words_in(&store, &keys, &chats, session).await;
            assert!(matches!(&words, Some(Err(why)) if why.contains("withheld")), "{session}");
            assert!(!recap_allowed(words.as_ref(), true));
            assert_eq!(title_prompt("first message", words.as_ref().unwrap()), None);
        }
        // The removed one alone is withheld too, once the key of First is readable: it is the hard case, an endpoint nobody had.
        vault.locked.store(false, SeqCst);
        let words = chat_words(&store, &keys, None, &chat_ids(&chats, None, &["bbbb-n1"]).unwrap()).await;
        assert!(matches!(&words, Err(why) if why.contains("removed-before-launch")), "{:?}", words.as_ref().err());
        // A conversation Lantern has none of is not a chat that ran on every endpoint: it is none it knows.
        assert!(session_words_in(&store, &keys, &chats, "cccc-unknown").await.is_none());
        // ... so for a recap or a title it is every endpoint Lantern knows: no recap while any is saved or noted, and a title hidden
        // with all their words (held back while one can't be read). A chat Lantern found that ran on none is not held back.
        assert!(!recap_allowed(None, true));
        assert!(recap_allowed(None, false));
        // (The endpoint removed before launch isn't among them: nothing of it is known. The one saved is, with its key unread.)
        store.note_keyless(&ids[0], "https://first.test", endpoints::NoKey::Unread);
        let all = session_words_or_all_in(&store, &keys, &chats, "cccc-unknown").await;
        assert!(matches!(&all, Err(why) if why.contains("\"First\"")), "{:?}", all.as_ref().err());
        assert!(title_prompt("first message", &all).is_none());
        let known = session_words_or_all_in(&store, &keys, &chats, "aaaa-n1").await;
        assert!(recap_allowed(Some(&known), true) && title_prompt("first message", &known).is_some(), "a chat that ran on none isn't held back by another endpoint's key");
        store.note_seen(&ids[0], "https://first.test", Some(&endpoints::Secret::new("made-up-key-of-first".into())));
        let all = session_words_or_all_in(&store, &keys, &chats, "cccc-unknown").await.unwrap();
        assert_eq!(endpoints::hide("https://first.test made-up-key-of-first".into(), &all), "First (its key)");
        // A chat in a slot with a restored conversation is found by the session its window knows it by; one with neither is not found.
        assert_eq!(chat_ids(&chats, Some("s2"), &[]).map(|ids| ids.len()), None, "saved conversations aren't open ones: found by session");
        assert_eq!(chat_ids(&chats, Some("w9"), &["bbbb-n1"]).unwrap().len(), 2);
        assert_eq!(chat_ids(&chats, Some("w9"), &["zzzz"]), None);
    }

    /// A key the Keychain refuses is asked for once, not on every call of a background path (a Home refresh, web Claude's calls):
    /// again only after a minute; whoever asks to retry (reading a thread, handing a chat on) asks at once.
    #[tokio::test]
    async fn a_key_the_keychain_refuses_isnt_asked_for_again_by_every_background_call() {
        use std::sync::atomic::Ordering::SeqCst;
        let dir = tempfile::tempdir().unwrap();
        let store = endpoints::EndpointStore::load(Some(dir.path().join("endpoints.json")));
        let vault = Arc::new(LockedVault::default());
        let saved = |name: &str| endpoints::Endpoint { id: String::new(), name: name.into(), url: format!("https://{}.test", name.to_lowercase()), key_env: None, models: vec!["m".into()], auto_mode: false, bypass_permissions: false, context_tokens: None, lean: false, threads: false };
        let ids: Vec<String> = store.replace(vec![saved("First")]).unwrap().into_iter().map(|e| e.id).collect();
        let auth = Some(dir.path().join("auth.json"));
        provider_keys::ProviderKeys::new(vault.clone(), auth.clone()).set_endpoint_key(&ids[0], "made-up-key-of-first").unwrap();
        vault.locked.store(true, SeqCst);
        let keys = Arc::new(provider_keys::ProviderKeys::new(vault.clone(), auth));
        for call in 0..5 {
            assert!(chat_words(&store, &keys, None, &ids).await.is_err(), "call {call}, reads {}", vault.reads.load(SeqCst));
        }
        assert_eq!(vault.reads.load(SeqCst), 1, "a refusal is asked about once, however many calls follow");
        // Handing a chat on is asked for by the user: it tries again.
        assert!(private_of(&store, &keys, None, &ids).await.is_err());
        assert_eq!(vault.reads.load(SeqCst), 2);
        // The Keychain is unlocked: the next explicit ask has it, and so has everyone after.
        vault.locked.store(false, SeqCst);
        assert!(private_of(&store, &keys, None, &ids).await.is_ok());
        assert!(chat_words(&store, &keys, None, &ids).await.is_ok());
    }

    /// Which endpoints a chat's words are hidden with: those its conversation ran on, whether it is open in its slot or saved (found
    /// by either id of the session the window knows it by); a chat nothing is known of with every endpoint known, removed ones too.
    #[test]
    fn a_chats_words_are_those_of_the_endpoints_its_open_or_saved_conversation_ran_on() {
        let dir = tempfile::tempdir().unwrap();
        let store = endpoints::EndpointStore::load(Some(dir.path().join("endpoints.json")));
        let saved = |name: &str| endpoints::Endpoint { id: String::new(), name: name.into(), url: format!("https://{}.test", name.to_lowercase()), key_env: None, models: vec!["m".into()], auto_mode: false, bypass_permissions: false, context_tokens: None, lean: false, threads: false };
        let ids: Vec<String> = store.replace(vec![saved("First"), saved("Second")]).unwrap().into_iter().map(|e| e.id).collect();
        store.note_seen("removed-1", "https://removed.test", None);
        let chats = conversations::Store::load(Some(dir.path().join("chats")));
        let chat = |id: &str, native: &str, ran_on: Vec<String>| conversations::Conversation { id: id.into(), native_id: native.into(), model: None, effort: None, folder: "/p".into(), provider: ProviderId::Claude, endpoint: None, picked: false, ran_on, past_ids: vec![], afresh: false, handoff: None, auto: Default::default(), updated_ms: 0, events: vec![serde_json::json!({"kind": "user_text", "text": "hi"})] };
        chats.attach("open", chat("aaaa-1", "aaaa-n1", vec![ids[0].clone()]));
        chats.flush();
        let chats = conversations::Store::load(Some(dir.path().join("chats")));
        chats.attach("open", chat("aaaa-1", "aaaa-n1", vec![ids[0].clone()]));
        // Open in its slot: that conversation's; a slot that isn't, by the session it was saved under, by its native id too.
        assert_eq!(ids_of_chat(&chats, &store, "open", &[], false, true), vec![ids[0].clone()]);
        assert_eq!(ids_of_chat(&chats, &store, "closed", &["aaaa-n1"], false, true), vec![ids[0].clone()]);
        // Nothing found: one started with nothing said in it, or on an endpoint, has nothing; else all that is known, even removed.
        assert!(ids_of_chat(&chats, &store, "new", &[], false, true).is_empty());
        // ... but one that has said something is not one with nothing said: that is not trusted.
        assert!(ids_of_chat(&chats, &store, "restored", &[], false, false).len() >= 3);
        assert!(ids_of_chat(&chats, &store, "new", &["zzzz"], true, true).is_empty());
        let all = ids_of_chat(&chats, &store, "web-item-of-before-a-restart", &[], false, false);
        assert!(all.contains(&ids[0]) && all.contains(&ids[1]) && all.contains(&"removed-1".to_string()), "{all:?}");
        assert!(ids_of_chat(&chats, &store, "closed", &["zzzz"], false, true).len() >= 3);
    }

    /// A title waits for a chat that is open but not saved yet (what it ran on isn't known), and is not held back for good by an
    /// endpoint removed before Lantern had its key, which no chat of this run could have run on.
    #[tokio::test]
    async fn a_title_waits_for_a_chat_not_saved_yet_and_an_endpoint_nobody_had_holds_back_no_other_chat() {
        let dir = tempfile::tempdir().unwrap();
        let store = endpoints::EndpointStore::load(Some(dir.path().join("endpoints.json")));
        let vault = Arc::new(LockedVault::default());
        let keys = Arc::new(provider_keys::ProviderKeys::new(vault, Some(dir.path().join("auth.json"))));
        let chats = conversations::Store::load(None);
        store.note_gone("removed-before-launch");
        let new = title_words_in(&store, &keys, &chats, "aaaa-new", true).await;
        assert!(matches!(&new, Err(why) if why.contains("isn't saved yet")), "{:?}", new.as_ref().err());
        assert!(title_prompt("a message", &new).is_none());
        // A session of Claude Code's own history, with only that endpoint (which nothing is known of) in the way: titled.
        let old = title_words_in(&store, &keys, &chats, "bbbb-history", false).await;
        assert_eq!(title_prompt("a message", &old).as_deref(), Some("a message"), "{:?}", old.as_ref().err());
        // A chat that ran on it is still held back by it.
        chats.attach("s9", conversations::Conversation { id: "cccc-1".into(), native_id: "cccc-1".into(), model: None, effort: None, folder: "/p".into(), provider: ProviderId::Claude, endpoint: None, picked: false, ran_on: vec!["removed-before-launch".into()], past_ids: vec![], afresh: false, handoff: None, auto: Default::default(), updated_ms: 0, events: vec![] });
        assert!(title_words_in(&store, &keys, &chats, "cccc-1", false).await.is_err());
    }

    /// What is written down as it happens can't wait for the Keychain: an endpoint whose key nobody has looked up (or the Keychain
    /// refused) makes it say so in place of the words; one looked up is hidden.
    #[test]
    fn what_is_written_down_as_it_happens_is_hidden_or_says_the_key_isnt_known() {
        let dir = tempfile::tempdir().unwrap();
        let store = endpoints::EndpointStore::load(Some(dir.path().join("endpoints.json")));
        let saved = |name: &str| endpoints::Endpoint { id: String::new(), name: name.into(), url: format!("https://{}.test", name.to_lowercase()), key_env: None, models: vec!["m".into()], auto_mode: false, bypass_permissions: false, context_tokens: None, lean: false, threads: false };
        let ids: Vec<String> = store.replace(vec![saved("First")]).unwrap().into_iter().map(|e| e.id).collect();
        let said = || told("at https://first.test with made-up-key-of-first".into(), &words_now(&store, None, &ids));
        assert!(said().starts_with("(withheld") && said().contains("\"First\""), "{}", said());
        store.note_keyless(&ids[0], "https://first.test", endpoints::NoKey::Unread);
        assert!(said().starts_with("(withheld"));
        store.note_seen(&ids[0], "https://first.test", Some(&endpoints::Secret::new("made-up-key-of-first".into())));
        assert_eq!(said(), "at First with (its key)");
    }

    const KEY: &str = "sk-made-up-0123456789abcdef";
    const ADDRESS: &str = "https://secret.test:8443";

    fn secret_words() -> Result<Vec<endpoints::Private>, String> {
        let mut words = endpoints::address_words(ADDRESS, "Secret");
        words.extend(endpoints::Private::key(KEY));
        Ok(words)
    }

    /// The phone sends back what the user said and what the assistant said of it (a summary of a chat's reply) with every message:
    /// that goes to the model as it is told it, hidden with every endpoint's words, or not at all while a key can't be read.
    #[test]
    fn the_last_exchanges_a_model_is_told_never_have_an_endpoints_address_or_key() {
        let history = vec![desk::Exchange { you: format!("use {KEY}"), desk: format!("It set up {ADDRESS}.") }];
        let shown = told_history(&history, &secret_words());
        assert_eq!((shown.len(), shown[0].you.as_str(), shown[0].desk.as_str()), (1, "use (its key)", "It set up Secret."));
        assert!(told_history(&history, &Err("(withheld: no key)".into())).is_empty());
    }

    /// A chat's name is its first line cut to 80 characters, and what it said last is cut to 200, each ending in '…': a key at the
    /// cut is left in part, and is hidden as far as it is there. The phone's assistant is told neither; nor is the first line of a
    /// past chat (a conversation's title).
    #[test]
    fn a_key_cut_in_half_by_a_chats_name_or_last_words_is_hidden_too() {
        let words = secret_words();
        let name = remote::hub::title_from(&format!("{}{KEY} and more", "x".repeat(70))).unwrap();
        let last = format!("{}{}…", "y".repeat(190), &KEY[..10]);
        assert!(name.contains(&KEY[..10]) && last.contains(&KEY[..10]), "the cut leaves a part of the key: {name} {last}");
        let c = desk::Candidate { id: "a".into(), title: name, project: "p".into(), workflow: "chat".into(), status: "idle".into(), last };
        let shown = told_candidate(&c, &words);
        assert!(!shown.title.contains("sk-ma") && !shown.last.contains("sk-ma"), "{shown:?}");
        let past = conversations::Conversation { id: "aaaa-bbbb".into(), native_id: "aaaa-bbbb".into(), model: None, effort: None, folder: "/p".into(), provider: ProviderId::Claude, endpoint: None, picked: false, ran_on: vec![], past_ids: vec![], afresh: false, handoff: None, auto: Default::default(), updated_ms: 0, events: vec![serde_json::json!({"kind": "user_text", "text": format!("{}{KEY}", "x".repeat(70))})] };
        let title = told(past.title(), &words);
        assert!(title.ends_with('…') && !title.contains("sk-ma"), "{title}");
    }

    /// A chat's title is made by Claude from its first message: that message goes in hidden with the chat's endpoints' words, and
    /// no title is made (it is tried again later) while a key can't be read. A recap makes Claude read the transcript itself, which
    /// can't be hidden, so one is made only of a chat that ran on no endpoint.
    #[test]
    fn titles_and_recaps_never_put_an_endpoints_address_or_key_in_front_of_claude() {
        let said = format!("use {ADDRESS} with {KEY} please");
        let shown = title_prompt(&said, &secret_words()).unwrap();
        assert!(shown.contains("Secret") && !shown.contains("secret.test") && !shown.contains(KEY), "{shown}");
        assert_eq!(title_prompt("plain words", &Ok(vec![])).as_deref(), Some("plain words"));
        assert_eq!(title_prompt(&said, &Err("(withheld: no key)".into())), None);
        assert!(recap_allowed(Some(&Ok(vec![])), true));
        assert!(!recap_allowed(Some(&secret_words()), false));
        assert!(!recap_allowed(Some(&Err("(withheld: no key)".into())), false));
    }

    /// What a model is told of a chat for the phone's assistant (the chats' names, what each said last, and the excerpts of what was
    /// said) is hidden with the chat's endpoints' words, or says why not; hidden before the excerpt is cut to its length.
    #[test]
    fn a_model_told_of_a_chat_never_gets_its_endpoints_address_or_key() {
        let words = secret_words();
        let user = |t: &str| ui_event::UiEvent::UserText { text: t.into(), at: None, sent_by: None, images: 0, record: None };
        let claude = |t: &str| ui_event::UiEvent::AssistantText { parent: None, block_id: "b".into(), text: t.into(), at: None };
        // The cut at the last 33 characters falls inside the key.
        let events = vec![user(&format!("{}{KEY}{}", "y".repeat(50), "z".repeat(20))), claude(&format!("on {ADDRESS}"))];
        let said = told_said(&events, &words, 120);
        assert!(said.contains("User: ") && said.contains("Claude: on Secret") && !said.contains("secret.test") && !said.contains(KEY), "{said}");
        let cut = told_said(&events, &words, 45);
        assert!(!cut.contains("0123456789") && !cut.contains("abcdef") && cut.starts_with('…'), "{cut}");
        let c = desk::Candidate { id: "s1".into(), title: format!("Fix {ADDRESS}"), project: "app".into(), workflow: "chat".into(), status: "idle".into(), last: format!("used {KEY}") };
        let shown = told_candidate(&c, &words);
        assert_eq!((shown.title.as_str(), shown.last.as_str(), shown.id.as_str(), shown.project.as_str()), ("Fix Secret", "used (its key)", "s1", "app"));
        // While a key can't be read, it is why that is told, and nothing of the chat's words.
        let why: Result<Vec<endpoints::Private>, String> = Err("(withheld: the key of \"Secret\" can't be read right now)".into());
        let blind = told_candidate(&c, &why);
        assert!(blind.title.starts_with("(withheld") && blind.last.starts_with("(withheld") && blind.id == "s1");
        assert!(told_said(&events, &why, 120).starts_with("(withheld"));
        assert_eq!(told("plain".into(), &Ok(vec![])), "plain");
    }

    /// An endpoint's key is saved but the Keychain won't give it: nothing that was said there is handed on (a provider change and
    /// Continue fresh stop, in words) until it can be read. No key, or a variable that isn't set any more, stops nobody.
    #[tokio::test]
    async fn a_chat_is_not_handed_on_while_an_endpoints_key_cant_be_read() {
        use std::sync::atomic::Ordering::SeqCst;
        let dir = tempfile::tempdir().unwrap();
        let store = endpoints::EndpointStore::load(Some(dir.path().join("endpoints.json")));
        let vault = Arc::new(LockedVault::default());
        let auth = Some(dir.path().join("auth.json"));
        let saved = |name: &str, key_env: Option<&str>| endpoints::Endpoint { id: String::new(), name: name.into(), url: format!("https://{}.test", name.to_lowercase()), key_env: key_env.map(Into::into), models: vec!["m".into()], auto_mode: false, bypass_permissions: false, context_tokens: None, lean: false, threads: false };
        let ids: Vec<String> = store.replace(vec![saved("First", None), saved("Open", None), saved("Unset", Some("LANTERN_TEST_NEVER_SET"))]).unwrap().into_iter().map(|e| e.id).collect();
        provider_keys::ProviderKeys::new(vault.clone(), auth.clone()).set_endpoint_key(&ids[0], "made-up-key-of-first").unwrap();
        vault.locked.store(true, SeqCst);
        let keys = provider_keys::ProviderKeys::new(vault.clone(), auth);
        let said = || "https://first.test with made-up-key-of-first".to_string();

        // Not looked up yet: not taken for one the Keychain refused.
        assert!(store.unread(&ids).is_empty() && store.unchecked(&ids).len() == 3);
        // Many sleeping threads listed at once: each endpoint's key is asked for once, not once for each thread.
        tokio::join!(look_up_seen(&store, &keys, &ids[..1], false), look_up_seen(&store, &keys, &ids[..1], false), look_up_seen(&store, &keys, &ids[..1], false));
        look_up_seen(&store, &keys, &ids[..1], false).await;
        assert_eq!(vault.reads.load(SeqCst), 1);
        // Its address is hidden meanwhile, and whoever asks is told its key can't be.
        assert_eq!(endpoints::hide("https://first.test".into(), &threads_words(&store, [(None, ids.clone())])), "First");
        assert_eq!(store.unread(&ids[..1]), ["First"]);

        let why = private_of(&store, &keys, None, &ids).await.err().expect("stops");
        assert!(why.contains("\"First\"") && why.contains("Nothing was changed") && why.contains("try again") && !why.contains("first.test"), "{why}");
        assert!(private_of(&store, &keys, None, &ids[1..]).await.is_ok());
        assert!(store.unread(&ids[1..]).is_empty() && store.unchecked(&ids).is_empty());
        // A variable that isn't set is remembered as that: the login shell isn't asked again at each move or read, only once its
        // endpoint names another variable (or after a while).
        assert!(!store.to_look_up(&ids[2], true) && !store.to_look_up(&ids[1], true) && store.to_look_up(&ids[0], true) && !store.to_look_up(&ids[0], false));
        let mut renamed = store.list();
        renamed[2].key_env = Some("LANTERN_TEST_OTHER_NEVER_SET".into());
        store.replace(renamed).unwrap();
        assert!(store.to_look_up(&ids[2], true));
        let mut back = store.list();
        back[2].key_env = Some("LANTERN_TEST_NEVER_SET".into());
        store.replace(back).unwrap();

        // Read once it can be.
        vault.locked.store(false, SeqCst);
        let words = private_of(&store, &keys, None, &ids).await.unwrap();
        assert_eq!(endpoints::hide(said(), &words), "First with (its key)");
        assert!(store.unread(&ids).is_empty());

        // One the user removed while its key couldn't be read stays withheld, by the name it had: removing it reveals nothing. Added
        // back under that name, with its key, it is the same endpoint again, and read.
        let store = endpoints::EndpointStore::load(Some(dir.path().join("endpoints.json")));
        vault.locked.store(true, SeqCst);
        let keys = provider_keys::ProviderKeys::new(vault.clone(), Some(dir.path().join("auth.json")));
        assert!(private_of(&store, &keys, None, &ids).await.is_err());
        store.replace(vec![]).unwrap();
        let why = private_of(&store, &keys, None, &ids).await.err().expect("still withheld");
        assert!(why.contains("\"First\"") && why.contains("same address and the same key") && why.contains("can't be handed on safely"), "{why}");
        assert_eq!(withheld_of(&store, &ids).map(|w| (w.of, w.refused)), Some(("\"First\"".to_string(), true)));
        vault.locked.store(false, SeqCst);
        assert!(private_of(&store, &keys, None, &ids).await.is_err());
        let back = store.replace(vec![saved("First", None)]).unwrap();
        assert_eq!(back[0].id, ids[0]);
        assert!(private_of(&store, &keys, None, &ids).await.is_ok());
    }

    /// A thread that ran on an endpoint removed before this Lantern ever had its key (removed before a restart, say): its key can't
    /// be known, so its words are withheld, named by its id. A login shell that didn't answer is no "not set": the key is looked
    /// for again, and the words wait meanwhile.
    #[tokio::test]
    async fn an_endpoint_removed_before_its_key_was_had_or_a_shell_that_didnt_answer_keeps_the_words_withheld() {
        let dir = tempfile::tempdir().unwrap();
        let store = endpoints::EndpointStore::load(Some(dir.path().join("endpoints.json")));
        let keys = provider_keys::ProviderKeys::new(Arc::new(provider_keys::Memory::default()), None);
        let gone = vec!["old-pc".to_string()];
        look_up_seen(&store, &keys, &gone, false).await;
        assert_eq!(withheld_of(&store, &gone).map(|w| (w.of, w.refused)), Some(("\"old-pc\"".to_string(), true)));
        assert!(private_of(&store, &keys, None, &gone).await.is_err());

        assert!(matches!(key_from_shell(Err(cli_locator::NoAnswer)), Err(endpoints::NoKey::NoAnswer)));
        assert!(matches!(key_from_shell(Ok(None)), Err(endpoints::NoKey::Unset)));
        assert_eq!(key_from_shell(Ok(Some("made-up-key".into()))).ok().flatten().map(|k| k.expose().to_string()).as_deref(), Some("made-up-key"));
        let saved = endpoints::Endpoint { id: String::new(), name: "Shell".into(), url: "https://shell.test".into(), key_env: Some("LANTERN_TEST_KEY_9".into()), models: vec!["m".into()], auto_mode: false, bypass_permissions: false, context_tokens: None, lean: false, threads: false };
        let id = store.replace(vec![saved]).unwrap()[0].id.clone();
        let ids = vec![id.clone()];
        store.note_keyless(&id, "https://shell.test", endpoints::NoKey::NoAnswer);
        assert_eq!(withheld_of(&store, &ids).map(|w| (w.of, w.refused)), Some(("\"Shell\"".to_string(), true)));
        assert!(store.to_look_up(&id, true) && !store.to_look_up(&id, false));
        assert_eq!(endpoints::hide("https://shell.test".into(), &threads_words(&store, [(None, ids.clone())])), "Shell");
        // It answers this time: read.
        store.note_seen(&id, "https://shell.test", Some(&endpoints::Secret::new("made-up-key-9".into())));
        assert!(withheld_of(&store, &ids).is_none());
        // One looked up with no key at all and then removed is no failure: there was nothing to hide.
        store.note_seen(&id, "https://open.test", None);
        store.replace(vec![]).unwrap();
        look_up_seen(&store, &keys, &ids, true).await;
        assert!(withheld_of(&store, &ids).is_none() && private_of(&store, &keys, None, &ids).await.is_ok());
    }

    /// What decides whether a thread on an endpoint is lowered, whoever asks (its coordinator's Permissions or provider changed, or it
    /// just started, opened or was moved there): the endpoint's Auto as it is saved, and what its coordinator allows.
    #[test]
    fn a_thread_on_an_endpoint_stays_on_auto_while_that_endpoint_and_its_coordinator_both_allow_it() {
        let dir = tempfile::tempdir().unwrap();
        let store = endpoints::EndpointStore::load(Some(dir.path().join("endpoints.json")));
        let saved = |name: &str, id: &str, auto_mode| endpoints::Endpoint { id: id.into(), name: name.into(), url: format!("https://{name}.test"), key_env: None, models: vec!["m".into()], auto_mode, bypass_permissions: false, context_tokens: None, lean: false, threads: true };
        store.replace(vec![saved("pc", "", true), saved("other", "", true)]).unwrap();
        // `auto_mode` here is what the chat was started with: only what is saved counts.
        let on = |id: &str, auto_mode, mode| SessionConfig { provider: ProviderId::Gateway, endpoint: Some(endpoints::GatewayLaunch { id: id.into(), url: format!("https://{id}.test"), key: None, auto_mode, bypass_permissions: false, context_tokens: None, lean: false }), mode, ..thread_config() };
        let thread = |read_only, mode| {
            let mut cfg = on("pc", true, mode);
            cfg.helper.role = Role::Worker { name: "w".into(), read_only };
            cfg
        };
        let ask = Some((Mode::Ask, false));

        assert_eq!(lowered_to(&store, &thread(false, Mode::Auto), Mode::Auto), None, "both allow it");
        // A coordinator on an endpoint allows it as one on Claude does, and only while its own endpoint does.
        let ceiling = |cfg: SessionConfig| ceiling_in(&store, &std::sync::Mutex::new(Some(cfg)));
        assert_eq!(ceiling(on("other", false, Mode::Auto)), Mode::Auto);
        assert_eq!(ceiling(on("other", true, Mode::Ask)), Mode::Ask);
        assert_eq!(ceiling(on("gone", true, Mode::Auto)), Mode::Ask);
        // Its coordinator is on Ask, or was lowered to it.
        assert_eq!(lowered_to(&store, &thread(false, Mode::Auto), Mode::Ask), ask);
        assert_eq!(lowered_to(&store, &SessionConfig { auto_approve: true, ..thread(false, Mode::Steps) }, Mode::Ask), ask);
        // Nothing raises one.
        for ceiling in [Mode::Auto, Mode::Ask] {
            assert_eq!(lowered_to(&store, &thread(false, Mode::Ask), ceiling), None);
        }
        // A read-only one is on Ask there whatever is allowed, where it starts and everywhere after.
        assert_eq!(lowered_to(&store, &thread(true, Mode::Auto), Mode::Auto), ask);
        let mut reader = thread(true, Mode::Auto);
        assert!(cap_mode(&mut reader, Some(Mode::Auto)) && reader.mode == Mode::Ask && !chat_info(&reader).capabilities.supports_auto_mode);

        // Switched off since it started, or removed.
        let mut now = store.list();
        now[0].auto_mode = false;
        store.replace(now).unwrap();
        assert_eq!(lowered_to(&store, &thread(false, Mode::Auto), Mode::Auto), ask);
        store.replace(vec![]).unwrap();
        assert_eq!(lowered_to(&store, &thread(false, Mode::Auto), Mode::Auto), ask);
        // Other providers go by what they can do, read-only or not.
        for (provider, want) in [(ProviderId::Claude, None), (ProviderId::Codex, None), (ProviderId::Antigravity, None), (ProviderId::Gemini, ask)] {
            for read_only in [false, true] {
                let mut cfg = SessionConfig { provider, mode: Mode::Auto, ..thread_config() };
                cfg.helper.role = Role::Worker { name: "w".into(), read_only };
                assert_eq!(lowered_to(&store, &cfg, Mode::Auto), want, "{provider:?}");
                assert_eq!(lowered_to(&store, &cfg, Mode::Ask), ask, "{provider:?}");
            }
        }
    }

    /// A coordinator moving to an endpoint that allows Auto: its threads keep it while it moves and after.
    #[test]
    fn a_coordinator_moving_to_an_endpoint_shows_what_that_endpoint_allows() {
        let dir = tempfile::tempdir().unwrap();
        let store = endpoints::EndpointStore::load(Some(dir.path().join("endpoints.json")));
        let id = store.replace(vec![endpoints::Endpoint { id: String::new(), name: "pc".into(), url: "https://pc.test".into(), key_env: None, models: vec!["m".into()], auto_mode: true, bypass_permissions: false, context_tokens: None, lean: false, threads: false }]).unwrap()[0].id.clone();
        let next = SessionConfig { provider: ProviderId::Gateway, endpoint: Some(endpoints::GatewayLaunch { id, url: "https://pc.test".into(), key: None, auto_mode: true, bypass_permissions: false, context_tokens: None, lean: false }), mode: Mode::Auto, ..thread_config() };
        let lead = std::sync::Mutex::new(Some(SessionConfig { mode: Mode::Auto, ..thread_config() }));
        {
            let _ahead = CeilingAhead::show(&lead, &next);
            assert_eq!(ceiling_in(&store, &lead), Mode::Auto);
        }
        assert!(lead.lock().unwrap().as_ref().unwrap().endpoint.is_none(), "put back when the move doesn't happen");
    }

    /// Auto on an endpoint only where its own setting and the coordinator both allow it.
    #[test]
    fn a_thread_on_an_endpoint_is_on_auto_only_where_both_it_and_its_coordinator_allow_it() {
        let start = |auto_mode, ceiling| {
            let mut cfg = SessionConfig { mode: Mode::Auto, ..thread_config() };
            on_endpoint(&mut cfg, endpoints::GatewayLaunch { id: "pc".into(), url: "http://192.168.1.20:8080".into(), key: None, auto_mode, bypass_permissions: false, context_tokens: None, lean: true }, "qwen4".into(), "/bin/claude".into());
            let lowered = cap_mode(&mut cfg, Some(ceiling));
            (cfg.mode, lowered)
        };
        assert_eq!(start(true, Mode::Auto), (Mode::Auto, false));
        assert_eq!([start(false, Mode::Auto), start(true, Mode::Ask), start(false, Mode::Ask)], [(Mode::Ask, true); 3]);
    }

    #[test]
    fn a_thread_follows_with_the_permissions_its_coordinator_allows_now() {
        let work = Some(std::path::PathBuf::from("/accounts/work"));
        let step = |ceiling| follow_step(thread_config(), Some(Some("now".into())), Some(work.clone()), Some(ceiling), true);
        let FollowStep::Start { cfg, lowered } = step(Mode::Auto) else { panic!("it moves") };
        assert_eq!((cfg.config_dir, cfg.resume.as_deref(), cfg.mode, lowered), (work.clone(), Some("now"), Mode::Auto, false));
        // Lowered on the coordinator a moment ago, and not on the thread yet: the new claude never has the old freedom.
        let FollowStep::Start { cfg, lowered } = step(Mode::Ask) else { panic!("it moves") };
        assert_eq!((cfg.mode, cfg.auto_approve, lowered), (Mode::Ask, false, true));
    }

    #[test]
    fn a_thread_with_no_claude_running_is_not_started_to_follow() {
        let work = Some(std::path::PathBuf::from("/accounts/work"));
        // Stopped before the move got to it: only where its next claude starts changes.
        assert!(matches!(follow_step(thread_config(), None, Some(work.clone()), Some(Mode::Auto), true), FollowStep::Keep(a) if a == work));
        assert!(matches!(follow_step(thread_config(), Some(None), Some(work), Some(Mode::Auto), false), FollowStep::Wait));
        // There already, or nowhere to go.
        assert!(matches!(follow_step(thread_config(), Some(None), Some(None), Some(Mode::Auto), true), FollowStep::Nothing));
        assert!(matches!(follow_step(thread_config(), Some(None), None, Some(Mode::Auto), true), FollowStep::Nothing));
    }

    #[tokio::test]
    async fn a_chat_is_at_rest_until_a_message_goes_in_and_again_once_its_turn_is_over() {
        let dir = tempfile::tempdir().unwrap();
        let slot = Slots::default().get_or_create("s1", dir.path(), |_| {}, Arc::new(permission::rules::FolderRules::load(None)), |_| Arc::new(|pid| pid == std::process::id())).unwrap();
        let hub = remote::hub::SessionHub::default();
        hub.opened("s1", "/p");
        assert!(resting(&hub, "s1", &slot));
        // A thread's note went to the coordinator this moment: nothing has come back from its claude yet, and it is not moved.
        slot.checkpoints.turn_started();
        assert!(!resting(&hub, "s1", &slot));
        slot.checkpoints.turn_ended();
        assert!(resting(&hub, "s1", &slot));
    }

    #[test]
    fn a_thread_is_moved_only_with_nothing_going() {
        use remote::hub::ChatStatus as S;
        assert!(at_rest(false, Some(S::Idle), false));
        assert!(at_rest(false, None, false));
        assert!(!at_rest(true, Some(S::Idle), false), "a message went in a moment ago");
        assert!(!at_rest(false, Some(S::Working), false));
        assert!(!at_rest(false, Some(S::NeedsYou), false));
        assert!(!at_rest(false, Some(S::Idle), true), "background tasks would die with its claude");
    }

    /// The window tells a lost race from a failure by these exact words, so its copy must say the same.
    #[test]
    fn the_window_knows_the_not_pending_words() {
        let store = include_str!("../../src/store.ts");
        assert!(store.contains(&format!("export const NOT_PENDING = \"{NOT_PENDING}\";")));
    }

    /// A swap script's marker brings the chats back once, and one left from long ago (or none) doesn't.
    #[test]
    fn the_restore_marker_asks_once_and_only_while_it_is_recent() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(RESTORE_MARKER);
        let now = std::time::SystemTime::now();
        assert!(!take_marker(&path, now));
        std::fs::write(&path, "").unwrap();
        assert!(take_marker(&path, now));
        assert!(!path.exists());
        assert!(!take_marker(&path, now));
        std::fs::write(&path, "").unwrap();
        assert!(!take_marker(&path, now + RESTORE_MARKER_MAX_AGE + std::time::Duration::from_secs(60)));
        assert!(!path.exists());
    }

    /// A file a message names that the chat never edited: its changes if it has any, else the whole file as unchanged lines.
    #[test]
    fn a_named_file_shows_its_changes_or_else_all_its_lines() {
        let same = named_file_diff("/p/a.swift", Some("one\ntwo\n".into()), Some("one\ntwo\n".into())).unwrap();
        assert_eq!(same, "--- /p/a.swift\n+++ /p/a.swift\n@@ -1,2 +1,2 @@\n one\n two\n");
        let changed = named_file_diff("/p/a.swift", Some("one\n".into()), Some("one\ntwo\n".into())).unwrap();
        assert!(changed.contains("+two") && !changed.contains("-one"));
        assert!(named_file_diff("/p/a.swift", None, Some("new\n".into())).unwrap().contains("+new"));
        assert!(named_file_diff("/p/a.swift", Some("gone\n".into()), None).unwrap().contains("-gone"));
        assert!(named_file_diff("/p/a.swift", None, None).is_err());
    }

    /// A reviewed file the review leaves alone has no hunk: that is how the gateway knows to give the chat's own change.
    #[test]
    fn a_phone_diff_of_a_file_with_no_change_has_no_hunk() {
        let same = |t: &str| FileDiff { path: "/p/a.swift".into(), created: false, deleted: false, original: t.into(), current: t.into() };
        assert!(!phone_diff("/p/a.swift", &same("one\ntwo\n")).lines().any(|l| l.starts_with("@@")));
        let changed = FileDiff { current: "one\nthree\n".into(), ..same("one\ntwo\n") };
        assert!(phone_diff("/p/a.swift", &changed).lines().any(|l| l.starts_with("@@")));
    }

    /// A phone's This branch view of a file: its change since the branch left main, and nothing from outside the repository.
    #[test]
    fn a_branch_file_is_its_change_since_main_and_only_in_the_repository() {
        let dir = tempfile::tempdir().unwrap();
        // Not the real path: /var is a link to /private/var, as /tmp is to /private/tmp.
        let d = dir.path().to_path_buf();
        let sh = |args: &[&str]| assert!(std::process::Command::new("git").arg("-C").arg(&d).args(args).output().unwrap().status.success(), "git {args:?}");
        sh(&["init", "-qb", "main"]);
        sh(&["config", "user.email", "t@t"]);
        sh(&["config", "user.name", "t"]);
        std::fs::write(d.join("a.txt"), "one\n").unwrap();
        sh(&["add", "."]);
        sh(&["commit", "-qm", "init"]);
        sh(&["checkout", "-qb", "feat/x"]);
        std::fs::write(d.join("a.txt"), "one\ntwo\n").unwrap();
        sh(&["commit", "-qam", "two"]);
        let a = d.join("a.txt").to_string_lossy().into_owned();
        let f = branch_file(&d, &a).unwrap();
        assert_eq!((f.original.as_str(), f.current.as_str()), ("one\n", "one\ntwo\n"));
        assert!(branch_file(&d, "/etc/passwd").is_err());
        std::fs::write(d.join("pic.bin"), b"\x89PNG\0\0").unwrap();
        sh(&["add", "."]);
        sh(&["commit", "-qm", "pic"]);
        assert_eq!(branch_file(&d, &d.join("pic.bin").to_string_lossy()).unwrap_err(), "That file isn't text.");
    }

    /// What the window sends comes from what it saved, and a chat saved before there was a choice of provider has none.
    #[test]
    fn settings_saved_without_a_provider_are_claudes() {
        let old: Settings = serde_json::from_str(r#"{"mode":"ask","model":null,"effort":"high"}"#).unwrap();
        assert_eq!(old.provider, ProviderId::Claude);
        let named: Settings = serde_json::from_str(r#"{"provider":"claude","mode":"auto","model":"opus","effort":null}"#).unwrap();
        assert_eq!(named.provider, ProviderId::Claude);
        assert!(serde_json::from_str::<Settings>(r#"{"provider":"nope","mode":"ask","model":null,"effort":null}"#).is_err());
    }

    /// A worker reopened from a saved chat: the mode it was saved in, no freer than its main agent's workers may be.
    #[test]
    fn a_restored_worker_keeps_its_mode_under_an_auto_main_agent_and_is_lowered_under_one_that_asks() {
        let claude = ProviderId::Claude;
        let caps = capabilities_of(claude);
        let reopened = |main: Option<(Mode, bool, ProviderId)>, saved: Mode| args::capped_mode(saved, false, ceiling_of(main.map(|(mode, auto, on)| (mode, auto, capabilities_of(on)))), &caps);
        assert_eq!(reopened(Some((Mode::Auto, false, claude)), Mode::Auto), (Mode::Auto, false));
        assert_eq!(reopened(Some((Mode::Steps, true, claude)), Mode::Auto), (Mode::Auto, false));
        assert_eq!(reopened(Some((Mode::Auto, false, claude)), Mode::Ask), (Mode::Ask, false));
        assert_eq!(reopened(Some((Mode::Ask, false, claude)), Mode::Auto), (Mode::Ask, false));
        assert_eq!(reopened(Some((Mode::Steps, false, claude)), Mode::Auto), (Mode::Ask, false));
    }

    /// Opened before its main agent has a config (it is still opening, or was closed): nothing allows Auto yet.
    #[test]
    fn a_worker_restored_before_its_main_agent_has_a_config_comes_back_on_ask() {
        assert_eq!(ceiling_of(None), Mode::Ask);
        assert_eq!(args::capped_mode(Mode::Auto, false, ceiling_of(None), &capabilities_of(ProviderId::Claude)), (Mode::Ask, false));
    }

    fn config(mode: Mode, auto_approve: bool) -> SessionConfig {
        SessionConfig {
            provider: ProviderId::Claude,
            binary: "/bin/claude".into(),
            folder: "/tmp".into(),
            mode,
            auto_approve,
            resume: None,
            model: None,
            effort: None,
            advisor: None,
            subagent_model: None,
            plugins_off: false,
            helper: HelperConfig { exe: "/Apps/lantern".into(), socket: "/tmp/a.sock".into(), role: Role::Worker { name: "w".into(), read_only: false }, endpoints: vec![], providers: vec![], project_notes: None, publish_artifacts: false, coordinator: false, review_threads: false, answer_approvals: false, lean: false, simulator_mark: None },
            path_env: None,
            endpoint: None,
            config_dir: None,
        }
    }

    #[test]
    fn claude_is_told_when_a_restart_changes_its_permissions_or_workflow_and_not_otherwise() {
        let normal = |mode, auto| SessionConfig { helper: HelperConfig { role: Role::Normal, ..config(mode, auto).helper }, ..config(mode, auto) };
        let was = |mode, auto: bool| Some((mode, args::is_auto(mode, auto), Role::Normal));
        // Step by step to Chat: the switch the chat that found this bug made.
        assert!(settings_changed(was(Mode::Steps, true), &normal(Mode::Auto, false)));
        assert!(settings_changed(was(Mode::Ask, false), &normal(Mode::Auto, false)));
        assert!(settings_changed(was(Mode::Auto, false), &SessionConfig { helper: HelperConfig { role: Role::Main, ..config(Mode::Auto, false).helper }, ..config(Mode::Auto, false) }));
        // The same settings again (a new effort, a restart after Stop), or Step by step on Auto put the same way: no note.
        assert!(!settings_changed(was(Mode::Auto, false), &normal(Mode::Auto, false)));
        assert!(!settings_changed(was(Mode::Steps, true), &normal(Mode::Steps, true)));
        // A chat on an endpoint is Claude Code with the same prompt: it is told as well.
        assert!(settings_changed(was(Mode::Ask, false), &SessionConfig { provider: ProviderId::Gateway, ..normal(Mode::Auto, false) }));
        // A chat that never ran has nothing to correct, and only Claude Code's prompt says these settings.
        assert!(!settings_changed(None, &normal(Mode::Auto, false)));
        assert!(!settings_changed(was(Mode::Ask, false), &SessionConfig { provider: ProviderId::Fake, ..normal(Mode::Auto, false) }));
    }

    /// The window of a Mac draws them, so a chat there is told from its first message, whoever it is from; only a phone that
    /// draws them and can't run their scripts is written still ones.
    #[test]
    fn widgets_are_always_told_where_the_window_draws_them() {
        let mac = live_view::WINDOW_DRAWS;
        let mut told = widgets::at_first();
        assert_eq!((told.due(true), told.other()), (mac.then_some(true), mac));
        told.heard_that(told.on());
        // Typed at the Mac, or on a phone that draws none.
        widgets::read_by(&mut told, false, false);
        assert_eq!((told.due(true), told.on(), told.other()), (None, mac, mac));
        // A phone that draws them and doesn't run them, then one that does.
        widgets::read_by(&mut told, true, false);
        assert_eq!((told.due(true), told.other()), (Some(true), false));
        told.heard_that(true);
        widgets::read_by(&mut told, true, true);
        assert_eq!((told.due(true), told.other()), (Some(true), true));
        told.heard_that(true);
        // Back at the Mac there is nothing new to say; elsewhere they are off.
        widgets::read_by(&mut told, false, false);
        assert_eq!(told.due(true), if mac { None } else { Some(false) });
    }

    /// Widgets are told of with a message, and only while something that reads the chat draws them.
    #[test]
    fn widgets_are_told_only_while_the_reader_draws_them() {
        let mut told = highlights::Told::default();
        // Drawn nowhere: nothing, ever.
        told.switch(false);
        assert_eq!(told.due(true), None);
        told.switch(true);
        assert_eq!(told.due(true), Some(true));
        told.heard_that(true);
        assert_eq!(told.due(true), None);
        // The next message is read where they aren't.
        told.switch(false);
        assert_eq!(told.due(true), Some(false));
        told.heard_that(false);
        assert_eq!(told.due(true), None);
        // A chat that stops being able to have them (moved to Cards) is told they're off.
        told.switch(true);
        told.heard_that(true);
        assert_eq!(told.due(false), Some(false));
        // Compacted: told again.
        told.forgot();
        assert_eq!(told.due(true), Some(true));
    }

    #[test]
    fn which_chats_can_draw_widgets() {
        let cfg = thread_config();
        let with = |change: &dyn Fn(&mut SessionConfig)| {
            let mut cfg = SessionConfig { provider: ProviderId::Claude, mode: Mode::Auto, ..cfg.clone() };
            cfg.helper.lean = false;
            cfg.helper.coordinator = false;
            change(&mut cfg);
            widgets::can(&cfg)
        };
        assert!(with(&|_| {}) && with(&|c| c.mode = Mode::Ask));
        assert!(!with(&|c| c.mode = Mode::Steps), "a deck");
        assert!(!with(&|c| c.helper.lean = true), "a short prompt stays short");
        assert!(with(&|c| c.helper.coordinator = true), "under its update card");
        assert!(!with(&|c| c.provider = ProviderId::Gateway), "an endpoint");
        assert!(!with(&|c| c.provider = ProviderId::Codex), "another CLI");
    }

    /// A chat that was told widgets are on, then slept: a message after it wakes from where they aren't drawn says they're off.
    #[tokio::test]
    async fn what_a_chat_was_told_of_widgets_outlasts_its_sleep() {
        let dir = tempfile::tempdir().unwrap();
        let (told, slots) = (std::sync::Mutex::default(), Slots::default());
        let open = |slots: &Slots| slots.get_or_create("s1", dir.path(), |_| {}, Arc::new(permission::rules::FolderRules::load(None)), |_| Arc::new(|_| true)).unwrap();
        let s = open(&slots);
        give_widgets(&told, "s1", &s, Some("abc"));
        s.widgets.lock().unwrap().switch(true);
        s.widgets.lock().unwrap().heard_that(true);
        keep_widgets(&told, "s1", &s, Some("abc"));
        slots.remove("s1").unwrap().shut_down().await;
        let woken = open(&slots);
        give_widgets(&told, "s1", &woken, Some("abc"));
        // What it was told may have been compacted out before it slept, and only that it was told is kept: it is told once more.
        assert_eq!(woken.widgets.lock().unwrap().due(true), Some(true));
        woken.widgets.lock().unwrap().heard_that(true);
        assert_eq!(woken.widgets.lock().unwrap().due(true), None);
        woken.widgets.lock().unwrap().switch(false);
        assert_eq!(woken.widgets.lock().unwrap().due(true), Some(false));
        // Another conversation there never heard of them.
        give_widgets(&told, "s1", &woken, Some("other"));
        woken.widgets.lock().unwrap().switch(false);
        assert_eq!(woken.widgets.lock().unwrap().due(true), None);
    }

    /// "Continue fresh" and a move to another provider start a claude that never heard a word of this chat, though the chat
    /// goes on: it is told again of what is still wanted.
    #[tokio::test]
    async fn a_claude_with_nothing_to_resume_was_told_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let slots = Slots::default();
        let s = slots.get_or_create("s1", dir.path(), |_| {}, Arc::new(permission::rules::FolderRules::load(None)), |_| Arc::new(|_| true)).unwrap();
        let due = |start: Start, resume: Option<&str>| {
            for told in [&s.highlights, &s.widgets] {
                let mut told = told.lock().unwrap();
                told.switch(true);
                told.heard_that(true);
            }
            forget_told(&s, start, resume);
            (s.highlights.lock().unwrap().due(true), s.widgets.lock().unwrap().due(true))
        };
        // The same conversation goes on in the new claude: nothing to tell it again.
        assert_eq!(due(Start::Again, Some("abc")), (None, None));
        assert_eq!(due(Start::Again, None), (Some(true), Some(true)));
        assert_eq!(due(Start::New, None), (Some(true), Some(true)));
        // A past conversation opened: what it was told of widgets has just been given back (see give_widgets).
        assert_eq!(due(Start::Reopened, Some("abc")), (Some(true), None));
    }

    #[tokio::test]
    async fn only_claude_is_told_of_widgets() {
        let dir = tempfile::tempdir().unwrap();
        let slots = Slots::default();
        let s = slots.get_or_create("s1", dir.path(), |_| {}, Arc::new(permission::rules::FolderRules::load(None)), |_| Arc::new(|_| true)).unwrap();
        let on = |provider, mode| *s.config.lock().unwrap() = Some(SessionConfig { provider, mode, ..thread_config() });
        {
            let mut widgets = s.widgets.lock().unwrap();
            widgets.switch(true);
            widgets.heard_that(true);
            widgets.switch(false);
        }
        for other in [ProviderId::Codex, ProviderId::Antigravity] {
            on(other, Mode::Ask);
            assert_eq!(widgets_due(&s, true), None, "{other:?}");
        }
        on(ProviderId::Claude, Mode::Ask);
        assert_eq!(widgets_due(&s, false), None);
        assert_eq!(widgets_due(&s, true), Some(false));
        // Cards draw their own: a claude that was told of widgets hears they are off.
        s.widgets.lock().unwrap().switch(true);
        on(ProviderId::Claude, Mode::Steps);
        assert_eq!(widgets_due(&s, true), Some(false));
    }

    #[test]
    fn only_a_typed_message_says_who_reads() {
        assert!(says_who_reads(Sender::Person, remote::SENT_BY_DESKTOP));
        assert!(says_who_reads(Sender::Person, "a-phone:a-message"));
        // A button or a step pressed there sends Lantern's words, and web Claude's work is nobody's typing.
        assert!(!says_who_reads(Sender::PersonsClick, remote::SENT_BY_DESKTOP));
        assert!(!says_who_reads(Sender::Person, SENT_BY_WEB_CLAUDE));
        assert!(!says_who_reads(Sender::Lantern, remote::SENT_BY_DESKTOP));
        assert!(!says_who_reads(Sender::WebAutoRun, SENT_BY_WEB_CLAUDE));
    }

    /// A chat asleep, or restored and not opened, has no Slot: what a phone asks of it is there when it gets one, so the first
    /// message after a wake carries the note.
    #[tokio::test]
    async fn a_wish_for_a_chat_with_no_claude_reaches_its_first_message() {
        let dir = tempfile::tempdir().unwrap();
        let (wanted, slots) = (std::sync::Mutex::default(), Slots::default());
        let open = |slots: &Slots| slots.get_or_create("s1", dir.path(), |_| {}, Arc::new(permission::rules::FolderRules::load(None)), |_| Arc::new(|_| true)).unwrap();
        // As open_session and start_agent do it: the wish given, then launch's clearing, then the message.
        let wake = |conversation: Option<&str>| {
            let s = open(&slots);
            give_highlights(&wanted, "s1", &s, conversation);
            s.highlights.lock().unwrap().new_conversation();
            s
        };
        let sent = |s: &Slot| in_front(&[s.highlights.lock().unwrap().note().as_deref()], "hello");
        let noted = |s: &Slot| sent(s).is_some_and(|m| m.starts_with(highlights::NOTE_ON_START) && m.ends_with("\n\nhello"));
        want_highlights(&wanted, &slots, "s1", Some("abc"), true);
        let s = wake(Some("abc"));
        assert!(noted(&s));
        // Told once: asked again (a phone says it again each time it follows the chat), nothing is told twice.
        let note = s.highlights.lock().unwrap().note().unwrap();
        s.highlights.lock().unwrap().heard(&note);
        want_highlights(&wanted, &slots, "s1", Some("abc"), true);
        assert_eq!(sent(&s), None);
        // It went on as another conversation (/clear), then was put to sleep and woken: still wanted.
        keep_highlights(&wanted, "s1", &s, Some("def"));
        wanted.lock().unwrap().listed(&[("s1", Some("def"))]);
        slots.remove("s1").unwrap().shut_down().await;
        let again = wake(Some("def"));
        assert!(noted(&again));
        // Closed for good, and the id given to another chat.
        keep_highlights(&wanted, "s1", &again, Some("def"));
        slots.remove("s1").unwrap().shut_down().await;
        wanted.lock().unwrap().listed(&[]);
        assert_eq!(sent(&wake(Some("def"))), None);
        // A Slot still up from before a window reload, opened as another chat.
        want_highlights(&wanted, &slots, "s1", Some("def"), true);
        assert!(noted(&open(&slots)), "asked of a chat that is up: it has it at once");
        assert_eq!(sent(&wake(Some("other"))), None);
        // Switched off, a chat is not wanted when it next wakes.
        want_highlights(&wanted, &slots, "s1", Some("other"), true);
        want_highlights(&wanted, &slots, "s1", Some("other"), false);
        keep_highlights(&wanted, "s1", &open(&slots), Some("other"));
        slots.remove("s1").unwrap().shut_down().await;
        let last = wake(Some("other"));
        assert_eq!(sent(&last), None);
        last.shut_down().await;
    }

    #[test]
    fn a_slash_command_goes_without_the_settings_note_so_it_still_runs_as_one() {
        assert_eq!(in_front(&[None, None], "build it"), None);
        assert_eq!(in_front(&[Some("[a]"), None, Some("[b]")], "build it").as_deref(), Some("[a]\n\n[b]\n\nbuild it"));
        assert!(!carries_settings_note("/clear"));
        assert!(!carries_settings_note("  /incremental-dev build it"));
        assert!(carries_settings_note("build it"));
        assert!(carries_settings_note("what does /clear do?"));
    }

    /// The git tool is answered for a read-only agent and no one else, from the role Lantern started the chat with: the same
    /// slot started again as anything else (`launch` sets this at every start) has none.
    #[test]
    fn the_git_tool_is_scoped_to_a_chat_started_as_a_read_only_agent_and_to_no_other() {
        let with = |role: Role| SessionConfig { folder: "/work".into(), path_env: Some("/usr/bin".into()), helper: HelperConfig { role, ..config(Mode::Ask, false).helper }, ..config(Mode::Ask, false) };
        let reader = read_git_scope(&with(Role::Worker { name: "r".into(), read_only: true }));
        assert_eq!(reader, Some(read_git::Scope { folder: "/work".into(), path_env: Some("/usr/bin".into()) }));
        for role in [Role::Normal, Role::Main, Role::Worker { name: "b".into(), read_only: false }] {
            assert_eq!(read_git_scope(&with(role.clone())), None, "{role:?}");
        }
    }

    /// Restarting a worker, changing its preset or starting it from the window: whatever mode is asked for, it runs no
    /// freer than its main agent allows, and a chat that is no worker is left as asked.
    #[test]
    fn a_worker_restarted_with_more_freedom_than_its_main_agent_allows_is_capped() {
        let mut cfg = config(Mode::Auto, false);
        assert!(cap_mode(&mut cfg, Some(Mode::Ask)));
        assert_eq!((cfg.mode, cfg.auto_approve), (Mode::Ask, false));
        let mut steps = config(Mode::Steps, true);
        assert!(cap_mode(&mut steps, Some(Mode::Ask)));
        assert_eq!((steps.mode, steps.auto_approve), (Mode::Ask, false));
        let mut allowed = config(Mode::Auto, false);
        assert!(!cap_mode(&mut allowed, Some(Mode::Auto)));
        assert_eq!(allowed.mode, Mode::Auto);
        let mut no_worker = config(Mode::Auto, false);
        assert!(!cap_mode(&mut no_worker, None));
        assert_eq!(no_worker.mode, Mode::Auto);
    }

    /// A provider with no auto mode never runs Auto, whoever asks: an endpoint's model would approve its own commands. A chat
    /// that is no worker is capped too; Claude and Codex retain their respective Auto reviewers.
    #[test]
    fn a_chat_on_a_provider_with_no_auto_mode_is_never_left_on_auto() {
        let provider = ProviderId::Gateway;
        let mut auto = SessionConfig { provider, ..config(Mode::Auto, false) };
        assert!(cap_mode(&mut auto, None), "{provider:?}");
        assert_eq!((auto.mode, auto.auto_approve), (Mode::Ask, false), "{provider:?}");
        let mut steps = SessionConfig { provider, ..config(Mode::Steps, true) };
        assert!(cap_mode(&mut steps, None), "{provider:?}");
        assert_eq!((steps.mode, steps.auto_approve), (Mode::Steps, false), "{provider:?}: Step by step stays, without its auto-approve");
        // What it was on already isn't "lowered", and asking again changes nothing.
        let mut ask = SessionConfig { provider, ..config(Mode::Ask, false) };
        assert!(!cap_mode(&mut ask, None) && ask.mode == Mode::Ask, "{provider:?}");
        let mut claude = SessionConfig { provider: ProviderId::Claude, ..config(Mode::Auto, true) };
        assert!(!cap_mode(&mut claude, None));
        assert_eq!((claude.mode, claude.auto_approve), (Mode::Auto, true));
        let mut codex = SessionConfig { provider: ProviderId::Codex, ..config(Mode::Auto, false) };
        assert!(!cap_mode(&mut codex, None));
        assert_eq!((codex.mode, codex.auto_approve), (Mode::Auto, false));
        let mut codex_steps = SessionConfig { provider: ProviderId::Codex, ..config(Mode::Steps, true) };
        assert!(!cap_mode(&mut codex_steps, None));
        assert_eq!((codex_steps.mode, codex_steps.auto_approve), (Mode::Steps, true));
    }

    /// An endpoint the user allowed Auto on keeps it, and the window is told it can; one they didn't is lowered as before.
    #[test]
    fn a_chat_on_an_endpoint_runs_auto_only_where_the_user_allowed_it() {
        let on = |auto_mode: bool, mode: Mode, auto_approve: bool| SessionConfig {
            provider: ProviderId::Gateway,
            endpoint: Some(endpoints::GatewayLaunch { id: "deepseek".into(), url: "https://api.deepseek.com/anthropic".into(), key: None, auto_mode, bypass_permissions: false, context_tokens: None, lean: false }),
            ..config(mode, auto_approve)
        };
        let mut allowed = on(true, Mode::Auto, false);
        assert!(!cap_mode(&mut allowed, None));
        assert_eq!((allowed.mode, allowed.auto_approve), (Mode::Auto, false));
        let mut steps = on(true, Mode::Steps, true);
        assert!(!cap_mode(&mut steps, None));
        assert_eq!((steps.mode, steps.auto_approve), (Mode::Steps, true));
        assert!(chat_info(&allowed).capabilities.supports_auto_mode);
        let mut not = on(false, Mode::Auto, false);
        assert!(cap_mode(&mut not, None));
        assert_eq!((not.mode, not.auto_approve), (Mode::Ask, false));
        assert!(!chat_info(&not).capabilities.supports_auto_mode);
        // Allowing Auto changes nothing else an endpoint can't do.
        assert_eq!(endpoint_capabilities(true, false), provider::Capabilities { supports_auto_mode: true, auto_bypasses_permissions: false, ..capabilities_of(ProviderId::Gateway) });
        assert_eq!(endpoint_capabilities(true, true), provider::Capabilities { supports_auto_mode: true, auto_bypasses_permissions: true, ..capabilities_of(ProviderId::Gateway) });
        assert_eq!(endpoint_capabilities(false, true), provider::Capabilities { supports_auto_mode: false, auto_bypasses_permissions: false, ..capabilities_of(ProviderId::Gateway) });
    }

    #[tokio::test]
    async fn endpoint_bypass_flag_refreshes_from_store_and_respects_read_only_and_ceilings() {
        let dir = tempfile::tempdir().unwrap();
        let store = endpoints::EndpointStore::load(Some(dir.path().join("endpoints.json")));
        let keys = provider_keys::ProviderKeys::new(Arc::new(provider_keys::Memory::default()), None);
        let ep = |auto_mode, bypass_permissions| endpoints::Endpoint { id: String::new(), name: "Local".into(), url: "http://127.0.0.1:8080".into(), key_env: None, models: vec!["glimmer".into()], auto_mode, bypass_permissions, context_tokens: None, lean: true, threads: true };
        let saved = store.replace(vec![ep(true, true)]).unwrap();
        let id = saved[0].id.clone();

        // endpoint_launch picks up bypass_permissions.
        let (launch, model) = endpoint_launch(&store, &keys, dir.path(), Some(&id), None, dir.path()).await.unwrap();
        assert_eq!(model, "glimmer");
        assert!(launch.auto_mode && launch.bypass_permissions);
        let mut cfg = SessionConfig { provider: ProviderId::Gateway, endpoint: Some(launch), model: Some(model), mode: Mode::Auto, ..config(Mode::Auto, false) };
        assert!(chat_capabilities(&cfg).auto_bypasses_permissions && capabilities_now(&store, &cfg).auto_bypasses_permissions);

        // Read-only thread never gets Auto or auto_bypasses_permissions.
        let mut reader = cfg.clone();
        reader.helper.role = Role::Worker { name: "r".into(), read_only: true };
        assert!(!chat_capabilities(&reader).supports_auto_mode && !chat_capabilities(&reader).auto_bypasses_permissions);
        assert!(!capabilities_now(&store, &reader).supports_auto_mode && !capabilities_now(&store, &reader).auto_bypasses_permissions);

        // Coordinator ceiling still lowers a bypass-enabled gateway thread when coordinator is on Ask.
        let mut worker = cfg.clone();
        worker.helper.role = Role::Worker { name: "w".into(), read_only: false };
        assert!(cap_mode(&mut worker, Some(Mode::Ask)) && worker.mode == Mode::Ask);

        // Turning bypass off in EndpointStore updates refresh_endpoint_flags and capabilities_now.
        store.replace(vec![endpoints::Endpoint { id: id.clone(), ..ep(true, false) }]).unwrap();
        assert!(!capabilities_now(&store, &cfg).auto_bypasses_permissions && capabilities_now(&store, &cfg).supports_auto_mode);
        refresh_endpoint_flags(&store, &mut cfg);
        assert!(cfg.endpoint.as_ref().unwrap().auto_mode && !cfg.endpoint.as_ref().unwrap().bypass_permissions);

        // Turning auto_mode off or removing the endpoint clears both flags and caps mode to Ask.
        store.replace(vec![endpoints::Endpoint { id: id.clone(), ..ep(false, true) }]).unwrap();
        refresh_endpoint_flags(&store, &mut cfg);
        assert!(!cfg.endpoint.as_ref().unwrap().auto_mode && !cfg.endpoint.as_ref().unwrap().bypass_permissions);
        assert!(cap_mode(&mut cfg, None) && cfg.mode == Mode::Ask);

        // Turning both back on is picked up on refresh.
        store.replace(vec![endpoints::Endpoint { id: id.clone(), ..ep(true, true) }]).unwrap();
        refresh_endpoint_flags(&store, &mut cfg);
        assert!(cfg.endpoint.as_ref().unwrap().auto_mode && cfg.endpoint.as_ref().unwrap().bypass_permissions);
    }

    /// Workflow Team on a running chat: it becomes the Lead (restart with the Lead's role), and goes back to an ordinary chat
    /// only once its agents are gone. A worker's role is its Lead's, whatever is asked.
    #[test]
    fn choosing_team_in_a_chat_makes_it_the_lead_and_leaving_needs_no_agents() {
        assert_eq!(role_after(&Role::Normal, Some(true), 0, false), Ok(Role::Main));
        assert_eq!(role_after(&Role::Normal, None, 0, false), Ok(Role::Normal));
        assert_eq!(role_after(&Role::Main, Some(true), 3, false), Ok(Role::Main));
        assert_eq!(role_after(&Role::Main, None, 3, false), Ok(Role::Main));
        assert_eq!(role_after(&Role::Main, Some(false), 0, false), Ok(Role::Normal));
        assert!(role_after(&Role::Main, Some(false), 2, false).unwrap_err().contains("still has threads"));
        let worker = Role::Worker { name: "w".into(), read_only: false };
        for team in [Some(true), Some(false), None] {
            assert_eq!(role_after(&worker, team, 0, false), Ok(worker.clone()), "{team:?}");
        }
    }

    /// The review setting changes the lead's prompt and gives it a settings note, once per change; any other chat has none.
    #[test]
    fn the_review_setting_is_a_line_in_the_leads_prompt_told_with_its_next_message_and_starts_nothing() {
        let lead = |on| SessionConfig { helper: HelperConfig { role: Role::Main, review_threads: on, ..config(Mode::Ask, false).helper }, ..config(Mode::Ask, false) };
        let mut cfg = lead(false);
        let note = review_changed(&mut cfg, true).unwrap().unwrap();
        assert!(cfg.helper.review_threads && note.starts_with(args::SETTINGS_NOTE_START) && note.contains(args::REVIEW_PROMPT));
        assert_eq!(review_changed(&mut cfg, true), Ok(None), "nothing changed, nothing to tell");
        assert!(!review_changed(&mut cfg, false).unwrap().unwrap().contains(args::REVIEW_PROMPT));
        // A restart keeps it, on a lead only.
        let mut thread = lead(true);
        thread.helper.role = Role::Worker { name: "w".into(), read_only: false };
        assert!(review_changed(&mut thread, true).is_err());
    }

    /// The answer-approvals setting changes the lead's prompt and gives it a settings note, once per change; any other chat has none,
    /// and it is off until the user turns it on.
    #[test]
    fn the_answer_approvals_setting_is_off_by_default_and_a_line_in_the_leads_prompt_told_with_its_next_message() {
        let lead = SessionConfig { helper: HelperConfig { role: Role::Main, ..config(Mode::Auto, false).helper }, ..config(Mode::Auto, false) };
        assert!(!lead.helper.answer_approvals);
        let mut cfg = lead;
        let note = answers_changed(&mut cfg, true).unwrap().unwrap();
        assert!(cfg.helper.answer_approvals && note.starts_with(args::SETTINGS_NOTE_START) && note.contains(args::ANSWER_PROMPT));
        assert_eq!(answers_changed(&mut cfg, true), Ok(None), "nothing changed, nothing to tell");
        assert!(!answers_changed(&mut cfg, false).unwrap().unwrap().contains(args::ANSWER_PROMPT));
        // It is its own setting: the review one stays as it was.
        assert!(!cfg.helper.review_threads);
        let mut thread = cfg.clone();
        thread.helper.role = Role::Worker { name: "w".into(), read_only: false };
        assert!(answers_changed(&mut thread, true).is_err());
        // The window's start settings carry it, off when they don't say.
        let said: Settings = serde_json::from_value(serde_json::json!({"mode": "auto", "orchestrator": true, "answer_approvals": true})).unwrap();
        assert!(said.answer_approvals);
        let quiet: Settings = serde_json::from_value(serde_json::json!({"mode": "auto", "orchestrator": true})).unwrap();
        assert!(!quiet.answer_approvals);
    }

    /// Only a thread on Claude Code can have its request allowed by its coordinator: another provider's card says less than it asks.
    #[test]
    fn a_coordinator_allows_only_requests_of_a_thread_on_claude_code() {
        assert!(coordinator_may_allow_on(Some(ProviderId::Claude)));
        for other in ProviderId::all().iter().filter(|p| **p != ProviderId::Claude) {
            assert!(!coordinator_may_allow_on(Some(*other)), "{other:?}");
        }
        assert!(!coordinator_may_allow_on(None), "a chat that isn't open");
    }

    /// A coordinator answers its threads' requests only with the switch on and its Permissions on Auto; any other chat never does.
    #[test]
    fn a_chat_may_answer_its_threads_requests_only_as_a_lead_with_the_switch_on_and_auto() {
        let lead = |role: Role, on: bool, mode: Mode, auto_approve: bool| SessionConfig { helper: HelperConfig { role, answer_approvals: on, ..config(mode, auto_approve).helper }, ..config(mode, auto_approve) };
        use orchestra::Approvals::*;
        assert_eq!(approvals_of(Some(&lead(Role::Main, true, Mode::Auto, false))), On);
        assert_eq!(approvals_of(Some(&lead(Role::Main, true, Mode::Steps, true))), On, "Auto's permissions in Cards too");
        assert_eq!(approvals_of(Some(&lead(Role::Main, true, Mode::Ask, false))), NeedsAuto);
        assert_eq!(approvals_of(Some(&lead(Role::Main, true, Mode::Steps, false))), NeedsAuto);
        assert_eq!(approvals_of(Some(&lead(Role::Main, false, Mode::Auto, false))), Off, "the switch is off by default");
        assert_eq!(approvals_of(Some(&lead(Role::Normal, true, Mode::Auto, false))), Off);
        assert_eq!(approvals_of(Some(&lead(Role::Worker { name: "w".into(), read_only: false }, true, Mode::Auto, false))), Off);
        assert_eq!(approvals_of(None), Off, "a chat that isn't open");
    }

    /// A coordinator starts threads with Lantern's tools: a provider they don't reach is refused as one.
    #[test]
    fn only_a_provider_with_lanterns_tools_can_coordinate() {
        for id in [ProviderId::Claude, ProviderId::Codex, ProviderId::Gateway] {
            assert!(lead_provider(id).is_ok(), "{id:?}");
        }
        assert!(lead_provider(ProviderId::Fake).unwrap_err().contains("can't start threads"));
    }

    /// Permissions mean the same in every workflow: a team whose Lead is on Auto (in Chat or Step by step terms) lets its
    /// agents run on Auto, and one on Ask never does.
    #[test]
    fn a_leads_permissions_cap_its_agents_the_same_in_every_workflow() {
        let claude = ProviderId::Claude;
        for (mode, auto, agents) in [(Mode::Auto, false, Mode::Auto), (Mode::Steps, true, Mode::Auto), (Mode::Ask, false, Mode::Ask), (Mode::Steps, false, Mode::Ask)] {
            assert_eq!(ceiling_of(Some((mode, auto, capabilities_of(claude)))), agents, "{mode:?} {auto}");
        }
    }

    /// A restored worker's settings carry the branch the app saved, and older saves (without one) still read.
    #[test]
    fn a_restored_workers_settings_carry_its_saved_branch() {
        let saved: Settings = serde_json::from_str(r#"{"mode":"auto","model":null,"effort":null,"worker":{"name":"w","parent":"s1","branch":"lantern/w"}}"#).unwrap();
        assert_eq!(saved.worker.unwrap().branch.as_deref(), Some("lantern/w"));
        let older: Settings = serde_json::from_str(r#"{"mode":"auto","model":null,"effort":null,"worker":{"name":"w","parent":"s1"}}"#).unwrap();
        assert_eq!(older.worker.unwrap().branch, None);
    }

    /// The window builds its provider choices, capability hiding and model lists from this shape.
    #[test]
    fn a_provider_is_listed_with_its_id_capabilities_models_and_binary() {
        let listing = ProviderListing { info: ProviderId::Claude.info(), models: ProviderId::Claude.provider().models().iter().map(|m| m.to_string()).collect(), binary: None, endpoint: None };
        let v = serde_json::to_value(listing).unwrap();
        assert_eq!(v["id"], "claude");
        assert_eq!(v["capabilities"]["supports_auto_mode"], true);
        assert_eq!(v["models"], serde_json::json!(["opus", "sonnet", "haiku"]));
        assert!(v["binary"].is_null() && v["endpoint"].is_null());
    }

    #[test]
    fn a_chat_on_an_endpoint_that_is_gone_or_has_no_model_never_starts_on_claude() {
        let ep = |models: &[&str]| endpoints::Endpoint { id: "o".into(), name: "Ollama".into(), url: "http://localhost:11434".into(), key_env: None, models: models.iter().map(|m| m.to_string()).collect(), auto_mode: false, bypass_permissions: false, context_tokens: None, lean: false, threads: false };
        assert!(pick_endpoint(None, Some("opus".into())).unwrap_err().contains("won't start on Claude instead"));
        assert!(pick_endpoint(Some(ep(&[])), None).unwrap_err().contains("has no models yet"));
        assert!(pick_endpoint(Some(ep(&["qwen3:8b"])), Some("--bare".into())).unwrap_err().contains("not a model id"));
        // No model named is the endpoint's first, never "Claude Code's default"; one it is told is used.
        assert_eq!(pick_endpoint(Some(ep(&["qwen3:8b", "llama3"])), None).unwrap().1, "qwen3:8b");
        assert_eq!(pick_endpoint(Some(ep(&["qwen3:8b"])), Some("openai/gpt-5".into())).unwrap().1, "openai/gpt-5");
    }

    /// An endpoint is its own choice in the window: a gateway with the endpoint's id and name, its models, and no program.
    #[test]
    fn an_endpoint_is_listed_as_a_gateway_with_its_models_and_what_it_cannot_do() {
        let listing = ProviderListing { info: ProviderId::Gateway.info(), models: vec!["qwen3:8b".into()], binary: None, endpoint: Some(EndpointRef { id: "ollama".into(), name: "Ollama".into(), context_tokens: None }) };
        let v = serde_json::to_value(listing).unwrap();
        assert_eq!((v["id"].as_str(), v["endpoint"]["id"].as_str(), v["endpoint"]["name"].as_str()), (Some("gateway"), Some("ollama"), Some("Ollama")));
        assert_eq!(v["models"], serde_json::json!(["qwen3:8b"]));
        assert_eq!((v["capabilities"]["supports_auto_mode"].as_bool(), v["capabilities"]["can_lead_team"].as_bool(), v["capabilities"]["supports_skills"].as_bool()), (Some(false), Some(true), Some(true)));
        assert!(v["binary"].is_null());
    }

    #[test]
    fn the_window_keeps_where_it_was_how_big_and_full_screen_but_not_whether_it_was_hidden() {
        let flags = window_state_flags();
        assert!(flags.contains(tauri_plugin_window_state::StateFlags::POSITION | tauri_plugin_window_state::StateFlags::SIZE | tauri_plugin_window_state::StateFlags::FULLSCREEN));
        assert!(!flags.intersects(tauri_plugin_window_state::StateFlags::VISIBLE | tauri_plugin_window_state::StateFlags::DECORATIONS));
    }

    #[test]
    fn the_window_state_plugin_is_granted_to_the_main_window() {
        let capability: serde_json::Value = serde_json::from_str(include_str!("../capabilities/default.json")).unwrap();
        let granted = capability["permissions"].as_array().unwrap();
        assert!(granted.iter().any(|p| p == "window-state:default"));
    }

    #[test]
    fn the_window_keeps_the_minimum_size_it_is_built_with_so_a_restored_size_cannot_go_below_it() {
        let config: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let window = &config["app"]["windows"][0];
        assert_eq!(window["minWidth"], 1040);
        assert_eq!(window["minHeight"], 600);
    }

    #[test]
    fn a_saved_edit_is_tracked_under_the_ui_path_with_its_original_even_in_a_symlinked_folder() {
        let real = tempfile::tempdir().unwrap();
        let link = real.path().join("via-link");
        std::os::unix::fs::symlink(real.path(), &link).unwrap();
        std::fs::write(real.path().join("a.txt"), "before\n").unwrap();
        let tracker = std::sync::Mutex::new(changes::ChangeTracker::default());
        // The UI knows the folder by the symlink's path.
        let ui_path = link.join("a.txt").display().to_string();
        let r = save_tracked(&link, &tracker, &ui_path, "after\n", Some("before\n")).unwrap();
        assert!(matches!(r, files::Written::Saved { changed: true, .. }));
        let diff = tracker.lock().unwrap().diff(&ui_path, changes::Scope::Session, None, None).unwrap();
        assert_eq!((diff.original.as_str(), diff.current.as_str()), ("before\n", "after\n"));
        // A second save keeps the first original; an unchanged one and a conflict track nothing new.
        save_tracked(&link, &tracker, &ui_path, "again\n", Some("after\n")).unwrap();
        let diff = tracker.lock().unwrap().diff(&ui_path, changes::Scope::Session, None, None).unwrap();
        assert_eq!(diff.original, "before\n");
        let other = link.join("b.txt").display().to_string();
        std::fs::write(real.path().join("b.txt"), "x\n").unwrap();
        assert!(matches!(save_tracked(&link, &tracker, &other, "y\n", Some("stale\n")).unwrap(), files::Written::Conflict { .. }));
        assert!(matches!(save_tracked(&link, &tracker, &other, "x\n", Some("x\n")).unwrap(), files::Written::Saved { changed: false, .. }));
        let tracked: Vec<String> = tracker.lock().unwrap().summary(changes::Scope::Session, None, None).into_iter().map(|c| c.path).collect();
        assert_eq!(tracked, vec![ui_path]);
    }
}

