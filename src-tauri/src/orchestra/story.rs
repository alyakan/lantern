//! A thread's story: what its header and its Ready to merge sheet show of it (see `Orchestra::thread_story`). What it says of
//! itself is noted as its events go by (`Story::note`); what git and the disk say is read when the story is asked for.

use super::text::{clip, invisible};
use super::*;
use crate::remote::protocol::{RemoteImage, RemoteMergeTests, RemoteThreadFile, RemoteThreadImage, RemoteThreadMerge, RemoteThreadStory, RemoteThreadTests, RemoteTodo, IMAGE_BYTES_MAX};
use base64::Engine;

/// The most pictures a story shows, and how many mentioned paths are kept to choose them from.
const SHOTS_SHOWN: usize = 6;
const SHOTS_KEPT: usize = 32;
const TODOS_KEPT: usize = 40;
const FILES_SHOWN: usize = 60;
/// The most entries counted when sizing a worktree (a runaway tree stops here: the size is then a floor, which says so by being round).
/// The longest verdict a coordinator can put on a proposal.
pub(super) const VERDICT_MAX: usize = 300;
const WALK_MAX: usize = 3_000_000;

/// What a worker's own events told: when it started, on what, its plan, its tests, and the pictures it mentioned.
#[derive(Default)]
pub(super) struct Story {
    started_ms: Option<u64>,
    model: Option<String>,
    todos: Vec<crate::ui_event::Todo>,
    /// The latest run of each framework: (framework, passed, failed), in the order they were first seen.
    tests: Vec<(String, u32, u32)>,
    /// Paths of pictures it mentioned (absolute, as it wrote them), oldest first. Untrusted until `resolved`.
    pub(super) shots: Vec<String>,
    /// What its worktree held once it was merged, counted once: walking a tree with its `target` and `node_modules` is slow, and a
    /// phone asks for the story often. What tidying up would free; only clearing its build output changes the worktree after the merge (see `Orchestra::recount`).
    pub(super) tidy_bytes: Option<u64>,
}

fn now_ms() -> Option<u64> {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).ok().map(|d| d.as_millis() as u64)
}

/// A line of what a thread wrote, for the user to read: whitespace folded, invisible characters gone, cut to `max`.
pub(super) fn plain(s: &str, max: usize) -> String {
    clip(&s.chars().filter(|c| !invisible(*c) || c.is_whitespace()).collect::<String>(), max)
}

impl Story {
    pub(super) fn new() -> Self {
        Story { started_ms: now_ms(), ..Story::default() }
    }

    /// Takes in one of the thread's own events (a subagent's are not its own).
    pub(super) fn note(&mut self, ev: &UiEvent) {
        match ev {
            UiEvent::SessionStarted { model, .. } => self.model = Some(plain(model, 80)).filter(|m| !m.is_empty()),
            UiEvent::Todos { parent: None, items } => {
                self.todos = items.iter().take(TODOS_KEPT).map(|t| crate::ui_event::Todo { content: plain(&t.content, 160), status: t.status.clone(), active_form: plain(&t.active_form, 160) }).collect();
            }
            // A run that counted nothing (no tests ran yet) is not worth a chip: "swift 0 passed" says nothing.
            UiEvent::TestRun { parent: None, run, .. } if run.passed > 0 || run.failed > 0 => {
                let framework = plain(&run.framework, 40);
                let entry = (framework.clone(), run.passed, run.failed);
                match self.tests.iter_mut().find(|t| t.0 == framework) {
                    Some(t) => *t = entry,
                    None => self.tests.push(entry),
                }
            }
            UiEvent::AssistantText { parent: None, text, .. } => self.mention(text),
            UiEvent::ToolStarted { parent: None, summary, .. } => self.mention(summary),
            _ => {}
        }
    }

    /// The paths of pictures in some words: absolute, ending in a picture's extension.
    fn mention(&mut self, text: &str) {
        static PATH: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
        let re = PATH.get_or_init(|| regex::Regex::new(r#"(?i)(?:^|[\s"'`(\[=:])(/[^\n"'`<>|]*?\.(?:png|jpe?g|gif|webp))\b"#).expect("a valid pattern"));
        for caps in re.captures_iter(text) {
            let path = caps[1].to_string();
            if path.chars().count() > 400 {
                continue;
            }
            self.shots.retain(|p| *p != path);
            self.shots.push(path);
        }
        let extra = self.shots.len().saturating_sub(SHOTS_KEPT);
        self.shots.drain(..extra);
    }
}

fn media_type(path: &Path) -> Option<&'static str> {
    match path.extension()?.to_str()?.to_ascii_lowercase().as_str() {
        "png" => Some("image/png"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "gif" => Some("image/gif"),
        "webp" => Some("image/webp"),
        _ => None,
    }
}

/// Whether the file starts like the picture its name says it is.
fn looks_like(media: &str, head: &[u8]) -> bool {
    match media {
        "image/png" => head.starts_with(&[0x89, b'P', b'N', b'G']),
        "image/jpeg" => head.starts_with(&[0xff, 0xd8, 0xff]),
        "image/gif" => head.starts_with(b"GIF8"),
        "image/webp" => head.len() >= 12 && &head[..4] == b"RIFF" && &head[8..12] == b"WEBP",
        _ => false,
    }
}

/// A picture of a story: where it is, its name, the id it is asked for by and its type.
pub(super) struct Shot {
    pub(super) path: PathBuf,
    pub(super) name: String,
    pub(super) id: String,
    pub(super) media: &'static str,
}

/// The id a picture is asked for by: its place, size and time, so a file overwritten by something else is a new picture (a phone
/// keeps the ones it has been given).
fn shot_id(path: &Path, meta: &std::fs::Metadata) -> String {
    use std::hash::{Hash, Hasher};
    let mut h = std::collections::hash_map::DefaultHasher::new();
    path.hash(&mut h);
    meta.len().hash(&mut h);
    meta.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_nanos()).hash(&mut h);
    format!("{:016x}", h.finish())
}

/// The folders a thread's scratchpad may be under: the temp folder, as the disk names it once links are followed.
pub(super) fn temp_roots() -> Vec<PathBuf> {
    ["/tmp".into(), std::env::temp_dir()].iter().filter_map(|p: &PathBuf| std::fs::canonicalize(p).ok()).collect()
}

/// Opens `path` as a picture of type `media`, judging what was opened and not the name it was reached by: a regular file (not a
/// link, a pipe or a device), not empty, within the size the phone takes, that starts like the picture its name says.
fn open_picture(path: &Path, media: &str) -> Option<(std::fs::File, std::fs::Metadata)> {
    use std::io::{Read, Seek};
    use std::os::unix::fs::OpenOptionsExt;
    let mut file = std::fs::OpenOptions::new().read(true).custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK).open(path).ok()?;
    let meta = file.metadata().ok()?;
    if !meta.is_file() || meta.len() == 0 || meta.len() > IMAGE_BYTES_MAX as u64 {
        return None;
    }
    let mut head = [0u8; 12];
    let n = file.read(&mut head).ok()?;
    if !looks_like(media, &head[..n]) {
        return None;
    }
    file.rewind().ok()?;
    Some((file, meta))
}

/// What a thread wrote around a picture's path: the words up to its extension may be a sentence that has a path in it somewhere
/// after the first slash, so the later slashes after a space are tried too.
fn candidates(raw: &str) -> impl Iterator<Item = &str> {
    std::iter::once(raw).chain(raw.match_indices(" /").map(move |(i, _)| &raw[i + 1..]))
}

/// The pictures of `mentioned` (newest last) that may be shown: a regular file, once links are followed, of a picture's type and
/// size, that starts like one, inside the thread's worktree `root`, or inside its scratchpad (a folder named scratchpad under a
/// folder named for its session, under one of `temp`). What a thread says it saved is its own say-so: a path to anywhere else, or
/// one that links out, is not shown.
pub(super) fn shots_of(mentioned: &[String], root: Option<&Path>, session: Option<&str>, temp: &[PathBuf]) -> Vec<Shot> {
    // A root with nothing above it (the whole disk, or nothing at all) holds everything: it is no place to be inside of.
    let root = root.and_then(|r| std::fs::canonicalize(r).ok()).filter(|r| r.parent().is_some());
    let session = session.filter(|s| !s.is_empty() && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '-'));
    let mut out: Vec<Shot> = Vec::new();
    for raw in mentioned.iter().rev() {
        for candidate in candidates(raw) {
            let Ok(path) = std::fs::canonicalize(candidate) else { continue };
            let inside_root = root.as_deref().is_some_and(|r| path.starts_with(r));
            let in_scratchpad = session.is_some_and(|s| {
                temp.iter().any(|t| path.starts_with(t)) && path.ancestors().skip(1).any(|a| a.file_name().is_some_and(|n| n == "scratchpad") && a.parent().and_then(Path::file_name).is_some_and(|n| n == s))
            });
            if !inside_root && !in_scratchpad {
                continue;
            }
            let Some(media) = media_type(&path) else { continue };
            let Some((_, meta)) = open_picture(&path, media) else { continue };
            if !out.iter().any(|s| s.path == path) {
                let name = plain(&path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default(), 80);
                out.push(Shot { id: shot_id(&path, &meta), name, path, media });
            }
            break;
        }
    }
    out
}

/// A picture's bytes, read from the file as it is opened now, never more than the phone takes.
fn read_picture(shot: &Shot) -> Result<Vec<u8>, String> {
    use std::io::Read;
    let (file, _) = open_picture(&shot.path, shot.media).ok_or("That picture isn't there any more.")?;
    let mut bytes = Vec::new();
    file.take(IMAGE_BYTES_MAX as u64 + 1).read_to_end(&mut bytes).map_err(|_| "That picture couldn't be read.".to_string())?;
    if bytes.len() > IMAGE_BYTES_MAX || !looks_like(shot.media, &bytes) {
        return Err("That picture is too big to send.".to_string());
    }
    Ok(bytes)
}

/// What the phone is told of Lantern's own test run for a merge.
fn merge_tests_of(info: &TestsInfo) -> RemoteMergeTests {
    let last = info.last.as_ref();
    RemoteMergeTests {
        running: info.running.is_some(),
        last: last.map(|l| l.report.result.clone()),
        stale: last.is_some_and(|l| l.stale),
        passed: last.and_then(|l| l.report.passed),
        failed: last.and_then(|l| l.report.failed),
        confirm: super::confirm_of(info).map(str::to_string),
    }
}

/// How many bytes `root` holds, links not followed.
fn tree_bytes(root: &Path) -> u64 {
    let (mut total, mut seen) = (0u64, 0usize);
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let Ok(entries) = std::fs::read_dir(&dir) else { continue };
        for entry in entries.flatten() {
            seen += 1;
            if seen > WALK_MAX {
                return total;
            }
            let Ok(meta) = entry.path().symlink_metadata() else { continue };
            if meta.is_dir() {
                stack.push(entry.path());
            } else {
                total += meta.len();
            }
        }
    }
    total
}

impl Orchestra {
    /// What thread `worker`'s story header and Ready to merge sheet show.
    pub async fn thread_story(self: &Arc<Self>, worker: &str) -> Result<RemoteThreadStory, String> {
        let (main, name, goal, story, wt, session, state, proposed, thread) = {
            let inner = self.inner.lock().unwrap();
            let w = inner.workers.get(worker).ok_or(GONE)?;
            let s = &w.story;
            let copy = Story { started_ms: s.started_ms, model: s.model.clone(), todos: s.todos.clone(), tests: s.tests.clone(), shots: s.shots.clone(), tidy_bytes: s.tidy_bytes };
            (w.parent.clone(), w.name.clone(), w.area.clone(), copy, w.worktree.clone(), w.session_id.clone(), w.merge, w.proposed.clone(), w.thread.clone())
        };
        let repo = self.host.main_folder(&main).ok();
        let env = self.host.path_env().await;
        let into = proposed.as_ref().map(|p| p.into.clone());
        let (wt2, base) = (wt.clone(), into.clone());
        let merged = state == Merge::Merged;
        let mentioned = story.shots.clone();
        let counted = story.tidy_bytes;
        let (changes, shots, tidy) = tokio::task::spawn_blocking(move || {
            let gone = wt2.as_ref().is_none_or(|w| git::worktree_gone(&w.root));
            let compare = base.or_else(|| wt2.as_ref().and_then(|w| w.base.clone())).or_else(|| repo.as_deref().and_then(|r| git::branch_of(r, env.as_deref())));
            let changes = match (&repo, &wt2, &compare) {
                (Some(r), Some(w), Some(base)) if !gone && !w.branch.is_empty() => {
                    // Only the thread's own work: from where its branch leaves what it is compared with, the remote's default or the commit
                    // it was made at, whichever is nearest. The branch to compare with alone may be behind or elsewhere, or the worktree
                    // reset onto newer work, and would count the whole of the difference.
                    let from = git::own_base(r, &w.branch, Some(base.as_str()), env.as_deref()).unwrap_or_else(|| base.clone());
                    let summary = git::branch_summary(r, &from, &w.branch, env.as_deref()).ok();
                    let loose = git::verify_worktree(r, &w.root, env.as_deref()).and_then(|c| git::loose_files(&c, env.as_deref())).unwrap_or_default();
                    summary.map(|s| {
                        let paths: std::collections::HashSet<&str> = s.files.iter().map(|f| f.path.as_str()).collect();
                        let extra = loose.iter().filter(|l| !paths.contains(l.as_str())).count();
                        (s.files.len() + extra, s.files.iter().map(|f| f.added).sum::<u32>(), s.files.iter().map(|f| f.removed).sum::<u32>(), compare.clone())
                    })
                }
                _ => None,
            };
            let root = wt2.as_ref().filter(|_| !gone).map(|w| w.root.clone());
            let shots: Vec<(String, String)> = shots_of(&mentioned, root.as_deref(), session.as_deref(), &temp_roots()).into_iter().take(SHOTS_SHOWN).map(|s| (s.id, s.name)).collect();
            // Only a folder that is still there can be tidied: a count kept from before it was removed offers nothing.
            let tidy = if merged { root.as_deref().map(|r| counted.unwrap_or_else(|| tree_bytes(r))) } else { None };
            (changes, shots, tidy)
        })
        .await
        .map_err(|e| e.to_string())?;
        if let (true, Some(bytes)) = (merged && counted.is_none(), tidy) {
            if let Some(w) = self.inner.lock().unwrap().workers.get_mut(worker).filter(|w| w.merge == Merge::Merged) {
                w.story.tidy_bytes = Some(bytes);
            }
        }
        // Lantern's own run of the project's tests, as the Mac's merge card knows it: what the phone confirms over.
        let own_tests = if state == Merge::Proposed { self.merge_tests_info(worker).await.ok().map(|i| merge_tests_of(&i)) } else { None };
        let merge = proposed.as_ref().and_then(|p| {
            let state = match state {
                Merge::Proposed | Merge::Merging => "open",
                Merge::Merged => "merged",
                Merge::Declined => "declined",
                Merge::None => return None,
            };
            Some(RemoteThreadMerge {
                state: state.into(),
                into: p.into.clone(),
                summary: p.summary.clone(),
                commits: p.commits,
                files: p.files.iter().take(FILES_SHOWN).map(|f| RemoteThreadFile { path: plain(&f.path, 200), added: f.added, removed: f.removed }).collect(),
                uncommitted: p.seen.loose.len() as u32,
                verdict: p.verdict.clone(),
                token: p.token(),
                tests: own_tests,
            })
        });
        Ok(RemoteThreadStory {
            slot: worker.to_string(),
            thread: Some(thread),
            name,
            goal: plain(&goal, 160),
            started_ms: story.started_ms,
            model: story.model,
            branch: wt.as_ref().map(|w| w.branch.clone()).filter(|b| !b.is_empty()),
            base: changes.as_ref().and_then(|c| c.3.clone()),
            steps: story.todos.iter().map(|t| RemoteTodo { content: t.content.clone(), status: t.status.clone(), active_form: t.active_form.clone() }).collect(),
            tests: story.tests.iter().map(|(framework, passed, failed)| RemoteThreadTests { framework: framework.clone(), passed: *passed, failed: *failed }).collect(),
            files_changed: changes.as_ref().map(|c| c.0 as u32),
            added: changes.as_ref().map(|c| c.1),
            removed: changes.as_ref().map(|c| c.2),
            images: shots.into_iter().map(|(id, name)| RemoteThreadImage { id, name }).collect(),
            merge,
            tidy_bytes: tidy,
        })
    }

    /// One picture of a thread's story, by the id the story gave it.
    pub async fn thread_picture(self: &Arc<Self>, worker: &str, id: &str) -> Result<RemoteImage, String> {
        let (mentioned, wt, session) = {
            let inner = self.inner.lock().unwrap();
            let w = inner.workers.get(worker).ok_or(GONE)?;
            (w.story.shots.clone(), w.worktree.clone(), w.session_id.clone())
        };
        let id = id.to_string();
        tokio::task::spawn_blocking(move || {
            let root = wt.as_ref().filter(|w| !git::worktree_gone(&w.root)).map(|w| w.root.clone());
            let shot = shots_of(&mentioned, root.as_deref(), session.as_deref(), &temp_roots()).into_iter().find(|s| s.id == id).ok_or("That picture isn't there any more.")?;
            let bytes = read_picture(&shot)?;
            Ok(RemoteImage { media_type: shot.media.to_string(), data: base64::engine::general_purpose::STANDARD.encode(bytes) })
        })
        .await
        .map_err(|e| e.to_string())?
    }
}
