//! The pictures of sent messages, read back from the transcript Claude Code keeps: Lantern stores no copies. A picture is
//! asked for by the id of the message it came with, in a chat's own transcript; never by a path.
use crate::remote::protocol::{kind_of, RemoteImage, IMAGES_MAX};
use crate::shape_images::{header_size, showable, Prepared, PIXELS_MAX, SOURCE_MAX};
use crate::ui_event::UiEvent;
use base64::Engine;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom};
use std::os::unix::fs::MetadataExt;
use std::path::{Path, PathBuf};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::SystemTime;

/// The largest picture that is shown, decoded: what Claude itself takes.
pub const SHOWN_BYTES_MAX: usize = 5 << 20;
/// The most pixels its header may claim: more would cost too much memory to draw.
pub const SHOWN_PIXELS_MAX: u64 = 40_000_000;

/// The most pictures looked at in one record: claude joins messages that waited out a turn into one.
pub const IN_ONE_RECORD: usize = 4 * IMAGES_MAX;

/// A new message id, as Claude Code writes them (a random UUID).
pub fn new_id() -> String {
    let mut b = [0u8; 16];
    getrandom::fill(&mut b).expect("the system gives random bytes");
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    let hex: String = b.iter().map(|x| format!("{x:02x}")).collect();
    format!("{}-{}-{}-{}-{}", &hex[..8], &hex[8..12], &hex[12..16], &hex[16..20], &hex[20..])
}

/// Whether `id` is shaped like one: nothing else is ever looked for in a transcript.
pub fn is_id(id: &str) -> bool {
    id.len() == 36 && id.bytes().enumerate().all(|(i, b)| if matches!(i, 8 | 13 | 18 | 23) { b == b'-' } else { b.is_ascii_hexdigit() })
}

/// The most transcripts whose places are remembered.
const REMEMBERED: usize = 64;

/// Where the records with pictures are in one transcript: a long chat's is a hundred megabytes and more, so it is looked
/// through once, and after that only what has been written since.
#[derive(Default)]
struct Index {
    /// The file as it was when last looked through: which one, how long, and when it was written.
    seen: Option<(u64, u64, SystemTime)>,
    /// How far into it the whole lines have been looked through.
    upto: u64,
    /// The line each message's record starts at, by the ids it is asked for by.
    at: HashMap<String, u64>,
    /// The same for a record that says it took a message in (see `Held::merged`), by that message's id.
    named: HashMap<String, u64>,
}

/// The transcripts' indexes, the one used longest ago first.
type Remembered = Vec<(PathBuf, Arc<Mutex<Index>>)>;
static INDEXES: LazyLock<Mutex<Remembered>> = LazyLock::new(Default::default);

/// The index of `transcript`: the one remembered, or a new one in place of the one used longest ago.
fn index_of(all: &mut Remembered, transcript: &Path) -> Arc<Mutex<Index>> {
    let index = match all.iter().position(|(file, _)| file == transcript) {
        Some(i) => all.remove(i).1,
        None => Default::default(),
    };
    if all.len() >= REMEMBERED {
        all.remove(0);
    }
    all.push((transcript.to_path_buf(), index.clone()));
    index
}

/// What says whose a record is, and nothing of what it holds.
#[derive(Deserialize)]
struct Head {
    #[serde(rename = "type")]
    kind: Option<String>,
    uuid: Option<String>,
    attachment: Option<Attached>,
    /// Taken as it is: written any other way, it is as if it weren't there, never a record that can't be read.
    #[serde(rename = "mergedSendUuids")]
    merged: Option<Value>,
}

/// The ids in a record's `mergedSendUuids`: those of the other queued messages claude joined into it. Most records, and
/// some versions of claude, have none.
fn listed(merged: &Value) -> Option<Vec<String>> {
    merged.as_array().map(|ids| ids.iter().filter_map(Value::as_str).map(String::from).collect())
}

/// A record with pictures.
struct Held {
    /// The ids it is asked for by.
    own: Vec<String>,
    /// The other messages it says it holds, in the order it holds them, before its own. None: it doesn't say.
    merged: Option<Vec<String>>,
    pictures: Vec<Option<RemoteImage>>,
}

#[derive(Deserialize)]
struct Attached {
    #[serde(rename = "type")]
    kind: Option<String>,
    source_uuid: Option<String>,
}

impl Head {
    /// A message typed at rest is a user record; one claude read mid-turn is an attachment holding it (see history.rs).
    fn ids(self) -> impl Iterator<Item = String> {
        let ids = match (self.kind.as_deref(), self.attachment) {
            (Some("user"), _) => [self.uuid, None],
            (Some("attachment"), Some(a)) if a.kind.as_deref() == Some("queued_command") => [a.source_uuid, self.uuid],
            _ => [None, None],
        };
        ids.into_iter().flatten()
    }
}

impl Index {
    /// Looks through what of `file` hasn't been: all of it when it isn't the file seen before with more written after.
    fn catch_up(&mut self, file: &mut std::fs::File) -> Option<()> {
        let meta = file.metadata().ok()?;
        let now = (meta.ino(), meta.len(), meta.modified().ok()?);
        match self.seen {
            Some(then) if then == now => return Some(()),
            Some((which, len, _)) if which == now.0 && now.1 > len => {}
            _ => *self = Index::default(),
        }
        file.seek(SeekFrom::Start(self.upto)).ok()?;
        let mut reader = BufReader::new(file);
        let (mut line, mut at) = (Vec::new(), self.upto);
        loop {
            line.clear();
            let read = reader.read_until(b'\n', &mut line).ok()?;
            if read == 0 {
                break;
            }
            // Only a line that holds a picture is read as JSON: the rest of a long transcript is passed over.
            let head = std::str::from_utf8(&line).ok().filter(|l| l.contains("\"image\"")).and_then(|l| serde_json::from_str::<Head>(l).ok());
            if let Some(head) = head {
                for id in head.merged.as_ref().and_then(listed).into_iter().flatten() {
                    self.named.entry(id).or_insert(at);
                }
                for id in head.ids() {
                    self.at.entry(id).or_insert(at);
                }
            }
            at += read as u64;
            // A line still being written is looked through again once it's whole.
            if line.ends_with(b"\n") {
                self.upto = at;
            }
        }
        self.seen = Some(now);
        Some(())
    }
}

/// The record that starts at `at`, if it is the message `id`'s or (`named`) says it took that message in.
fn record_at(file: &mut std::fs::File, at: u64, id: &str, named: bool) -> Option<Held> {
    file.seek(SeekFrom::Start(at)).ok()?;
    let mut line = Vec::new();
    BufReader::new(file).read_until(b'\n', &mut line).ok()?;
    let r: Value = serde_json::from_slice(&line).ok()?;
    let (content, own) = match r["type"].as_str() {
        Some("user") => (&r["message"]["content"], [&r["uuid"], &Value::Null]),
        Some("attachment") if r["attachment"]["type"] == "queued_command" => (&r["attachment"]["prompt"], [&r["attachment"]["source_uuid"], &r["uuid"]]),
        _ => return None,
    };
    let own: Vec<String> = own.into_iter().filter_map(Value::as_str).map(String::from).collect();
    let merged = listed(&r["mergedSendUuids"]);
    let asked = if named { merged.as_deref().unwrap_or_default() } else { &own };
    if !asked.iter().any(|other| other == id) {
        return None;
    }
    let images = || content.as_array().into_iter().flatten().filter(|b| b["type"] == "image");
    // Cut short, whose picture is whose couldn't be counted from its end: none of them is given.
    let pictures = match images().nth(IN_ONE_RECORD) {
        Some(_) => vec![None; IN_ONE_RECORD],
        None => images().map(shown).collect(),
    };
    Some(Held { own, merged, pictures })
}

/// The record of `transcript` that is the message `id`'s, or (`named`) that says it took it in.
fn record_of(transcript: &Path, id: &str, named: bool) -> Option<Held> {
    let index = index_of(&mut INDEXES.lock().unwrap_or_else(|e| e.into_inner()), transcript);
    // One look through a file at a time: the others asking for it wait, and find it done.
    let mut index = index.lock().unwrap_or_else(|e| e.into_inner());
    let mut file = std::fs::File::open(transcript).ok()?;
    index.catch_up(&mut file)?;
    let place = |index: &Index| if named { &index.named } else { &index.at }.get(id).copied();
    let at = place(&index)?;
    record_at(&mut file, at, id, named).or_else(|| {
        // Written over in a way its length and time didn't tell: looked through again.
        *index = Index::default();
        index.catch_up(&mut file)?;
        record_at(&mut file, place(&index)?, id, named)
    })
}

/// The pictures of the message `id` in `transcript`, in the order it carried them; one that isn't fit to show is None.
/// None at all: that file has no such message.
pub fn read(transcript: &Path, id: &str) -> Option<Vec<Option<RemoteImage>>> {
    record_of(transcript, id, false).map(|record| record.pictures)
}

/// The pictures of the message `id` in the first of `files` that has it. Ok(None): there is a transcript and it has no
/// such message (not written yet, or joined by claude into a later one). Err: there is no transcript to look in.
pub fn find(files: &[PathBuf], id: &str) -> Result<Option<Vec<Option<RemoteImage>>>, String> {
    let mut looked = HashSet::new();
    let mut there = false;
    for file in files.iter().filter(|f| looked.insert(f.as_path())) {
        if let Some(found) = read(file, id) {
            return Ok(Some(found));
        }
        there |= file.is_file();
    }
    there.then_some(None).ok_or_else(|| "Those pictures aren't in this chat's transcript.".into())
}

/// Picture `index` of a message that had `count`, among all its record holds. A record two queued messages were joined into
/// holds more, the earlier one's first, so a message's own are the last ones (the window takes them the same way).
pub fn own(all: Vec<Option<RemoteImage>>, count: usize, index: usize) -> Option<RemoteImage> {
    let earlier = all.len().saturating_sub(count);
    all.into_iter().skip(earlier).take(count).nth(index).flatten()
}

/// Picture `index` of the message `record`, which had `count`, for a phone. Ok(None): the Mac will never have that picture.
/// Err: it may still (a turn runs, or waits to, so the message may yet be written down). `said`: the chat's events as saved,
/// read only for a message no transcript has under its own id. `settled`: nothing runs or waits to run in the chat.
/// `record` is checked here to be a message id.
pub fn for_phone(files: &[PathBuf], said: impl FnOnce() -> Vec<UiEvent>, settled: bool, record: &str, count: usize, index: usize) -> Result<Option<RemoteImage>, String> {
    if !is_id(record) {
        return Err("Not a message id.".into());
    }
    if let Some(all) = find(files, record)? {
        return Ok(own(all, count, index));
    }
    let not_yet = || "That message isn't written down on your Mac yet.".to_string();
    // A record that says it took the message in settles where it is, whatever else runs.
    let named = files.iter().find_map(|f| record_of(f, record, true));
    if named.is_none() && !settled {
        return Err(not_yet());
    }
    let said = said();
    let at = said.iter().position(|e| matches!(e, UiEvent::UserText { record: Some(r), .. } if r == record)).ok_or_else(not_yet)?;
    let theirs = match named {
        Some(into) => named_in(&said, into, record),
        None => {
            // A transcript that is there and won't open may hold it.
            if !said[at..].iter().any(ends_a_turn) || files.iter().any(|f| f.is_file() && std::fs::File::open(f).is_err()) {
                return Err(not_yet());
            }
            joined(&said, at, |id| files.iter().find_map(|f| record_of(f, id, false)))
        }
    };
    Ok(theirs.and_then(|theirs| theirs.into_iter().nth(index).flatten()))
}

/// The pictures of the message `id` in a record that says it took it in: it holds the named messages' in the order named,
/// then its own. Only when the list is in the order they were sent and the saved events' counts add up to what it holds.
fn named_in(said: &[UiEvent], into: Held, id: &str) -> Option<Vec<Option<RemoteImage>>> {
    // Where the message was sent among the saved events, and how many pictures it had.
    let saved = |id: &str| {
        said.iter().enumerate().find_map(|(at, event)| match event {
            UiEvent::UserText { images, record: Some(r), .. } if r == id => Some((at, *images as usize)),
            UiEvent::AgentMessage { record: Some(r), .. } if r == id => Some((at, 0)),
            _ => None,
        })
    };
    let (mut all, mut mine, mut last) = (0, None, 0);
    for other in into.merged? {
        // One the saved events don't know (a task notification, say) counts as none: if it brought any, the sum won't fit.
        let Some((at, images)) = saved(&other) else { continue };
        // Pictures listed in another order than they were sent can't be told apart by place: none is given.
        if images > 0 {
            if at < last {
                return None;
            }
            last = at;
        }
        if other == id {
            mine = Some((all, images));
        }
        all += images;
    }
    // A record of claude's own (a task notification, say) is no message of ours, and brings no picture.
    all += into.own.iter().find_map(|own| saved(own)).map_or(0, |(_, images)| images);
    let (before, images) = mine?;
    (all == into.pictures.len()).then(|| into.pictures[before..before + images].to_vec())
}

/// `picture` as small as a card's, for the link; the phone keeps a copy smaller still. Ok(None): it is not one that can
/// ever be shown. Err: it couldn't be shrunk this time (a full disk, sips failing), so it is asked for again.
pub fn shrunk(picture: RemoteImage, shrink: impl FnOnce(Vec<u8>) -> Result<Prepared, String>) -> Result<Option<RemoteImage>, String> {
    let engine = base64::engine::general_purpose::STANDARD;
    let Some(bytes) = engine.decode(&picture.data).ok().filter(|bytes| showable(bytes)) else { return Ok(None) };
    let small = shrink(bytes)?;
    Ok(Some(RemoteImage { media_type: "image/jpeg".into(), data: engine.encode(small.jpeg) }))
}

fn ends_a_turn(event: &UiEvent) -> bool {
    matches!(event, UiEvent::TurnDone { .. } | UiEvent::SessionEnded { .. })
}

/// The pictures of the message at `said[at]`, which has no record of its own, out of the record claude joined it into: that of
/// a later message sent in the same turn. Only where the count proves which are whose: that record holds its own message's
/// pictures and exactly those of every unwritten one sent before it, this one among them. Used when no record names it: a
/// claude that doesn't write `mergedSendUuids`. A record that does, and not this one, doesn't hold it.
fn joined(said: &[UiEvent], at: usize, find: impl Fn(&str) -> Option<Held>) -> Option<Vec<Option<RemoteImage>>> {
    let start = said[..at].iter().rposition(ends_a_turn).map_or(0, |i| i + 1);
    // The pictures of the unwritten messages: those ahead of this one, its own, and all of them.
    let (mut ahead, mut mine, mut unwritten) = (0, 0, 0);
    for (i, event) in said.iter().enumerate().skip(start).take_while(|(_, e)| !ends_a_turn(e)) {
        let (images, record) = match event {
            UiEvent::UserText { images, record, .. } => (*images as usize, record),
            // A coordinator's note is a message too, with no pictures of its own.
            UiEvent::AgentMessage { record, .. } => (0, record),
            _ => continue,
        };
        // Words only are looked up too: a record under them holds pictures when earlier messages were joined into it.
        match record.as_deref().and_then(&find) {
            // Written on its own: what was joined starts after it.
            Some(_) if i < at => (ahead, unwritten) = (0, 0),
            // The first written after it: the record the others are in, if it is in any.
            Some(into) => {
                let proven = into.merged.is_none() && into.pictures.len() == unwritten + images;
                return proven.then(|| into.pictures[ahead..ahead + mine].to_vec());
            }
            None => {
                // Words only, with no record of pictures: nothing to count.
                if images == 0 {
                    continue;
                }
                // One with no id can't be told from one written down.
                record.as_ref()?;
                if i < at {
                    ahead += images;
                } else if i == at {
                    mine = images;
                }
                unwritten += images;
            }
        }
    }
    None
}

/// One image block, if it is fit to show: its bytes are here (never a URL), not too many, a JPEG, PNG, WebP or GIF by
/// those bytes, and no bigger to draw than SHOWN_PIXELS_MAX.
fn shown(block: &Value) -> Option<RemoteImage> {
    let source = &block["source"];
    let data = source["data"].as_str().filter(|d| source["type"] == "base64" && d.len() <= SHOWN_BYTES_MAX / 3 * 4 + 4)?;
    let bytes = base64::engine::general_purpose::STANDARD.decode(data).ok().filter(|b| b.len() <= SHOWN_BYTES_MAX)?;
    let media_type = kind_of(&bytes)?;
    let (width, height) = header_size(&bytes)?;
    (u64::from(width) * u64::from(height) <= SHOWN_PIXELS_MAX).then(|| RemoteImage { media_type: media_type.into(), data: data.into() })
}

/// The files last dropped on the window, until the box asks for them. The paths come from the drop itself, never from the
/// window, and each drop is read once.
#[derive(Default)]
pub struct Drops(std::sync::Mutex<Vec<PathBuf>>);

impl Drops {
    pub fn put(&self, paths: Vec<PathBuf>) {
        *self.0.lock().unwrap_or_else(|e| e.into_inner()) = paths;
    }

    pub fn take(&self) -> Vec<PathBuf> {
        std::mem::take(&mut self.0.lock().unwrap_or_else(|e| e.into_inner()))
    }
}

/// A file dropped on the window, as the box takes it.
#[derive(Debug, PartialEq, Serialize)]
pub struct Dropped {
    pub path: String,
    pub name: String,
    #[serde(flatten)]
    pub what: What,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum What {
    /// A picture, as it is on disk: the window shrinks it.
    Picture { media_type: String, data: String },
    /// Meant as a picture and can't be one: not readable, not one by its bytes, or too big.
    Unreadable,
    /// Anything else: the box takes its path, as before.
    File,
    /// A picture past the most a message takes: not read further.
    OverLimit,
}

/// The type of a picture by its first bytes, HEIC, AVIF and TIFF included: the web view draws those, so it can shrink them
/// into one Claude takes.
fn picture_kind(bytes: &[u8]) -> Option<&'static str> {
    let brand = bytes.get(4..12).filter(|b| b.starts_with(b"ftyp")).map(|b| &b[4..]);
    kind_of(&bytes[..bytes.len().min(16)]).or(match brand {
        Some(b"heic" | b"heix" | b"heif" | b"mif1") => Some("image/heic"),
        Some(b"avif") => Some("image/avif"),
        _ => (bytes.starts_with(b"II*\0") || bytes.starts_with(b"MM\0*")).then_some("image/tiff"),
    })
}

/// The size ImageIO reads from a picture's properties, for the kinds `header_size` doesn't read (HEIC, AVIF, TIFF): no pixel
/// of it is decoded.
fn imageio_size(bytes: &[u8]) -> Option<(u32, u32)> {
    use std::ffi::c_void;
    type Ref = *const c_void;
    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        fn CFDataCreate(allocator: Ref, bytes: *const u8, length: isize) -> Ref;
        fn CFDictionaryGetValue(dictionary: Ref, key: Ref) -> Ref;
        fn CFNumberGetValue(number: Ref, kind: isize, value: *mut c_void) -> u8;
        fn CFRelease(object: Ref);
        fn CFGetTypeID(object: Ref) -> usize;
        fn CFNumberGetTypeID() -> usize;
    }
    #[link(name = "ImageIO", kind = "framework")]
    extern "C" {
        static kCGImagePropertyPixelWidth: Ref;
        static kCGImagePropertyPixelHeight: Ref;
        fn CGImageSourceCreateWithData(data: Ref, options: Ref) -> Ref;
        fn CGImageSourceGetPrimaryImageIndex(source: Ref) -> usize;
        fn CGImageSourceCopyPropertiesAtIndex(source: Ref, index: usize, options: Ref) -> Ref;
    }
    /// kCFNumberSInt64Type.
    const INT64: isize = 4;
    // SAFETY: each object made here is checked for null before use and released once; the data is a copy of `bytes`; the
    // dictionary and the numbers in it are only borrowed while the dictionary lives.
    unsafe {
        let data = CFDataCreate(std::ptr::null(), bytes.as_ptr(), isize::try_from(bytes.len()).ok()?);
        if data.is_null() {
            return None;
        }
        let source = CGImageSourceCreateWithData(data, std::ptr::null());
        CFRelease(data);
        if source.is_null() {
            return None;
        }
        let properties = CGImageSourceCopyPropertiesAtIndex(source, CGImageSourceGetPrimaryImageIndex(source), std::ptr::null());
        CFRelease(source);
        if properties.is_null() {
            return None;
        }
        let side = |key: Ref| {
            let number = CFDictionaryGetValue(properties, key);
            let mut value = 0i64;
            (!number.is_null() && CFGetTypeID(number) == CFNumberGetTypeID() && CFNumberGetValue(number, INT64, std::ptr::from_mut(&mut value).cast()) != 0).then(|| u32::try_from(value).ok()).flatten().filter(|side| *side > 0)
        };
        let size = side(kCGImagePropertyPixelWidth).zip(side(kCGImagePropertyPixelHeight));
        CFRelease(properties);
        size
    }
}

/// Whether a file of this name is meant as a picture, so one that can't be read is named rather than put in as a path.
fn meant_as_picture(path: &Path) -> bool {
    path.extension().and_then(|e| e.to_str()).is_some_and(|e| matches!(e.to_ascii_lowercase().as_str(), "png" | "jpg" | "jpeg" | "gif" | "webp" | "heic" | "heif" | "avif" | "tif" | "tiff"))
}

/// One dropped file, read once. Opened without waiting, and read only if the open file is a plain one (a pipe is neither).
/// `full`: the message has its pictures already, so only enough is read to say whether this is one more.
fn look(path: &Path, full: bool) -> What {
    use std::os::unix::fs::OpenOptionsExt;
    let unreadable = || if meant_as_picture(path) { What::Unreadable } else { What::File };
    let Ok(mut file) = std::fs::OpenOptions::new().read(true).custom_flags(libc::O_NONBLOCK).open(path) else { return unreadable() };
    let Ok(meta) = file.metadata() else { return unreadable() };
    if !meta.is_file() {
        return unreadable();
    }
    let mut bytes = Vec::new();
    if (&mut file).take(16).read_to_end(&mut bytes).is_err() {
        return unreadable();
    }
    let Some(media_type) = picture_kind(&bytes) else { return unreadable() };
    if full {
        return What::OverLimit;
    }
    if meta.len() > SOURCE_MAX || (&mut file).take(SOURCE_MAX).read_to_end(&mut bytes).is_err() || bytes.len() as u64 > SOURCE_MAX {
        return What::Unreadable;
    }
    // Its size has to be readable, and fit: the window is the one that decodes it.
    let size = if matches!(media_type, "image/heic" | "image/avif" | "image/tiff") { imageio_size(&bytes) } else { header_size(&bytes) };
    if size.is_none_or(|(w, h)| u64::from(w) * u64::from(h) > PIXELS_MAX) {
        return What::Unreadable;
    }
    What::Picture { media_type: media_type.into(), data: base64::engine::general_purpose::STANDARD.encode(bytes) }
}

/// What was dropped, in order. No more pictures are read than a message takes.
pub fn dropped(paths: Vec<PathBuf>) -> Vec<Dropped> {
    let mut pictures = 0;
    paths
        .into_iter()
        .map(|path| {
            let what = look(&path, pictures == IMAGES_MAX);
            pictures += usize::from(matches!(what, What::Picture { .. }));
            Dropped { name: path.file_name().map_or_else(|| path.display().to_string(), |n| n.to_string_lossy().into_owned()), path: path.display().to_string(), what }
        })
        .collect()
}

/// The bytes of a picture to be saved and the extension they ask for. Only a picture, by its own first bytes, is written.
pub fn to_save(data: &str) -> Result<(Vec<u8>, &'static str), String> {
    let refused = || "That isn't a picture Lantern can save.".to_string();
    if data.len() > SHOWN_BYTES_MAX / 3 * 4 + 4 {
        return Err(refused());
    }
    let bytes = base64::engine::general_purpose::STANDARD.decode(data).map_err(|_| refused())?;
    let extension = match kind_of(&bytes[..bytes.len().min(16)]).filter(|_| bytes.len() <= SHOWN_BYTES_MAX) {
        Some("image/png") => "png",
        Some("image/jpeg") => "jpg",
        Some("image/gif") => "gif",
        Some("image/webp") => "webp",
        _ => return Err(refused()),
    };
    Ok((bytes, extension))
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::Engine;
    use serde_json::{json, Value};
    use std::path::PathBuf;

    const AT_REST: &str = "c9138a94-6e44-4ee3-86a0-3c7248384dae";
    const MID_TURN: &str = "61e1e750-cef7-4be4-9c09-ac55d41df245";

    /// A PNG's signature and header for a picture of `side` pixels square: what is checked of it.
    fn png(side: u32) -> String {
        let mut bytes = b"\x89PNG\r\n\x1a\n\0\0\0\x0dIHDR".to_vec();
        bytes.extend(side.to_be_bytes());
        bytes.extend(side.to_be_bytes());
        bytes.extend([8, 2, 0, 0, 0, 0, 0, 0, 0]);
        base64::engine::general_purpose::STANDARD.encode(bytes)
    }

    fn block(media_type: &str, data: &str) -> Value {
        json!({"type": "image", "source": {"type": "base64", "media_type": media_type, "data": data}})
    }

    fn transcript(records: &[Value]) -> (tempfile::TempDir, std::path::PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("s.jsonl");
        std::fs::write(&path, records.iter().map(Value::to_string).collect::<Vec<_>>().join("\n")).unwrap();
        (dir, path)
    }

    fn user(uuid: &str, content: Value) -> Value {
        json!({"type": "user", "uuid": uuid, "message": {"role": "user", "content": content}})
    }

    #[test]
    fn a_record_two_messages_were_joined_into_gives_each_picture_from_the_later_ones_own() {
        // The joined record sits under the later message's id and holds the earlier one's picture first.
        let (_dir, path) = transcript(&[user(AT_REST, json!([block("image/png", &png(1)), block("image/png", &png(2)), {"type": "text", "text": "first"}, block("image/png", &png(3)), {"type": "text", "text": "second"}]))]);
        let all = read(&path, AT_REST).unwrap();
        let data = |count, index| own(all.clone(), count, index).map(|p| p.data);
        // The later message had one picture: the record's last, not the earlier message's.
        assert_eq!(data(1, 0), Some(png(3)));
        assert_eq!((data(2, 0), data(2, 1)), (Some(png(2)), Some(png(3))));
        assert_eq!(data(1, 1), None);
        // A message that says it had more than the record holds gets what there is, as the window does.
        assert_eq!((data(4, 0), data(4, 2), data(4, 3)), (Some(png(1)), Some(png(3)), None));
    }

    const FIRST: &str = "0f000000-0000-4000-8000-000000000001";
    const SECOND: &str = "0f000000-0000-4000-8000-000000000002";
    const THIRD: &str = "0f000000-0000-4000-8000-000000000003";

    fn sent(record: &str, images: u32) -> UiEvent {
        UiEvent::UserText { text: "look".into(), at: None, sent_by: None, images, record: Some(record.into()) }
    }

    fn turn_done() -> UiEvent {
        serde_json::from_value(json!({"kind": "turn_done", "is_error": false, "result": null, "cost_usd": null, "duration_ms": null, "auth_hint": false, "denied": 0, "session_tokens": 0})).unwrap()
    }

    /// Messages queued while a turn ran, then joined into one record under `uuid` holding these pictures, in order.
    fn joined(uuid: &str, sides: &[u32]) -> (tempfile::TempDir, PathBuf) {
        let mut content: Vec<Value> = sides.iter().map(|side| block("image/png", &png(*side))).collect();
        content.push(json!({"type": "text", "text": "look"}));
        transcript(&[user(uuid, Value::Array(content))])
    }

    /// The pictures (by their sides) a phone gets for a message of `count`, `None` for each the Mac says it will never have.
    fn gets(file: &std::path::Path, said: &[UiEvent], settled: bool, record: &str, count: usize) -> Result<Vec<Option<String>>, String> {
        (0..count).map(|i| for_phone(&[file.to_path_buf()], || said.to_vec(), settled, record, count, i).map(|p| p.map(|p| p.data))).collect()
    }

    fn pngs(sides: &[u32]) -> Vec<Option<String>> {
        sides.iter().map(|side| Some(png(*side))).collect()
    }

    #[test]
    fn the_earlier_of_joined_messages_get_their_pictures_from_the_later_ones_record() {
        // All three were sent while a turn ran; its end, then the end of the turn that took them.
        let (_dir, file) = joined(THIRD, &[1, 2, 3, 4]);
        let said = [sent(FIRST, 1), sent(SECOND, 2), sent(THIRD, 1), turn_done(), turn_done()];
        assert_eq!(gets(&file, &said, true, FIRST, 1), Ok(pngs(&[1])));
        assert_eq!(gets(&file, &said, true, SECOND, 2), Ok(pngs(&[2, 3])));
        assert_eq!(gets(&file, &said, true, THIRD, 1), Ok(pngs(&[4])));
    }

    #[test]
    fn a_message_never_written_down_is_said_to_be_gone_once_its_turn_is_over() {
        let none = |n: usize| Ok(vec![None; n]);
        // The later record holds one picture too few to say which are the earlier message's.
        let (_dir, file) = joined(SECOND, &[1, 3]);
        assert_eq!(gets(&file, &[sent(FIRST, 2), sent(SECOND, 1), turn_done()], true, FIRST, 2), none(2));
        // Or one too many: something else is in it.
        let (_dir, file) = joined(SECOND, &[1, 2, 3]);
        assert_eq!(gets(&file, &[sent(FIRST, 1), sent(SECOND, 1), turn_done()], true, FIRST, 1), none(1));
        // A turn ended between the two, so they were not joined, though the count would fit.
        assert_eq!(gets(&file, &[sent(FIRST, 2), turn_done(), sent(SECOND, 1), turn_done()], true, FIRST, 2), none(2));
        // Nothing was joined at all: it was dropped (a Stop).
        assert_eq!(gets(&file, &[sent(FIRST, 2), turn_done()], true, FIRST, 2), none(2));
    }

    #[test]
    fn a_photo_joined_into_a_later_message_of_words_only_is_found_there() {
        // A photo, then a quick line of text: the record is under the text and holds the photo.
        let (_dir, file) = joined(SECOND, &[1]);
        assert_eq!(gets(&file, &[sent(FIRST, 1), sent(SECOND, 0), turn_done(), turn_done()], true, FIRST, 1), Ok(pngs(&[1])));
        // Words between two photos change nothing.
        let (_dir, file) = joined(THIRD, &[1, 3]);
        assert_eq!(gets(&file, &[sent(FIRST, 1), sent(SECOND, 0), sent(THIRD, 1), turn_done()], true, FIRST, 1), Ok(pngs(&[1])));
    }

    /// The ids are the ones a sent message is really given.
    #[test]
    fn a_photo_followed_by_words_is_found_under_the_id_the_words_went_under() {
        let sent_as = |images: u32| UiEvent::UserText { text: "look".into(), at: None, sent_by: None, images, record: crate::record_for(None, None) };
        let said = [sent_as(1), sent_as(0), turn_done(), turn_done()];
        let id = |event: &UiEvent| match event {
            UiEvent::UserText { record, .. } => record.clone(),
            _ => None,
        };
        // Claude joined the two into one record, under the later one's id (one of its own when it was given none).
        let under = id(&said[1]).unwrap_or_else(|| SECOND.into());
        let (_dir, file) = joined(&under, &[1]);
        assert_eq!(gets(&file, &said, true, &id(&said[0]).unwrap(), 1), Ok(pngs(&[1])));
    }

    /// A thread's coordinator writes to it mid-turn: that note is a message claude joins into too.
    #[test]
    fn a_photo_followed_by_a_coordinators_note_is_found_under_the_notes_id() {
        let note: UiEvent = serde_json::from_value(json!({"kind": "agent_message", "from": "main agent", "text": "and the tests", "record": SECOND})).unwrap();
        let (_dir, file) = joined(SECOND, &[1]);
        assert_eq!(gets(&file, &[sent(FIRST, 1), note, turn_done(), turn_done()], true, FIRST, 1), Ok(pngs(&[1])));
    }

    /// Five messages of four joined: the record is read short, so whose picture is whose can't be counted from its end.
    #[test]
    fn a_record_with_more_pictures_than_are_read_gives_none_of_them() {
        let sides: Vec<u32> = (1..=20).collect();
        let (_dir, file) = joined(SECOND, &sides);
        assert_eq!(gets(&file, &[sent(SECOND, 4), turn_done()], true, SECOND, 4), Ok(vec![None; 4]));
        // As many as are read is whole.
        let (_dir, file) = joined(SECOND, &sides[..16]);
        assert_eq!(gets(&file, &[sent(SECOND, 4), turn_done()], true, SECOND, 4), Ok(pngs(&[13, 14, 15, 16])));
    }

    #[test]
    fn a_picture_that_couldnt_be_shrunk_this_time_is_asked_for_again() {
        let picture = |data: String| RemoteImage { media_type: "image/png".into(), data };
        let full = |_: Vec<u8>| Err("Lantern couldn't make room to shrink the picture.".to_string());
        assert!(shrunk(picture(png(1)), full).is_err());
        // Bytes that are no picture never will be one.
        let not = base64::engine::general_purpose::STANDARD.encode(b"not a picture");
        assert!(matches!(shrunk(picture(not), crate::shape_images::for_phone), Ok(None)));
        assert!(matches!(shrunk(picture("***".into()), crate::shape_images::for_phone), Ok(None)));
    }

    /// A message of claude's own (a task notification, say): Lantern never sent it.
    const NOTICE: &str = "0f000000-0000-4000-8000-000000000009";

    /// A record claude joined queued messages into, in the shape it writes: each one's pictures then its words, under
    /// `uuid`, `others` in `mergedSendUuids` (Null: the field is absent).
    fn merged(uuid: &str, others: Value, each: &[&[u32]]) -> (tempfile::TempDir, PathBuf) {
        let mut content = Vec::new();
        for sides in each {
            content.extend(sides.iter().map(|side| block("image/png", &png(*side))));
            content.push(json!({"type": "text", "text": "look"}));
        }
        let mut record = user(uuid, Value::Array(content));
        if !others.is_null() {
            record["mergedSendUuids"] = others;
        }
        transcript(&[record])
    }

    /// The record says which it holds, so there is no waiting for the turn that took them to end.
    #[test]
    fn a_record_that_names_a_message_gives_its_photos_at_once() {
        let (_dir, file) = merged(SECOND, json!([FIRST]), &[&[1], &[2]]);
        let said = [sent(FIRST, 1), sent(SECOND, 1), turn_done()];
        assert_eq!(gets(&file, &said, false, FIRST, 1), Ok(pngs(&[1])));
        assert_eq!(gets(&file, &said, false, SECOND, 1), Ok(pngs(&[2])));
        // The window finds a record by its own id only, as before.
        assert_eq!(find(&[file], FIRST).unwrap(), None);
    }

    #[test]
    fn a_photo_named_by_a_later_message_of_words_only_is_found() {
        let (_dir, file) = merged(SECOND, json!([FIRST]), &[&[1], &[]]);
        assert_eq!(gets(&file, &[sent(FIRST, 1), sent(SECOND, 0), turn_done()], false, FIRST, 1), Ok(pngs(&[1])));
    }

    /// Claude's own message can take the photos in, under an id Lantern never sent.
    #[test]
    fn photos_named_by_a_record_of_claudes_own_are_found_in_the_order_named() {
        let (_dir, file) = merged(NOTICE, json!([FIRST, SECOND]), &[&[1], &[2, 3], &[]]);
        let said = [sent(FIRST, 1), sent(SECOND, 2), turn_done()];
        assert_eq!(gets(&file, &said, true, FIRST, 1), Ok(pngs(&[1])));
        assert_eq!(gets(&file, &said, true, SECOND, 2), Ok(pngs(&[2, 3])));
    }

    /// The counts would fit, but the record says whom it took in, and not this one.
    #[test]
    fn a_record_that_names_others_is_not_guessed_at_by_count() {
        let (_dir, file) = merged(SECOND, json!([THIRD]), &[&[1], &[3]]);
        assert_eq!(gets(&file, &[sent(FIRST, 1), sent(SECOND, 1), turn_done()], true, FIRST, 1), Ok(vec![None]));
    }

    #[test]
    fn named_photos_are_given_only_when_the_counts_add_up() {
        // One Lantern doesn't know brought a picture: the counts fall short.
        let (_dir, file) = merged(SECOND, json!([FIRST, NOTICE]), &[&[1], &[4], &[2]]);
        assert_eq!(gets(&file, &[sent(FIRST, 1), sent(SECOND, 1), turn_done()], true, FIRST, 1), Ok(vec![None]));
        // The record holds more than the counts say.
        let (_dir, file) = merged(SECOND, json!([FIRST]), &[&[1], &[2, 3]]);
        assert_eq!(gets(&file, &[sent(FIRST, 1), sent(SECOND, 1), turn_done()], true, FIRST, 1), Ok(vec![None]));
        // Saved events that don't have the message asked about may only not have been read: asked again.
        assert!(gets(&file, &[], true, FIRST, 1).is_err());
    }

    /// A task notification queued with the photos is listed too, and brings none.
    #[test]
    fn an_id_lantern_doesnt_know_counts_as_no_pictures_when_the_counts_still_fit() {
        for (others, each) in [(json!([NOTICE, FIRST]), [&[][..], &[1], &[2]]), (json!([FIRST, NOTICE]), [&[1][..], &[], &[2]])] {
            let (_dir, file) = merged(SECOND, others, &each);
            let said = [sent(FIRST, 1), sent(SECOND, 1), turn_done()];
            assert_eq!(gets(&file, &said, true, FIRST, 1), Ok(pngs(&[1])));
            assert_eq!(gets(&file, &said, true, SECOND, 1), Ok(pngs(&[2])));
        }
    }

    /// Which pictures are whose rests on the list being in the order they were sent: otherwise nothing is given.
    #[test]
    fn a_list_in_another_order_than_the_messages_were_sent_gives_none_of_their_photos() {
        let (_dir, file) = merged(NOTICE, json!([SECOND, FIRST]), &[&[2], &[1], &[]]);
        let said = [sent(FIRST, 1), sent(SECOND, 1), turn_done()];
        assert_eq!(gets(&file, &said, true, FIRST, 1), Ok(vec![None]));
        assert_eq!(gets(&file, &said, true, SECOND, 1), Ok(vec![None]));
        // One of words only moves no picture's place, wherever it is listed.
        let (_dir, file) = merged(NOTICE, json!([THIRD, FIRST]), &[&[], &[1], &[]]);
        assert_eq!(gets(&file, &[sent(FIRST, 1), sent(THIRD, 0), turn_done()], true, FIRST, 1), Ok(pngs(&[1])));
    }

    /// Most records have no such field, and another version may write it otherwise.
    #[test]
    fn without_the_field_the_counts_still_tell() {
        for others in [Value::Null, json!("not a list"), json!({"a": 1})] {
            let (_dir, file) = merged(SECOND, others, &[&[1], &[2]]);
            let said = [sent(FIRST, 1), sent(SECOND, 1), turn_done()];
            assert_eq!(gets(&file, &said, true, FIRST, 1), Ok(pngs(&[1])));
            assert_eq!(gets(&file, &said, true, SECOND, 1), Ok(pngs(&[2])));
            assert!(gets(&file, &said, false, FIRST, 1).is_err());
        }
    }

    #[test]
    fn only_a_message_id_is_looked_for() {
        let (_dir, file) = joined(SECOND, &[1]);
        assert!(gets(&file, &[sent("../x", 1), turn_done()], true, "../x", 1).is_err());
    }

    /// Gone is said for good, so not while a transcript that is there won't open.
    #[test]
    fn a_transcript_that_wont_open_is_asked_about_again() {
        use std::os::unix::fs::PermissionsExt;
        let (_dir, file) = joined(SECOND, &[1, 3]);
        let (_other, shut) = joined(FIRST, &[2]);
        std::fs::set_permissions(&shut, std::fs::Permissions::from_mode(0o000)).unwrap();
        let said = [sent(FIRST, 2), turn_done()];
        assert!(for_phone(&[file, shut], || said.to_vec(), true, FIRST, 2, 0).is_err());
    }

    #[test]
    fn a_message_that_may_still_be_written_down_is_asked_for_again() {
        let (_dir, file) = joined(SECOND, &[1, 3]);
        let said = [sent(FIRST, 1), sent(SECOND, 1), turn_done()];
        // A turn runs (or waits to), no turn has ended since it was sent, or the chat doesn't know it.
        assert!(gets(&file, &said, false, FIRST, 1).is_err());
        assert!(gets(&file, &[turn_done(), sent(FIRST, 1)], true, FIRST, 1).is_err());
        assert!(gets(&file, &said, true, THIRD, 1).is_err());
        // No transcript to look in.
        assert!(gets(std::path::Path::new("/nowhere.jsonl"), &said, true, FIRST, 1).is_err());
    }

    #[test]
    fn a_message_typed_at_rest_and_one_read_mid_turn_give_their_pictures() {
        let (_dir, path) = transcript(&[
            // Another record only names it: it isn't the message.
            json!({"type": "assistant", "uuid": "a1", "parentUuid": AT_REST, "message": {"content": []}}),
            user(AT_REST, json!([block("image/png", &png(3)), {"type": "text", "text": "look"}])),
            json!({"type": "attachment", "uuid": "c58554ff-e25c-4a58-99a6-abff8f34d4cb", "attachment": {"type": "queued_command", "source_uuid": MID_TURN, "prompt": [block("image/png", &png(1)), block("image/png", &png(2))]}}),
        ]);
        let first = read(&path, AT_REST).unwrap();
        assert_eq!(first, vec![Some(RemoteImage { media_type: "image/png".into(), data: png(3) })]);
        let second: Vec<String> = read(&path, MID_TURN).unwrap().into_iter().map(|p| p.unwrap().data).collect();
        assert_eq!(second, vec![png(1), png(2)]);
        // The record's own id finds it too: history knows it by that one when it was saved without the other.
        assert_eq!(read(&path, "c58554ff-e25c-4a58-99a6-abff8f34d4cb").unwrap().len(), 2);
    }

    #[test]
    fn a_picture_that_is_not_fit_to_show_is_left_out_of_its_place() {
        let big = base64::engine::general_purpose::STANDARD.encode([b"\x89PNG\r\n\x1a\n".as_slice(), &vec![0; SHOWN_BYTES_MAX]].concat());
        let svg = base64::engine::general_purpose::STANDARD.encode("<svg onload=alert(1)>");
        for content in [
            block("image/png", &svg),
            block("image/svg+xml", &svg),
            block("image/png", &big),
            block("image/png", &png(20_000)),
            block("image/png", "not base64!"),
            json!({"type": "image", "source": {"type": "url", "url": "https://example.com/x.png"}}),
        ] {
            let (_dir, path) = transcript(&[user(AT_REST, json!([content, block("image/png", &png(1))]))]);
            let got = read(&path, AT_REST).unwrap();
            assert_eq!((got.len(), got[0].is_none(), got[1].is_some()), (2, true, true), "{content}");
        }
        // What kind it is comes from its bytes, not from what the record calls it.
        let (_dir, path) = transcript(&[user(AT_REST, json!([block("image/jpeg", &png(1))]))]);
        assert_eq!(read(&path, AT_REST).unwrap()[0].as_ref().unwrap().media_type, "image/png");
    }

    #[test]
    fn only_a_message_of_this_transcript_is_answered() {
        let (_dir, path) = transcript(&[
            user(AT_REST, json!([block("image/png", &png(1))])),
            // What a tool read is not the user's picture, whatever the record's id.
            user(MID_TURN, json!([{"type": "tool_result", "tool_use_id": "t", "content": [block("image/png", &png(1))]}])),
        ]);
        assert_eq!(read(&path, "00000000-0000-4000-8000-000000000000"), None);
        assert_eq!(read(&path, MID_TURN), Some(vec![]));
        assert_eq!(read(Path::new("/nonexistent/s.jsonl"), AT_REST), None);
    }

    fn append(path: &Path, text: &str) {
        use std::io::Write;
        std::fs::OpenOptions::new().append(true).open(path).unwrap().write_all(text.as_bytes()).unwrap();
    }

    #[test]
    fn what_is_written_after_a_look_is_found_and_a_line_half_written_is_found_once_whole() {
        let (_dir, path) = transcript(&[user(AT_REST, json!([block("image/png", &png(1))]))]);
        append(&path, "\n");
        assert_eq!(read(&path, MID_TURN), None);
        let line = user(MID_TURN, json!([block("image/png", &png(2))])).to_string();
        let (first, rest) = line.split_at(line.len() / 2);
        append(&path, first);
        assert_eq!(read(&path, MID_TURN), None);
        append(&path, rest);
        append(&path, "\n");
        assert_eq!(read(&path, MID_TURN).unwrap()[0].as_ref().unwrap().data, png(2));
        assert_eq!(read(&path, AT_REST).unwrap()[0].as_ref().unwrap().data, png(1));
    }

    #[test]
    fn past_the_most_remembered_only_the_one_used_longest_ago_is_forgotten() {
        let path = |n: usize| PathBuf::from(format!("/t/{n}.jsonl"));
        let mut all = Remembered::default();
        let first: Vec<_> = (0..REMEMBERED).map(|n| index_of(&mut all, &path(n))).collect();
        // Used again, so the next one is now the oldest.
        assert!(Arc::ptr_eq(&index_of(&mut all, &path(0)), &first[0]));
        index_of(&mut all, &path(REMEMBERED));
        assert!(Arc::ptr_eq(&index_of(&mut all, &path(0)), &first[0]));
        for (n, was) in first.iter().enumerate().skip(2) {
            assert!(Arc::ptr_eq(&index_of(&mut all, &path(n)), was), "{n} was forgotten");
        }
        assert!(!Arc::ptr_eq(&index_of(&mut all, &path(1)), &first[1]));
        assert_eq!(all.len(), REMEMBERED);
    }

    /// Claude only adds to a transcript, so a longer one is taken as the one seen before with more after it. One written
    /// over and made longer is looked through from the start only once a remembered place no longer holds its message.
    #[test]
    fn a_longer_file_is_taken_as_added_to_until_a_remembered_place_is_wrong() {
        let (_dir, path) = transcript(&[json!({"type": "summary", "summary": "x".repeat(400)}), user(AT_REST, json!([block("image/png", &png(1))]))]);
        assert!(read(&path, AT_REST).is_some());
        // Written over and longer: the message has moved, and another is where the index has already looked.
        let moved = [user(MID_TURN, json!([block("image/png", &png(3))])).to_string(), user(AT_REST, json!([block("image/png", &png(2))])).to_string(), "x".repeat(2000)].join("\n");
        std::fs::write(&path, moved).unwrap();
        assert_eq!(read(&path, MID_TURN), None);
        // Asking for the one whose place is now wrong looks through it all again, and then both are found.
        assert_eq!(read(&path, AT_REST).unwrap()[0].as_ref().unwrap().data, png(2));
        assert_eq!(read(&path, MID_TURN).unwrap()[0].as_ref().unwrap().data, png(3));
        // Shorter is never an addition.
        std::fs::write(&path, user(AT_REST, json!([block("image/png", &png(4))])).to_string()).unwrap();
        assert_eq!(read(&path, AT_REST).unwrap()[0].as_ref().unwrap().data, png(4));
        assert_eq!(read(&path, MID_TURN), None);
    }

    #[test]
    fn a_miss_is_remembered_until_the_file_changes() {
        let (_dir, path) = transcript(&[user(AT_REST, json!([block("image/png", &png(1))]))]);
        assert_eq!(read(&path, MID_TURN), None);
        // The same length and time: not looked through again.
        let at = std::fs::metadata(&path).unwrap().modified().unwrap();
        std::fs::write(&path, user(MID_TURN, json!([block("image/png", &png(1))])).to_string()).unwrap();
        std::fs::File::options().write(true).open(&path).unwrap().set_modified(at).unwrap();
        assert_eq!(read(&path, MID_TURN), None);
        std::fs::File::options().write(true).open(&path).unwrap().set_modified(at + std::time::Duration::from_secs(1)).unwrap();
        assert!(read(&path, MID_TURN).is_some());
    }

    #[test]
    fn a_message_no_transcript_has_is_told_apart_from_no_transcript_at_all() {
        let (dir, path) = transcript(&[user(AT_REST, json!([block("image/png", &png(1))]))]);
        let gone = dir.path().join("gone.jsonl");
        assert_eq!(find(&[gone.clone(), path.clone()], AT_REST).unwrap().unwrap().len(), 1);
        assert_eq!(find(&[gone.clone(), path], MID_TURN), Ok(None));
        assert!(find(&[gone], AT_REST).is_err());
        assert!(find(&[], AT_REST).is_err());
    }

    fn put(dir: &Path, name: &str, bytes: &[u8]) -> PathBuf {
        let path = dir.join(name);
        std::fs::write(&path, bytes).unwrap();
        path
    }

    fn bytes(data: &str) -> Vec<u8> {
        base64::engine::general_purpose::STANDARD.decode(data).unwrap()
    }

    /// A picture of 24×16 as `sips` writes one in HEIC.
    const HEIC: &str = "AAAAJGZ0eXBoZWljAAAAAG1pZjFNaVBybWlhZk1pSEJoZWljAAABhm1ldGEAAAAAAAAAIWhkbHIAAAAAAAAAAHBpY3QAAAAAAAAAAAAAAAAAAAAAJGRpbmYAAAAcZHJlZgAAAAAAAAABAAAADHVybCAAAAABAAAADnBpdG0AAAAAAAEAAAAjaWluZgAAAAAAAQAAABVpbmZlAgAAAAABAABodmMxAAAAAOZpcHJwAAAAxWlwY28AAAATY29scm5jbHgAAgACAAaAAAAADGNsbGkAywBAAAAAFGlzcGUAAAAAAAAAGAAAABAAAAAJaXJvdAAAAAAQcGl4aQAAAAADCAgIAAAAcWh2Y0MBA3AAAACwAAAAAAAe8AD8/fj4AAALA6AAAQAXQAEMAf//A3AAAAMAsAAAAwAAAwAecCShAAEAI0IBAQNwAAADALAAAAMAAAMAHqAUIEHAiwziHuRZVNwICBgCogABAAlEAcBhcshEU2QAAAAZaXBtYQAAAAAAAAABAAEGgQIDBYaEAAAAHmlsb2MAAAAARAAAAQABAAAAAQAAAboAAAA9AAAAAW1kYXQAAAAAAAAATQAAADkoAa+i9kaBfP/9mY//8K/svT1/Vf/qyfI9W9L+tc90yyZ/oCD5wjnaH3DUWL93MIvYV+CtwhJsiuA=";

    /// A TIFF's header and the two sides it names: what is read of it.
    fn tiff(width: u32, height: u32) -> Vec<u8> {
        let entries: [(u16, u16, u32); 8] = [(256, 4, width), (257, 4, height), (258, 3, 8), (259, 3, 1), (262, 3, 1), (273, 4, 110), (278, 4, height), (279, 4, 1)];
        let mut out = b"II*\0\x08\0\0\0".to_vec();
        out.extend((entries.len() as u16).to_le_bytes());
        for (tag, kind, value) in entries {
            out.extend(tag.to_le_bytes());
            out.extend(kind.to_le_bytes());
            out.extend(1u32.to_le_bytes());
            out.extend(value.to_le_bytes());
        }
        out.extend([0u8; 5]);
        out
    }

    #[test]
    fn a_dropped_picture_is_taken_only_when_its_size_can_be_read_and_fits() {
        let dir = tempfile::tempdir().unwrap();
        let kind = |name: &str, content: &[u8]| dropped(vec![put(dir.path(), name, content)]).remove(0).what;
        for (name, content) in [
            ("a.png", b"\x89PNG\r\n\x1a\n".as_slice()),
            ("a.jpg", b"\xff\xd8\xff\xe0\0\x10JFIF".as_slice()),
            ("a.gif", b"GIF89a".as_slice()),
            ("a.webp", b"RIFF\0\0\0\0WEBPXXXX".as_slice()),
            ("a.heic", b"\0\0\0\x18ftypheic\0\0\0\0mif1heic".as_slice()),
            ("a.avif", b"\0\0\0\x18ftypavif\0\0\0\0mif1avif".as_slice()),
            ("a.tiff", b"II*\0\x08\0\0\0".as_slice()),
        ] {
            assert_eq!(kind(name, content), What::Unreadable, "{name}");
        }
        let heic = bytes(HEIC);
        assert!(matches!(kind("b.heic", &heic), What::Picture { media_type, .. } if media_type == "image/heic"));
        assert!(matches!(kind("b.tiff", &tiff(24, 16)), What::Picture { media_type, .. } if media_type == "image/tiff"));
        assert_eq!(kind("huge.tiff", &tiff(20_000, 20_000)), What::Unreadable);
        // The same HEIC claiming 20000 × 20000.
        let mut huge = heic.clone();
        let at = huge.windows(4).position(|w| w == b"ispe").unwrap() + 8;
        huge[at..at + 8].copy_from_slice(&[0, 0, 0x4e, 0x20, 0, 0, 0x4e, 0x20]);
        assert_eq!(kind("huge.heic", &huge), What::Unreadable);
    }

    #[test]
    fn a_dropped_picture_comes_with_its_bytes_and_anything_else_as_a_file() {
        let dir = tempfile::tempdir().unwrap();
        let shot = put(dir.path(), "shot.png", &bytes(&png(2)));
        // What a file is comes from its bytes: a picture under another name is still a picture.
        let misnamed = put(dir.path(), "notes.txt", &bytes(&png(3)));
        let photo = put(dir.path(), "photo.heic", &bytes(HEIC));
        let source = put(dir.path(), "main.rs", b"fn main() {}");
        let folder = dir.path().to_path_buf();
        let got = dropped(vec![shot.clone(), misnamed, photo, source, folder]);
        let kinds: Vec<(&str, &str)> = got
            .iter()
            .map(|d| match &d.what {
                What::Picture { media_type, .. } => (d.name.as_str(), media_type.as_str()),
                What::File => (d.name.as_str(), "file"),
                What::Unreadable => (d.name.as_str(), "unreadable"),
                What::OverLimit => (d.name.as_str(), "over_limit"),
            })
            .collect();
        let folder_name = dir.path().file_name().unwrap().to_str().unwrap();
        assert_eq!(kinds, vec![("shot.png", "image/png"), ("notes.txt", "image/png"), ("photo.heic", "image/heic"), ("main.rs", "file"), (folder_name, "file")]);
        assert_eq!(got[0].path, shot.display().to_string());
        assert_eq!(got[0].what, What::Picture { media_type: "image/png".into(), data: png(2) });
        // The window reads this shape (see src/lib/drop.ts).
        assert_eq!(serde_json::to_value(&got[3]).unwrap(), json!({"path": got[3].path, "name": "main.rs", "kind": "file"}));
    }

    #[test]
    fn a_dropped_picture_that_cannot_be_read_is_named_and_only_four_are_read() {
        let dir = tempfile::tempdir().unwrap();
        let broken = put(dir.path(), "broken.PNG", b"not a picture at all");
        let empty = put(dir.path(), "empty.jpg", b"");
        let huge = put(dir.path(), "huge.png", &bytes(&png(20_000)));
        let big = dir.path().join("big.tiff");
        std::fs::File::create(&big).unwrap().set_len(crate::shape_images::SOURCE_MAX + 1).unwrap();
        let gone = dir.path().join("gone.png");
        let fine: Vec<PathBuf> = (0..5).map(|i| put(dir.path(), &format!("{i}.png"), &bytes(&png(1)))).collect();
        let mut paths = vec![broken, empty, huge, big, gone];
        paths.extend(fine);
        let got = dropped(paths);
        assert!(got[..5].iter().all(|d| d.what == What::Unreadable), "{got:?}");
        assert!(got[5..9].iter().all(|d| matches!(d.what, What::Picture { .. })), "{got:?}");
        assert_eq!(got[9].what, What::OverLimit);
    }

    #[test]
    fn a_fifth_picture_is_not_read_under_any_name() {
        let dir = tempfile::tempdir().unwrap();
        let mut paths: Vec<PathBuf> = (0..4).map(|i| put(dir.path(), &format!("{i}.png"), &bytes(&png(1)))).collect();
        paths.push(put(dir.path(), "screenshot", &bytes(&png(2))));
        paths.push(put(dir.path(), "notes.txt", &bytes(&png(3))));
        paths.push(put(dir.path(), "main.rs", b"fn main() {}"));
        let got = dropped(paths);
        assert_eq!((&got[4].what, &got[5].what, &got[6].what), (&What::OverLimit, &What::OverLimit, &What::File));
    }

    #[test]
    fn a_drop_is_read_once() {
        let drops = Drops::default();
        drops.put(vec![PathBuf::from("/a.png")]);
        drops.put(vec![PathBuf::from("/b.png")]);
        assert_eq!(drops.take(), vec![PathBuf::from("/b.png")]);
        assert_eq!(drops.take(), Vec::<PathBuf>::new());
    }

    #[test]
    fn a_dropped_pipe_is_not_waited_for() {
        let dir = tempfile::tempdir().unwrap();
        let pipe = dir.path().join("pipe.png");
        let name = std::ffi::CString::new(pipe.to_str().unwrap()).unwrap();
        // SAFETY: a NUL-terminated path in a folder of this test's own.
        assert_eq!(unsafe { libc::mkfifo(name.as_ptr(), 0o600) }, 0);
        assert_eq!(dropped(vec![pipe])[0].what, What::Unreadable);
    }

    #[test]
    fn only_a_picture_is_saved_and_under_its_own_kind() {
        let (got, extension) = to_save(&png(1)).unwrap();
        assert_eq!((got, extension), (bytes(&png(1)), "png"));
        assert_eq!(to_save(&base64::engine::general_purpose::STANDARD.encode([0xFF, 0xD8, 0xFF, 0xE0])).unwrap().1, "jpg");
        let svg = base64::engine::general_purpose::STANDARD.encode("<svg onload=alert(1)>");
        let script = base64::engine::general_purpose::STANDARD.encode("#!/bin/sh\nrm -rf /");
        let big = base64::engine::general_purpose::STANDARD.encode([b"\x89PNG\r\n\x1a\n".as_slice(), &vec![0; SHOWN_BYTES_MAX]].concat());
        for bad in [svg.as_str(), script.as_str(), big.as_str(), "not base64!", ""] {
            assert!(to_save(bad).is_err(), "{}", &bad[..bad.len().min(40)]);
        }
    }

    #[test]
    fn an_id_is_a_uuid_and_nothing_else() {
        let id = new_id();
        assert!(is_id(&id), "{id}");
        assert_ne!(id, new_id());
        assert!(is_id(AT_REST));
        for bad in ["", "../../etc/passwd", "c9138a94", "c9138a94-6e44-4ee3-86a0-3c7248384da/", "c9138a94x6e44-4ee3-86a0-3c7248384dae", "\"}{"] {
            assert!(!is_id(bad), "{bad}");
        }
    }
}
