//! The pictures lying beside a page in `.lantern/artifacts/` (`<img src="before.png">`): which files are pictures, the links a
//! phone's copy of the page carries to them, and their bytes a piece at a time. The window's frame loads them from the
//! `lantern-artifact:` scheme as they are (artifacts.rs `serve`); a phone has no such frame, so its page is given a link of a
//! scheme its app answers, `lantern-picture:`, and the app asks the Mac for each one (Request::ArtifactPicture).

use crate::artifacts::{self, Stamp, DIR};
use sha2::{Digest, Sha256};
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

/// The most of a picture in one piece sent to a phone. A phone asks for a few at once, so this bounds what can wait ahead of
/// a chat's message on the connection.
pub const PIECE: usize = 192 * 1024;
/// What a phone's copy of a page links a picture by: a scheme only its app answers.
const LINK: &str = "lantern-picture://p/";
/// The widest a phone may ask a picture to be.
const WIDTHS: std::ops::RangeInclusive<u32> = 200..=8192;
/// What is read of a file to tell that it is a picture, and how big. A photograph's notes before its size may be longer: then
/// the whole of it is read.
const HEADER: u64 = 256 * 1024;
/// How many pictures made for one phone's connection (narrowed, or cleaned) are held at once, and how long one nobody asks
/// more of is.
const HELD: usize = 4;
const HELD_FOR: Duration = Duration::from_secs(30);

fn ends_with(name: &str, endings: &[&str]) -> bool {
    name.rsplit_once('.').is_some_and(|(_, e)| endings.iter().any(|x| e.eq_ignore_ascii_case(x)))
}

/// Whether a file's name is a picture's, other than an SVG's (which is an artifact of its own too).
pub fn is_raster_name(name: &str) -> bool {
    ends_with(name, &["png", "jpg", "jpeg", "gif", "webp"])
}

fn is_picture_name(name: &str) -> bool {
    is_raster_name(name) || ends_with(name, &["svg"])
}

/// Whether these bytes begin an SVG: `<svg`, after at most a byte-order mark, an XML declaration, comments and a doctype.
fn is_svg(bytes: &[u8]) -> bool {
    let mut rest = bytes.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(bytes);
    loop {
        rest = rest.trim_ascii_start();
        let end: &[u8] = if rest.starts_with(b"<?") {
            b"?>"
        } else if rest.starts_with(b"<!--") {
            b"-->"
        } else if rest.len() > 9 && rest[..9].eq_ignore_ascii_case(b"<!doctype") {
            b">"
        } else {
            break;
        };
        let Some(at) = rest.windows(end.len()).position(|w| w == end) else { return false };
        rest = &rest[at + end.len()..];
    }
    rest.starts_with(b"<svg") && rest.get(4).is_some_and(|b| b.is_ascii_whitespace() || *b == b'>' || *b == b'/')
}

/// What a picture's first bytes say it is, whatever its name says.
pub fn picture_type(bytes: &[u8]) -> Option<&'static str> {
    crate::remote::protocol::kind_of(&bytes[..bytes.len().min(16)]).or_else(|| is_svg(bytes).then_some("image/svg+xml"))
}

/// The EXIF orientation a JPEG's header says (1 to 8), when it says one.
fn orientation(jpeg: &[u8]) -> Option<u16> {
    let at = jpeg.windows(6).position(|w| w == b"Exif\0\0")?;
    let tiff = jpeg.get(at + 6..)?;
    let little = match tiff.get(..2)? {
        b"II" => true,
        b"MM" => false,
        _ => return None,
    };
    let short = |at: usize| tiff.get(at..at + 2).map(|b| if little { u16::from_le_bytes([b[0], b[1]]) } else { u16::from_be_bytes([b[0], b[1]]) });
    let long = |at: usize| tiff.get(at..at + 4).map(|b| if little { u32::from_le_bytes([b[0], b[1], b[2], b[3]]) } else { u32::from_be_bytes([b[0], b[1], b[2], b[3]]) });
    let ifd = usize::try_from(long(4)?).ok()?;
    let entries = usize::from(short(ifd)?);
    (0..entries).map(|i| ifd + 2 + i * 12).find(|&e| short(e) == Some(0x0112)).and_then(|e| short(e + 8))
}

/// A picture, open: its file, checked on the open handle to be a plain file inside the folder's artifacts, so that another put
/// at its path meanwhile changes nothing.
fn open(folder: &Path, name: &str) -> Result<(File, std::fs::Metadata, PathBuf), String> {
    use std::os::unix::fs::OpenOptionsExt;
    if name.split('/').any(|part| part.is_empty() || part == "." || part == "..") || !is_picture_name(name) {
        return Err("That isn't a picture.".into());
    }
    let gone = || "That picture is gone.".to_string();
    let root = artifacts::artifacts_root(folder).map_err(|_| gone())?;
    let real = artifacts::inside_artifacts(folder, &folder.join(DIR).join(name)).map_err(|_| gone())?;
    // Not through a link, and never waiting on a pipe that took the file's place.
    let file = std::fs::OpenOptions::new().read(true).custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK).open(&real).map_err(|_| gone())?;
    let meta = file.metadata().map_err(|_| gone())?;
    if !meta.is_file() || !crate::shape_images::path_of(&file).is_some_and(|at| at.starts_with(&root)) {
        return Err("That isn't a picture.".into());
    }
    Ok((file, meta, real))
}

/// What an open picture is, and (unless it is an SVG) its size as it is drawn.
struct Looked {
    media: &'static str,
    size: Option<(u32, u32)>,
    /// Drawn turned a quarter: its stored sides are the other way round.
    turned: bool,
}

fn look(file: &mut File, name: &str, len: u64) -> Result<Looked, String> {
    let unreadable = || "That couldn't be read as a picture.".to_string();
    let mut head = Vec::new();
    file.seek(SeekFrom::Start(0)).map_err(|_| unreadable())?;
    file.by_ref().take(HEADER).read_to_end(&mut head).map_err(|_| unreadable())?;
    let media = picture_type(&head).filter(|m| (*m == "image/svg+xml") != is_raster_name(name)).ok_or_else(unreadable)?;
    if media == "image/svg+xml" {
        return Ok(Looked { media, size: None, turned: false });
    }
    let mut size = crate::shape_images::header_size(&head);
    if size.is_none() && len > HEADER {
        file.by_ref().read_to_end(&mut head).map_err(|_| unreadable())?;
        size = crate::shape_images::header_size(&head);
    }
    let (mut w, mut h) = size.ok_or_else(unreadable)?;
    let turned = media == "image/jpeg" && orientation(&head).is_some_and(|o| (5..=8).contains(&o));
    if turned {
        std::mem::swap(&mut w, &mut h);
    }
    Ok(Looked { media, size: Some((w, h)), turned })
}

/// `value` as a picture's link, when it names one beside the page: a plain relative path (no scheme, host, backslash or
/// entity, so nothing the web view would read differently) to a picture that is really there. With its size, when it has one.
fn link_of(folder: &Path, dir: &str, value: &str) -> Option<(String, Option<(u32, u32)>)> {
    let strange = |s: &str| s.starts_with('/') || s.contains([':', '\\']) || s.chars().any(char::is_control);
    if strange(value) || value.contains('&') {
        return None;
    }
    let path = value.split(['?', '#']).next()?;
    let path = artifacts::percent_decode(path).unwrap_or_else(|| path.to_string());
    if strange(&path) {
        return None;
    }
    let mut parts: Vec<&str> = dir.split('/').filter(|p| !p.is_empty()).collect();
    for part in path.split('/') {
        match part {
            "." => {}
            ".." => {
                parts.pop()?;
            }
            "" => return None,
            part => parts.push(part),
        }
    }
    let name = parts.join("/");
    let (mut file, meta, _) = open(folder, &name).ok()?;
    let looked = look(&mut file, &name, meta.len()).ok()?;
    Some((format!("{LINK}{}", encoded(&name)), looked.size))
}

/// A path as it goes in a URL: nothing in it can end the attribute, the CSS string or the style element it is written in.
fn encoded(path: &str) -> String {
    path.bytes().map(|b| if b.is_ascii_alphanumeric() || b"-._~/".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") }).collect()
}

/// A phone's copy of the page `page` (its name from the artifacts folder): cleaned as `defuse` cleans it, then each `<img>`
/// whose `src` names a picture beside it is pointed at the app's own scheme. The link is written here from the path checked,
/// never carried over from the page. Before the page goes a rule for each picture that keeps its room while it comes; it has
/// no weight of its own, so every rule of the page's wins over it. A rule does beat an `<img>`'s `width` and `height`
/// attributes, so the picture's own width is given only to one that says neither. A page that sets heights itself is left to
/// lay them out.
pub fn defuse_pictures(html: &str, folder: &Path, page: &str) -> String {
    static IMG: OnceLock<regex::Regex> = OnceLock::new();
    static HEIGHT: OnceLock<regex::Regex> = OnceLock::new();
    // An `<img` tag up to the `src` that `defuse` switched off, read attribute by attribute so that the words after a tag are
    // never taken for part of it. A source without quotes is taken with the space or `>` that ends it.
    let img = IMG.get_or_init(|| regex::Regex::new(r#"(?i)(<img(?:[\s/]+[^\s"'<>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'<>]+))?)*?[\s/]+)x-src\s*=\s*(?:"([^"<>]*)"|'([^'<>]*)'|([^\t\n\x0c\r "'=<>`]+)([\t\n\x0c\r >]))"#).unwrap());
    let height = HEIGHT.get_or_init(|| regex::Regex::new(r#"(?i)(?:^|[;{\s"'])height\s*:"#).unwrap());
    let dir = page.rsplit_once('/').map_or("", |(dir, _)| dir);
    let mut seen = std::collections::HashMap::<String, Option<(String, Option<(u32, u32)>)>>::new();
    let mut sized = Vec::<(String, (u32, u32))>::new();
    let clean = artifacts::defuse(html);
    let text = img.replace_all(&clean, |c: &regex::Captures| {
        // The quotes are written as they were: a link needs none, and adding one could end an attribute around the tag.
        let (value, quote, end) = match (c.get(2), c.get(3)) {
            (Some(v), _) => (v.as_str(), "\"", ""),
            (_, Some(v)) => (v.as_str(), "'", ""),
            _ => (c.get(4).map_or("", |v| v.as_str()), "", c.get(5).map_or("", |v| v.as_str())),
        };
        let link = seen.entry(value.to_string()).or_insert_with(|| link_of(folder, dir, value)).clone();
        match link {
            Some((url, size)) => {
                if let Some(size) = size.filter(|_| !sized.iter().any(|(u, _)| *u == url)) {
                    sized.push((url.clone(), size));
                }
                format!("{}src={quote}{url}{quote}{end}", &c[1])
            }
            None => c[0].to_string(),
        }
    });
    if sized.is_empty() {
        return text.into_owned();
    }
    let plain = !height.is_match(html);
    let rules: String = sized
        .iter()
        .map(|(url, (w, h))| {
            if plain {
                format!(":where(img[src=\"{url}\"]){{aspect-ratio:auto {w}/{h}}}:where(img[src=\"{url}\"]:not([width]):not([height])){{width:{w}px;object-fit:contain}}")
            } else {
                format!(":where(img[src=\"{url}\"]){{aspect-ratio:auto {w}/{h}}}")
            }
        })
        .collect();
    format!("<style>{rules}</style>{text}")
}

/// A piece of a picture (see protocol::RemoteArtifactPicture).
#[derive(Debug, Clone, PartialEq)]
pub struct PicturePiece {
    pub data: Vec<u8>,
    pub next: u64,
    pub total: u64,
    pub version: String,
    pub media_type: &'static str,
}

/// The pictures one phone's connection is being sent that had to be made (narrowed to what it shows, or an SVG cleaned): a
/// picture that goes as it is is read from its file, a piece at a time.
#[derive(Clone, Default)]
pub struct Pictures {
    held: Arc<Mutex<Vec<Held>>>,
}

struct Held {
    /// The file, what it was, and the width it was made for.
    key: (PathBuf, Stamp, u32),
    bytes: Arc<Vec<u8>>,
    media: &'static str,
    version: String,
    used: Instant,
}

fn hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect()
}

/// The place in `total` bytes to send from: the one asked when the words are still the ones asked about, else the start.
fn place(from: u64, asked: Option<&str>, version: &str, total: u64) -> Result<u64, String> {
    let from = if asked == Some(version) { from } else { 0 };
    (from <= total).then_some(from).ok_or_else(|| "That isn't a place in that picture.".to_string())
}

impl Pictures {
    /// The piece of the picture `name` (from the artifacts folder) from byte `from` on, for a phone that shows it at most
    /// `width` pixels wide. `version` is the mark the earlier pieces came under; when the file is another now, the piece is that
    /// one's first. Reads the file, and may run `sips`: call it off the async threads.
    pub fn read(&self, folder: &Path, name: &str, from: u64, version: Option<&str>, width: u32, now: Instant) -> Result<PicturePiece, String> {
        let width = width.clamp(*WIDTHS.start(), *WIDTHS.end());
        let (mut file, meta, path) = open(folder, name)?;
        let key = (path, Stamp::of(&meta), width);
        let held = {
            let held = self.held.lock().unwrap();
            held.iter().find(|h| h.key == key).map(|h| (h.bytes.clone(), h.media, h.version.clone()))
        };
        let (bytes, media, mark) = match held {
            Some(held) => held,
            None => {
                let looked = look(&mut file, name, meta.len())?;
                let svg = looked.media == "image/svg+xml";
                // A GIF goes as it is: narrowing one would stop it moving.
                let narrow = looked.media != "image/gif" && looked.size.is_some_and(|(w, _)| w > width);
                if !svg && !narrow {
                    let mark = hex(format!("{key:?}").as_bytes());
                    let total = meta.len();
                    let from = place(from, version, &mark, total)?;
                    let mut data = Vec::new();
                    file.seek(SeekFrom::Start(from)).map_err(|_| "That picture is gone.")?;
                    file.take(PIECE as u64).read_to_end(&mut data).map_err(|_| "That picture is gone.")?;
                    return Ok(PicturePiece { next: from + data.len() as u64, data, total, version: mark, media_type: looked.media });
                }
                let mut whole = Vec::new();
                file.seek(SeekFrom::Start(0)).map_err(|_| "That picture is gone.")?;
                file.read_to_end(&mut whole).map_err(|_| "That picture is gone.")?;
                let (bytes, media) = if svg {
                    let text = String::from_utf8(whole).map_err(|_| "That couldn't be read as a picture.")?;
                    (artifacts::defuse(&text).into_bytes(), looked.media)
                } else {
                    let jpeg = looked.media == "image/jpeg";
                    (crate::shape_images::narrowed(&whole, jpeg, width, looked.turned)?, if jpeg { "image/jpeg" } else { "image/png" })
                };
                (Arc::new(bytes), media, String::new())
            }
        };
        let mark = if mark.is_empty() { hex(&bytes) } else { mark };
        let total = bytes.len() as u64;
        let from = place(from, version, &mark, total)?;
        let end = (from + PIECE as u64).min(total);
        let data = bytes[from as usize..end as usize].to_vec();
        let mut held = self.held.lock().unwrap();
        held.retain(|h| h.key != key);
        if end < total {
            while held.len() >= HELD {
                held.remove(0);
            }
            held.push(Held { key, bytes, media, version: mark.clone(), used: now });
        }
        Ok(PicturePiece { data, next: end, total, version: mark, media_type: media })
    }

    /// Lets go of what nobody has asked more of for a while.
    pub fn sweep(&self, now: Instant) {
        self.held.lock().unwrap().retain(|h| now.saturating_duration_since(h.used) < HELD_FOR);
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::artifacts::DIR;
    use std::fs;

    /// A PNG made `w` x `h` by sips.
    pub(crate) fn png(w: u32, h: u32) -> Vec<u8> {
        use base64::Engine;
        let dir = tempfile::tempdir().unwrap();
        let (small, out) = (dir.path().join("small.png"), dir.path().join("out.png"));
        fs::write(&small, base64::engine::general_purpose::STANDARD.decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==").unwrap()).unwrap();
        let ok = std::process::Command::new("/usr/bin/sips").args(["-z", &h.to_string(), &w.to_string()]).arg(&small).arg("--out").arg(&out).output().unwrap().status.success();
        assert!(ok);
        fs::read(out).unwrap()
    }

    /// A PNG's bytes made longer, so that it comes in several pieces (what is after its end is not looked at).
    pub(crate) fn padded(mut png: Vec<u8>, to: usize) -> Vec<u8> {
        let mut n = 0u32;
        while png.len() < to {
            png.extend(n.to_le_bytes());
            n += 1;
        }
        png
    }

    /// A folder whose artifacts hold these.
    fn with(files: &[(&str, &[u8])]) -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir_all(dir.path().join(DIR)).unwrap();
        for (name, bytes) in files {
            let path = dir.path().join(DIR).join(name);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, bytes).unwrap();
        }
        dir
    }

    fn whole(pictures: &Pictures, folder: &Path, name: &str, width: u32) -> Result<(Vec<u8>, &'static str), String> {
        let (mut got, mut from, mut version) = (Vec::new(), 0, None::<String>);
        loop {
            let piece = pictures.read(folder, name, from, version.as_deref(), width, Instant::now())?;
            assert!(piece.data.len() <= PIECE, "a piece of {} bytes", piece.data.len());
            assert_eq!(piece.next, from + piece.data.len() as u64);
            assert!(version.as_ref().is_none_or(|v| *v == piece.version), "one version all the way");
            got.extend(&piece.data);
            (from, version) = (piece.next, Some(piece.version));
            if from == piece.total {
                return Ok((got, piece.media_type));
            }
            assert!(!piece.data.is_empty(), "no progress");
        }
    }

    const PAGE: &str = "product/index.html";

    fn cleaned(dir: &tempfile::TempDir, html: &str) -> String {
        defuse_pictures(html, dir.path(), PAGE)
    }

    #[test]
    fn a_picture_beside_the_page_becomes_a_link_the_app_answers() {
        let small = png(3, 5);
        let dir = with(&[("product/before.png", &small), ("product/sub/a b.png", &small), ("top.png", &small), ("product/n\u{e9}.png", &small)]);
        for (written, link) in [
            ("src=\"before.png\"", "src=\"lantern-picture://p/product/before.png\""),
            ("src='sub/a b.png'", "src='lantern-picture://p/product/sub/a%20b.png'"),
            ("src=\"sub/a%20b.png\"", "src=\"lantern-picture://p/product/sub/a%20b.png\""),
            ("SRC = \"./before.png?v=2#top\"", "src=\"lantern-picture://p/product/before.png\""),
            ("src=\"../top.png\"", "src=\"lantern-picture://p/top.png\""),
            ("src=\"n\u{e9}.png\"", "src=\"lantern-picture://p/product/n%C3%A9.png\""),
        ] {
            let html = cleaned(&dir, &format!("<img loading=\"lazy\" {written} alt=\"a > b\">"));
            assert!(html.contains(link), "{written}: {html}");
            assert!(html.contains("alt=\"a > b\""), "{html}");
        }
        // Words with `<` before the source, and a source written without quotes (the web view ends it at a space or `>`).
        for (written, linked) in [
            ("<img alt=\"p < 0.05\" src=\"before.png\">", "<img alt=\"p < 0.05\" src=\"lantern-picture://p/product/before.png\">"),
            ("<img title='a<b' src='before.png'>", "<img title='a<b' src='lantern-picture://p/product/before.png'>"),
            ("<img src=before.png>", "<img src=lantern-picture://p/product/before.png>"),
            ("<img src=sub/a%20b.png alt=x>", "<img src=lantern-picture://p/product/sub/a%20b.png alt=x>"),
            ("<img src=before.png\nalt=\"p<1\">", "<img src=lantern-picture://p/product/before.png\nalt=\"p<1\">"),
        ] {
            let html = cleaned(&dir, written);
            assert!(html.ends_with(linked), "{written}: {html}");
        }
    }

    #[test]
    fn every_other_source_stays_switched_off() {
        let small = png(3, 5);
        let dir = with(&[("product/before.png", &small), ("product/notes.txt", b"words"), ("product/fake.png", b"words"), ("product/v.mp4", b"words")]);
        fs::write(dir.path().join("out.png"), &small).unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(dir.path().join("out.png"), dir.path().join(DIR).join("product/link.png")).unwrap();
        for html in [
            "<img src=\"missing.png\">",
            "<img src=\"notes.txt\">",
            "<img src=\"fake.png\">",
            "<img src=\"link.png\">",
            "<img src=\"../../../out.png\">",
            "<img src=\"%2e%2e/%2e%2e/%2e%2e/out.png\">",
            "<img src=\"http://evil.test/before.png\">",
            "<img src=\"//evil.test/before.png\">",
            "<img src=\"\\\\evil.test\\before.png\">",
            "<img src=\"&#x2f;&#x2f;evil.test/before.png\">",
            "<img src=\"before.png&amp;\">",
            "<img src=\" javascript:alert(1)//before.png\">",
            "<img src=\"/before.png\">",
            "<img src=\"lantern-picture://p/out.png\">",
            "<img src=before.png\">",
            "<img src=before.png=>",
            "<img src=before.png`>",
            "<img src=before.png<b>",
            "<img src=before.png/>",
            "<img src=before.png",
            "<img src=http://evil.test/before.png>",
            "<img src=before.png&amp;>",
            "<img alt=\"<img src=\" x-src=\"http://evil.test\">",
            "<img src=\"before.png>",
            "<img srcset=\"before.png 1x\">",
            "<img x-src=\"http://evil.test/p.png\">",
            "<video src=\"before.png\"></video>",
            "<iframe src=\"before.png\"></iframe>",
            "<input type=image src=\"before.png\">",
            "<p>write src=\"before.png\" in the tag</p>",
            "<pre>&lt;img src=\"before.png\"&gt;</pre>",
            "<svg><image href=\"before.png\"/></svg>",
            "<div style=\"background:url(before.png)\"></div>",
        ] {
            let got = cleaned(&dir, html);
            assert_eq!(got, crate::artifacts::defuse(html), "{html}");
            assert!(!got.contains("lantern-picture://p/product") && !got.contains("lantern-picture://p/before"), "{html}: {got}");
        }
    }

    /// Each picture's size is said ahead of it, in rules any rule of the page's own wins over.
    #[test]
    fn a_pictures_room_is_kept_before_it_comes() {
        let dir = with(&[("product/before.png", &png(30, 50)), ("product/after.png", &png(8, 4))]);
        let html = cleaned(&dir, "<style>img{width:100%;max-height:none;line-height:1}</style><img src=\"before.png\"><img src=\"before.png\"><img src=\"after.png\">");
        // The shape for every picture; the width only for an <img> that says no size of its own, which an author rule would beat.
        let rules = "<style>:where(img[src=\"lantern-picture://p/product/before.png\"]){aspect-ratio:auto 30/50}:where(img[src=\"lantern-picture://p/product/before.png\"]:not([width]):not([height])){width:30px;object-fit:contain}:where(img[src=\"lantern-picture://p/product/after.png\"]){aspect-ratio:auto 8/4}:where(img[src=\"lantern-picture://p/product/after.png\"]:not([width]):not([height])){width:8px;object-fit:contain}</style>";
        assert!(html.starts_with(rules), "{html}");
        // A page that sets heights itself is left to lay them out: only the shape is said.
        for css in ["<style>.t{height:80px}</style>", "<style>.t{ height : 80px }</style>", "<div style=\"height:80px\">"] {
            let html = cleaned(&dir, &format!("{css}<img src=\"after.png\">"));
            assert!(html.starts_with("<style>:where(img[src=\"lantern-picture://p/product/after.png\"]){aspect-ratio:auto 8/4}</style>"), "{html}");
        }
        assert_eq!(cleaned(&dir, "<p>words</p>"), "<p>words</p>", "nothing is added to a page with no pictures");
    }

    /// A JPEG's EXIF may say it is drawn turned: then its sides are the other way round.
    #[test]
    fn a_turned_photographs_room_is_turned_too() {
        let mut jpeg = vec![0xFF, 0xD8, 0xFF, 0xE1];
        // APP1: "Exif", a little-endian TIFF, one entry: orientation (0x0112) = 6.
        let exif: &[u8] = b"Exif\0\0II*\0\x08\0\0\0\x01\0\x12\x01\x03\0\x01\0\0\0\x06\0\0\0\0\0\0\0";
        jpeg.extend(((exif.len() + 2) as u16).to_be_bytes());
        jpeg.extend(exif);
        jpeg.extend([0xFF, 0xC0, 0x00, 0x0B, 8, 0x00, 0x04, 0x00, 0x08, 1, 1, 0x11, 0]);
        jpeg.extend([0xFF, 0xD9]);
        let dir = with(&[("product/turned.jpg", &jpeg)]);
        let html = cleaned(&dir, "<img src=\"turned.jpg\">");
        assert!(html.contains("{aspect-ratio:auto 4/8}") && html.contains("{width:4px;object-fit:contain}"), "{html}");
    }

    #[test]
    fn a_picture_comes_whole_in_pieces() {
        let big = padded(png(30, 50), PIECE * 2 + 77);
        let dir = with(&[("product/before.png", &big)]);
        let pictures = Pictures::default();
        assert_eq!(whole(&pictures, dir.path(), "product/before.png", 2000), Ok((big.clone(), "image/png")));
        // A picture written again midway starts over, under its new mark.
        let first = pictures.read(dir.path(), "product/before.png", 0, None, 2000, Instant::now()).unwrap();
        fs::write(dir.path().join(DIR).join("product/before.png"), padded(png(31, 50), PIECE * 2)).unwrap();
        let next = pictures.read(dir.path(), "product/before.png", first.next, Some(&first.version), 2000, Instant::now()).unwrap();
        assert!(next.version != first.version && next.next == PIECE as u64);
        assert!(pictures.read(dir.path(), "product/before.png", u64::MAX, Some(&next.version), 2000, Instant::now()).is_err_and(|e| e != "not yet"));
    }

    #[test]
    fn a_picture_wider_than_the_phone_shows_is_narrowed_and_stays_a_png() {
        let dir = with(&[("wide.png", &png(1200, 3000)), ("tall.png", &png(300, 9000))]);
        let pictures = Pictures::default();
        let (bytes, media) = whole(&pictures, dir.path(), "wide.png", 600).unwrap();
        assert_eq!((crate::shape_images::header_size(&bytes), media), (Some((600, 1500)), "image/png"));
        // A tall one that is narrow enough goes as it is, however tall.
        let (bytes, _) = whole(&pictures, dir.path(), "tall.png", 600).unwrap();
        assert_eq!(bytes, fs::read(dir.path().join(DIR).join("tall.png")).unwrap());
    }

    /// No number of pixels refuses a picture. One no wider than the phone shows goes as it is, nothing on the Mac decoding it;
    /// a wider one is narrowed, however many pixels it has, and only one `sips` can't narrow keeps its words.
    #[test]
    fn a_picture_of_over_a_hundred_million_pixels_is_shown() {
        let claiming = |w: u32, h: u32| {
            let mut png = png(3, 5);
            png[16..20].copy_from_slice(&w.to_be_bytes());
            png[20..24].copy_from_slice(&h.to_be_bytes());
            png
        };
        let dir = with(&[("product/narrow.png", &claiming(2000, 60_000)), ("product/wide.png", &png(4000, 26_000)), ("product/broken.png", &claiming(20_000, 20_000))]);
        let pictures = Pictures::default();
        let linked = cleaned(&dir, "<img src=\"narrow.png\"><img src=\"wide.png\"><img src=\"broken.png\">");
        for name in ["narrow", "wide", "broken"] {
            assert!(linked.contains(&format!("<img src=\"lantern-picture://p/product/{name}.png\">")), "{name}: {linked}");
        }
        // As it is: its bytes, though they are not what their header claims.
        let (bytes, _) = whole(&pictures, dir.path(), "product/narrow.png", 2412).unwrap();
        assert_eq!(bytes, claiming(2000, 60_000));
        let (bytes, media) = whole(&pictures, dir.path(), "product/wide.png", 2412).unwrap();
        assert_eq!(media, "image/png");
        assert_eq!(crate::shape_images::header_size(&bytes).map(|(w, _)| w), Some(2412));
        assert!(whole(&pictures, dir.path(), "product/broken.png", 2412).is_err(), "sips can't read it");
    }

    #[test]
    fn only_pictures_from_the_artifacts_folder_are_given() {
        let small = png(3, 5);
        let dir = with(&[
            ("a.png", &small),
            ("notes.md", b"# words"),
            ("fake.png", b"words"),
            ("data.json", b"{}"),
            ("named.txt", &small),
            ("deep/b.gif", b"GIF89a\x01\0\x01\0\0\0\0;"),
            ("c.svg", b"<?xml version=\"1.0\"?>\n<svg xmlns=\"http://www.w3.org/2000/svg\"><a href=\"http://evil.test\"/></svg>"),
            ("d.svg", b"<html></html>"),
        ]);
        fs::write(dir.path().join("secret.png"), &small).unwrap();
        let pictures = Pictures::default();
        assert_eq!(whole(&pictures, dir.path(), "a.png", 600), Ok((small.clone(), "image/png")));
        assert_eq!(whole(&pictures, dir.path(), "deep/b.gif", 600).map(|p| p.1), Ok("image/gif"));
        // An SVG is a picture too, cleaned as a page is.
        let (svg, media) = whole(&pictures, dir.path(), "c.svg", 600).unwrap();
        assert_eq!(media, "image/svg+xml");
        assert!(String::from_utf8(svg).unwrap().contains("x-href=\"http://evil.test\""));
        for name in ["../secret.png", "deep/../../secret.png", "/etc/x.png", "", "deep//b.gif", "nothing.png", "notes.md", "fake.png", "data.json", "named.txt", "d.svg", "deep"] {
            assert!(whole(&pictures, dir.path(), name, 600).is_err_and(|e| e != "not yet"), "{name:?}");
        }
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(dir.path().join("secret.png"), dir.path().join(DIR).join("link.png")).unwrap();
            assert!(whole(&pictures, dir.path(), "link.png", 600).is_err_and(|e| e != "not yet"), "a symlink out of the folder");
        }
    }
}
