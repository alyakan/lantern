//! The pictures of sent messages, read back from the transcript Claude Code keeps: Lantern stores no copies. A picture is
//! asked for by the id of the message it came with, in a chat's own transcript; never by a path.
use crate::remote::protocol::{kind_of, RemoteImage};
use base64::Engine;
use serde_json::Value;
use std::io::{BufRead, BufReader};
use std::path::Path;

/// The largest picture that is shown, decoded: what Claude itself takes.
pub const SHOWN_BYTES_MAX: usize = 5 << 20;
/// The most pixels its header may claim: more would cost too much memory to draw.
pub const SHOWN_PIXELS_MAX: u64 = 40_000_000;

/// The most pictures looked at in one record: claude joins messages that waited out a turn into one.
const IN_ONE_RECORD: usize = 4 * crate::remote::protocol::IMAGES_MAX;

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
    let (width, height) = crate::shape_images::header_size(&bytes)?;
    (u64::from(width) * u64::from(height) <= SHOWN_PIXELS_MAX).then(|| RemoteImage { media_type: media_type.into(), data: data.into() })
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::Engine;
    use serde_json::{json, Value};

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
