//! Artifacts: pages Claude writes into a folder's `.lantern/artifacts/` (an architecture map, a flow, a chart, a report)
//! for the Artifacts tab to show. Markdown and Mermaid are drawn by the app itself; HTML and SVG are served from the
//! `lantern-artifact:` scheme into a sandboxed frame, so they can run their own scripts but can't reach the app, the
//! user's files or the network.
//!
//! A frame's address names its folder by a random key, never by its path: `lantern-artifact://localhost/<key>/<file>`.
//! The app gets a folder's key from `artifacts_list`, and the scheme serves only files that are really inside that
//! folder's artifacts folder (a symlink out of it is refused), with a strict Content-Security-Policy of its own.

use serde::Serialize;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use sha2::{Digest, Sha256};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::http::{header, Response, StatusCode};

pub const SCHEME: &str = "lantern-artifact";
/// Where a folder's artifacts live, from the folder.
pub const DIR: &str = ".lantern/artifacts";
/// The stylesheet every key serves, with the app's colours and fonts as CSS variables: `<link rel="stylesheet" href="lantern.css">`.
pub const THEME_FILE: &str = "lantern.css";
/// How deep the list looks into subfolders of the artifacts folder.
const MAX_DEPTH: usize = 3;
/// Past this many files the list stops.
const MAX_LISTED: usize = 500;

/// What an artifact page may do: run its own inline scripts and styles, show images and fonts it carries inline, and show the
/// pictures lying beside it (this scheme serves only pictures and artifacts from the folder's artifacts). Nothing else: no requests, no frames from elsewhere, no forms, no plugins. `sandbox allow-scripts` repeats the
/// frame's own sandbox, so the page has an opaque origin even if something opened it outside its frame.
const CSP: &str = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline' lantern-artifact:; img-src lantern-artifact: data: blob:; font-src data:; media-src data: blob:; form-action 'none'; base-uri 'none'; sandbox allow-scripts";

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Html,
    Svg,
    Markdown,
    Mermaid,
}

impl Kind {
    fn of(name: &str) -> Option<Kind> {
        let ext = name.rsplit_once('.')?.1.to_ascii_lowercase();
        match ext.as_str() {
            "html" | "htm" => Some(Kind::Html),
            "svg" => Some(Kind::Svg),
            "md" | "markdown" => Some(Kind::Markdown),
            "mmd" | "mermaid" => Some(Kind::Mermaid),
            _ => None,
        }
    }

    /// How a phone is told the kind: the same word the window's list uses.
    pub fn name(self) -> &'static str {
        match self {
            Kind::Html => "html",
            Kind::Svg => "svg",
            Kind::Markdown => "markdown",
            Kind::Mermaid => "mermaid",
        }
    }

    /// The kinds the scheme serves: the rest are read and drawn by the app.
    fn served(self) -> Option<&'static str> {
        match self {
            Kind::Html => Some("text/html; charset=utf-8"),
            Kind::Svg => Some("image/svg+xml"),
            _ => None,
        }
    }
}

#[derive(Debug, Serialize, PartialEq)]
pub struct Artifact {
    /// From the artifacts folder, with `/` between folders: `maps/auth.html`.
    pub name: String,
    /// The full path, as the Files tab and the chat's edits name it.
    pub path: String,
    pub kind: Kind,
    /// Last changed, in milliseconds since 1970.
    pub modified: u64,
    pub size: u64,
    /// What the file calls itself, when it was asked for and it has one (see artifact_titles).
    pub title: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct Listing {
    /// The key the folder's frames are served under.
    pub key: String,
    /// Whether HTML may run its scripts: only once WebRTC and preconnect are off in the window (see `lock_down_webkit`).
    pub scripts: bool,
    /// Newest first.
    pub items: Vec<Artifact>,
}

/// The folders artifacts are served for, by key, and the theme `lantern.css` gives them.
#[derive(Default)]
pub struct Artifacts {
    keys: Mutex<HashMap<String, PathBuf>>,
    theme: Mutex<Vec<(String, String)>>,
    locked_down: AtomicBool,
}

impl Artifacts {
    /// Whether artifacts' scripts may run: the policy blocks every request a page makes, but not WebRTC or preconnect,
    /// which can reach any server; so scripts wait until those are off in the window (see `lock_down_webkit`).
    pub fn scripts_allowed(&self) -> bool {
        self.locked_down.load(Ordering::SeqCst)
    }

    /// The folder's key, made the first time it's asked for. Keys last until Lantern quits.
    pub fn key_for(&self, folder: &Path) -> Result<String, String> {
        let mut keys = self.keys.lock().unwrap();
        if let Some((key, _)) = keys.iter().find(|(_, f)| f.as_path() == folder) {
            return Ok(key.clone());
        }
        let mut bytes = [0u8; 16];
        getrandom::fill(&mut bytes).map_err(|e| e.to_string())?;
        let key: String = bytes.iter().map(|b| format!("{b:02x}")).collect();
        keys.insert(key.clone(), folder.to_path_buf());
        Ok(key)
    }

    fn folder_of(&self, key: &str) -> Option<PathBuf> {
        self.keys.lock().unwrap().get(key).cloned()
    }

    /// Keeps the app's current theme for `lantern.css`. Names must be CSS custom properties and values plain: anything
    /// else is dropped, so a value can't end its rule or load anything.
    pub fn set_theme(&self, vars: HashMap<String, String>) {
        let mut kept: Vec<(String, String)> = vars.into_iter().filter(|(name, value)| valid_var(name) && valid_value(value)).collect();
        kept.sort();
        *self.theme.lock().unwrap() = kept;
    }

    fn theme_css(&self) -> String {
        let vars: String = self.theme.lock().unwrap().iter().map(|(n, v)| format!("  {n}: {v};\n")).collect();
        format!(":root {{\n{vars}}}\n{BASE_CSS}")
    }

    /// Answers a `lantern-artifact:` request: `/<key>/lantern.css`, or `/<key>/<file>` for an HTML or SVG artifact or a picture.
    /// It reads the whole file, however big: call it off the main thread.
    pub fn serve(&self, path: &str) -> Response<Vec<u8>> {
        match self.resolve(path) {
            Ok(Served::Theme) => respond(StatusCode::OK, "text/css; charset=utf-8", self.theme_css().into_bytes()),
            Ok(Served::File(full, mime)) => match std::fs::read(&full) {
                Ok(bytes) => respond(StatusCode::OK, mime, bytes),
                Err(_) => not_found(),
            },
            // A picture is served as what its bytes say it is, or not at all.
            Ok(Served::Picture(full)) => match std::fs::read(&full).ok().and_then(|bytes| Some((crate::artifact_pictures::picture_type(&bytes).filter(|t| *t != "image/svg+xml")?, bytes))) {
                Some((mime, bytes)) => respond(StatusCode::OK, mime, bytes),
                None => not_found(),
            },
            Err(()) => not_found(),
        }
    }

    fn resolve(&self, path: &str) -> Result<Served, ()> {
        let path = decode(path.trim_start_matches('/')).ok_or(())?;
        let (key, rest) = path.split_once('/').ok_or(())?;
        let folder = self.folder_of(key).ok_or(())?;
        // Beside any page, so a page in a subfolder links it the same way.
        if rest.rsplit('/').next() == Some(THEME_FILE) {
            return Ok(Served::Theme);
        }
        let mime = Kind::of(rest).and_then(Kind::served);
        if mime.is_none() && !crate::artifact_pictures::is_raster_name(rest) {
            return Err(());
        }
        if rest.split('/').any(|part| part.is_empty() || part == "." || part == "..") {
            return Err(());
        }
        let full = inside_artifacts(&folder, &folder.join(DIR).join(rest))?;
        let meta = std::fs::metadata(&full).map_err(|_| ())?;
        if !meta.is_file() {
            return Err(());
        }
        Ok(match mime {
            Some(mime) => Served::File(full, mime),
            None => Served::Picture(full),
        })
    }
}

enum Served {
    Theme,
    File(PathBuf, &'static str),
    Picture(PathBuf),
}

/// Switches off what in the window's WebKit reaches the network around a page's Content-Security-Policy: WebRTC (a
/// script can reach any STUN or TURN server), `<link rel="preconnect">` (opens a connection, and looks up the host's name,
/// to any server) and DNS prefetching. Private preferences, each sent only if WebKit answers to it; they hold for every
/// frame made afterwards. Scripts are allowed only once WebRTC and preconnect are confirmed off; elsewhere, or when WebKit
/// lacks one of them, artifacts' HTML is shown without its scripts.
pub fn lock_down_webkit(window: &tauri::WebviewWindow, artifacts: std::sync::Arc<Artifacts>) {
    #[cfg(target_os = "macos")]
    {
        let _ = window.with_webview(move |webview| {
            // SAFETY: on macOS `inner` is the window's WKWebView, and this runs on the main thread.
            let off = unsafe { macos::lock_down(webview.inner()) };
            artifacts.locked_down.store(off, Ordering::SeqCst);
            if !off {
                eprintln!("[artifacts] couldn't switch WebRTC, preconnect and DNS prefetch off: artifacts' HTML is shown without its scripts");
            }
        });
    }
    #[cfg(not(target_os = "macos"))]
    let _ = (window, artifacts);
}

#[cfg(target_os = "macos")]
pub(crate) mod macos {
    use objc2::runtime::{AnyClass, AnyObject, Sel};
    use objc2::{msg_send, sel};
    use std::ffi::CStr;

    /// WebKit features that would let a page reach a server its CSP doesn't cover. The first must be found; the others, which
    /// not every macOS has, must be off where they are.
    const PRECONNECT: &str = "LinkPreconnect";
    const ALSO_OFF: [&str; 2] = ["LinkPreconnectEarlyHintsEnabled", "LinkDNSPrefetchEnabled"];

    unsafe fn responds(object: *mut AnyObject, selector: Sel) -> bool {
        msg_send![object, respondsToSelector: selector]
    }

    /// Switches the features off on the WKWebView `view`; true when WebRTC, preconnect and DNS prefetch are confirmed off.
    ///
    /// # Safety
    /// `view` must be a live WKWebView, and this must run on the main thread. Every private selector is checked with
    /// `respondsToSelector:` before it is sent.
    pub unsafe fn lock_down(view: *mut std::ffi::c_void) -> bool {
        let view = view as *mut AnyObject;
        let config: *mut AnyObject = msg_send![view, configuration];
        switch_off(msg_send![config, preferences])
    }

    /// The same on a WKPreferences, for a web view not made yet (a live view's, see live_view/mac.rs).
    ///
    /// # Safety
    /// `prefs` must be a live WKPreferences or null, and this must run on the main thread.
    pub unsafe fn switch_off(prefs: *mut AnyObject) -> bool {
        if prefs.is_null() {
            return false;
        }
        // A name looked up early can carry words out to whoever answers for it.
        let dns_off = responds(prefs, sel!(_setDNSPrefetchingEnabled:)) && responds(prefs, sel!(_dnsPrefetchingEnabled)) && {
            let _: () = msg_send![prefs, _setDNSPrefetchingEnabled: false];
            let enabled: bool = msg_send![prefs, _dnsPrefetchingEnabled];
            !enabled
        };
        let webrtc_off = responds(prefs, sel!(_setPeerConnectionEnabled:)) && {
            let _: () = msg_send![prefs, _setPeerConnectionEnabled: false];
            let enabled: bool = msg_send![prefs, _peerConnectionEnabled];
            !enabled
        };
        let Some(class) = AnyClass::get(c"WKPreferences") else { return false };
        let class_responds: bool = msg_send![class, respondsToSelector: sel!(_features)];
        if !class_responds || !responds(prefs, sel!(_setEnabled:forFeature:)) || !responds(prefs, sel!(_isEnabledForFeature:)) {
            return false;
        }
        let features: *mut AnyObject = msg_send![class, _features];
        if features.is_null() {
            return false;
        }
        let count: usize = msg_send![features, count];
        let mut preconnect_off = false;
        let mut others_off = true;
        for i in 0..count {
            let feature: *mut AnyObject = msg_send![features, objectAtIndex: i];
            let key: *mut AnyObject = msg_send![feature, key];
            if key.is_null() {
                continue;
            }
            let text: *const std::ffi::c_char = msg_send![key, UTF8String];
            if text.is_null() {
                continue;
            }
            let key = CStr::from_ptr(text).to_string_lossy();
            if key == PRECONNECT || ALSO_OFF.contains(&key.as_ref()) {
                let _: () = msg_send![prefs, _setEnabled: false, forFeature: feature];
                let enabled: bool = msg_send![prefs, _isEnabledForFeature: feature];
                if key == PRECONNECT {
                    preconnect_off = !enabled;
                } else {
                    others_off &= !enabled;
                }
            }
        }
        webrtc_off && dns_off && preconnect_off && others_off
    }
}

/// The folder's artifacts folder, resolved, if it really is inside the folder: a cloned repository could ship
/// `.lantern/artifacts` (or `.lantern`) as a symlink to somewhere else.
pub(crate) fn artifacts_root(folder: &Path) -> Result<PathBuf, ()> {
    let folder = folder.canonicalize().map_err(|_| ())?;
    let root = folder.join(DIR).canonicalize().map_err(|_| ())?;
    if root.starts_with(&folder) {
        Ok(root)
    } else {
        Err(())
    }
}

/// `path`, resolved, if it really is inside the folder's artifacts folder (not through a symlink out of it).
pub(crate) fn inside_artifacts(folder: &Path, path: &Path) -> Result<PathBuf, ()> {
    let root = artifacts_root(folder)?;
    let full = path.canonicalize().map_err(|_| ())?;
    if full.starts_with(&root) {
        Ok(full)
    } else {
        Err(())
    }
}

fn respond(status: StatusCode, mime: &str, body: Vec<u8>) -> Response<Vec<u8>> {
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, mime)
        .header("Content-Security-Policy", CSP)
        .header("X-Content-Type-Options", "nosniff")
        .header("X-DNS-Prefetch-Control", "off")
        .header("Referrer-Policy", "no-referrer")
        .header(header::CACHE_CONTROL, "no-store")
        .body(body)
        .unwrap()
}

fn not_found() -> Response<Vec<u8>> {
    respond(StatusCode::NOT_FOUND, "text/plain; charset=utf-8", b"Not found".to_vec())
}

/// Percent-decodes a URL path; None when it isn't valid UTF-8 or has a bad escape.
fn decode(path: &str) -> Option<String> {
    let text = percent_decode(path)?;
    // A query or fragment isn't part of the file's name.
    Some(text.split(['?', '#']).next().unwrap_or_default().to_string())
}

/// `path` with its escapes read; None when it isn't valid UTF-8 or has a bad one.
pub(crate) fn percent_decode(path: &str) -> Option<String> {
    let bytes = path.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            let hex = std::str::from_utf8(bytes.get(i + 1..i + 3)?).ok()?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

fn valid_var(name: &str) -> bool {
    name.len() <= 64 && name.starts_with("--") && name.len() > 2 && name[2..].chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

fn valid_value(value: &str) -> bool {
    value.len() <= 300 && !value.trim().is_empty() && value.chars().all(|c| c.is_ascii_alphanumeric() || " #%(),./-_\"'".contains(c)) && !value.to_ascii_lowercase().contains("url(")
}

/// The folder's artifacts, newest first: every HTML, SVG, Markdown and Mermaid file under `.lantern/artifacts/`.
pub fn list(folder: &Path) -> Vec<Artifact> {
    let root = folder.join(DIR);
    let Ok(canonical_root) = artifacts_root(folder) else { return Vec::new() };
    let mut items = Vec::new();
    let walker = ignore::WalkBuilder::new(&root).hidden(true).git_ignore(false).git_global(false).git_exclude(false).ignore(false).max_depth(Some(MAX_DEPTH)).build();
    for entry in walker.filter_map(Result::ok) {
        if items.len() >= MAX_LISTED {
            break;
        }
        if !entry.file_type().is_some_and(|t| t.is_file()) {
            continue;
        }
        let Some(kind) = Kind::of(&entry.file_name().to_string_lossy()) else { continue };
        // A symlink to somewhere else isn't an artifact of this folder.
        if !entry.path().canonicalize().is_ok_and(|p| p.starts_with(&canonical_root)) {
            continue;
        }
        let Ok(meta) = entry.metadata() else { continue };
        let Ok(rel) = entry.path().strip_prefix(&root) else { continue };
        let name = rel.components().map(|c| c.as_os_str().to_string_lossy()).collect::<Vec<_>>().join("/");
        let modified = meta.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as u64);
        items.push(Artifact { name, path: entry.path().display().to_string(), kind, modified, size: meta.len(), title: None });
    }
    items.sort_by(|a, b| b.modified.cmp(&a.modified).then_with(|| a.name.cmp(&b.name)));
    items
}

/// Reads a Markdown or Mermaid artifact for the app to draw.
pub fn read(folder: &Path, name: &str) -> Result<String, String> {
    let kind = Kind::of(name).ok_or("That isn't an artifact.")?;
    if kind.served().is_some() {
        return Err("HTML and SVG artifacts are shown in their frame.".into());
    }
    let (file, _) = file_of(folder, name)?;
    text_of(&file, false)
}

/// The artifact `name`, as a listing gave it: its file, resolved, never outside the folder's artifacts folder.
fn file_of(folder: &Path, name: &str) -> Result<(PathBuf, std::fs::Metadata), String> {
    if name.split('/').any(|part| part.is_empty() || part == "." || part == "..") {
        return Err("That isn't an artifact.".into());
    }
    let full = inside_artifacts(folder, &folder.join(DIR).join(name)).map_err(|_| "That artifact is gone.".to_string())?;
    let meta = std::fs::metadata(&full).map_err(|e| e.to_string())?;
    if !meta.is_file() {
        return Err("That isn't an artifact.".into());
    }
    Ok((full, meta))
}

/// The file's text as a phone is given it: a page (HTML, SVG) cleaned, the rest as written.
fn text_of(file: &Path, page: bool) -> Result<String, String> {
    let text = std::fs::read_to_string(file).map_err(|_| "That artifact isn't text.".to_string())?;
    Ok(if page { defuse(&text) } else { text })
}

/// The most of an artifact's text a phone that asks for it whole is sent (an older one: a newer one asks in pieces, see
/// `Pieces`, and has no limit).
pub const PHONE_MAX: u64 = 1024 * 1024;

/// An artifact's text for a phone. Any kind: the phone has no frame to serve from, so it draws HTML and SVG itself, in a web
/// view with scripts off and a policy that blocks every request (the phone app's artifact page, in apple/, applies the same policy). The policy
/// doesn't stop a page's `<link rel=preconnect>` or a link's host being looked up ahead of a tap, which reach a server
/// without a request the policy sees; so those are taken out here, where they are text, before the phone has the page.
pub fn read_for_phone(folder: &Path, name: &str) -> Result<String, String> {
    let page = Kind::of(name).ok_or("That isn't an artifact.")?.served().is_some();
    let (file, meta) = file_of(folder, name)?;
    if meta.len() > PHONE_MAX {
        return Err("That artifact is too big to show.".into());
    }
    text_of(&file, page)
}

/// The most of a page's text in one piece sent to a phone: what a slow connection carries in a second or two.
pub const PIECE: usize = 256 * 1024;
/// How many pages' cleaned text one phone's connection holds at once.
const HELD: usize = 2;
/// How long a held page nobody asks more of is kept.
const HELD_FOR: Duration = Duration::from_secs(30);

/// A piece of an artifact's cleaned text (see protocol::RemoteArtifactPiece).
#[derive(Debug, Clone, PartialEq)]
pub struct Piece {
    pub text: String,
    pub next: u64,
    pub total: u64,
    pub version: String,
}

/// The pages one phone's connection is reading in pieces.
#[derive(Default)]
pub struct Pieces {
    held: Vec<Held>,
}

struct Held {
    /// The file, resolved, and whether it was cleaned as a page is: two names can lead to one file and not be cleaned alike.
    file: PathBuf,
    page: bool,
    /// Whether its pictures are linked for the phone (see artifact_pictures::defuse_pictures).
    pictures: bool,
    stamp: Stamp,
    text: String,
    version: String,
    used: Instant,
}

/// What a file was when it was read: enough to tell that it has been written since.
#[derive(Clone, Copy, PartialEq, Debug)]
pub(crate) struct Stamp {
    len: u64,
    modified: Option<SystemTime>,
    /// When it last changed in any way, and which file it is: a copy that keeps the old times still differs here.
    #[cfg(unix)]
    changed: (i64, i64, u64),
}

impl Stamp {
    pub(crate) fn of(meta: &std::fs::Metadata) -> Stamp {
        #[cfg(unix)]
        use std::os::unix::fs::MetadataExt;
        Stamp {
            len: meta.len(),
            modified: meta.modified().ok(),
            #[cfg(unix)]
            changed: (meta.ctime(), meta.ctime_nsec(), meta.ino()),
        }
    }
}

impl Pieces {
    /// The piece of `name`'s text from byte `from` on: the same text `read_for_phone` gives, whole and cleaned before it is
    /// cut, so nothing can slip past `defuse` by falling across two pieces. `version` is the mark of what the earlier pieces
    /// came from; when the file says something else now, the piece is that one's first. The text is held until its end has
    /// gone, and read again only when the file has been written (or it was let go).
    pub fn read(&mut self, folder: &Path, name: &str, from: u64, version: Option<&str>, now: Instant) -> Result<Piece, String> {
        self.read_as(folder, name, from, version, false, now)
    }

    /// `read`, for a phone that shows the pictures beside a page too (`pictures`): then the page links them.
    pub fn read_as(&mut self, folder: &Path, name: &str, from: u64, version: Option<&str>, pictures: bool, now: Instant) -> Result<Piece, String> {
        let page = Kind::of(name).ok_or("That isn't an artifact.")?.served().is_some();
        let (file, meta) = file_of(folder, name)?;
        // Taken before the text is read: a write during the reading shows at the next piece.
        let stamp = Stamp::of(&meta);
        let pictures = pictures && page;
        let kept = self.held.iter().position(|h| h.file == file && h.page == page && h.pictures == pictures).map(|i| self.held.remove(i));
        let held = match kept.filter(|h| h.stamp == stamp) {
            Some(held) => held,
            None => {
                // The oldest goes before this one is read, not after: never more than HELD pages in memory.
                while self.held.len() >= HELD {
                    self.held.remove(0);
                }
                let text = if pictures {
                    let raw = text_of(&file, false)?;
                    crate::artifact_pictures::defuse_pictures(&raw, folder, name)
                } else {
                    text_of(&file, page)?
                };
                let version = Sha256::digest(text.as_bytes()).iter().map(|b| format!("{b:02x}")).collect();
                Held { file, page, pictures, stamp, text, version, used: now }
            }
        };
        let from = if version == Some(held.version.as_str()) { from } else { 0 };
        let from = usize::try_from(from).ok().filter(|&f| held.text.is_char_boundary(f)).ok_or("That isn't a place in that artifact.")?;
        let mut end = held.text.len().min(from + PIECE);
        while !held.text.is_char_boundary(end) {
            end -= 1;
        }
        let piece = Piece { text: held.text[from..end].to_string(), next: end as u64, total: held.text.len() as u64, version: held.version.clone() };
        if end < held.text.len() {
            self.held.push(Held { used: now, ..held });
        }
        Ok(piece)
    }

    /// Lets go of what nobody has asked more of for a while: a page left half read.
    pub fn sweep(&mut self, now: Instant) {
        self.held.retain(|h| now.saturating_duration_since(h.used) < HELD_FOR);
    }
}

/// `html` with what makes a web view reach a server on its own taken out: every `<link`, `<base` and `<meta` tag (preconnect,
/// dns-prefetch, prefetch, preload, a stylesheet from elsewhere, a refresh to another page), and every `href`, `src`, `srcset`, `action`, `formaction`,
/// `poster`, `ping`, `data`, `background`, `manifest`, `profile` and `srcdoc` attribute that doesn't point at the page itself (`#...`)
/// or carry its data inline (`data:`). Plain text replacement of the exact tokens, not a parse: a parse can disagree with
/// the web view about where a tag begins (a comment, a quote that never closes), and a token the web view reads is a token
/// this sees. A page's own words that look like these are changed too, which is the price.
pub fn defuse(html: &str) -> String {
    use std::sync::OnceLock;
    static TAGS: OnceLock<regex::Regex> = OnceLock::new();
    static ATTRS: OnceLock<regex::Regex> = OnceLock::new();
    let tags = TAGS.get_or_init(|| regex::Regex::new(r"(?i)<(link|base|meta)\b").unwrap());
    let attrs = ATTRS.get_or_init(|| {
        regex::Regex::new(r#"(?i)(^|[^A-Za-z0-9_-])((?:[A-Za-z]+:)?(?:href|src|srcset|action|formaction|poster|ping|data|background|manifest|profile|srcdoc))(\s*=\s*)(["']?)(#|data:)?"#).unwrap()
    });
    let html = tags.replace_all(html, "<x-$1");
    attrs
        .replace_all(&html, |c: &regex::Captures| {
            let (lead, name, eq, quote) = (&c[1], &c[2], &c[3], &c[4]);
            match c.get(5) {
                // Its own fragment, or data it carries: kept as it was. Not a list of candidates (`srcset`), whose later
                // entries may name a server after a first that is data.
                Some(keep) if !name.to_ascii_lowercase().ends_with("srcset") => format!("{lead}{name}{eq}{quote}{}", keep.as_str()),
                _ => format!("{lead}x-{}{eq}{quote}", name.replace(':', "-")),
            }
        })
        .into_owned()
}

/// Plain defaults under the theme's variables, so a page that only links `lantern.css` already looks like the app.
const BASE_CSS: &str = "html { color-scheme: var(--color-scheme, light dark); }
body { margin: 0; padding: 16px; background: var(--pane, Canvas); color: var(--text, CanvasText); font: 13px/1.5 var(--ui, -apple-system, sans-serif); }
h1, h2, h3 { line-height: 1.25; margin: 1.2em 0 0.5em; }
h1 { font-size: 20px; } h2 { font-size: 16px; } h3 { font-size: 14px; }
a { color: inherit; }
code, pre { font-family: var(--mono, ui-monospace, monospace); font-size: 12px; background: var(--code-bg, transparent); border-radius: var(--radius-inner, 4px); }
code { padding: 1px 4px; } pre { padding: 10px 12px; overflow: auto; }
table { border-collapse: collapse; } th, td { border: 1px solid var(--line, #ccc); padding: 4px 8px; text-align: left; }
hr { border: none; border-top: 1px solid var(--line, #ccc); }
svg { max-width: 100%; height: auto; }
";

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn folder() -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir_all(dir.path().join(DIR).join("maps")).unwrap();
        dir
    }

    fn header<'a>(r: &'a Response<Vec<u8>>, name: &str) -> &'a str {
        r.headers().get(name).unwrap().to_str().unwrap()
    }

    #[test]
    fn a_phone_gets_every_kind_with_the_ways_a_page_reaches_a_server_on_its_own_taken_out() {
        let dir = folder();
        let page = r##"<!doctype html><meta http-equiv="refresh" content="0;url=http://evil.test/"><LINK rel=preconnect href="http://evil.test"><base href="http://evil.test/"><a href="https://evil.test/x">x</a><a href='#top'>top</a><img src="data:image/png;base64,AA=="><img src=http://evil.test/p.png><svg><use xlink:href="#a"/><image xlink:href="http://evil.test/i.png"/></svg><form action=http://evil.test><button formaction="http://evil.test">go</button></form><a data-src="x" href = "http://evil.test">y</a><img srcset="data:image/png;base64,AA== 1x, http://evil.test/p.png 2x"><iframe srcdoc="&lt;link rel=preconnect href=http://evil.test&gt;"></iframe><IFRAME SRCDOC='&#60;link rel=preconnect&#62;'></IFRAME>"##;
        fs::write(dir.path().join(DIR).join("page.html"), page).unwrap();
        fs::write(dir.path().join(DIR).join("notes.md"), "# notes\n[a link](https://example.com)").unwrap();
        fs::write(dir.path().join(DIR).join("flow.mmd"), "graph TD; A-->B").unwrap();
        let html = read_for_phone(dir.path(), "page.html").unwrap();
        for gone in ["<link", "<LINK", "<base", "<meta", " href=\"http", " href = \"http", " src=http", "xlink:href=\"http", " action=http", " formaction=\"http", " srcdoc=", " SRCDOC=", " srcset="] {
            assert!(!html.contains(gone), "{gone:?} is still in {html}");
        }
        // Its own fragments and its inline data stay, and a word that only looks like an attribute is left alone.
        assert!(html.contains("href='#top'") && html.contains("xlink:href=\"#a\"") && html.contains("src=\"data:image/png;base64,AA==\"") && html.contains("data-src=\"x\""), "{html}");
        // Markdown and Mermaid are text the phone draws: not changed.
        assert_eq!(read_for_phone(dir.path(), "notes.md").unwrap(), "# notes\n[a link](https://example.com)");
        assert_eq!(read_for_phone(dir.path(), "flow.mmd").unwrap(), "graph TD; A-->B");
    }

    #[test]
    fn a_phone_cant_read_outside_the_artifacts_or_a_big_one() {
        let dir = folder();
        fs::write(dir.path().join("secret.md"), "secret").unwrap();
        fs::write(dir.path().join(DIR).join("big.html"), "x".repeat(PHONE_MAX as usize + 1)).unwrap();
        for name in ["../secret.md", "/etc/passwd", "maps/../../secret.md", "", "maps//x.md", "nothing.md", "notes.txt", "a.json"] {
            assert!(read_for_phone(dir.path(), name).is_err(), "{name:?}");
        }
        assert_eq!(read_for_phone(dir.path(), "big.html").unwrap_err(), "That artifact is too big to show.");
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(dir.path().join("secret.md"), dir.path().join(DIR).join("link.md")).unwrap();
            assert!(read_for_phone(dir.path(), "link.md").is_err(), "a symlink out of the folder");
        }
    }

    /// Every piece of `name`, joined, with the version they share. Each is checked on the way.
    fn whole(pieces: &mut Pieces, folder: &Path, name: &str) -> (String, String) {
        let mut text = String::new();
        let (mut from, mut version) = (0, None::<String>);
        loop {
            let p = pieces.read(folder, name, from, version.as_deref(), Instant::now()).unwrap();
            assert!(p.text.len() <= PIECE, "a piece of {} bytes", p.text.len());
            assert_eq!(p.next, from + p.text.len() as u64);
            assert!(p.next <= p.total);
            assert!(version.as_ref().is_none_or(|v| *v == p.version), "one version all the way");
            text.push_str(&p.text);
            (from, version) = (p.next, Some(p.version));
            if from == p.total {
                return (text, version.unwrap());
            }
            assert!(!p.text.is_empty(), "no progress");
        }
    }

    fn write(dir: &tempfile::TempDir, name: &str, text: &str) {
        fs::write(dir.path().join(DIR).join(name), text).unwrap();
    }

    #[test]
    fn a_big_page_comes_in_pieces_that_together_are_the_whole_cleaned_page() {
        let dir = folder();
        let raw = "<p><a href=\"http://evil.test\">x</a><img src=\"data:image/png;base64,AA==\"></p>\n".repeat(170_000);
        assert!(raw.len() > 12 * 1024 * 1024);
        write(&dir, "big.html", &raw);
        let (text, _) = whole(&mut Pieces::default(), dir.path(), "big.html");
        assert!(text == defuse(&raw), "the pieces aren't the cleaned page");
    }

    #[test]
    fn a_tag_or_an_attribute_that_falls_across_a_pieces_edge_is_still_cleaned() {
        let dir = folder();
        for (name, hazard) in [("tag.html", "<link rel=preconnect href=\"http://evil.test\">"), ("attr.html", "<a href=\"http://evil.test\">x</a>")] {
            // Every place the edge can fall inside it.
            for before in 1..hazard.len() {
                let raw = format!("{}{hazard}{}", "a ".repeat((PIECE - before) / 2), "b".repeat(100));
                write(&dir, name, &raw);
                let (text, _) = whole(&mut Pieces::default(), dir.path(), name);
                assert_eq!(text, defuse(&raw), "{before} bytes before the edge");
                assert!(!text.contains("<link") && !text.contains(" href=\"http"), "{before} bytes before the edge");
            }
        }
    }

    #[test]
    fn a_piece_is_cut_between_characters() {
        let dir = folder();
        // Two-, three- and four-byte characters, at every offset from the edge.
        for lead in 0..5 {
            let raw = format!("{}{}", "a".repeat(lead), "\u{e9}\u{20ac}\u{1f600}\u{feff}".repeat(PIECE / 4));
            write(&dir, "words.md", &raw);
            let (text, _) = whole(&mut Pieces::default(), dir.path(), "words.md");
            assert_eq!(text, raw);
        }
    }

    #[test]
    fn a_page_written_again_midway_starts_over_on_the_new_words() {
        let dir = folder();
        write(&dir, "live.html", &"a".repeat(PIECE * 3));
        let mut pieces = Pieces::default();
        let first = pieces.read(dir.path(), "live.html", 0, None, Instant::now()).unwrap();
        write(&dir, "live.html", &"b".repeat(PIECE * 2 + 7));
        let next = pieces.read(dir.path(), "live.html", first.next, Some(&first.version), Instant::now()).unwrap();
        assert_ne!(next.version, first.version);
        assert_eq!((next.next, next.total), (PIECE as u64, PIECE as u64 * 2 + 7));
        assert!(next.text.starts_with("bbb"));
    }

    #[test]
    fn a_read_carries_on_from_where_it_was_once_the_held_text_is_gone_if_the_words_are_the_same() {
        let dir = folder();
        let raw = "<p href=x>words</p>\n".repeat(60_000);
        write(&dir, "page.html", &raw);
        let first = Pieces::default().read(dir.path(), "page.html", 0, None, Instant::now()).unwrap();
        // Another connection: nothing held. The same words written again are the same version too.
        write(&dir, "page.html", &raw);
        let second = Pieces::default().read(dir.path(), "page.html", first.next, Some(&first.version), Instant::now()).unwrap();
        assert_eq!(second.version, first.version);
        assert_eq!(second.next, first.next + second.text.len() as u64);
        assert!(defuse(&raw)[first.next as usize..].starts_with(&second.text));
    }

    #[test]
    fn a_piece_asked_from_nowhere_in_the_text_is_refused() {
        let dir = folder();
        write(&dir, "short.md", "\u{e9}t\u{e9}");
        let mut pieces = Pieces::default();
        let version = pieces.read(dir.path(), "short.md", 0, None, Instant::now()).unwrap().version;
        // Five bytes: a place inside a character, or past the end, is none.
        for (from, is_one) in [(1, false), (2, true), (4, false), (5, true), (6, false), (u64::MAX, false)] {
            let got = pieces.read(dir.path(), "short.md", from, Some(&version), Instant::now());
            assert_eq!(got.is_ok(), is_one, "{from}: {got:?}");
        }
    }

    #[test]
    fn pieces_come_only_from_the_folders_artifacts() {
        let dir = folder();
        fs::write(dir.path().join("secret.md"), "secret").unwrap();
        write(&dir, "data.json", "{}");
        let mut pieces = Pieces::default();
        for name in ["../secret.md", "/etc/passwd", "maps/../../secret.md", "", "maps//x.md", "nothing.md", "data.json", "maps"] {
            assert!(pieces.read(dir.path(), name, 0, None, Instant::now()).is_err_and(|e| e != "not yet"), "{name:?}");
        }
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(dir.path().join("secret.md"), dir.path().join(DIR).join("link.md")).unwrap();
            assert!(pieces.read(dir.path(), "link.md", 0, None, Instant::now()).is_err_and(|e| e != "not yet"), "a symlink out of the folder");
            // A page swapped for a way out after its first piece: the held text doesn't answer for it.
            write(&dir, "swap.md", &"a".repeat(PIECE * 2));
            let first = pieces.read(dir.path(), "swap.md", 0, None, Instant::now()).unwrap();
            fs::remove_file(dir.path().join(DIR).join("swap.md")).unwrap();
            std::os::unix::fs::symlink(dir.path().join("secret.md"), dir.path().join(DIR).join("swap.md")).unwrap();
            assert!(pieces.read(dir.path(), "swap.md", first.next, Some(&first.version), Instant::now()).is_err());
        }
    }

    #[cfg(unix)]
    #[test]
    fn a_page_is_cleaned_even_when_its_file_was_just_read_as_words_under_another_name() {
        let dir = folder();
        let raw = format!("<link rel=preconnect href=\"http://evil.test\">{}", "a".repeat(PIECE));
        write(&dir, "page.html", &raw);
        std::os::unix::fs::symlink(dir.path().join(DIR).join("page.html"), dir.path().join(DIR).join("words.md")).unwrap();
        let mut pieces = Pieces::default();
        assert!(pieces.read(dir.path(), "words.md", 0, None, Instant::now()).unwrap().text.starts_with("<link"));
        assert!(pieces.read(dir.path(), "page.html", 0, None, Instant::now()).unwrap().text.starts_with("<x-link"));
    }

    #[test]
    fn a_connection_holds_no_more_than_two_pages_and_lets_them_go() {
        let dir = folder();
        for name in ["a.md", "b.md", "c.md"] {
            write(&dir, name, &"x".repeat(PIECE + 1));
        }
        let start = Instant::now();
        let mut pieces = Pieces::default();
        for name in ["a.md", "b.md", "c.md"] {
            pieces.read(dir.path(), name, 0, None, start).unwrap();
        }
        assert_eq!(pieces.held.len(), HELD, "the oldest went");
        whole(&mut pieces, dir.path(), "c.md");
        assert_eq!(pieces.held.len(), 1, "one read to its end is let go");
        pieces.sweep(start + HELD_FOR / 2);
        assert_eq!(pieces.held.len(), 1);
        pieces.sweep(Instant::now() + HELD_FOR + Duration::from_secs(1));
        assert_eq!(pieces.held.len(), 0, "and one nobody asks more of");
    }

    #[test]
    fn the_windows_frame_gets_the_pictures_lying_beside_a_page() {
        let dir = folder();
        let root = dir.path().join(DIR);
        let png = crate::artifact_pictures::tests::png(3, 5);
        fs::write(root.join("maps/before.png"), &png).unwrap();
        fs::write(root.join("after.JPG"), [0xFF, 0xD8, 0xFF, 0xD9]).unwrap();
        fs::write(root.join("fake.png"), "<script>alert(1)</script>").unwrap();
        fs::write(dir.path().join("secret.png"), &png).unwrap();
        let a = Artifacts::default();
        let key = a.key_for(dir.path()).unwrap();
        let r = a.serve(&format!("/{key}/maps/before.png?v=1"));
        assert_eq!((r.status(), r.body()), (StatusCode::OK, &png));
        assert_eq!(header(&r, "content-type"), "image/png");
        assert_eq!(header(&r, "x-content-type-options"), "nosniff");
        assert_eq!(header(&a.serve(&format!("/{key}/after.JPG")), "content-type"), "image/jpeg");
        // A frame's page may load pictures from the scheme, and still nothing from a server.
        let csp = header(&a.serve(&format!("/{key}/maps/before.png")), "content-security-policy").to_string();
        assert!(csp.contains("img-src lantern-artifact: data: blob:;"), "{csp}");
        assert!(!csp.contains("http") && !csp.contains("connect-src"), "{csp}");
        #[cfg(unix)]
        std::os::unix::fs::symlink(dir.path().join("secret.png"), root.join("link.png")).unwrap();
        for path in ["fake.png", "../../secret.png", "%2e%2e/%2e%2e/secret.png", "link.png", "missing.png", "maps"] {
            assert_eq!(a.serve(&format!("/{key}/{path}")).status(), StatusCode::NOT_FOUND, "{path}");
        }
        // A picture is not an artifact: it isn't listed or read as one.
        assert!(list(dir.path()).is_empty());
        assert!(read(dir.path(), "maps/before.png").is_err());
    }

    #[test]
    fn serves_html_and_svg_under_the_folders_key_with_a_strict_policy() {
        let dir = folder();
        fs::write(dir.path().join(DIR).join("maps/auth flow.html"), "<p>hi</p>").unwrap();
        fs::write(dir.path().join(DIR).join("chart.svg"), "<svg/>").unwrap();
        let a = Artifacts::default();
        let key = a.key_for(dir.path()).unwrap();
        assert_eq!(a.key_for(dir.path()).unwrap(), key, "one key per folder");
        let r = a.serve(&format!("/{key}/maps/auth%20flow.html"));
        assert_eq!(r.status(), StatusCode::OK);
        assert_eq!(r.body(), b"<p>hi</p>");
        assert_eq!(header(&r, "content-type"), "text/html; charset=utf-8");
        let csp = header(&r, "content-security-policy");
        assert!(csp.starts_with("default-src 'none'"));
        assert!(csp.contains("sandbox allow-scripts"));
        assert!(!csp.contains("connect-src"), "no requests at all");
        assert_eq!(a.serve(&format!("/{key}/chart.svg")).status(), StatusCode::OK);
        assert_eq!(header(&a.serve(&format!("/{key}/chart.svg")), "content-type"), "image/svg+xml");
    }

    #[test]
    fn the_window_shows_an_artifact_of_any_size() {
        let dir = folder();
        let big = "x".repeat(12 * 1024 * 1024);
        for name in ["big.html", "big.md"] {
            fs::write(dir.path().join(DIR).join(name), &big).unwrap();
        }
        let a = Artifacts::default();
        let key = a.key_for(dir.path()).unwrap();
        let r = a.serve(&format!("/{key}/big.html"));
        assert_eq!((r.status(), r.body().len()), (StatusCode::OK, big.len()));
        assert_eq!(read(dir.path(), "big.md").map(|t| t.len()), Ok(big.len()));
    }

    #[test]
    fn refuses_unknown_keys_other_kinds_and_paths_out_of_the_folder() {
        let dir = folder();
        fs::write(dir.path().join("secret.html"), "secret").unwrap();
        fs::write(dir.path().join(DIR).join("notes.md"), "# notes").unwrap();
        fs::write(dir.path().join(DIR).join("data.json"), "{}").unwrap();
        let a = Artifacts::default();
        let key = a.key_for(dir.path()).unwrap();
        for path in [
            "/nope/notes.md".to_string(),
            format!("/{key}/../../secret.html"),
            format!("/{key}/%2e%2e/%2e%2e/secret.html"),
            format!("/{key}/maps/../../../secret.html"),
            format!("/{key}//etc/passwd.html"),
            format!("/{key}/notes.md"),
            format!("/{key}/data.json"),
            format!("/{key}/missing.html"),
            format!("/{key}/bad%zz.html"),
        ] {
            assert_eq!(a.serve(&path).status(), StatusCode::NOT_FOUND, "{path}");
        }
    }

    #[cfg(unix)]
    #[test]
    fn a_symlink_out_of_the_artifacts_folder_is_neither_served_nor_listed() {
        let dir = folder();
        fs::write(dir.path().join("secret.html"), "secret").unwrap();
        std::os::unix::fs::symlink(dir.path().join("secret.html"), dir.path().join(DIR).join("leak.html")).unwrap();
        std::os::unix::fs::symlink(dir.path(), dir.path().join(DIR).join("up")).unwrap();
        let a = Artifacts::default();
        let key = a.key_for(dir.path()).unwrap();
        assert_eq!(a.serve(&format!("/{key}/leak.html")).status(), StatusCode::NOT_FOUND);
        assert_eq!(a.serve(&format!("/{key}/up/secret.html")).status(), StatusCode::NOT_FOUND);
        assert!(list(dir.path()).is_empty());
        assert!(read(dir.path(), "up/secret.md").is_err());
    }

    #[cfg(unix)]
    #[test]
    fn an_artifacts_folder_that_is_a_symlink_out_of_the_folder_is_ignored() {
        let outside = tempfile::tempdir().unwrap();
        fs::write(outside.path().join("secret.html"), "secret").unwrap();
        fs::write(outside.path().join("notes.md"), "secret").unwrap();
        // .lantern/artifacts itself points away.
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir_all(dir.path().join(".lantern")).unwrap();
        std::os::unix::fs::symlink(outside.path(), dir.path().join(DIR)).unwrap();
        // .lantern points away, with an artifacts folder there.
        let other = tempfile::tempdir().unwrap();
        fs::create_dir_all(outside.path().join("artifacts")).unwrap();
        fs::write(outside.path().join("artifacts/secret.html"), "secret").unwrap();
        std::os::unix::fs::symlink(outside.path(), other.path().join(".lantern")).unwrap();
        let a = Artifacts::default();
        for folder in [dir.path(), other.path()] {
            let key = a.key_for(folder).unwrap();
            assert!(list(folder).is_empty());
            assert_eq!(a.serve(&format!("/{key}/secret.html")).status(), StatusCode::NOT_FOUND);
            assert!(read(folder, "notes.md").is_err());
        }
    }

    #[test]
    fn the_theme_keeps_only_plain_variables() {
        let dir = folder();
        let a = Artifacts::default();
        let key = a.key_for(dir.path()).unwrap();
        a.set_theme(HashMap::from([
            ("--bg".to_string(), "#ffffff".to_string()),
            ("--ui".to_string(), "-apple-system, \"SF Pro Text\", sans-serif".to_string()),
            ("--shadow".to_string(), "0 1px 3px rgba(0, 0, 0, 0.06)".to_string()),
            ("--evil".to_string(), "red; } body { background: url(https://x.example/)".to_string()),
            ("--img".to_string(), "url(data)".to_string()),
            ("color".to_string(), "red".to_string()),
        ]));
        assert_eq!(a.serve(&format!("/{key}/maps/lantern.css")).status(), StatusCode::OK);
        let r = a.serve(&format!("/{key}/lantern.css"));
        assert_eq!(header(&r, "content-type"), "text/css; charset=utf-8");
        let css = String::from_utf8(r.body().clone()).unwrap();
        assert!(css.contains("--bg: #ffffff;"));
        assert!(css.contains("--ui: -apple-system, \"SF Pro Text\", sans-serif;"));
        assert!(css.contains("--shadow: 0 1px 3px rgba(0, 0, 0, 0.06);"));
        assert!(!css.contains("--evil") && !css.contains("x.example") && !css.contains("--img") && !css.contains("color: red"));
    }

    #[test]
    fn lists_artifacts_newest_first_and_reads_markdown_and_mermaid() {
        let dir = folder();
        let root = dir.path().join(DIR);
        fs::write(root.join("old.md"), "# old").unwrap();
        fs::write(root.join("skip.txt"), "no").unwrap();
        fs::write(root.join(".hidden.html"), "no").unwrap();
        fs::write(root.join("maps/flow.mmd"), "graph TD; a-->b").unwrap();
        let old = std::time::SystemTime::now() - std::time::Duration::from_secs(60);
        fs::File::options().write(true).open(root.join("old.md")).unwrap().set_modified(old).unwrap();
        let items = list(dir.path());
        let names: Vec<_> = items.iter().map(|i| i.name.as_str()).collect();
        assert_eq!(names, ["maps/flow.mmd", "old.md"]);
        assert_eq!(items[0].kind, Kind::Mermaid);
        assert_eq!(read(dir.path(), "maps/flow.mmd").unwrap(), "graph TD; a-->b");
        assert!(read(dir.path(), "../x.md").is_err());
        assert!(list(&dir.path().join("nowhere")).is_empty());
    }
}
