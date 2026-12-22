//! The pictures of a Variations card. The model names files; Lantern reads them once, when the card is asked for, and keeps what
//! the card and the phone show: a JPEG at most 1568 px on its long side. A file is taken only if it is a real picture (its first
//! bytes say so, not its name) inside the chat's own folder or a temp folder, after links are followed, so a link can't lead out.
//! Nothing but the shrunk copy is kept, and only in memory (see PermissionBridge).

use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::process::Command;

/// The longest side of a picture as it is shown and sent.
pub const LONG_SIDE_MAX: u32 = 1568;
/// The biggest file read: a Retina simulator screenshot is a few MB.
pub const SOURCE_MAX: u64 = 40 << 20;
/// The most pixels a picture may have (width times height), read from its header before anything decodes it: a file of a few
/// bytes can claim a size that takes gigabytes to decode. A phone's Retina screenshot is about 4 million.
pub const PIXELS_MAX: u64 = 100_000_000;
/// The biggest shrunk picture kept. The phone fetches them one at a time, so this only has to fit one message.
pub const JPEG_MAX: usize = crate::remote::protocol::IMAGE_BYTES_MAX;

/// One picture, ready to show.
#[derive(Debug, Clone, PartialEq)]
pub struct Prepared {
    pub jpeg: Vec<u8>,
    pub width: u32,
    pub height: u32,
}

/// Where a picture may be: the chat's folder, and the temp folders (where Claude's scratchpad and a simulator screenshot go).
pub fn allowed_roots(folder: Option<&Path>) -> Vec<PathBuf> {
    let mut roots: Vec<PathBuf> = folder.into_iter().filter_map(|f| std::fs::canonicalize(f).ok()).collect();
    roots.extend(std::fs::canonicalize("/tmp").ok());
    roots.extend(std::fs::canonicalize(std::env::temp_dir()).ok());
    roots
}

/// The file at `path`, links followed, if it is a plain file inside one of `roots` and not too big; else why not.
pub fn check_path(path: &str, roots: &[PathBuf]) -> Result<PathBuf, String> {
    // A file that isn't there and one that is outside the folders say the same, so this can't be used to ask what exists.
    let unreadable = || format!("{path} isn't a file Lantern can read. It has to exist inside this chat's folder or in /tmp.");
    let real = std::fs::canonicalize(path).map_err(|_| unreadable())?;
    if !roots.iter().any(|root| real.starts_with(root)) {
        return Err(unreadable());
    }
    let meta = std::fs::metadata(&real).map_err(|_| unreadable())?;
    if !meta.is_file() {
        return Err(format!("{path} isn't a file."));
    }
    if meta.len() == 0 || meta.len() > SOURCE_MAX {
        return Err(format!("{path} is empty or bigger than {} MB.", SOURCE_MAX >> 20));
    }
    Ok(real)
}

/// The size of a JPEG, from its first frame header.
pub fn jpeg_size(bytes: &[u8]) -> Option<(u32, u32)> {
    if !bytes.starts_with(&[0xFF, 0xD8]) {
        return None;
    }
    let mut i = 2;
    while i + 9 < bytes.len() {
        if bytes[i] != 0xFF {
            i += 1;
            continue;
        }
        let marker = bytes[i + 1];
        match marker {
            0xFF => i += 1,
            0x01 | 0xD0..=0xD8 => i += 2,
            // A frame header that names the size (not a table: DHT, JPG, DAC).
            0xC0..=0xCF if !matches!(marker, 0xC4 | 0xC8 | 0xCC) => {
                let height = u32::from(u16::from_be_bytes([bytes[i + 5], bytes[i + 6]]));
                let width = u32::from(u16::from_be_bytes([bytes[i + 7], bytes[i + 8]]));
                return (width > 0 && height > 0).then_some((width, height));
            }
            _ => {
                let len = usize::from(u16::from_be_bytes([bytes[i + 2], bytes[i + 3]]));
                i += 2 + len.max(2);
            }
        }
    }
    None
}

/// The size a picture's header claims, without decoding it: PNG, GIF, WebP and JPEG. None: not one of those, cut off, or a zero side.
pub fn header_size(b: &[u8]) -> Option<(u32, u32)> {
    let be = |at: usize| b.get(at..at + 4).map(|x| u32::from_be_bytes([x[0], x[1], x[2], x[3]]));
    let sides = if b.starts_with(b"\x89PNG\r\n\x1a\n") {
        (b.get(12..16)? == b"IHDR").then_some(())?;
        (be(16)?, be(20)?)
    } else if b.starts_with(b"GIF87a") || b.starts_with(b"GIF89a") {
        let le = |at: usize| b.get(at..at + 2).map(|x| u32::from(u16::from_le_bytes([x[0], x[1]])));
        (le(6)?, le(8)?)
    } else if b.len() >= 30 && &b[..4] == b"RIFF" && &b[8..12] == b"WEBP" {
        match &b[12..16] {
            b"VP8 " => (u32::from(u16::from_le_bytes([b[26], b[27]]) & 0x3fff), u32::from(u16::from_le_bytes([b[28], b[29]]) & 0x3fff)),
            b"VP8L" => {
                let bits = u32::from_le_bytes([b[21], b[22], b[23], b[24]]);
                ((bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1)
            }
            b"VP8X" => (u32::from_le_bytes([b[24], b[25], b[26], 0]) + 1, u32::from_le_bytes([b[27], b[28], b[29], 0]) + 1),
            _ => return None,
        }
    } else {
        jpeg_size(b)?
    };
    (sides.0 > 0 && sides.1 > 0).then_some(sides)
}

/// Opens a picture once, and only if it is what the check said: not through a link, a plain file of a fair size, and (asked of the
/// open file itself, not of its name) inside one of `roots`. Everything after this reads from the handle, so putting another file
/// at the same path in between changes nothing.
fn open_checked(real: &Path, roots: &[PathBuf]) -> Result<std::fs::File, String> {
    use std::os::fd::AsRawFd;
    use std::os::unix::fs::OpenOptionsExt;
    let name = real.display();
    let unreadable = || format!("{name} isn't a file Lantern can read. It has to exist inside this chat's folder or in /tmp.");
    let file = std::fs::OpenOptions::new().read(true).custom_flags(libc::O_NOFOLLOW).open(real).map_err(|_| unreadable())?;
    let meta = file.metadata().map_err(|_| unreadable())?;
    if !meta.is_file() {
        return Err(format!("{name} isn't a file."));
    }
    if meta.len() == 0 || meta.len() > SOURCE_MAX {
        return Err(format!("{name} is empty or bigger than {} MB.", SOURCE_MAX >> 20));
    }
    let mut path = vec![0u8; libc::PATH_MAX as usize];
    // SAFETY: F_GETPATH writes the open file's path (at most PATH_MAX bytes, with a NUL) into the buffer given.
    let got = unsafe { libc::fcntl(file.as_raw_fd(), libc::F_GETPATH, path.as_mut_ptr()) };
    let at = std::ffi::CStr::from_bytes_until_nul(&path).ok().and_then(|c| c.to_str().ok()).map(PathBuf::from);
    match at {
        Some(at) if got != -1 && roots.iter().any(|root| at.starts_with(root)) => Ok(file),
        _ => Err(unreadable()),
    }
}

/// Reads one picture and shrinks it (macOS's own `sips`, so there's no image library to ship): a JPEG at most LONG_SIDE_MAX px.
/// The file is opened once; its bytes are checked (a picture by its first bytes, a fair number of pixels by its header) and `sips`
/// is given a private copy of those bytes, never the path.
pub fn prepare(real: &Path, roots: &[PathBuf]) -> Result<Prepared, String> {
    use std::io::Read;
    let name = real.display();
    let mut file = open_checked(real, roots)?;
    let mut bytes = Vec::new();
    (&mut file).take(SOURCE_MAX + 1).read_to_end(&mut bytes).map_err(|_| format!("{name} isn't a file Lantern can read."))?;
    if bytes.len() as u64 > SOURCE_MAX {
        return Err(format!("{name} is empty or bigger than {} MB.", SOURCE_MAX >> 20));
    }
    if crate::remote::protocol::kind_of(&bytes[..bytes.len().min(16)]).is_none() {
        return Err(format!("{name} isn't a picture: only PNG, JPEG, GIF and WebP files are shown."));
    }
    let (width, height) = header_size(&bytes).ok_or_else(|| format!("{name} couldn't be read as a picture."))?;
    if u64::from(width) * u64::from(height) > PIXELS_MAX {
        return Err(format!("{name} has too many pixels ({width} x {height}): at most {} million are shown. Photograph a smaller area.", PIXELS_MAX / 1_000_000));
    }
    // sips works in a folder only this process can open, on a copy only this process wrote, and the folder goes on every way out.
    let dir = temp_root().join(format!("lantern-shape-{}-{}", std::process::id(), unique()));
    {
        use std::os::unix::fs::DirBuilderExt;
        std::fs::DirBuilder::new().mode(0o700).create(&dir).map_err(|_| "Lantern couldn't make room to shrink the picture.".to_string())?;
    }
    let (source, out) = (dir.join("source"), dir.join("shrunk.jpg"));
    let result = (|| {
        std::fs::write(&source, &bytes).map_err(|_| "Lantern couldn't make room to shrink the picture.".to_string())?;
        drop(bytes);
        // `sips -Z` enlarges a small picture too, so it is only asked to shrink one that is too long.
        let shrink = width.max(height) > LONG_SIDE_MAX;
        for quality in ["80", "55"] {
            let mut cmd = Command::new("/usr/bin/sips");
            if shrink {
                cmd.args(["-Z", &LONG_SIDE_MAX.to_string()]);
            }
            cmd.args(["-s", "format", "jpeg", "-s", "formatOptions", quality]).arg(&source).arg("--out").arg(&out);
            let run = run_sips(cmd)?;
            if !run.status.success() {
                return Err(format!("{name} couldn't be read as a picture."));
            }
            let jpeg = std::fs::read(&out).map_err(|_| format!("{name} couldn't be read as a picture."))?;
            let Some((width, height)) = jpeg_size(&jpeg) else { return Err(format!("{name} couldn't be read as a picture.")) };
            if jpeg.len() <= JPEG_MAX {
                return Ok(Prepared { jpeg, width, height });
            }
        }
        Err(format!("{name} is too detailed to send even shrunk. Photograph a smaller area."))
    })();
    let _ = std::fs::remove_dir_all(&dir);
    result
}

/// How long `sips` may take on one picture.
const SIPS_SECONDS: u64 = 20;

/// Runs `sips`, and stops it if it takes longer than SIPS_SECONDS (a damaged file must not hold a card up for ever).
fn run_sips(cmd: Command) -> Result<std::process::Output, String> {
    run_for(cmd, SIPS_SECONDS)
}

fn run_for(mut cmd: Command, seconds: u64) -> Result<std::process::Output, String> {
    use std::process::Stdio;
    let mut child = cmd.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().map_err(|_| "Lantern couldn't shrink the picture (sips isn't available).".to_string())?;
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(seconds);
    loop {
        match child.try_wait() {
            Ok(Some(_)) => return child.wait_with_output().map_err(|_| "Lantern couldn't shrink the picture.".to_string()),
            Ok(None) if std::time::Instant::now() < deadline => std::thread::sleep(std::time::Duration::from_millis(20)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return Err("The picture took too long to shrink.".into());
            }
        }
    }
}

fn unique() -> u128 {
    static COUNT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_nanos());
    nanos ^ (u128::from(COUNT.fetch_add(1, std::sync::atomic::Ordering::SeqCst)) << 100)
}

/// Checks and shrinks every picture a show_variations call names. The card's input comes back without the files' paths (the
/// phone and the window are told labels, notes and sizes, and fetch each picture by its index); the pictures with it. Any
/// picture that won't do refuses the whole card, naming it.
pub fn prepare_all(folder: Option<&Path>, input: &Value) -> Result<(Value, Vec<Prepared>), String> {
    let roots = allowed_roots(folder);
    let versions = input["variations"].as_array().ok_or("A Variations card has no versions.")?;
    let mut shown = Vec::new();
    let mut pictures = Vec::new();
    for v in versions {
        let path = v["image_path"].as_str().ok_or("A version has no picture.")?;
        let real = check_path(path, &roots)?;
        let picture = prepare(&real, &roots)?;
        let mut one = json!({"label": v["label"], "width": picture.width, "height": picture.height});
        if let Some(note) = v.get("note").filter(|n| n.is_string()) {
            one["note"] = note.clone();
        }
        shown.push(one);
        pictures.push(picture);
    }
    let mut card = json!({"title": input["title"], "variations": shown});
    // Which running app shows which version stays on the card: it is what a tap on that picture is asked of, after the answer.
    if let Some(running) = crate::shape::running_of(input, versions.len())? {
        card["running"] = running;
    }
    Ok((card, pictures))
}

/// Where the shrunk copy is made: the temp folder (a test may point its own thread somewhere private).
fn temp_root() -> std::path::PathBuf {
    #[cfg(test)]
    if let Some(root) = TEST_ROOT.with(|r| r.borrow().clone()) {
        return root;
    }
    std::env::temp_dir()
}

#[cfg(test)]
thread_local! {
    static TEST_ROOT: std::cell::RefCell<Option<std::path::PathBuf>> = const { std::cell::RefCell::new(None) };
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::Engine;

    /// A 1 x 1 PNG.
    fn png() -> Vec<u8> {
        base64::engine::general_purpose::STANDARD.decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==").unwrap()
    }

    fn write(dir: &Path, name: &str, bytes: &[u8]) -> String {
        let path = dir.join(name);
        std::fs::write(&path, bytes).unwrap();
        path.display().to_string()
    }

    /// A PNG made `w` x `h` by sips.
    fn sized(dir: &Path, name: &str, w: u32, h: u32) -> String {
        let small = write(dir, &format!("small-{name}"), &png());
        let out = dir.join(name);
        let ok = Command::new("/usr/bin/sips").args(["-z", &h.to_string(), &w.to_string(), &small, "--out"]).arg(&out).output().unwrap().status.success();
        assert!(ok);
        out.display().to_string()
    }

    fn crc32(bytes: &[u8]) -> u32 {
        let mut crc = !0u32;
        for b in bytes {
            crc ^= u32::from(*b);
            for _ in 0..8 {
                crc = if crc & 1 == 1 { (crc >> 1) ^ 0xEDB8_8320 } else { crc >> 1 };
            }
        }
        !crc
    }

    /// A PNG that is only a header claiming `w` x `h` (a decode bomb: nothing real is behind it).
    fn claims(w: u32, h: u32) -> Vec<u8> {
        let mut ihdr = b"IHDR".to_vec();
        ihdr.extend(w.to_be_bytes());
        ihdr.extend(h.to_be_bytes());
        ihdr.extend([8, 2, 0, 0, 0]);
        let mut png = b"\x89PNG\r\n\x1a\n".to_vec();
        png.extend(13u32.to_be_bytes());
        png.extend(&ihdr);
        png.extend(crc32(&ihdr).to_be_bytes());
        png
    }

    #[test]
    fn a_card_made_from_a_call_keeps_which_app_shows_which_version() {
        let dir = tempfile::tempdir().unwrap();
        let (a, b) = (write(dir.path(), "a.png", &png()), write(dir.path(), "b.png", &png()));
        let call = |running: Value| crate::shape::VariationsArgs::parse(&json!({"title": "t", "variations": [{"label": "A", "image_path": a}, {"label": "B", "image_path": b}], "running": running})).unwrap().input();
        let (shown, _) = prepare_all(Some(dir.path()), &call(json!({"app": "com.example.App", "variation": "B"}))).unwrap();
        assert_eq!(shown["running"], json!({"app": "com.example.App", "variation": 1}));
        let (shown, _) = prepare_all(Some(dir.path()), &call(json!({"app": "com.example.App", "variation": "A", "host": "192.168.1.5", "port": 5000}))).unwrap();
        assert_eq!(shown["running"], json!({"app": "com.example.App", "variation": 0, "host": "192.168.1.5", "port": 5000}));
        // No running app: none on the card.
        let (shown, _) = prepare_all(Some(dir.path()), &json!({"title": "t", "variations": [{"label": "A", "image_path": a}, {"label": "B", "image_path": b}]})).unwrap();
        assert!(shown.get("running").is_none());
        // A version past the list is refused, not carried.
        let mut bad = call(json!({"app": "com.example.App", "variation": "B"}));
        bad["running"]["variation"] = json!(7);
        assert!(prepare_all(Some(dir.path()), &bad).is_err());
    }

    #[test]
    fn a_pictures_size_is_read_from_its_header_without_decoding_it() {
        assert_eq!(header_size(&claims(1170, 2532)), Some((1170, 2532)));
        assert_eq!(header_size(&png()), Some((1, 1)));
        assert_eq!(header_size(b"GIF89a\x40\x01\xf0\x00rest"), Some((320, 240)));
        // WebP: lossy ("VP8 "), lossless ("VP8L") and extended ("VP8X").
        let mut lossy = b"RIFF\0\0\0\0WEBPVP8 \0\0\0\0".to_vec();
        lossy.extend([0, 0, 0, 0x9d, 0x01, 0x2a, 0x40, 0x01, 0xf0, 0x00]);
        assert_eq!(header_size(&lossy), Some((320, 240)));
        let mut lossless = b"RIFF\0\0\0\0WEBPVP8L\0\0\0\0\x2f".to_vec();
        let bits: u32 = 319 | (239 << 14);
        lossless.extend(bits.to_le_bytes());
        lossless.extend([0; 8]);
        assert_eq!(header_size(&lossless), Some((320, 240)));
        let mut extended = b"RIFF\0\0\0\0WEBPVP8X\0\0\0\0\0\0\0\0".to_vec();
        extended.extend([0x3f, 0x01, 0x00, 0xef, 0x00, 0x00]);
        assert_eq!(header_size(&extended), Some((320, 240)));
        // A JPEG: its first frame header, past other segments.
        let jpeg = [0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x04, 0x00, 0x00, 0xFF, 0xC0, 0x00, 0x0B, 0x08, 0x00, 0xF0, 0x01, 0x40, 0x01, 0x01, 0x11, 0x00];
        assert_eq!(header_size(&jpeg), Some((320, 240)));
        // Not a picture, a cut-off header, a header with a zero side.
        assert_eq!(header_size(b"hello"), None);
        assert_eq!(header_size(&png()[..20]), None);
        assert_eq!(header_size(&claims(0, 10)), None);
    }

    #[test]
    fn a_picture_with_too_many_pixels_is_refused_before_anything_decodes_it() {
        let dir = tempfile::tempdir().unwrap();
        let scratch = tempfile::tempdir().unwrap();
        TEST_ROOT.with(|r| *r.borrow_mut() = Some(scratch.path().to_path_buf()));
        // 20000 x 20000 is 400 million pixels; the file is under a hundred bytes. It never reaches sips.
        let bomb = write(dir.path(), "bomb.png", &claims(20000, 20000));
        let refused = prepare_all(Some(dir.path()), &json!({"variations": [{"label": "A", "image_path": bomb}]}));
        // A big but fair Retina screenshot (1320 x 2868) is not.
        let screenshot = write(dir.path(), "retina.png", &claims(1320, 2868));
        let allowed_size = header_size(&std::fs::read(&screenshot).unwrap()).map(|(w, h)| u64::from(w) * u64::from(h) <= PIXELS_MAX);
        TEST_ROOT.with(|r| *r.borrow_mut() = None);
        let said = refused.unwrap_err();
        assert!(said.contains("too many pixels"), "{said}");
        assert_eq!(allowed_size, Some(true));
        assert_eq!(std::fs::read_dir(scratch.path()).unwrap().count(), 0, "no working folder was made for it");
    }

    #[test]
    fn the_file_that_was_checked_is_the_file_that_is_read_even_if_the_path_is_swapped_after() {
        let dir = tempfile::tempdir().unwrap();
        let roots = vec![std::fs::canonicalize(dir.path()).unwrap()];
        let first = write(dir.path(), "shot.png", &png());
        let real = std::fs::canonicalize(&first).unwrap();
        let mut opened = open_checked(&real, &roots).unwrap();
        // Another file is put where the path leads: the open handle still reads the first.
        let other = write(dir.path(), "other.png", b"something else entirely");
        std::fs::rename(&other, &real).unwrap();
        let mut bytes = Vec::new();
        std::io::Read::read_to_end(&mut opened, &mut bytes).unwrap();
        assert_eq!(bytes, png());
    }

    #[test]
    fn a_link_or_a_file_outside_the_folders_is_not_opened() {
        let dir = tempfile::tempdir().unwrap();
        let roots = vec![std::fs::canonicalize(dir.path()).unwrap()];
        let outside = tempfile::tempdir().unwrap();
        let elsewhere = std::fs::canonicalize(write(outside.path(), "a.png", &png())).unwrap();
        assert!(open_checked(&elsewhere, &roots).is_err(), "outside the roots");
        let link = dir.path().join("looks-inside.png");
        std::os::unix::fs::symlink(&elsewhere, &link).unwrap();
        assert!(open_checked(&std::fs::canonicalize(dir.path()).unwrap().join("looks-inside.png"), &roots).is_err(), "a link is not followed");
        let fine = std::fs::canonicalize(write(dir.path(), "fine.png", &png())).unwrap();
        assert!(open_checked(&fine, &roots).is_ok());
        assert!(open_checked(&std::fs::canonicalize(dir.path()).unwrap(), &roots).is_err(), "a folder is not a picture");
    }

    #[test]
    fn a_picture_in_the_chats_folder_is_shrunk_to_a_jpeg_at_most_1568_px_on_its_long_side() {
        let dir = tempfile::tempdir().unwrap();
        let path = sized(dir.path(), "wide.png", 3000, 1500);
        let (shown, pictures) = prepare_all(Some(dir.path()), &json!({"title": "t", "variations": [{"label": "A", "image_path": path, "note": "n"}, {"label": "B", "image_path": path}]})).unwrap();
        assert_eq!(pictures.len(), 2);
        assert_eq!((pictures[0].width, pictures[0].height), (1568, 784));
        assert!(pictures[0].jpeg.starts_with(&[0xFF, 0xD8, 0xFF]));
        // The card is told labels, notes and sizes: never a path.
        assert_eq!(shown, json!({"title": "t", "variations": [{"label": "A", "width": 1568, "height": 784, "note": "n"}, {"label": "B", "width": 1568, "height": 784}]}));
        assert!(!shown.to_string().contains(dir.path().to_str().unwrap()));
    }

    #[test]
    fn a_small_picture_is_not_made_bigger() {
        let dir = tempfile::tempdir().unwrap();
        let path = write(dir.path(), "dot.png", &png());
        let (_, pictures) = prepare_all(Some(dir.path()), &json!({"variations": [{"label": "A", "image_path": path}]})).unwrap();
        assert_eq!((pictures[0].width, pictures[0].height), (1, 1));
    }

    #[test]
    fn a_file_that_is_not_a_picture_is_refused_whatever_its_name_says() {
        let dir = tempfile::tempdir().unwrap();
        let fake = write(dir.path(), "shot.png", b"#!/bin/sh\nrm -rf ~\n");
        let err = prepare_all(Some(dir.path()), &json!({"variations": [{"label": "A", "image_path": fake}]})).unwrap_err();
        assert!(err.contains("isn't a picture"), "{err}");
        // A picture under another name is a picture.
        let plain = write(dir.path(), "shot.txt", &png());
        assert!(prepare_all(Some(dir.path()), &json!({"variations": [{"label": "A", "image_path": plain}]})).is_ok());
        // An SVG is text that can run: not shown.
        let svg = write(dir.path(), "a.svg", b"<svg onload=x></svg>");
        assert!(prepare_all(Some(dir.path()), &json!({"variations": [{"label": "A", "image_path": svg}]})).is_err());
    }

    #[test]
    fn a_missing_empty_or_outside_file_is_refused_with_its_name() {
        let dir = tempfile::tempdir().unwrap();
        let roots = vec![std::fs::canonicalize(dir.path()).unwrap()];
        let missing = dir.path().join("none.png").display().to_string();
        let said = check_path(&missing, &roots).unwrap_err();
        assert!(said.contains("isn't a file Lantern can read"), "{said}");
        let empty = write(dir.path(), "empty.png", b"");
        assert!(check_path(&empty, &roots).unwrap_err().contains("empty"));
        assert!(check_path(&dir.path().display().to_string(), &roots).unwrap_err().contains("isn't a file"));
        let outside = tempfile::tempdir().unwrap();
        let elsewhere = write(outside.path(), "a.png", &png());
        // The temp folders are allowed, so look at the folder rule alone.
        assert!(check_path(&elsewhere, &roots).unwrap_err().contains("inside this chat's folder or in /tmp"));
        assert!(check_path("/etc/hosts", &roots).is_err());
        assert!(check_path("/etc/hosts", &allowed_roots(Some(dir.path()))).is_err());
        // Outside and not there read the same: a path can't be used to ask what exists.
        let there = check_path("/etc/hosts", &roots).unwrap_err().replace("/etc/hosts", "P");
        let gone = check_path("/etc/no-such-file-here", &roots).unwrap_err().replace("/etc/no-such-file-here", "P");
        assert_eq!(there, gone);
        assert!(check_path(&write(dir.path(), "ok.png", &png()), &roots).is_ok());
    }

    #[test]
    fn a_link_that_leads_out_of_the_folder_is_not_followed() {
        let dir = tempfile::tempdir().unwrap();
        let roots = vec![std::fs::canonicalize(dir.path()).unwrap()];
        let outside = tempfile::tempdir().unwrap();
        let target = write(outside.path(), "secret.png", &png());
        let link = dir.path().join("looks-inside.png");
        std::os::unix::fs::symlink(&target, &link).unwrap();
        assert!(check_path(&link.display().to_string(), &roots).unwrap_err().contains("inside this chat's folder or in /tmp"));
        // And a path that climbs out with `..`.
        let climb = format!("{}/../{}/secret.png", dir.path().display(), outside.path().file_name().unwrap().to_string_lossy());
        assert!(check_path(&climb, &roots).is_err());
    }

    #[test]
    fn a_jpegs_size_is_read_from_its_frame_header_and_nothing_else_is_taken_for_one() {
        let dir = tempfile::tempdir().unwrap();
        let path = sized(dir.path(), "big.png", 400, 300);
        let (_, pictures) = prepare_all(Some(dir.path()), &json!({"variations": [{"label": "A", "image_path": path}]})).unwrap();
        assert_eq!(jpeg_size(&pictures[0].jpeg), Some((400, 300)));
        assert_eq!(jpeg_size(&png()), None);
        assert_eq!(jpeg_size(&[0xFF, 0xD8, 0xFF, 0xE0, 0x00]), None);
        assert_eq!(jpeg_size(&[]), None);
    }

    #[test]
    fn a_tool_that_takes_too_long_is_stopped() {
        let mut slow = Command::new("/bin/sleep");
        slow.arg("30");
        let started = std::time::Instant::now();
        assert!(run_for(slow, 1).unwrap_err().contains("too long"));
        assert!(started.elapsed().as_secs() < 10);
    }

    #[test]
    fn nothing_is_left_in_the_temp_folder_after_a_picture_is_prepared() {
        let dir = tempfile::tempdir().unwrap();
        let path = write(dir.path(), "dot.png", &png());
        // Other tests prepare pictures at the same time, so this thread makes its copies in a folder of its own.
        let scratch = tempfile::tempdir().unwrap();
        TEST_ROOT.with(|r| *r.borrow_mut() = Some(scratch.path().to_path_buf()));
        let done = prepare_all(Some(dir.path()), &json!({"variations": [{"label": "A", "image_path": path}]}));
        TEST_ROOT.with(|r| *r.borrow_mut() = None);
        done.unwrap();
        assert_eq!(std::fs::read_dir(scratch.path()).unwrap().count(), 0);
        // The private folder really is the one used: with none there, the picture can't be prepared.
        TEST_ROOT.with(|r| *r.borrow_mut() = Some(scratch.path().join("missing")));
        let path = write(dir.path(), "dot2.png", &png());
        let refused = prepare_all(Some(dir.path()), &json!({"variations": [{"label": "A", "image_path": path}]}));
        TEST_ROOT.with(|r| *r.borrow_mut() = None);
        assert!(refused.unwrap_err().contains("couldn't make room"));
    }
}
