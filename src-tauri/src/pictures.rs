//! The pictures of sent messages, read back from the transcript Claude Code keeps: Lantern stores no copies. A picture is
//! asked for by the id of the message it came with, in a chat's own transcript; never by a path.
use crate::remote::protocol::{kind_of, RemoteImage, IMAGES_MAX};
use crate::shape_images::{header_size, PIXELS_MAX, SOURCE_MAX};
use base64::Engine;
use serde::Serialize;
use serde_json::Value;
use std::io::{BufRead, BufReader, Read};
use std::path::{Path, PathBuf};

/// The largest picture that is shown, decoded: what Claude itself takes.
pub const SHOWN_BYTES_MAX: usize = 5 << 20;
/// The most pixels its header may claim: more would cost too much memory to draw.
pub const SHOWN_PIXELS_MAX: u64 = 40_000_000;

/// The most pictures looked at in one record: claude joins messages that waited out a turn into one.
const IN_ONE_RECORD: usize = 4 * IMAGES_MAX;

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

/// The pictures of the message `id` in `transcript`, in the order it carried them; one that isn't fit to show is None.
/// None at all: that file has no such message.
pub fn read(transcript: &Path, id: &str) -> Option<Vec<Option<RemoteImage>>> {
    // Lines are looked through before they are read as JSON: a transcript with pictures is mostly their bytes.
    for line in BufReader::new(std::fs::File::open(transcript).ok()?).split(b'\n') {
        let line = line.ok()?;
        let Ok(line) = std::str::from_utf8(&line) else { continue };
        if !line.contains(id) {
            continue;
        }
        let Ok(r) = serde_json::from_str::<Value>(line) else { continue };
        // A message typed at rest is a user record; one claude read mid-turn is an attachment holding it (see history.rs).
        let content = match r["type"].as_str() {
            Some("user") if r["uuid"] == id => &r["message"]["content"],
            Some("attachment") if r["attachment"]["type"] == "queued_command" && (r["attachment"]["source_uuid"] == id || r["uuid"] == id) => &r["attachment"]["prompt"],
            _ => continue,
        };
        return Some(content.as_array().into_iter().flatten().filter(|b| b["type"] == "image").take(IN_ONE_RECORD).map(shown).collect());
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
    // A header that names a size is held to it: the window is the one that decodes it.
    if header_size(&bytes).is_some_and(|(w, h)| u64::from(w) * u64::from(h) > PIXELS_MAX) {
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

    fn put(dir: &Path, name: &str, bytes: &[u8]) -> PathBuf {
        let path = dir.join(name);
        std::fs::write(&path, bytes).unwrap();
        path
    }

    fn bytes(data: &str) -> Vec<u8> {
        base64::engine::general_purpose::STANDARD.decode(data).unwrap()
    }

    #[test]
    fn a_dropped_picture_comes_with_its_bytes_and_anything_else_as_a_file() {
        let dir = tempfile::tempdir().unwrap();
        let shot = put(dir.path(), "shot.png", &bytes(&png(2)));
        // What a file is comes from its bytes: a picture under another name is still a picture.
        let misnamed = put(dir.path(), "notes.txt", &bytes(&png(3)));
        let photo = put(dir.path(), "photo.heic", b"\0\0\0\x18ftypheic\0\0\0\0mif1heic");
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
