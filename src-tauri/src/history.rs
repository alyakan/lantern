//! Past sessions, read from Claude Code's own transcripts in `~/.claude/projects/<encoded folder>/<id>.jsonl`.
//! The transcript format is internal to Claude Code, so everything here is best-effort: unreadable lines are skipped.

use crate::stream_parser::StreamParser;
use crate::ui_event::UiEvent;
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

const TITLE_MAX: usize = 80;
/// Terminal sessions ("cli") and sessions started by Lantern ("sdk-cli"). Other SDK entrypoints are plugin automation.
pub(crate) const USER_ENTRYPOINTS: &[&str] = &["cli", "sdk-cli"];

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct SessionSummary {
    pub id: String,
    pub title: String,
    pub updated_ms: u64,
    pub prompts: usize,
}

pub struct Replay {
    pub events: Vec<UiEvent>,
    /// (path, content before the edit; None = created), in order
    pub edits: Vec<(String, Option<String>)>,
    /// How many of `edits` came before the transcript's last prompt: the rest are the last turn's.
    pub edits_before_last_turn: usize,
}

/// Claude Code names a project's folder after its path with every non-alphanumeric character replaced by '-'.
pub fn encode_folder(folder: &Path) -> String {
    folder.to_string_lossy().chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect()
}

/// Session ids are UUIDs; anything else could be used for path traversal.
pub fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.chars().all(|c| c.is_ascii_hexdigit() || c == '-')
}

/// The transcript directory for `folder`, falling back to scanning every project for a matching `cwd`.
pub fn project_dir(projects_root: &Path, folder: &Path) -> Option<PathBuf> {
    let direct = projects_root.join(encode_folder(folder));
    if direct.is_dir() {
        return Some(direct);
    }
    let want = folder.to_string_lossy();
    std::fs::read_dir(projects_root).ok()?.filter_map(Result::ok).map(|e| e.path()).filter(|p| p.is_dir()).find(|dir| {
        jsonl_files(dir).into_iter().any(|f| records(&f).take(20).any(|r| r.get("cwd").and_then(Value::as_str) == Some(&want)))
    })
}

/// Where a folder's sessions are kept: its own project directory first, then the one of each place it was before (its
/// aliases, see relocate). A directory listed twice is listed once.
pub fn project_dirs(projects_root: &Path, folder: &Path, aliases: &[PathBuf]) -> Vec<PathBuf> {
    let mut dirs: Vec<PathBuf> = Vec::new();
    for f in std::iter::once(folder).chain(aliases.iter().map(PathBuf::as_path)) {
        if let Some(dir) = project_dir(projects_root, f) {
            if !dirs.contains(&dir) {
                dirs.push(dir);
            }
        }
    }
    dirs
}

/// A file that is itself a file, not a link to one: a link in a project directory can point anywhere (the home folder, a
/// secret), so only real files are sessions.
pub fn is_regular_file(path: &Path) -> bool {
    std::fs::symlink_metadata(path).is_ok_and(|m| m.file_type().is_file())
}

/// A directory that is itself a directory, not a link to one (see is_regular_file).
pub fn is_real_dir(path: &Path) -> bool {
    std::fs::symlink_metadata(path).is_ok_and(|m| m.file_type().is_dir())
}

pub(crate) fn jsonl_files(dir: &Path) -> Vec<PathBuf> {
    std::fs::read_dir(dir)
        .map(|rd| rd.filter_map(Result::ok).map(|e| e.path()).filter(|p| p.extension().is_some_and(|x| x == "jsonl") && is_regular_file(p)).collect())
        .unwrap_or_default()
}

/// Every parseable JSON line of a transcript; bad lines are skipped. Bytes are read per line, so a line that isn't UTF-8
/// is just a bad line; a read error doesn't say where the next line starts, so reading stops there.
fn records(path: &Path) -> impl Iterator<Item = Value> {
    let mut reader = std::fs::File::open(path).map(BufReader::new).ok();
    std::iter::from_fn(move || {
        let reader = reader.as_mut()?;
        let mut line = Vec::new();
        loop {
            line.clear();
            match reader.read_until(b'\n', &mut line) {
                Ok(0) | Err(_) => return None,
                Ok(_) => {
                    if let Ok(v) = serde_json::from_slice::<Value>(&line) {
                        return Some(v);
                    }
                }
            }
        }
    })
}

/// False for records that aren't part of the visible conversation: injected meta content, subagent turns, and the
/// summary Claude Code writes when it compacts (the turns it summarizes are still earlier in the same file).
pub(crate) fn in_conversation(r: &Value) -> bool {
    let flag = |k: &str| r[k].as_bool() == Some(true);
    !(flag("isMeta") || flag("isSidechain") || flag("isCompactSummary") || flag("isVisibleInTranscriptOnly"))
}

/// The text of a record if it is something the user typed (not injected skill/hook content or a command tag).
pub(crate) fn prompt_text(r: &Value) -> Option<String> {
    if r["type"] != "user" || !in_conversation(r) {
        return None;
    }
    let content = &r["message"]["content"];
    let text = match content {
        Value::String(s) => s.clone(),
        Value::Array(blocks) => {
            let texts: Vec<&str> = blocks.iter().filter(|b| b["type"] == "text").filter_map(|b| b["text"].as_str()).collect();
            if texts.is_empty() {
                return None;
            }
            texts.join("\n")
        }
        _ => return None,
    };
    let trimmed = without_lantern_note(text.trim()).trim();
    if trimmed.is_empty() || INJECTED_TAGS.iter().any(|t| trimmed.starts_with(t)) || trimmed.starts_with("[Request interrupted") {
        return None;
    }
    Some(trimmed.to_string())
}

/// How many pictures a user record carries: its image blocks (a picture a tool read is inside a tool result, not one of these).
fn image_blocks(r: &Value) -> u32 {
    r["message"]["content"].as_array().map_or(0, |blocks| blocks.iter().filter(|b| b["type"] == "image").count() as u32)
}

/// What a replayed record says the user sent: the words (see prompt_text) and how many pictures went with them. A message of
/// pictures alone has no words, and is a message all the same: without it the reply that follows would be taken for the
/// answer to the one before.
fn replayed_prompt(r: &Value) -> Option<(String, u32)> {
    let images = image_blocks(r);
    if let Some(text) = prompt_text(r) {
        return Some((text, images));
    }
    let blocks = r["message"]["content"].as_array()?;
    let alone = r["type"] == "user" && in_conversation(r) && images > 0 && blocks.iter().all(|b| b["type"] == "image" || (b["type"] == "text" && b["text"].as_str().is_some_and(|t| t.trim().is_empty())));
    alone.then(|| (String::new(), images))
}

/// A message claude read in the middle of a turn, as the user record it would else have been. It writes one that it reads
/// along with a step's result as an attachment (`queued_command`), with the message as its prompt; only the user's own are
/// taken, not a background task's news, another session's message or injected content.
fn mid_turn_prompt(r: &Value) -> Option<Value> {
    let a = &r["attachment"];
    let theirs = r["type"] == "attachment" && a["type"] == "queued_command" && a["commandMode"] == "prompt" && a["isMeta"] != true && (a["origin"].is_null() || a["origin"]["kind"] == "human");
    theirs.then(|| json!({"type": "user", "message": {"content": a["prompt"]}}))
}

/// The notes Lantern puts in front of a message it sends (a revert's, a moved folder's): each is a block, then a blank line,
/// then what the user typed. They aren't part of the prompt, so a replayed chat doesn't show them.
/// The settings note (see args::settings_note) has blank lines of its own, so it runs to its end mark.
fn without_lantern_note(text: &str) -> &str {
    let mut rest = text;
    loop {
        let long = [crate::args::SETTINGS_NOTE_START, crate::highlights::NOTE_ON_START, crate::highlights::NOTE_OFF_START, crate::widgets::NOTE_ON_START, crate::widgets::NOTE_ON_START_BEFORE, crate::widgets::NOTE_OFF_START];
        let after = if long.iter().any(|start| rest.starts_with(start)) {
            rest.split_once(crate::args::NOTE_END).map(|(_, after)| after.trim_start())
        } else if rest.starts_with("[Lantern note:") {
            rest.split_once("\n\n").map(|(_, after)| after)
        } else {
            None
        };
        match after {
            Some(after) => rest = after,
            None => break,
        }
    }
    rest
}

/// Tags Claude Code and Lantern wrap around what they put in a user record (a command the user ran and its output, a
/// hook's or a reminder's text). A prompt the user typed that starts with another "<" is still a prompt.
const INJECTED_TAGS: &[&str] = &[
    "<command-name>",
    "<command-message>",
    "<command-args>",
    "<local-command-stdout>",
    "<local-command-stderr>",
    "<local-command-caveat>",
    "<bash-input>",
    "<bash-stdout>",
    "<bash-stderr>",
    "<system-reminder>",
    "<user-prompt-submit-hook>",
    "<task-notification>",
];

/// `prompt` without the `[Image #n]` that stand for its pictures.
fn without_pictures(prompt: &str) -> String {
    let mut out = String::with_capacity(prompt.len());
    let mut rest = prompt;
    while let Some(at) = rest.find("[Image #") {
        let after = &rest[at + "[Image #".len()..];
        let digits = after.bytes().take_while(u8::is_ascii_digit).count();
        if digits > 0 && after[digits..].starts_with(']') {
            out.push_str(rest[..at].trim_end_matches([' ', '\t']));
            rest = &after[digits + 1..];
        } else {
            out.push_str(&rest[..at + 1]);
            rest = &rest[at + 1..];
        }
    }
    out.push_str(rest);
    out
}

pub(crate) fn title_of(prompt: &str) -> String {
    let words = without_pictures(prompt);
    let line = words.lines().next().unwrap_or("").trim();
    // A message of pictures alone.
    let line = if line.is_empty() && words.len() < prompt.len() { "Picture" } else { line };
    if line.chars().count() <= TITLE_MAX {
        line.to_string()
    } else {
        format!("{}…", line.chars().take(TITLE_MAX).collect::<String>().trim_end())
    }
}

/// The title Claude Code gave a record: a /rename (`custom-title`) or its own (`ai-title`).
pub(crate) fn title_record(r: &Value) -> Option<(bool, &str)> {
    let t = match r["type"].as_str()? {
        "custom-title" => (true, r["customTitle"].as_str()?),
        "ai-title" => (false, r["aiTitle"].as_str()?),
        _ => return None,
    };
    (!t.1.trim().is_empty()).then_some(t)
}

/// The session's title from its transcript: the latest /rename, else the latest title Claude Code made.
pub fn transcript_title(path: &Path) -> Option<String> {
    let (mut custom, mut ai) = (None, None);
    for r in records(path) {
        match title_record(&r) {
            Some((true, t)) => custom = Some(t.trim().to_string()),
            Some((false, t)) => ai = Some(t.trim().to_string()),
            None => {}
        }
    }
    custom.or(ai)
}

/// `titles`: the ones Lantern made, for sessions Claude Code didn't title (those run with `-p`). `renamed`: the names the
/// user gave in Lantern, which beat every other title. `folders`: the paths a session may have started in (the folder
/// and the places it was before).
fn summarize(path: &Path, folders: &[String], titles: &HashMap<String, String>, renamed: &HashMap<String, String>) -> Option<SessionSummary> {
    let mut prompts = 0;
    let mut first = None;
    let mut cwd_ok = false;
    let (mut custom, mut ai) = (None, None);
    for r in records(path) {
        match title_record(&r) {
            Some((true, t)) => custom = Some(t.trim().to_string()),
            Some((false, t)) => ai = Some(t.trim().to_string()),
            None => {}
        }
        // The folder it started in decides: a `cd` during the session moves later records' cwd, not the session.
        if let (false, Some(cwd)) = (cwd_ok, r.get("cwd").and_then(Value::as_str)) {
            if !folders.iter().any(|f| f == cwd) {
                return None;
            }
            cwd_ok = true;
        }
        if let Some(ep) = r.get("entrypoint").and_then(Value::as_str) {
            if !USER_ENTRYPOINTS.contains(&ep) {
                return None;
            }
        }
        if let Some(text) = prompt_text(&r) {
            prompts += 1;
            first.get_or_insert(text);
        }
    }
    let first = first?;
    if !cwd_ok {
        return None;
    }
    let updated_ms = std::fs::metadata(path).and_then(|m| m.modified()).ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as u64);
    let id = path.file_stem()?.to_string_lossy().into_owned();
    let title = renamed.get(&id).cloned().or(custom).or(ai).or_else(|| titles.get(&id).cloned()).unwrap_or_else(|| title_of(&first));
    Some(SessionSummary { id, title, updated_ms, prompts })
}

/// Sessions for `folder`, newest first. Sessions with no typed prompt (e.g. plugin automation) are left out.
pub fn list_sessions(projects_root: &Path, folder: &Path, titles: &HashMap<String, String>, renamed: &HashMap<String, String>) -> Vec<SessionSummary> {
    list_sessions_with_aliases(projects_root, folder, &[], titles, renamed)
}

/// Sessions for `folder` and for the places it was before (`aliases`), newest first. A session in more than one of those
/// directories is listed once, from the folder's own directory when it's there.
pub fn list_sessions_with_aliases(projects_root: &Path, folder: &Path, aliases: &[PathBuf], titles: &HashMap<String, String>, renamed: &HashMap<String, String>) -> Vec<SessionSummary> {
    let folders: Vec<String> = std::iter::once(folder).chain(aliases.iter().map(PathBuf::as_path)).map(|p| p.to_string_lossy().into_owned()).collect();
    let mut seen = std::collections::HashSet::new();
    let mut sessions: Vec<SessionSummary> = Vec::new();
    for dir in project_dirs(projects_root, folder, aliases) {
        for f in jsonl_files(&dir) {
            if let Some(s) = summarize(&f, &folders, titles, renamed) {
                if seen.insert(s.id.clone()) {
                    sessions.push(s);
                }
            }
        }
    }
    sessions.sort_by_key(|s| std::cmp::Reverse(s.updated_ms));
    sessions
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct RecentFolder {
    pub path: String,
    pub updated_ms: u64,
}

pub(crate) fn modified_ms(path: &Path) -> u64 {
    std::fs::metadata(path).and_then(|m| m.modified()).ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as u64)
}

/// The folder a transcript in the project directory `dir_name` belongs to, if the session was the user's own (terminal or
/// Lantern). A session moved from another folder and resumed here keeps the old folder as its first `cwd`, so the cwd
/// that encodes to this directory's name is preferred: it's the folder the directory is for.
fn user_session_cwd(path: &Path, dir_name: &str) -> Option<String> {
    let mut first = None;
    let mut own = None;
    for r in records(path).take(40) {
        if let Some(ep) = r.get("entrypoint").and_then(Value::as_str) {
            if !USER_ENTRYPOINTS.contains(&ep) {
                return None;
            }
        }
        if let Some(cwd) = r.get("cwd").and_then(Value::as_str) {
            if own.is_none() && encode_folder(Path::new(cwd)) == dir_name {
                own = Some(cwd.to_string());
            }
            first.get_or_insert_with(|| cwd.to_string());
        }
    }
    own.or(first)
}

/// Scratch folders (probes, tools' temp dirs) aren't projects anyone wants to reopen.
pub(crate) fn is_temp(path: &str) -> bool {
    ["/tmp/", "/private/tmp/", "/var/folders/", "/private/var/folders/"].iter().any(|p| path.starts_with(p))
}

/// The app's data folder name (the bundle identifier), which holds the worktrees Lantern gives its workers.
const APP_DATA_DIR: &str = "io.github.alyakan.lantern";

/// Whether a folder is one an agent worked in, not one the user opened: a worker's worktree (under `worktrees` in Lantern's
/// data folder, see lib.rs's worktree_root), or one Claude Code made for a subagent (under `.claude/worktrees` in a
/// project). They're removed when the agent is closed, so they must never be listed as recent folders, projects, or
/// folders that moved. The path decides, so it works for a folder that is already gone.
pub fn is_agent_folder(path: &str) -> bool {
    let parts: Vec<std::borrow::Cow<str>> = Path::new(path).components().map(|c| c.as_os_str().to_string_lossy()).collect();
    parts.windows(2).any(|w| w[1] == "worktrees" && (w[0] == APP_DATA_DIR || w[0] == ".claude"))
}

/// Of several entries for one folder (transcripts in different project directories can name the same one), keeps the
/// first, which is the newest when sorted newest first.
fn keep_newest_per_folder(found: &mut Vec<RecentFolder>) {
    let mut seen = std::collections::HashSet::new();
    found.retain(|r| seen.insert(r.path.clone()));
}

/// Folders the user has used Claude Code in, most recent first, that still exist. The directory name is a lossy
/// encoding of the path, so the real path comes from the `cwd` recorded in its newest user session.
pub fn recent_folders(projects_root: &Path, limit: usize) -> Vec<RecentFolder> {
    let mut found: Vec<RecentFolder> = recent_user_folders(projects_root).into_iter().filter(|r| Path::new(&r.path).is_dir()).collect();
    found.truncate(limit);
    found
}

/// Every folder the user has used Claude Code in, most recent first, whether or not it still exists: a moved folder is
/// one whose path is gone (see relocate::moved_candidates).
pub fn recent_user_folders(projects_root: &Path) -> Vec<RecentFolder> {
    let Ok(dirs) = std::fs::read_dir(projects_root) else { return vec![] };
    let mut found: Vec<RecentFolder> = dirs
        .filter_map(Result::ok)
        .map(|e| e.path())
        .filter(|p| p.is_dir())
        .filter_map(|dir| {
            let name = dir.file_name()?.to_string_lossy().into_owned();
            let mut files: Vec<(u64, PathBuf)> = jsonl_files(&dir).into_iter().map(|f| (modified_ms(&f), f)).collect();
            files.sort_by_key(|(ms, _)| std::cmp::Reverse(*ms));
            // Only the newest few: a folder used only by plugin automation lately isn't one the user picks.
            files.into_iter().take(5).find_map(|(updated_ms, f)| user_session_cwd(&f, &name).map(|path| RecentFolder { path, updated_ms }))
        })
        .filter(|r| !is_temp(&r.path) && !is_agent_folder(&r.path))
        .collect();
    found.sort_by_key(|r| std::cmp::Reverse(r.updated_ms));
    keep_newest_per_folder(&mut found);
    found
}

/// How many records from the start of a transcript are looked at for the folder and the first prompt. Both are near the
/// start of a session, so a long transcript's tail is never read by the folder listing.
const OPENING_RECORDS: usize = 200;

/// The folder a user session started in (its first recorded `cwd`), if the user typed a prompt in it: what `summarize`
/// decides for a whole transcript, read here from its start only. Another entrypoint in those records rules it out too.
fn opening_folder(path: &Path) -> Option<String> {
    let mut folder = None;
    let mut prompted = false;
    for r in records(path).take(OPENING_RECORDS) {
        if let Some(ep) = r.get("entrypoint").and_then(Value::as_str) {
            if !USER_ENTRYPOINTS.contains(&ep) {
                return None;
            }
        }
        if folder.is_none() {
            folder = r.get("cwd").and_then(Value::as_str).map(String::from);
        }
        prompted = prompted || prompt_text(&r).is_some();
        if prompted && folder.is_some() {
            break;
        }
    }
    if prompted {
        folder
    } else {
        None
    }
}

/// A user session in a project directory: its id, its transcript, and when the transcript last changed.
#[derive(Debug, Clone, PartialEq)]
pub struct Found {
    pub id: String,
    pub path: PathBuf,
    pub updated_ms: u64,
}

/// The user sessions in one project directory, each with the folder it started in (see `opening_folder`). Sessions
/// with no typed prompt are left out, as `list_sessions` leaves them out.
pub fn user_sessions_in(dir: &Path) -> Vec<(String, Found)> {
    jsonl_files(dir)
        .into_iter()
        .filter_map(|path| {
            let folder = opening_folder(&path)?;
            let id = path.file_stem()?.to_string_lossy().into_owned();
            let updated_ms = modified_ms(&path);
            Some((folder, Found { id, path, updated_ms }))
        })
        .collect()
}

/// A folder the user has run sessions in, whether or not it still exists.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct FolderSessions {
    pub path: String,
    pub exists: bool,
    /// The sessions that started in it, each counted once.
    pub sessions: usize,
    /// When its newest session last changed.
    pub updated_ms: u64,
}

/// Every folder with user sessions, across all project directories, most recently used first. A session is counted once
/// by its id, even where a copy of it is in another directory (see relocate::ready_session). Temp folders and agents' (see is_agent_folder) are left out.
pub fn session_folders(projects_root: &Path) -> Vec<FolderSessions> {
    let Ok(dirs) = std::fs::read_dir(projects_root) else { return vec![] };
    let mut by_folder: HashMap<String, HashMap<String, u64>> = HashMap::new();
    for dir in dirs.filter_map(Result::ok).map(|e| e.path()).filter(|p| p.is_dir()) {
        for (folder, found) in user_sessions_in(&dir) {
            let newest = by_folder.entry(folder).or_default().entry(found.id).or_insert(0);
            *newest = (*newest).max(found.updated_ms);
        }
    }
    let mut folders: Vec<FolderSessions> = by_folder
        .into_iter()
        .filter(|(path, _)| !is_temp(path) && !is_agent_folder(path))
        .map(|(path, ids)| FolderSessions {
            exists: Path::new(&path).is_dir(),
            sessions: ids.len(),
            updated_ms: ids.values().copied().max().unwrap_or(0),
            path,
        })
        .collect();
    folders.sort_by(|a, b| b.updated_ms.cmp(&a.updated_ms).then_with(|| a.path.cmp(&b.path)));
    folders
}

/// The transcript file for a session id, if it exists.
pub fn transcript_path(projects_root: &Path, folder: &Path, id: &str) -> Result<PathBuf, String> {
    transcript_path_with_aliases(projects_root, folder, &[], id)
}

/// The transcript file for a session id: in the folder's directory first, then in the directories of its aliases.
pub fn transcript_path_with_aliases(projects_root: &Path, folder: &Path, aliases: &[PathBuf], id: &str) -> Result<PathBuf, String> {
    if !valid_id(id) {
        return Err("That is not a session id.".into());
    }
    let dirs = project_dirs(projects_root, folder, aliases);
    if dirs.is_empty() {
        return Err("No past sessions exist for this folder.".into());
    }
    dirs.iter().map(|dir| dir.join(format!("{id}.jsonl"))).find(|p| is_regular_file(p)).ok_or_else(|| "That session's transcript no longer exists.".into())
}

/// The folder a transcript was started in: the first `cwd` it records (a `cd` later on doesn't change it).
pub fn started_in(path: &Path) -> Option<String> {
    records(path).take(40).find_map(|r| r.get("cwd").and_then(Value::as_str).map(String::from))
}

/// A transcript timestamp ("2026-09-28T18:40:24.309Z") as ms since the epoch.
pub(crate) fn iso_ms(s: &str) -> Option<u64> {
    let (date, time) = s.strip_suffix('Z')?.split_once('T')?;
    let mut d = date.split('-').map(|p| p.parse::<i64>().ok());
    let (y, m, day) = (d.next()??, d.next()??, d.next()??);
    let (hms, frac) = time.split_once('.').unwrap_or((time, "0"));
    let mut t = hms.split(':').map(|p| p.parse::<i64>().ok());
    let (h, min, sec) = (t.next()??, t.next()??, t.next()??);
    // Fields out of range (a corrupt line) are no time at all; the bounds keep the arithmetic below far from overflow.
    if !(0..=9999).contains(&y) || !(1..=12).contains(&m) || !(1..=31).contains(&day) || !(0..=23).contains(&h) || !(0..=59).contains(&min) || !(0..=60).contains(&sec) {
        return None;
    }
    // Only digits: anything else would make the slice below cut a character.
    if !frac.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let ms: i64 = format!("{:0<3}", &frac[..frac.len().min(3)]).parse().ok()?;
    // Days from 1970-01-01 (Howard Hinnant's days_from_civil).
    let (y, m) = if m <= 2 { (y - 1, m + 9) } else { (y, m - 3) };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let doy = (153 * m + 2) / 5 + day - 1;
    let days = era * 146_097 + yoe * 365 + yoe / 4 - yoe / 100 + doy - 719_468;
    u64::try_from((((days * 24 + h) * 60 + min) * 60 + sec) * 1000 + ms).ok()
}

/// How many turns a reopened chat starts with, and how many each "Show earlier" brings. A long session replayed whole is
/// hundreds of megabytes of messages in the window's memory.
pub const PAGE_TURNS: usize = 25;
/// How many events a page may hold before it stops taking more turns (it always takes one, and a page still under a fifth of
/// this takes the next turn whatever its size, so Show earlier never brings a page of a few lines): 25 turns of agent work can be
/// thousands of steps (a 134 MB session's were 2,860, a megabyte the window and a phone had to take in before showing anything).
pub const PAGE_EVENTS: usize = 500;

/// A run of a replay's events, whole turns of them.
#[derive(Debug, PartialEq, Serialize)]
pub struct Page {
    pub events: Vec<UiEvent>,
    /// How many turns come before this page: what "Show earlier" still has to load.
    pub hidden: usize,
}

/// The last `count` turns of a replay's events (a turn is a message the user sent and all that followed it, up to the
/// next one), or with `before` (the turns still not loaded, counted from the first) the `count` turns before those. Fewer
/// when they hold more than PAGE_EVENTS events, but always one whole turn.
pub fn page(mut events: Vec<UiEvent>, before: Option<usize>, count: usize) -> Page {
    let starts: Vec<usize> = events.iter().enumerate().filter(|(_, e)| matches!(e, UiEvent::UserText { .. })).map(|(i, _)| i).collect();
    // Turns the session doesn't have (it was cleared and begun again since the count was taken): nothing to bring.
    if before.is_some_and(|b| b >= starts.len()) {
        return Page { events: Vec::new(), hidden: 0 };
    }
    let end_turn = before.unwrap_or(starts.len());
    let to = if end_turn >= starts.len() { events.len() } else { starts[end_turn] };
    // Back from the end, a turn at a time, while the page has room (the first turn starts at the session's start).
    let starts_at = |turn: usize| if turn == 0 { 0 } else { starts[turn] };
    let mut first = end_turn;
    while first > end_turn.saturating_sub(count) {
        let start = starts_at(first - 1);
        if first < end_turn && to - start > PAGE_EVENTS && to - starts_at(first) >= PAGE_EVENTS / 5 {
            break;
        }
        first -= 1;
    }
    // What came before the first message (the session starting) goes with the first page of turns.
    let from = if first == 0 { 0 } else { starts[first] };
    // A checklist can have been written before the visible turns. Restore its latest value when opening
    // the chat, but never let loading older messages replace the current plan.
    let plan = if before.is_none() && !events[from..to].iter().any(|e| matches!(e, UiEvent::Todos { parent: None, .. } | UiEvent::ConversationReset)) {
        events[..from].iter().rev().take_while(|e| !matches!(e, UiEvent::ConversationReset)).find(|e| matches!(e, UiEvent::Todos { parent: None, .. })).cloned()
    } else {
        None
    };
    // So do the threads a coordinator suggested: they wait for the user however long ago that was (a cleared conversation keeps them).
    let is_list = |e: &UiEvent| matches!(e, UiEvent::ThreadSuggestions { .. });
    let suggested = if before.is_none() && !events[from..to].iter().any(is_list) {
        events[..from].iter().rev().find(|e| is_list(e)).filter(|e| !matches!(e, UiEvent::ThreadSuggestions { suggestions } if suggestions.is_empty())).cloned()
    } else {
        None
    };
    let mut shown: Vec<_> = events.drain(from..to).collect();
    if let Some(suggested) = suggested {
        shown.insert(0, suggested);
    }
    if let Some(plan) = plan {
        shown.insert(0, plan);
    }
    Page { events: shown, hidden: first }
}

/// The id a message's pictures are asked for by: the one it was sent under (a message claude read mid-turn keeps it as its
/// source's), else its record's.
fn picture_id(r: &Value) -> Option<String> {
    r["attachment"]["source_uuid"].as_str().or_else(|| r["uuid"].as_str()).map(String::from)
}

/// How long after a message was sent claude may have dated it, and how much before (one clock wrote both), in milliseconds.
const DATED_WITHIN: u64 = 120_000;
const DATED_BEFORE: u64 = 1_000;

/// Gives the events of a saved chat that have pictures but no id (saved before there were ids) theirs from `transcript`,
/// newest first and in order. A message takes one only when the words, the number of pictures and the time all agree:
/// showing nothing is better than showing another message's picture.
pub fn fill_records(events: &mut [UiEvent], transcript: &Path) {
    if !events.iter().any(|e| matches!(e, UiEvent::UserText { images, record: None, .. } if *images > 0)) {
        return;
    }
    let written: Vec<(String, u32, Option<String>, Option<u64>)> = records(transcript)
        .filter(in_conversation)
        .filter_map(|r| {
            let (text, images) = replayed_prompt(mid_turn_prompt(&r).as_ref().unwrap_or(&r))?;
            (images > 0).then(|| (text, images, picture_id(&r), r["timestamp"].as_str().and_then(iso_ms)))
        })
        .collect();
    // Only what was written before the last one taken is left to take.
    let mut upto = written.len();
    for event in events.iter_mut().rev() {
        let UiEvent::UserText { text, images, record, at, .. } = event else { continue };
        if *images == 0 {
            continue;
        }
        if record.is_some() {
            if let Some(own) = written[..upto].iter().rposition(|w| w.2 == *record) {
                upto = own;
            }
            continue;
        }
        // What claude was sent may hold more than what was saved (a note, a hook's words), never something else.
        let saved = without_lantern_note(text).trim();
        let mut alike = written[..upto].iter().enumerate().filter(|(_, (said, count, ..))| {
            let said = said.trim();
            count == images && (saved == said || (!saved.is_empty() && !said.is_empty() && (said.contains(saved) || saved.contains(said))))
        });
        let chosen = match *at {
            Some(sent) => alike.filter_map(|(i, w)| w.3.filter(|dated| dated + DATED_BEFORE >= sent && *dated <= sent + DATED_WITHIN).map(|dated| (dated.abs_diff(sent), i))).min().map(|(_, i)| i),
            // No time to go by: only when nothing else could be meant.
            None => match (alike.next(), alike.next()) {
                (Some((i, _)), None) => Some(i),
                _ => None,
            },
        };
        if let Some(i) = chosen {
            record.clone_from(&written[i].2);
            upto = i;
        }
    }
}

/// Whether a saved event is a reply of the chat's own with no time, and none has been looked for.
pub fn undated(event: &Value) -> bool {
    event["kind"] == "assistant_text" && event["parent"].is_null() && event["at"].is_null() && event["at_sought"].is_null()
}

/// When each of `blocks` (replies' block ids) was said, by the records in `transcripts`: a chat's sessions, oldest first. A
/// block id starts with its message's id when it was heard live, and with its record's when it was read back. None when none
/// of them could be read.
pub fn reply_dates(blocks: &[String], transcripts: &[PathBuf]) -> Option<HashMap<String, u64>> {
    let id_of = |block: &str| block.rsplit_once(':').map(|(id, _)| id.to_string());
    let wanted: HashSet<String> = blocks.iter().filter_map(|b| id_of(b)).collect();
    let mut written: HashMap<String, u64> = HashMap::new();
    // An id that comes back after another message's records is two messages', and dates neither. A record written again (a
    // session that goes on from another copies them) is not another one.
    let (mut seen, mut shared) = (HashSet::new(), HashSet::new());
    let (mut open, mut closed) = (None::<String>, HashSet::new());
    let (mut read, mut line) = (false, Vec::new());
    for transcript in transcripts {
        let Ok(file) = std::fs::File::open(transcript) else { continue };
        let mut reader = BufReader::new(file);
        read = true;
        // A line at a time into one buffer: a transcript can be larger than memory should hold. Most of it is what tools
        // returned, which doesn't say "assistant" in quotes and isn't parsed.
        loop {
            line.clear();
            match reader.read_until(b'\n', &mut line) {
                Ok(0) => break,
                Ok(_) => {}
                // Half read is not looked through.
                Err(_) => return None,
            }
            if !std::str::from_utf8(&line).is_ok_and(|l| l.contains("\"assistant\"")) {
                continue;
            }
            let Ok(r) = serde_json::from_slice::<Value>(&line) else { continue };
            if r["type"] != "assistant" || r["isSidechain"] == true || r["uuid"].as_str().is_some_and(|uuid| !seen.insert(uuid.to_string())) {
                continue;
            }
            if let Some(id) = r["message"]["id"].as_str().filter(|id| open.as_deref() != Some(id)) {
                closed.extend(open.replace(id.to_string()).filter(|before| wanted.contains(before)));
                if closed.contains(id) {
                    shared.insert(id.to_string());
                }
            }
            let Some(at) = r["timestamp"].as_str().and_then(iso_ms) else { continue };
            // A message is written as a record per block: its words' record says when they were said.
            if !r["message"]["content"].as_array().is_some_and(|blocks| blocks.iter().any(|b| b["type"] == "text")) {
                continue;
            }
            for id in [r["uuid"].as_str(), r["message"]["id"].as_str()].into_iter().flatten().filter(|id| wanted.contains(*id)) {
                written.insert(id.to_string(), at);
            }
        }
    }
    written.retain(|id, _| !shared.contains(id));
    read.then(|| blocks.iter().filter_map(|b| Some((b.clone(), *written.get(&id_of(b)?)?))).collect())
}

/// Puts those times on a saved chat's undated replies, and marks each with none as looked for, so that the transcripts aren't
/// read again for it at every opening.
pub fn date_events(events: &mut [Value], times: &HashMap<String, u64>) {
    for event in events.iter_mut().filter(|e| undated(e)) {
        match event["block_id"].as_str().and_then(|b| times.get(b)).copied() {
            Some(at) => event["at"] = at.into(),
            None => event["at_sought"] = true.into(),
        }
    }
}

/// What the notes in front of a message tell its chat of widgets: that it can draw them, that it no longer can, or nothing.
fn told_of_widgets(message: &Value) -> Option<bool> {
    let content = &message["message"]["content"];
    let text = content.as_str().or_else(|| content.as_array()?.iter().find_map(|b| b["text"].as_str()))?;
    let notes = &text[..text.len() - without_lantern_note(text).len()];
    let last = |start: &str| notes.rfind(start);
    let on = last(crate::widgets::NOTE_ON_START).max(last(crate::widgets::NOTE_ON_START_BEFORE));
    let off = last(crate::widgets::NOTE_OFF_START);
    (on.is_some() || off.is_some()).then_some(on > off)
}

/// Rebuilds a session's UI events by feeding its transcript through the live stream parser.
pub fn replay(path: &Path) -> Replay {
    let mut parser = StreamParser::default();
    // As they were drawn when they were written: only by a chat that had been told it can.
    parser.draws_widgets(false);
    let mut events = Vec::new();
    for r in records(path) {
        // A Stop hook's feedback is written as meta, but it splits the answer from what Claude did for the hook.
        if r["type"] == "user" && r["isMeta"] == true && r["isSidechain"] != true {
            if let Some(text) = crate::hooks::stop_feedback(&r["message"]) {
                events.push(UiEvent::UserText { text, at: r["timestamp"].as_str().and_then(iso_ms), sent_by: None, images: 0, record: None });
                continue;
            }
        }
        if !in_conversation(&r) {
            continue;
        }
        // Where the conversation was compacted (by /compact, or by Claude Code when the context was full): the chat marks the
        // place. What it kept of the turns before is written again after this, as the summary, which isn't shown.
        if r["type"] == "system" && r["subtype"] == "compact_boundary" {
            events.push(UiEvent::Compacted);
            continue;
        }
        let mid_turn = mid_turn_prompt(&r);
        if r["type"] == "user" || mid_turn.is_some() {
            if let Some(draws) = told_of_widgets(mid_turn.as_ref().unwrap_or(&r)) {
                parser.draws_widgets(draws);
            }
        }
        if let Some((text, images)) = replayed_prompt(mid_turn.as_ref().unwrap_or(&r)) {
            let record = if images > 0 { picture_id(&r) } else { None };
            events.push(UiEvent::UserText { text, at: r["timestamp"].as_str().and_then(iso_ms), sent_by: None, images, record });
            continue;
        }
        let line = match r["type"].as_str() {
            // One transcript record per content block; give each its own message id so text blocks don't merge.
            Some("assistant") => {
                let mut message = r["message"].clone();
                // A record whose message isn't an object (malformed) keeps it as it is.
                if let Some(obj) = message.as_object_mut() {
                    obj.insert("id".into(), r["uuid"].clone());
                }
                json!({"type": "assistant", "message": message, "parent_tool_use_id": null})
            }
            Some("user") => json!({"type": "user", "message": r["message"], "tool_use_result": r["toolUseResult"], "parent_tool_use_id": null}),
            _ => continue,
        };
        let said = r["timestamp"].as_str().and_then(iso_ms);
        for mut ev in parser.parse_line(&line.to_string()) {
            if let UiEvent::AssistantText { parent: None, at, .. } = &mut ev {
                *at = said;
            }
            // Work that ran off the stream (a workflow's agents, a background subagent): read from its transcripts
            // now, all of it, in its place.
            if let UiEvent::Offstream { tool_use_id, dir } = ev {
                let source = match dir {
                    Some(d) => crate::offstream::Source::Workflow { tool_use_id, dir: d.into() },
                    None => crate::offstream::Source::Agent { tool_use_id, subagents: path.with_extension("").join("subagents") },
                };
                events.extend(crate::offstream::read_once(source));
            } else {
                events.push(ev);
            }
        }
    }
    let last_prompt = events.iter().rposition(|e| matches!(e, UiEvent::UserText { .. })).unwrap_or(0);
    let edits_of = |events: &[UiEvent]| -> Vec<(String, Option<String>)> {
        events
            .iter()
            .filter_map(|e| match e {
                UiEvent::EditApplied { path, original, .. } => Some((path.clone(), original.clone())),
                _ => None,
            })
            .collect()
    };
    let before = edits_of(&events[..last_prompt]);
    let edits_before_last_turn = before.len();
    let edits = [before, edits_of(&events[last_prompt..])].concat();
    Replay { events, edits, edits_before_last_turn }
}

#[cfg(test)]
mod tests {
    /// Against a real transcript: LANTERN_TRANSCRIPT=<…/session.jsonl> cargo test real_replay -- --ignored --nocapture
    #[test]
    #[ignore]
    fn real_replay() {
        let path = std::path::PathBuf::from(std::env::var("LANTERN_TRANSCRIPT").expect("LANTERN_TRANSCRIPT"));
        let r = replay(&path);
        let offstream = r.events.iter().filter(|e| matches!(e, UiEvent::Offstream { .. })).count();
        let agents: Vec<String> = r.events.iter().filter_map(|e| if let UiEvent::AgentStarted { description, .. } = e { Some(description.clone()) } else { None }).collect();
        println!("events: {}\noffstream left: {offstream}\nagents: {agents:?}", r.events.len());
        assert_eq!(offstream, 0);
    }

    /// Pages a real transcript back to its first turn: LANTERN_TRANSCRIPT=<…/session.jsonl> cargo test real_paging -- --ignored --nocapture
    /// Every page must reference only steps it holds (a turn boundary that cut through a subagent's would show here), and the
    /// pages must add up to the whole replay.
    #[test]
    #[ignore]
    fn real_paging() {
        let path = std::path::PathBuf::from(std::env::var("LANTERN_TRANSCRIPT").expect("LANTERN_TRANSCRIPT"));
        let began = std::time::Instant::now();
        let all = replay(&path).events;
        println!("replay: {} events in {:?}", all.len(), began.elapsed());
        let full_bytes = serde_json::to_vec(&all).unwrap().len();
        let (mut before, mut pages, mut total, mut sizes) = (None, 0, 0usize, Vec::new());
        loop {
            let began = std::time::Instant::now();
            let p = page(all.clone(), before, PAGE_TURNS);
            let bytes = serde_json::to_vec(&p.events).unwrap().len();
            let mut started = std::collections::HashSet::new();
            let mut referenced = Vec::new();
            for e in &p.events {
                let v = serde_json::to_value(e).unwrap();
                let kind = v["kind"].as_str().unwrap_or_default().to_string();
                if kind == "tool_started" {
                    started.insert(v["tool_use_id"].as_str().unwrap_or_default().to_string());
                } else if kind == "advisor_started" {
                    started.insert(v["id"].as_str().unwrap_or_default().to_string());
                } else {
                    for key in ["tool_use_id", "parent"] {
                        if let Some(id) = v[key].as_str() {
                            referenced.push((kind.clone(), id.to_string()));
                        }
                    }
                }
            }
            let dangling: Vec<_> = referenced.iter().filter(|(_, id)| !started.contains(id)).collect();
            println!("page {pages}: {} events, {:.1} MB, hidden after: {}, dangling references: {} ({:?})", p.events.len(), bytes as f64 / 1e6, p.hidden, dangling.len(), began.elapsed());
            if !dangling.is_empty() {
                println!("  e.g. {:?}", &dangling[..dangling.len().min(5)]);
            }
            // The opening page carries the latest checklist forward from before it: that one is counted where it was written.
            let carried = usize::from(before.is_none() && p.hidden > 0 && matches!(p.events.first(), Some(UiEvent::Todos { .. })));
            total += p.events.len() - carried;
            sizes.push(bytes);
            pages += 1;
            if p.hidden == 0 {
                break;
            }
            before = Some(p.hidden);
        }
        println!("{pages} pages, {total} of {} events, all {:.1} MB, the first page {:.1} MB", all.len(), full_bytes as f64 / 1e6, sizes[0] as f64 / 1e6);
        assert_eq!(total, all.len());
    }

    use super::*;

    const FOLDER: &str = "/Users/me/src/acme-api";

    /// `turns` turns, each a message from the user and one reply ("u0", "a0", "u1", "a1"…), after a session start.
    fn turns(n: usize) -> Vec<UiEvent> {
        let mut events = vec![UiEvent::ContextUsed { tokens: 1 }];
        for i in 0..n {
            events.push(UiEvent::UserText { text: format!("u{i}"), at: None, sent_by: None, images: 0, record: None });
            events.push(UiEvent::AssistantText { parent: None, block_id: format!("a{i}"), text: format!("a{i}"), at: None });
        }
        events
    }

    fn users(p: &Page) -> Vec<String> {
        p.events.iter().filter_map(|e| if let UiEvent::UserText { text, .. } = e { Some(text.clone()) } else { None }).collect()
    }

    #[test]
    fn a_reopened_chats_checklist_survives_paging_but_an_older_page_never_brings_it_forward() {
        let plan = UiEvent::Todos { parent: None, items: vec![crate::ui_event::Todo { content: "Check it".into(), status: "pending".into(), active_form: "Checking it".into() }] };
        let mut events = turns(60);
        events.insert(3, plan.clone());
        let last = page(events.clone(), None, 25);
        assert_eq!(last.events.first(), Some(&plan));
        assert_eq!(last.hidden, 35);
        let older = page(events.clone(), Some(35), 25);
        assert!(!older.events.iter().any(|e| matches!(e, UiEvent::Todos { .. })));
        events.insert(5, UiEvent::ConversationReset);
        assert!(!page(events, None, 25).events.iter().any(|e| matches!(e, UiEvent::Todos { .. })));
    }

    /// A thread a coordinator suggested long ago still waits: it comes with the page the chat opens on, as it was last said.
    #[test]
    fn a_reopened_coordinators_suggestions_come_with_its_last_page_however_old() {
        let list = |ids: &[&str]| UiEvent::ThreadSuggestions { suggestions: ids.iter().map(|id| crate::orchestra::Suggested { id: id.to_string(), name: "n".into(), why: "w".into(), brief: "b".into() }).collect() };
        let lists = |p: &Page| p.events.iter().filter(|e| matches!(e, UiEvent::ThreadSuggestions { .. })).cloned().collect::<Vec<_>>();
        let mut events = turns(60);
        events.insert(3, list(&["s1"]));
        events.insert(9, list(&["s1", "s2"]));
        // A cleared conversation keeps them: they are the chat's, not its messages'.
        events.insert(12, UiEvent::ConversationReset);
        assert_eq!(lists(&page(events.clone(), None, 25)), vec![list(&["s1", "s2"])]);
        // The page has a later list of its own.
        let mut later = events.clone();
        later.push(list(&["s2"]));
        assert_eq!(lists(&page(later, None, 25)), vec![list(&["s2"])]);
        // None waits any more: nothing to bring.
        events.insert(20, list(&[]));
        assert!(lists(&page(events, None, 25)).is_empty());
    }

    #[test]
    fn the_first_page_is_the_last_turns_whole() {
        let p = page(turns(60), None, 25);
        assert_eq!(p.hidden, 35);
        assert_eq!(users(&p).first().map(String::as_str), Some("u35"));
        assert_eq!(users(&p).last().map(String::as_str), Some("u59"));
        // Each turn comes with its reply, and nothing of an earlier one.
        assert_eq!(p.events.len(), 50);
        assert!(matches!(p.events.first(), Some(UiEvent::UserText { .. })));
    }

    #[test]
    fn a_short_session_is_one_page_with_everything_in_it() {
        let p = page(turns(3), None, 25);
        assert_eq!(p.hidden, 0);
        assert_eq!(p.events.len(), 7);
        assert!(matches!(p.events.first(), Some(UiEvent::ContextUsed { .. })));
    }

    #[test]
    fn earlier_pages_run_back_to_the_start_without_gaps_or_overlap() {
        let all = turns(60);
        let last = page(all.clone(), None, 25);
        let mid = page(all.clone(), Some(last.hidden), 25);
        assert_eq!((users(&mid).first().map(String::as_str), users(&mid).last().map(String::as_str), mid.hidden), (Some("u10"), Some("u34"), 10));
        let first = page(all.clone(), Some(mid.hidden), 25);
        assert_eq!(first.hidden, 0);
        assert_eq!(users(&first).len(), 10);
        // The start of the session comes with the first turns.
        assert!(matches!(first.events.first(), Some(UiEvent::ContextUsed { .. })));
        assert_eq!(first.events.len() + mid.events.len() + last.events.len(), all.len());
    }

    #[test]
    fn a_page_of_long_turns_stops_at_its_event_budget_but_always_holds_one_whole_turn() {
        // 10 turns of 200 events each: a page takes the last two (400) and leaves the third (600) for Show earlier.
        let mut all = Vec::new();
        for i in 0..10 {
            all.push(UiEvent::UserText { text: format!("u{i}"), at: None, sent_by: None, images: 0, record: None });
            all.extend((0..199).map(|_| UiEvent::ContextUsed { tokens: 1 }));
        }
        let last = page(all.clone(), None, 25);
        assert_eq!((users(&last), last.hidden), (vec!["u8".to_string(), "u9".to_string()], 8));
        // Pages still run back to the start without gaps.
        let mut seen = last.events.len();
        let mut hidden = last.hidden;
        while hidden > 0 {
            let p = page(all.clone(), Some(hidden), 25);
            assert!(!p.events.is_empty());
            seen += p.events.len();
            hidden = p.hidden;
        }
        assert_eq!(seen, all.len());
        // One turn bigger than the budget still comes whole.
        let mut huge = vec![UiEvent::UserText { text: "big".into(), at: None, sent_by: None, images: 0, record: None }];
        huge.extend((0..900).map(|_| UiEvent::ContextUsed { tokens: 1 }));
        assert_eq!(page(huge, None, 25).events.len(), 901);
    }

    #[test]
    fn a_count_from_another_session_brings_nothing_instead_of_this_ones_last_turns() {
        assert_eq!(page(turns(3), Some(10), 25), Page { events: Vec::new(), hidden: 0 });
        assert_eq!(page(turns(3), Some(3), 25), Page { events: Vec::new(), hidden: 0 });
    }

    #[test]
    fn a_session_with_no_messages_pages_to_nothing_hidden() {
        let p = page(vec![UiEvent::ContextUsed { tokens: 1 }], None, 25);
        assert_eq!((p.hidden, p.events.len()), (0, 1));
        assert_eq!(page(Vec::new(), Some(3), 25), Page { events: Vec::new(), hidden: 0 });
    }

    fn rec(v: Value) -> String {
        v.to_string()
    }

    /// A terminal session: string prompts, injected meta content, a command tag, an edit and a text reply.
    fn terminal_session() -> String {
        [
            rec(json!({"type": "queue-operation", "sessionId": "s1"})),
            rec(json!({"type": "user", "cwd": FOLDER, "entrypoint": "cli", "uuid": "u1", "message": {"role": "user", "content": "Add retries to fetchJson\nfor transient errors"}})),
            rec(json!({"type": "user", "cwd": FOLDER, "entrypoint": "cli", "isMeta": true, "uuid": "u2", "message": {"role": "user", "content": [{"type": "text", "text": "Base directory for this skill: …"}]}})),
            rec(json!({"type": "assistant", "cwd": FOLDER, "entrypoint": "cli", "uuid": "a1", "message": {"id": "msg_1", "role": "assistant", "content": [{"type": "text", "text": "I'll add retries."}]}})),
            rec(json!({"type": "assistant", "cwd": FOLDER, "entrypoint": "cli", "uuid": "a2", "message": {"id": "msg_1", "role": "assistant", "content": [{"type": "tool_use", "id": "t1", "name": "Edit", "input": {"file_path": "/Users/me/src/acme-api/retry.ts", "old_string": "a", "new_string": "b"}}]}})),
            rec(json!({"type": "user", "cwd": FOLDER, "entrypoint": "cli", "uuid": "u3", "message": {"role": "user", "content": [{"type": "tool_result", "tool_use_id": "t1", "content": "updated"}]}, "toolUseResult": {"filePath": "/Users/me/src/acme-api/retry.ts", "originalFile": "a\n", "structuredPatch": [{"oldStart": 1, "oldLines": 1, "newStart": 1, "newLines": 1, "lines": ["-a", "+b"]}]}})),
            "this line is not json".to_string(),
            rec(json!({"type": "user", "cwd": FOLDER, "entrypoint": "cli", "uuid": "u4", "message": {"role": "user", "content": "<command-name>/clear</command-name>"}})),
            rec(json!({"type": "assistant", "cwd": FOLDER, "entrypoint": "cli", "uuid": "a3", "message": {"id": "msg_1", "role": "assistant", "content": [{"type": "text", "text": "Done."}]}})),
            rec(json!({"type": "user", "cwd": FOLDER, "entrypoint": "cli", "uuid": "u5", "isSidechain": true, "message": {"role": "user", "content": "subagent prompt"}})),
            rec(json!({"type": "user", "cwd": FOLDER, "entrypoint": "cli", "uuid": "u6", "message": {"role": "user", "content": [{"type": "text", "text": "Now run the tests"}]}})),
        ]
        .join("\n")
    }

    fn setup(files: &[(&str, String)]) -> tempfile::TempDir {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path().join(encode_folder(Path::new(FOLDER)));
        std::fs::create_dir_all(&dir).unwrap();
        for (i, (name, body)) in files.iter().enumerate() {
            let p = dir.join(format!("{name}.jsonl"));
            std::fs::write(&p, body).unwrap();
            let t = std::time::SystemTime::UNIX_EPOCH + std::time::Duration::from_secs(1_000 + i as u64);
            std::fs::File::options().write(true).open(&p).unwrap().set_modified(t).unwrap();
        }
        root
    }

    #[test]
    fn encodes_folder_like_claude_code() {
        assert_eq!(encode_folder(Path::new("/Users/me/src/acme-api")), "-Users-me-src-acme-api");
        assert_eq!(encode_folder(Path::new("/tmp/claude-501/-Users-x/my.app")), "-tmp-claude-501--Users-x-my-app");
    }

    #[test]
    fn validates_ids() {
        assert!(valid_id("0e08e6a5-357d-42eb-9b29-1fa38cbe1e5c"));
        assert!(!valid_id("../etc/passwd"));
        assert!(!valid_id(""));
    }

    #[test]
    fn lists_user_sessions_newest_first_with_titles() {
        let app = rec(json!({"type": "user", "cwd": FOLDER, "entrypoint": "sdk-cli", "uuid": "x", "message": {"role": "user", "content": [{"type": "text", "text": "Fix the login redirect"}]}}));
        let plugin = rec(json!({"type": "user", "cwd": FOLDER, "entrypoint": "sdk-py", "uuid": "y", "message": {"role": "user", "content": "Review this change for security vulnerabilities."}}));
        let empty = rec(json!({"type": "queue-operation"}));
        let other_folder = rec(json!({"type": "user", "cwd": "/elsewhere", "entrypoint": "cli", "uuid": "z", "message": {"role": "user", "content": "hi"}}));
        let root = setup(&[("aaaa-1", terminal_session()), ("bbbb-2", app), ("cccc-3", plugin), ("dddd-4", empty), ("eeee-5", other_folder)]);
        let sessions = list_sessions(root.path(), Path::new(FOLDER), &HashMap::new(), &HashMap::new());
        let ids: Vec<&str> = sessions.iter().map(|s| s.id.as_str()).collect();
        assert_eq!(ids, vec!["bbbb-2", "aaaa-1"]);
        assert_eq!(sessions[0].title, "Fix the login redirect");
        assert_eq!(sessions[1].title, "Add retries to fetchJson");
        assert_eq!(sessions[1].prompts, 2);
        assert_eq!(sessions[0].updated_ms, 1_001_000);
    }

    #[test]
    fn recent_folders_are_real_user_folders_newest_first() {
        let root = tempfile::tempdir().unwrap();
        // Not in the system temp dir: recent_folders leaves those out.
        let work = tempfile::tempdir_in(crate::scratch_dir()).unwrap();
        let scratch = tempfile::tempdir().unwrap();
        let (older, newer, automation) = (work.path().join("older"), work.path().join("my.app"), work.path().join("bot"));
        for f in [&older, &newer, &automation] {
            std::fs::create_dir_all(f).unwrap();
        }
        let session = |cwd: &Path, ep: &str, secs: u64| {
            let dir = root.path().join(encode_folder(cwd));
            std::fs::create_dir_all(&dir).unwrap();
            let p = dir.join(format!("s{secs}.jsonl"));
            std::fs::write(&p, rec(json!({"type": "user", "cwd": cwd.to_str().unwrap(), "entrypoint": ep, "message": {"role": "user", "content": "hi"}}))).unwrap();
            let t = std::time::SystemTime::UNIX_EPOCH + std::time::Duration::from_secs(secs);
            std::fs::File::options().write(true).open(&p).unwrap().set_modified(t).unwrap();
        };
        session(&older, "cli", 1_000);
        session(&newer, "sdk-cli", 2_000);
        session(&automation, "sdk-py", 3_000);
        session(Path::new("/gone/folder"), "cli", 4_000);
        session(scratch.path(), "cli", 5_000);
        let recent = recent_folders(root.path(), 10);
        let paths: Vec<&str> = recent.iter().map(|r| r.path.as_str()).collect();
        // The real path comes back even though "my.app" was encoded as "my-app".
        assert_eq!(paths, vec![newer.to_str().unwrap(), older.to_str().unwrap()]);
        assert_eq!(recent[0].updated_ms, 2_000_000);
        assert_eq!(recent_folders(root.path(), 1).len(), 1);
        assert!(recent_folders(&root.path().join("missing"), 10).is_empty());
    }

    #[test]
    fn an_agents_worktree_is_not_a_recent_folder_or_a_session_folder() {
        let root = tempfile::tempdir().unwrap();
        let session = |cwd: &str, secs: u64| {
            let dir = root.path().join(encode_folder(Path::new(cwd)));
            std::fs::create_dir_all(&dir).unwrap();
            let p = dir.join(format!("s{secs}.jsonl"));
            std::fs::write(&p, rec(json!({"type": "user", "cwd": cwd, "entrypoint": "sdk-cli", "message": {"role": "user", "content": "hi"}}))).unwrap();
        };
        let worker = "/Users/me/Library/Application Support/io.github.alyakan.lantern/worktrees/lantern/fix-w3";
        let subagent = "/Users/me/dev/lantern/.claude/worktrees/agent-a1b2";
        session(worker, 1);
        session(subagent, 2);
        session("/Users/me/dev/lantern", 3);
        let recent: Vec<String> = recent_user_folders(root.path()).into_iter().map(|r| r.path).collect();
        assert_eq!(recent, vec!["/Users/me/dev/lantern".to_string()]);
        let known: Vec<String> = session_folders(root.path()).into_iter().map(|f| f.path).collect();
        assert_eq!(known, vec!["/Users/me/dev/lantern".to_string()]);
    }

    #[test]
    fn agent_folders_are_found_by_their_path() {
        assert!(is_agent_folder("/Users/me/Library/Application Support/io.github.alyakan.lantern/worktrees/lantern/fix-w3"));
        assert!(is_agent_folder("/Users/me/Library/Application Support/io.github.alyakan.lantern/worktrees/lantern/fix-w3/packages/app"));
        assert!(is_agent_folder("/Users/me/dev/lantern/.claude/worktrees/agent-a1b2"));
        // Other folders named "worktrees", and a project that only has "worktrees" in a name, are the user's own.
        assert!(!is_agent_folder("/Users/me/dev/worktrees/lantern"));
        assert!(!is_agent_folder("/Users/me/dev/lantern-worktrees/app"));
        assert!(!is_agent_folder("/Users/me/Library/Application Support/io.github.alyakan.lantern"));
        assert!(!is_agent_folder("/Users/me/dev/lantern"));
    }

    #[test]
    fn a_reopened_chat_shows_where_it_was_compacted() {
        // As Claude Code writes it: the boundary, then the summary (not shown), then the conversation goes on.
        let before = rec(json!({"type": "user", "cwd": FOLDER, "entrypoint": "cli", "uuid": "u1", "message": {"role": "user", "content": "Fix the build"}}));
        let boundary = rec(json!({"type": "system", "subtype": "compact_boundary", "content": "Conversation compacted", "cwd": FOLDER, "uuid": "b1", "compactMetadata": {"trigger": "manual", "preTokens": 222795}}));
        let summary = rec(json!({"type": "user", "cwd": FOLDER, "entrypoint": "cli", "uuid": "s", "isCompactSummary": true, "isVisibleInTranscriptOnly": true,
            "message": {"role": "user", "content": "This session is being continued from a previous conversation that ran out of context."}}));
        let after = rec(json!({"type": "user", "cwd": FOLDER, "entrypoint": "cli", "uuid": "u2", "message": {"role": "user", "content": "Carry on"}}));
        let root = setup(&[("cccc-3", format!("{before}\n{boundary}\n{summary}\n{after}"))]);
        let path = transcript_path(root.path(), Path::new(FOLDER), "cccc-3").unwrap();
        let order: Vec<String> = replay(&path).events.into_iter().filter_map(|e| match e {
            UiEvent::UserText { text, .. } => Some(text),
            UiEvent::Compacted => Some("compacted".into()),
            _ => None,
        }).collect();
        assert_eq!(order, ["Fix the build", "compacted", "Carry on"]);
    }

    #[test]
    fn compaction_summaries_are_not_prompts() {
        let summary = rec(json!({"type": "user", "cwd": FOLDER, "entrypoint": "cli", "uuid": "s", "isCompactSummary": true, "isVisibleInTranscriptOnly": true,
            "message": {"role": "user", "content": "This session is being continued from a previous conversation that ran out of context."}}));
        let after = rec(json!({"type": "user", "cwd": FOLDER, "entrypoint": "cli", "uuid": "u9", "message": {"role": "user", "content": "Carry on"}}));
        let root = setup(&[("aaaa-1", format!("{}\n{summary}\n{after}", terminal_session()))]);
        let path = transcript_path(root.path(), Path::new(FOLDER), "aaaa-1").unwrap();
        let prompts: Vec<String> = replay(&path).events.into_iter().filter_map(|e| if let UiEvent::UserText { text, .. } = e { Some(text) } else { None }).collect();
        assert_eq!(prompts.last().map(String::as_str), Some("Carry on"));
        assert!(!prompts.iter().any(|p| p.contains("being continued")), "{prompts:?}");
        assert_eq!(list_sessions(root.path(), Path::new(FOLDER), &HashMap::new(), &HashMap::new())[0].prompts, 3);

        // A session that starts from a summary (e.g. resumed after compaction) isn't titled by it.
        let root = setup(&[("bbbb-2", format!("{summary}\n{after}"))]);
        assert_eq!(list_sessions(root.path(), Path::new(FOLDER), &HashMap::new(), &HashMap::new())[0].title, "Carry on");
    }

    #[test]
    #[ignore]
    fn real_recent_folders() {
        let root = PathBuf::from(std::env::var("HOME").unwrap()).join(".claude/projects");
        let started = std::time::Instant::now();
        let recent = recent_folders(&root, 8);
        eprintln!("{:?} in {:?}", recent.iter().map(|r| &r.path).collect::<Vec<_>>(), started.elapsed());
        assert!(!recent.is_empty());
    }

    #[test]
    fn a_session_that_cds_into_a_subfolder_is_still_listed() {
        let moved = rec(json!({"type": "user", "cwd": format!("{FOLDER}/src"), "entrypoint": "cli", "uuid": "u7", "message": {"role": "user", "content": "And the docs"}}));
        let root = setup(&[("aaaa-1", format!("{}\n{moved}", terminal_session()))]);
        let sessions = list_sessions(root.path(), Path::new(FOLDER), &HashMap::new(), &HashMap::new());
        assert_eq!(sessions.len(), 1);
        assert_eq!(sessions[0].prompts, 3);
    }

    #[test]
    fn a_prompt_with_pictures_names_its_chat_by_its_words() {
        assert_eq!(title_of("what is this [Image #1]"), "what is this");
        assert_eq!(title_of("[Image #1] against [Image #12]"), "against");
        assert_eq!(title_of("[Image #1] [Image #2]"), "Picture");
        // Anything else in brackets is the user's own.
        assert_eq!(title_of("fix [Image #x] and [1]"), "fix [Image #x] and [1]");
    }

    #[test]
    fn titles_come_from_a_rename_then_claude_codes_title_then_lanterns_then_the_prompt() {
        let ai = rec(json!({"type": "ai-title", "aiTitle": "Retry transient errors", "sessionId": "x"}));
        let renamed = rec(json!({"type": "custom-title", "customTitle": "Retries", "sessionId": "x"}));
        let root = setup(&[("aaaa-1", format!("{}\n{ai}", terminal_session())), ("bbbb-2", format!("{}\n{ai}\n{renamed}", terminal_session())), ("cccc-3", terminal_session())]);
        let ours = HashMap::from([("cccc-3".to_string(), "Made by Lantern".to_string()), ("aaaa-1".to_string(), "Not used".to_string())]);
        let by_id = |id: &str| list_sessions(root.path(), Path::new(FOLDER), &ours, &HashMap::new()).into_iter().find(|s| s.id == id).unwrap().title;
        assert_eq!(by_id("aaaa-1"), "Retry transient errors");
        assert_eq!(by_id("bbbb-2"), "Retries");
        assert_eq!(by_id("cccc-3"), "Made by Lantern");
        assert_eq!(list_sessions(root.path(), Path::new(FOLDER), &HashMap::new(), &HashMap::new()).into_iter().find(|s| s.id == "cccc-3").unwrap().title, "Add retries to fetchJson");
        // A name the user gave in Lantern beats Claude Code's own titles, and the one Lantern made.
        let renamed = HashMap::from([("aaaa-1".to_string(), "Our name".to_string()), ("bbbb-2".to_string(), "Our other name".to_string())]);
        let by_renamed = |id: &str| list_sessions(root.path(), Path::new(FOLDER), &ours, &renamed).into_iter().find(|s| s.id == id).unwrap().title;
        assert_eq!(by_renamed("aaaa-1"), "Our name");
        assert_eq!(by_renamed("bbbb-2"), "Our other name");
        assert_eq!(transcript_title(&root.path().join(encode_folder(Path::new(FOLDER))).join("bbbb-2.jsonl")).as_deref(), Some("Retries"));
    }

    #[test]
    fn reads_transcript_timestamps() {
        assert_eq!(iso_ms("1970-01-01T00:00:01.5Z"), Some(1500));
        assert_eq!(iso_ms("2026-09-28T18:40:24.309Z"), Some(1_790_620_824_309));
        assert_eq!(iso_ms("2024-02-29T00:00:00Z"), Some(1_709_164_800_000));
        assert_eq!(iso_ms("yesterday"), None);
    }

    #[test]
    fn long_titles_are_trimmed() {
        let long = "x".repeat(200);
        let body = rec(json!({"type": "user", "cwd": FOLDER, "entrypoint": "cli", "uuid": "u", "message": {"role": "user", "content": long}}));
        let root = setup(&[("aaaa", body)]);
        let title = &list_sessions(root.path(), Path::new(FOLDER), &HashMap::new(), &HashMap::new())[0].title;
        assert_eq!(title.chars().count(), TITLE_MAX + 1);
        assert!(title.ends_with('…'));
    }

    #[test]
    fn falls_back_to_matching_cwd_when_the_folder_name_differs() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path().join("some-other-name");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("abcd.jsonl"), terminal_session()).unwrap();
        assert_eq!(list_sessions(root.path(), Path::new(FOLDER), &HashMap::new(), &HashMap::new()).len(), 1);
        assert!(list_sessions(root.path(), Path::new("/nowhere"), &HashMap::new(), &HashMap::new()).is_empty());
    }

    #[test]
    fn replays_prompts_steps_edits_and_replies() {
        let root = setup(&[("aaaa-1", terminal_session())]);
        let path = transcript_path(root.path(), Path::new(FOLDER), "aaaa-1").unwrap();
        let r = replay(&path);
        let kinds: Vec<String> = r.events.iter().map(|e| serde_json::to_value(e).unwrap()["kind"].as_str().unwrap().to_string()).collect();
        assert_eq!(kinds, vec!["user_text", "assistant_text", "tool_started", "edit_applied", "tool_finished", "assistant_text", "user_text"]);
        assert_eq!(r.events[0], UiEvent::UserText { text: "Add retries to fetchJson\nfor transient errors".into(), at: None, sent_by: None, images: 0, record: None });
        let blocks: Vec<&str> = r.events.iter().filter_map(|e| match e {
            UiEvent::AssistantText { block_id, .. } => Some(block_id.as_str()),
            _ => None,
        }).collect();
        assert_eq!(blocks.len(), 2);
        assert_ne!(blocks[0], blocks[1], "text blocks of one message must not share a block id");
        assert_eq!(r.edits, vec![("/Users/me/src/acme-api/retry.ts".to_string(), Some("a\n".to_string()))]);
    }

    fn written(lines: &[serde_json::Value]) -> (tempfile::TempDir, std::path::PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("s.jsonl");
        std::fs::write(&path, lines.iter().map(|l| l.to_string()).collect::<Vec<_>>().join("\n")).unwrap();
        (dir, path)
    }

    fn dated(uuid: &str, message_id: &str, text: &str, at: &str) -> serde_json::Value {
        serde_json::json!({"type": "assistant", "uuid": uuid, "timestamp": at, "message": {"id": message_id, "role": "assistant", "content": [{"type": "text", "text": text}]}})
    }

    fn reply_times(events: &[UiEvent]) -> Vec<Option<u64>> {
        events.iter().filter_map(|e| if let UiEvent::AssistantText { at, .. } = e { Some(*at) } else { None }).collect()
    }

    #[test]
    fn a_replayed_reply_has_its_records_time() {
        let (_dir, path) = written(&[
            serde_json::json!({"type": "user", "uuid": "u1", "timestamp": "2026-01-02T10:00:00.000Z", "message": {"role": "user", "content": "Add a retry."}}),
            dated("a1", "m1", "Looking.", "2026-01-02T10:00:05.000Z"),
            dated("a2", "m2", "Done.", "2026-01-02T10:01:00.000Z"),
            serde_json::json!({"type": "assistant", "uuid": "a3", "message": {"id": "m3", "role": "assistant", "content": [{"type": "text", "text": "Undated."}]}}),
        ]);
        assert_eq!(reply_times(&replay(&path).events), vec![iso_ms("2026-01-02T10:00:05.000Z"), iso_ms("2026-01-02T10:01:00.000Z"), None]);
    }

    /// A chat saved before replies were dated: its replies take their records' times, by the id they were said under, live (the
    /// message's) or read back (the record's). A time already there stays, and one the transcript doesn't have stays unknown.
    #[test]
    fn a_saved_chats_replies_take_their_times_from_its_transcript() {
        let (_dir, path) = written(&[
            dated("a1", "m1", "One.", "2026-01-02T10:00:05.000Z"),
            dated("a2", "m2", "Two.", "2026-01-02T10:01:00.000Z"),
        ]);
        let said = |block: &str, at: Option<u64>| UiEvent::AssistantText { parent: None, block_id: block.into(), text: "x".into(), at };
        let mut kept: Vec<serde_json::Value> = [said("m1:0", None), said("a2:0", None), said("m2:0", Some(5)), said("gone:0", None)].iter().map(crate::conversations::encode).collect();
        on_opening(&mut kept, std::slice::from_ref(&path));
        let events: Vec<UiEvent> = kept.into_iter().map(|e| serde_json::from_value(e).unwrap()).collect();
        assert_eq!(reply_times(&events), vec![iso_ms("2026-01-02T10:00:05.000Z"), iso_ms("2026-01-02T10:01:00.000Z"), Some(5), None]);
    }

    fn said_live(block: &str) -> serde_json::Value {
        crate::conversations::encode(&UiEvent::AssistantText { parent: None, block_id: block.into(), text: "x".into(), at: None })
    }

    fn times_of(events: &[serde_json::Value]) -> Vec<Option<u64>> {
        events.iter().map(|e| e["at"].as_u64()).collect()
    }

    /// What opening a saved chat does with its sessions' transcripts.
    fn on_opening(events: &mut [serde_json::Value], transcripts: &[std::path::PathBuf]) {
        let blocks: Vec<String> = events.iter().filter(|e| undated(e)).filter_map(|e| e["block_id"].as_str().map(String::from)).collect();
        if let Some(times) = reply_dates(&blocks, transcripts) {
            date_events(events, &times);
        }
    }

    /// What was said on a session before this one (Continue fresh, a provider switch) is in that one's transcript. A session
    /// that goes on from another copies its records, which is no second message.
    #[test]
    fn an_earlier_sessions_replies_take_their_times_too() {
        let one = dated("a1", "m1", "One.", "2026-01-02T10:00:05.000Z");
        let (_dir, earlier) = written(&[dated("a0", "m0", "Zero.", "2026-01-02T09:00:00.000Z"), one.clone()]);
        let (_dir2, current) = written(&[dated("a2", "m2", "Two.", "2026-01-02T11:00:00.000Z"), one, dated("a3", "m3", "Three.", "2026-01-02T11:01:00.000Z")]);
        let mut events: Vec<_> = ["m0:0", "m1:0", "m2:0", "m3:0"].map(said_live).into();
        on_opening(&mut events, &[earlier, current]);
        assert_eq!(times_of(&events), ["2026-01-02T09:00:00.000Z", "2026-01-02T10:00:05.000Z", "2026-01-02T11:00:00.000Z", "2026-01-02T11:01:00.000Z"].map(iso_ms).to_vec());
    }

    /// A reply no transcript has is looked for once, not at every opening; one that comes undated later still is. The mark costs
    /// the reply nothing.
    #[test]
    fn a_reply_no_transcript_has_is_looked_for_once() {
        let (_dir, path) = written(&[dated("a1", "m1", "One.", "2026-01-02T10:00:05.000Z")]);
        let mut events = vec![said_live("gone:0")];
        on_opening(&mut events, std::slice::from_ref(&path));
        assert!(!events.iter().any(undated), "{events:?}");
        assert!(matches!(serde_json::from_value::<UiEvent>(events[0].clone()), Ok(UiEvent::AssistantText { at: None, .. })));
        events.push(said_live("m1:0"));
        assert_eq!(events.iter().filter(|e| undated(e)).count(), 1);
        on_opening(&mut events, &[path]);
        assert_eq!(times_of(&events), vec![None, iso_ms("2026-01-02T10:00:05.000Z")]);
    }

    /// With no transcript to read (moved, or another agent's session), the one look isn't spent.
    #[test]
    fn with_no_transcript_read_nothing_is_marked() {
        let dir = tempfile::tempdir().unwrap();
        let mut events = vec![said_live("m1:0")];
        on_opening(&mut events, &[dir.path().join("gone.jsonl")]);
        assert!(events.iter().all(undated), "{events:?}");
    }

    /// An endpoint can name two messages the same: neither's time is the other's, so the id dates none. A message written as
    /// several records, with a tool's result between, or a record written twice, is still one message.
    #[test]
    fn an_id_two_messages_share_dates_neither() {
        let result = serde_json::json!({"type": "user", "uuid": "r1", "timestamp": "2026-01-02T10:00:07.000Z", "message": {"role": "user", "content": [{"type": "tool_result", "tool_use_id": "t", "content": "ok"}]}});
        let more = serde_json::json!({"type": "assistant", "uuid": "a2b", "timestamp": "2026-01-02T10:00:08.000Z", "message": {"id": "m2", "role": "assistant", "content": [{"type": "tool_use", "id": "t", "name": "Read", "input": {}}]}});
        let (_dir, path) = written(&[
            dated("a1", "m1", "One.", "2026-01-02T10:00:05.000Z"),
            dated("a2", "m2", "Two.", "2026-01-02T10:00:06.000Z"),
            result,
            more,
            dated("a2", "m2", "Two.", "2026-01-02T10:00:06.000Z"),
            dated("a3", "m1", "Three.", "2026-01-02T10:00:20.000Z"),
        ]);
        let mut events: Vec<_> = ["m1:0", "m2:0", "a1:0", "a3:0"].map(said_live).into();
        on_opening(&mut events, std::slice::from_ref(&path));
        let at = |t: &str| iso_ms(t);
        assert_eq!(times_of(&events), vec![None, at("2026-01-02T10:00:06.000Z"), at("2026-01-02T10:00:05.000Z"), at("2026-01-02T10:00:20.000Z")]);
    }

    /// A coordinator's update is a card again when its chat is read back, and its block is never shown as words.
    #[test]
    fn a_replayed_reply_keeps_its_card() {
        let reply = "<highlights>\nheadline: The login form is merged.\ndone: Login form: 48 tests pass\n</highlights>\nAll of it.";
        let lines = [
            serde_json::json!({"type": "user", "uuid": "u1", "message": {"role": "user", "content": "How is it going?"}}),
            serde_json::json!({"type": "assistant", "uuid": "a1", "message": {"id": "m1", "role": "assistant", "content": [{"type": "text", "text": reply}]}}),
        ];
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("s.jsonl");
        std::fs::write(&path, lines.map(|l| l.to_string()).join("\n")).unwrap();
        let events = replay(&path).events;
        let card = events.iter().find_map(|e| if let UiEvent::Highlights { block_id, card } = e { Some((block_id, card)) } else { None }).expect("a card");
        assert_eq!((card.1.headline.as_str(), card.1.lines.len()), ("The login form is merged.", 1));
        assert!(events.contains(&UiEvent::AssistantText { parent: None, block_id: card.0.clone(), text: "All of it.".into(), at: None }), "{events:?}");
    }

    /// A chat's widgets are read back as they were drawn: after it was told it can draw them, and not once it was told it can't.
    #[test]
    fn a_replayed_widget_is_words_where_the_chat_was_not_told_of_them() {
        let user = |n: usize, text: String| serde_json::json!({"type": "user", "uuid": format!("u{n}"), "message": {"role": "user", "content": text}});
        let reply = |n: usize| serde_json::json!({"type": "assistant", "uuid": format!("a{n}"), "message": {"id": format!("m{n}"), "role": "assistant", "content": [{"type": "text", "text": "```widget\ntitle=\"Plan\"\n<p>Sign the app</p>\n```"}]}});
        let note = |on: bool| crate::widgets::note(on, true);
        let before = note(true).replace(crate::widgets::NOTE_ON_START, crate::widgets::NOTE_ON_START_BEFORE);
        let lines = [
            user(1, "a deck, please".into()), reply(1),
            user(2, format!("{}\n\nnow?", note(true))), reply(2),
            user(3, "and again".into()), reply(3),
            user(4, format!("{}\n\nnow?", note(false))), reply(4),
            user(5, format!("[Lantern note: moved]\n\n{before}\n\nnow?")), reply(5),
        ];
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("s.jsonl");
        std::fs::write(&path, lines.map(|l| l.to_string()).join("\n")).unwrap();
        let events = replay(&path).events;
        let drawn: Vec<bool> = (1..=5).map(|n| events.iter().any(|e| matches!(e, UiEvent::Widgets { block_id, .. } if block_id.starts_with(&format!("a{n}:"))))).collect();
        assert_eq!(drawn, [false, true, true, false, true]);
        // Its words are there either way, and never its HTML.
        let said: Vec<&str> = events.iter().filter_map(|e| if let UiEvent::AssistantText { text, .. } = e { Some(text.as_str()) } else { None }).collect();
        assert!(said.len() == 5 && said.iter().all(|t| t.contains("Sign the app") && !t.contains("<p>")), "{said:?}");
    }

    /// A reply's widgets are drawn again when its chat is read back, and one the user wrote stays words.
    #[test]
    fn a_replayed_reply_keeps_its_widgets() {
        let reply = "```widget\ntitle=\"Plan\"\n<p>Sign the app</p>\n```";
        let lines = [
            serde_json::json!({"type": "user", "uuid": "u1", "message": {"role": "user", "content": format!("{}\n\n{reply}", crate::widgets::note(true, true))}}),
            serde_json::json!({"type": "assistant", "uuid": "a1", "message": {"id": "m1", "role": "assistant", "content": [{"type": "text", "text": reply}]}}),
        ];
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("s.jsonl");
        std::fs::write(&path, lines.map(|l| l.to_string()).join("\n")).unwrap();
        let events = replay(&path).events;
        let (block, parts) = events.iter().find_map(|e| if let UiEvent::Widgets { block_id, parts } = e { Some((block_id, parts)) } else { None }).expect("widgets");
        let words: String = parts.iter().map(|p| p.text.as_str()).collect();
        assert!(events.contains(&UiEvent::AssistantText { parent: None, block_id: block.clone(), text: words, at: None }), "{events:?}");
        assert!(events.iter().any(|e| matches!(e, UiEvent::UserText { text, .. } if text == reply)), "{events:?}");
    }

    /// Opt-in check against the real transcripts on this machine:
    /// `LANTERN_HISTORY_FOLDER=/path/to/repo cargo test --lib real_transcripts -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn real_transcripts() {
        let folder = std::env::var("LANTERN_HISTORY_FOLDER").expect("set LANTERN_HISTORY_FOLDER");
        let root = PathBuf::from(std::env::var("HOME").unwrap()).join(".claude/projects");
        let sessions = list_sessions(&root, Path::new(&folder), &HashMap::new(), &HashMap::new());
        for s in &sessions {
            let r = replay(&transcript_path(&root, Path::new(&folder), &s.id).unwrap());
            let unknown = r.events.iter().filter(|e| matches!(e, UiEvent::Unknown { .. } | UiEvent::ParseError { .. })).count();
            let last_turn = r.edits.len() - r.edits_before_last_turn;
            if let Some((i, UiEvent::UserText { text, .. })) = r.events.iter().enumerate().rev().find(|(_, e)| matches!(e, UiEvent::UserText { .. })) {
                println!("  last prompt at event {i}/{}: {:?}", r.events.len(), text.chars().take(80).collect::<String>());
            }
            println!("{} | {:>3} prompts | {:>4} events | {:>2} edits ({:>2} in last turn) | {} unknown | {}", &s.id[..8], s.prompts, r.events.len(), r.edits.len(), last_turn, unknown, s.title);
        }
        assert!(!sessions.is_empty());
    }

    #[test]
    fn transcript_path_rejects_bad_or_missing_ids() {
        let root = setup(&[("aaaa-1", terminal_session())]);
        assert!(transcript_path(root.path(), Path::new(FOLDER), "../x").is_err());
        assert!(transcript_path(root.path(), Path::new(FOLDER), "ffff").unwrap_err().contains("no longer exists"));
    }

    #[test]
    fn a_damaged_transcript_loses_only_its_damaged_lines() {
        let prompt = |text: &str| rec(json!({"type": "user", "cwd": FOLDER, "entrypoint": "cli", "message": {"role": "user", "content": text}}));
        let mut body: Vec<u8> = prompt("first").into_bytes();
        // Invalid UTF-8, a truncated record, and a valid JSON value that isn't a record, then a good prompt.
        body.extend(b"\n{\"type\": \"user\", \"message\": \xff\xfe}\n{\"type\": \"user\", \"cwd\": \n\"just a string\"\n");
        body.extend(prompt("second").as_bytes());
        body.push(b'\n');
        // An assistant record whose message isn't an object: replay mustn't panic on it.
        body.extend(rec(json!({"type": "assistant", "uuid": "a1", "message": "oops"})).as_bytes());
        body.push(b'\n');
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join("s.jsonl");
        std::fs::write(&path, body).unwrap();
        let texts: Vec<String> = replay(&path).events.into_iter().filter_map(|e| if let UiEvent::UserText { text, .. } = e { Some(text) } else { None }).collect();
        assert_eq!(texts, vec!["first", "second"]);
    }

    #[test]
    fn a_message_with_pictures_replays_with_how_many_and_pictures_alone_are_still_a_message() {
        let img = || json!({"type": "image", "source": {"type": "base64", "media_type": "image/jpeg", "data": "/9j/4AAQ"}});
        let user = |content: Value| rec(json!({"type": "user", "cwd": FOLDER, "entrypoint": "cli", "message": {"role": "user", "content": content}}));
        let assistant = |id: &str, text: &str| rec(json!({"type": "assistant", "uuid": id, "message": {"role": "assistant", "content": [{"type": "text", "text": text}]}}));
        let body = [
            user(json!([img(), img(), {"type": "text", "text": "what is this?"}])),
            assistant("a1", "A cat."),
            user(json!([img()])),
            assistant("a2", "Another cat."),
            user(json!("just words")),
            assistant("a3", "Ok."),
            // What a tool read is not the user's picture: it sits inside a tool result.
            user(json!([{"type": "tool_result", "tool_use_id": "t1", "content": [img()]}])),
            // Pictures in injected meta content aren't the user's either.
            rec(json!({"type": "user", "cwd": FOLDER, "entrypoint": "cli", "isMeta": true, "message": {"role": "user", "content": [img()]}})),
        ]
        .join("\n");
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join("s.jsonl");
        std::fs::write(&path, body).unwrap();
        let events = replay(&path).events;
        let prompts: Vec<(String, u32)> = events.iter().filter_map(|e| if let UiEvent::UserText { text, images, .. } = e { Some((text.clone(), *images)) } else { None }).collect();
        assert_eq!(prompts, vec![("what is this?".to_string(), 2), (String::new(), 1), ("just words".to_string(), 0)]);
        // Each answer comes after the message it answers, so the turns count right.
        let order: Vec<&str> = events.iter().filter_map(|e| match e { UiEvent::UserText { .. } => Some("user"), UiEvent::AssistantText { .. } => Some("assistant"), _ => None }).collect();
        assert_eq!(order, vec!["user", "assistant", "user", "assistant", "user", "assistant"]);
        assert_eq!(page(events, None, 2).hidden, 1);
    }

    #[test]
    fn a_message_with_pictures_is_replayed_with_the_id_they_are_asked_for_by() {
        let img = json!({"type": "image", "source": {"type": "base64", "media_type": "image/png", "data": "iVBORw0KGgo="}});
        let body = [
            rec(json!({"type": "user", "uuid": "at-rest", "cwd": FOLDER, "entrypoint": "cli", "message": {"role": "user", "content": [img, {"type": "text", "text": "look"}]}})),
            rec(json!({"type": "attachment", "uuid": "own", "cwd": FOLDER, "entrypoint": "cli", "attachment": {"type": "queued_command", "commandMode": "prompt", "source_uuid": "mid-turn", "prompt": [img, {"type": "text", "text": "and this"}]}})),
            rec(json!({"type": "user", "uuid": "words", "cwd": FOLDER, "entrypoint": "cli", "message": {"role": "user", "content": "just words"}})),
        ]
        .join("\n");
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join("s.jsonl");
        std::fs::write(&path, body).unwrap();
        let got: Vec<(String, Option<String>)> = replay(&path).events.into_iter().filter_map(|e| if let UiEvent::UserText { text, record, .. } = e { Some((text, record)) } else { None }).collect();
        assert_eq!(got, vec![("look".to_string(), Some("at-rest".to_string())), ("and this".to_string(), Some("mid-turn".to_string())), ("just words".to_string(), None)]);

        // A saved chat's events from before there were ids get theirs from the transcript, newest first, while they agree.
        let said = |text: &str, images: u32| UiEvent::UserText { text: text.into(), at: None, sent_by: None, images, record: None };
        let mut saved = vec![said("from an older session", 1), said("look", 1), said("and this", 1), said("just words", 0)];
        fill_records(&mut saved, &path);
        let ids: Vec<Option<String>> = saved.iter().map(|e| if let UiEvent::UserText { record, .. } = e { record.clone() } else { None }).collect();
        assert_eq!(ids, vec![None, Some("at-rest".into()), Some("mid-turn".into()), None]);
        let mut other = vec![said("two of them", 2)];
        fill_records(&mut other, &path);
        assert!(matches!(&other[0], UiEvent::UserText { record: None, .. }));
    }

    #[test]
    fn an_old_saved_message_takes_only_the_pictures_written_when_it_was_sent() {
        let img = json!({"type": "image", "source": {"type": "base64", "media_type": "image/png", "data": "iVBORw0KGgo="}});
        // Messages that are only a picture, as a phone sends them: nothing but their time tells them apart.
        let written = |uuid: &str, time: &str| rec(json!({"type": "user", "uuid": uuid, "timestamp": time, "cwd": FOLDER, "entrypoint": "cli", "message": {"role": "user", "content": [img]}}));
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join("s.jsonl");
        std::fs::write(&path, [written("ten", "2026-12-23T10:00:00.100Z"), written("eleven", "2026-12-23T11:00:00.100Z")].join("\n")).unwrap();
        let ten = iso_ms("2026-12-23T10:00:00Z").unwrap();
        let hour = 3_600_000;
        let said = |at: u64, record: Option<&str>| UiEvent::UserText { text: String::new(), at: Some(at), sent_by: None, images: 1, record: record.map(Into::into) };
        let ids = |mut saved: Vec<UiEvent>| {
            fill_records(&mut saved, &path);
            saved.into_iter().map(|e| if let UiEvent::UserText { record, .. } = e { record } else { None }).collect::<Vec<_>>()
        };
        let owned = |ids: &[Option<&str>]| ids.iter().map(|id| id.map(String::from)).collect::<Vec<_>>();
        assert_eq!(ids(vec![said(ten, None), said(ten + hour, None)]), owned(&[Some("ten"), Some("eleven")]));
        // Neither of one the transcript doesn't have: sent an hour before anything in it, or between the two.
        assert_eq!(ids(vec![said(ten - hour, None)]), owned(&[None]));
        assert_eq!(ids(vec![said(ten + hour / 2, None)]), owned(&[None]));
        // Sent seconds before the one that was written: that is the later one's.
        assert_eq!(ids(vec![said(ten - 3000, None), said(ten, None)]), owned(&[None, Some("ten")]));
        // One that has its id already keeps it, and takes none of the others' places.
        assert_eq!(ids(vec![said(ten + hour, None), said(ten + hour + 5000, Some("joined"))]), owned(&[Some("eleven"), Some("joined")]));
    }

    #[test]
    fn a_message_claude_read_mid_turn_is_replayed_where_it_read_it() {
        let assistant = |id: &str, text: &str| rec(json!({"type": "assistant", "uuid": id, "message": {"role": "assistant", "content": [{"type": "text", "text": text}]}}));
        // As claude 2.1 writes a message it read with a step's result: an attachment, not a user record.
        let queued = |a: Value| {
            let mut a = a;
            a["type"] = json!("queued_command");
            rec(json!({"type": "attachment", "cwd": FOLDER, "entrypoint": "sdk-cli", "isSidechain": false, "timestamp": "2026-12-23T07:26:11.127Z", "attachment": a}))
        };
        let img = json!({"type": "image", "source": {"type": "base64", "media_type": "image/png", "data": "iVBORw0KGgo="}});
        let body = [
            rec(json!({"type": "user", "cwd": FOLDER, "entrypoint": "sdk-cli", "message": {"role": "user", "content": "add retries"}})),
            assistant("a1", "Looking."),
            queued(json!({"commandMode": "prompt", "prompt": [{"type": "text", "text": "and add tests"}, img]})),
            queued(json!({"commandMode": "prompt", "prompt": "[Lantern note: files were put back]\n\nthen ship it", "origin": {"kind": "human"}})),
            // Not the user's: a background task's news, another session's message, and injected content.
            queued(json!({"commandMode": "task-notification", "prompt": "<task-notification>done</task-notification>", "origin": {"kind": "task-notification"}})),
            queued(json!({"commandMode": "prompt", "prompt": "from a peer", "origin": {"kind": "peer"}})),
            queued(json!({"commandMode": "prompt", "prompt": "injected", "isMeta": true})),
            assistant("a2", "Done."),
        ]
        .join("\n");
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join("s.jsonl");
        std::fs::write(&path, body).unwrap();
        let order: Vec<String> = replay(&path)
            .events
            .into_iter()
            .filter_map(|e| match e {
                UiEvent::UserText { text, images, at, .. } => Some(format!("user: {text} [{images}]{}", if at.is_some() { "" } else { " no time" })),
                UiEvent::AssistantText { text, .. } => Some(format!("assistant: {text}")),
                _ => None,
            })
            .collect();
        assert_eq!(order, ["user: add retries [0] no time", "assistant: Looking.", "user: and add tests [1]", "user: then ship it [0]", "assistant: Done."]);
    }

    #[test]
    fn a_stop_hooks_feedback_replays_between_the_answer_and_what_claude_did_for_the_hook() {
        let assistant = |id: &str, text: &str| rec(json!({"type": "assistant", "uuid": id, "message": {"role": "assistant", "content": [{"type": "text", "text": text}]}}));
        let body = [
            rec(json!({"type": "user", "cwd": FOLDER, "entrypoint": "cli", "message": {"role": "user", "content": "any more reports?"}})),
            assistant("a1", "Yes, 44 users."),
            // As claude 2.1.308 writes it.
            rec(json!({"type": "user", "cwd": FOLDER, "entrypoint": "sdk-cli", "isMeta": true, "timestamp": "2026-10-28T07:26:11.127Z", "message": {"role": "user", "content": "Stop hook feedback:\nBefore you finish: save it."}})),
            assistant("a2", "I saved one note."),
        ]
        .join("\n");
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join("s.jsonl");
        std::fs::write(&path, body).unwrap();
        let order: Vec<String> = replay(&path)
            .events
            .into_iter()
            .filter_map(|e| match e {
                UiEvent::UserText { text, .. } => Some(crate::hooks::post_text(&text).map_or(format!("user: {text}"), |h| format!("hook: {h}"))),
                UiEvent::AssistantText { text, .. } => Some(format!("assistant: {text}")),
                _ => None,
            })
            .collect();
        assert_eq!(order, ["user: any more reports?", "assistant: Yes, 44 users.", "hook: Before you finish: save it.", "assistant: I saved one note."]);
    }

    #[test]
    fn a_timestamp_that_isnt_one_is_no_time_not_a_panic() {
        assert_eq!(iso_ms("1970-01-01T00:00:01.5Z"), Some(1_500));
        assert_eq!(iso_ms("1970-01-02T00:00:00Z"), Some(86_400_000));
        assert_eq!(iso_ms("2026-09-28T18:40:24.309Z"), Some(1_790_620_824_309));
        assert_eq!(iso_ms("2026-09-28T18:40:24.12é4Z"), None);
        assert_eq!(iso_ms("999999999999999999-01-01T00:00:00Z"), None);
        assert_eq!(iso_ms("2026-13-01T00:00:00Z"), None);
        assert_eq!(iso_ms("2026-09-28T25:00:00Z"), None);
    }

    #[test]
    fn only_tags_claude_code_and_lantern_inject_are_not_prompts() {
        let typed = |text: &str| prompt_text(&json!({"type": "user", "message": {"role": "user", "content": text}}));
        assert_eq!(typed("<div class=\"x\"> why is this blank?"), Some("<div class=\"x\"> why is this blank?".into()));
        assert_eq!(typed("<bash-input>git status</bash-input>"), None);
        assert_eq!(typed("<command-name>/clear</command-name>"), None);
        assert_eq!(typed("<system-reminder>Plan mode is on</system-reminder>"), None);
    }

    #[test]
    fn a_folder_is_listed_once_even_when_its_transcripts_are_in_several_directories() {
        let entry = |path: &str, updated_ms: u64| RecentFolder { path: path.into(), updated_ms };
        // Newest first: a, b, then a again from another project directory, which must not be listed twice.
        let mut found = vec![entry("/w/a", 3), entry("/w/b", 2), entry("/w/a", 1)];
        keep_newest_per_folder(&mut found);
        assert_eq!(found, vec![entry("/w/a", 3), entry("/w/b", 2)]);
    }

    #[test]
    fn a_folder_resumed_after_a_move_is_recent_under_its_new_path() {
        let root = tempfile::tempdir().unwrap();
        let work = tempfile::tempdir_in(crate::scratch_dir()).unwrap();
        let (new, old) = (work.path().join("new-app"), work.path().join("old-app"));
        std::fs::create_dir_all(&new).unwrap();
        let (new_s, old_s) = (new.to_string_lossy().into_owned(), old.to_string_lossy().into_owned());
        // A session copied from the old folder's directory and continued here: its first record is the old folder's.
        let dir = root.path().join(encode_folder(&new));
        std::fs::create_dir_all(&dir).unwrap();
        let body = [
            rec(json!({"type": "user", "cwd": old_s, "entrypoint": "cli", "message": {"role": "user", "content": "old"}})),
            rec(json!({"type": "user", "cwd": new_s, "entrypoint": "cli", "message": {"role": "user", "content": "more"}})),
        ]
        .join("\n");
        let p = dir.join("moved.jsonl");
        std::fs::write(&p, body).unwrap();
        std::fs::File::options().write(true).open(&p).unwrap().set_modified(std::time::SystemTime::UNIX_EPOCH + std::time::Duration::from_secs(3_000)).unwrap();
        let recent = recent_folders(root.path(), 10);
        assert_eq!(recent.iter().map(|r| r.path.as_str()).collect::<Vec<_>>(), vec![new_s.as_str()]);
        // The old path is still known (it's gone), for the moved-folder check.
        let all: Vec<String> = recent_user_folders(root.path()).into_iter().map(|r| r.path).collect();
        assert_eq!(all, vec![new_s.clone()]);
    }

    #[test]
    fn a_lantern_note_in_front_of_a_message_is_not_part_of_the_prompt() {
        let typed = |text: &str| prompt_text(&json!({"type": "user", "message": {"role": "user", "content": text}}));
        assert_eq!(typed("[Lantern note: this project moved from /a to /b. Paths in earlier messages are the old ones.]\n\nwhy?"), Some("why?".into()));
        assert_eq!(typed("[Lantern note: since your last message the user reverted these files.]\n- /p/a.ts: put back.\n\nwhy?"), Some("why?".into()));
        assert_eq!(typed("[Lantern note: only a note]"), Some("[Lantern note: only a note]".into()));
        // Words that only start like a Highlights note, with no end of it, are the user's own.
        let unended = format!("{} and this is mine", crate::highlights::NOTE_ON_START);
        assert_eq!(typed(&unended), Some(unended.clone()));
        // The Highlights notes have blank lines of their own, and both can stand before one message.
        let mut told = crate::highlights::Told::default();
        told.switch(true);
        let on = told.note().unwrap();
        told.heard(&on);
        told.switch(false);
        let off = told.note().unwrap();
        assert_eq!(typed(&format!("{on}\n\nwhy?")), Some("why?".into()));
        assert_eq!(typed(&format!("{off}\n\n[Lantern note: moved]\n\nwhy?")), Some("why?".into()));
        assert_eq!(crate::remote::hub::without_notes(&format!("{on}\n\nwhy?")), "why?");
        // So have the widget notes.
        for (drawn, touch) in [(true, false), (true, true), (false, false)] {
            let noted = format!("{}\n\nwhy?", crate::widgets::note(drawn, touch));
            assert_eq!(typed(&noted), Some("why?".into()));
            assert_eq!(crate::remote::hub::without_notes(&noted), "why?");
            // As a chat was told while only a phone drew them.
            let before = noted.replace(crate::widgets::NOTE_ON_START, crate::widgets::NOTE_ON_START_BEFORE);
            assert_eq!(typed(&before), Some("why?".into()));
        }
        // Everything Lantern can put in front of one message, in the order it does: cleared build output, Highlights, settings.
        let cleared = "[Lantern note: while this thread was asleep, Lantern cleared build output.]";
        let switched = crate::args::settings_note(crate::args::Mode::Steps, false, &crate::args::HelperConfig { exe: "/x".into(), socket: "/s".into(), role: crate::args::Role::Normal, endpoints: vec![], providers: vec![], project_notes: None, publish_artifacts: false, coordinator: false, review_threads: false, answer_approvals: false, lean: false, simulator_mark: None });
        let all = format!("{cleared}\n\n{on}\n\n{switched}\n\nwhy?");
        assert_eq!(typed(&all), Some("why?".into()));
        assert_eq!(crate::remote::hub::without_notes(&all), "why?");
        // The moved note and a revert note can both come first.
        assert_eq!(typed("[Lantern note: this project moved from /a to /b.]\n\n[Lantern note: since your last message.]\n- /p/a.ts: put back.\n\nwhy?"), Some("why?".into()));
        // A Workflow switch's note repeats the whole prompt, blank lines and all: the title is still what was typed.
        let settings = crate::args::settings_note(crate::args::Mode::Steps, false, &crate::args::HelperConfig { exe: "/x".into(), socket: "/s".into(), role: crate::args::Role::Normal, endpoints: vec![], providers: vec![], project_notes: None, publish_artifacts: false, coordinator: false, review_threads: false, answer_approvals: false, lean: false, simulator_mark: None });
        assert_eq!(typed(&format!("{settings}\n\nbuild the login page")), Some("build the login page".into()));
        assert_eq!(typed(&format!("{settings}\n\n[Lantern note: since your last message.]\n\nwhy?")), Some("why?".into()));
    }

    /// A transcript whose first records name `cwd`, with a typed prompt when `prompt` is Some (else only a meta record).
    fn write_transcript(dir: &Path, id: &str, cwd: &str, prompt: Option<&str>) {
        std::fs::create_dir_all(dir).unwrap();
        let first = match prompt {
            Some(text) => json!({"type": "user", "cwd": cwd, "entrypoint": "cli", "message": {"role": "user", "content": text}}),
            None => json!({"type": "user", "cwd": cwd, "entrypoint": "cli", "isMeta": true, "message": {"role": "user", "content": "meta"}}),
        };
        std::fs::write(dir.join(format!("{id}.jsonl")), [rec(json!({"type": "queue-operation", "sessionId": id})), rec(first)].join("\n")).unwrap();
    }

    #[test]
    fn folders_with_sessions_count_each_prompted_session_once_and_skip_temp_folders() {
        let root = tempfile::tempdir().unwrap();
        let dir = |folder: &str| root.path().join(encode_folder(Path::new(folder)));
        let (app, other) = ("/work/app", "/work/other");
        write_transcript(&dir(app), "s1", app, Some("hi"));
        write_transcript(&dir(app), "s2", app, None);
        // A copy of s1 in another project directory (copy-on-open), and a session of its own there.
        write_transcript(&dir(other), "s1", app, Some("hi"));
        write_transcript(&dir(other), "s3", other, Some("there"));
        write_transcript(&dir("/tmp/scratch"), "t1", "/tmp/scratch", Some("probe"));
        let mut got: Vec<(String, usize)> = session_folders(root.path()).into_iter().map(|f| (f.path, f.sessions)).collect();
        got.sort();
        assert_eq!(got, vec![(app.to_string(), 1), (other.to_string(), 1)]);
    }

    #[test]
    fn a_folder_with_a_space_a_dot_or_an_accent_is_found_under_its_encoded_name() {
        // Claude Code writes every character that isn't a letter or digit as "-", so these all land in one directory name.
        assert_eq!(encode_folder(Path::new("/Users/me/My Projects/app v1.2")), "-Users-me-My-Projects-app-v1-2");
        assert_eq!(encode_folder(Path::new("/Users/me/Café")), "-Users-me-Caf-");
        let root = tempfile::tempdir().unwrap();
        let work = tempfile::tempdir_in(crate::scratch_dir()).unwrap();
        let folder = work.path().join("My Projects").join("café v1.2");
        std::fs::create_dir_all(&folder).unwrap();
        let folder_s = folder.to_string_lossy().into_owned();
        let dir = root.path().join(encode_folder(&folder));
        write_transcript(&dir, "s1", &folder_s, Some("hello"));
        // Found by its encoded name, not by scanning every project for its cwd.
        assert_eq!(project_dir(root.path(), &folder), Some(dir.clone()));
        let listed = list_sessions(root.path(), &folder, &HashMap::new(), &HashMap::new());
        assert_eq!(listed.iter().map(|s| s.id.as_str()).collect::<Vec<_>>(), vec!["s1"]);
        let known: Vec<(String, bool)> = session_folders(root.path()).into_iter().map(|f| (f.path, f.exists)).collect();
        assert_eq!(known, vec![(folder_s.clone(), true)]);
        assert_eq!(recent_folders(root.path(), 10).iter().map(|r| r.path.as_str()).collect::<Vec<_>>(), vec![folder_s.as_str()]);
    }

    #[test]
    fn a_folder_is_known_whether_or_not_it_still_exists() {
        let root = tempfile::tempdir().unwrap();
        let work = tempfile::tempdir_in(crate::scratch_dir()).unwrap();
        let (here, gone) = (work.path().join("here"), work.path().join("gone"));
        std::fs::create_dir_all(&here).unwrap();
        let (here_s, gone_s) = (here.to_string_lossy().into_owned(), gone.to_string_lossy().into_owned());
        write_transcript(&root.path().join(encode_folder(&here)), "h1", &here_s, Some("a"));
        write_transcript(&root.path().join(encode_folder(&gone)), "g1", &gone_s, Some("b"));
        let folders = session_folders(root.path());
        let exists = |path: &str| folders.iter().find(|f| f.path == path).map(|f| f.exists);
        assert_eq!(exists(&here_s), Some(true));
        assert_eq!(exists(&gone_s), Some(false));
    }

    #[test]
    fn a_few_hundred_transcripts_are_listed_by_folder_quickly() {
        let root = tempfile::tempdir().unwrap();
        for d in 0..30 {
            let folder = format!("/work/app-{d}");
            let dir = root.path().join(encode_folder(Path::new(&folder)));
            for s in 0..10 {
                write_transcript(&dir, &format!("s{d}-{s}"), &folder, Some("hi"));
            }
            // Automation with no typed prompt, which isn't a session of the folder.
            write_transcript(&dir, &format!("bot{d}"), &folder, None);
        }
        // Long transcripts: a prompt, then a long tail of tool output the listing doesn't need to read.
        let dir = root.path().join(encode_folder(Path::new("/work/long")));
        let tail = rec(json!({"type": "assistant", "uuid": "x", "message": {"role": "assistant", "content": [{"type": "text", "text": "x".repeat(10_000)}]}}));
        for s in 0..3 {
            write_transcript(&dir, &format!("long{s}"), "/work/long", Some("start"));
            let p = dir.join(format!("long{s}.jsonl"));
            let body = std::fs::read_to_string(&p).unwrap() + &format!("\n{tail}").repeat(500);
            std::fs::write(&p, body).unwrap();
        }
        let started = std::time::Instant::now();
        let folders = session_folders(root.path());
        let elapsed = started.elapsed();
        assert_eq!(folders.len(), 31);
        assert_eq!(folders.iter().map(|f| f.sessions).sum::<usize>(), 303);
        assert!(elapsed < std::time::Duration::from_secs(5), "listing 363 transcripts took {elapsed:?}");
    }
}
