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

/// Reads one picture and shrinks it (macOS's own `sips`, so there's no image library to ship): a JPEG at most LONG_SIDE_MAX px.
pub fn prepare(real: &Path) -> Result<Prepared, String> {
    use std::io::Read;
    let name = real.display();
    let mut head = [0u8; 16];
    let n = std::fs::File::open(real).and_then(|mut f| f.read(&mut head)).map_err(|_| format!("{name} isn't a file Lantern can read."))?;
    if crate::remote::protocol::kind_of(&head[..n]).is_none() {
        return Err(format!("{name} isn't a picture: only PNG, JPEG, GIF and WebP files are shown."));
    }
    // sips writes into a folder only this process can open, and the folder goes on every way out.
    let dir = temp_root().join(format!("lantern-shape-{}-{}", std::process::id(), unique()));
    {
        use std::os::unix::fs::DirBuilderExt;
        std::fs::DirBuilder::new().mode(0o700).create(&dir).map_err(|_| "Lantern couldn't make room to shrink the picture.".to_string())?;
    }
    let out = dir.join("shrunk.jpg");
    let result = (|| {
        // `sips -Z` enlarges a small picture too, so it is only asked to shrink one that is too long.
        let shrink = source_long_side(real).is_none_or(|side| side > LONG_SIDE_MAX);
        for quality in ["80", "55"] {
            let mut cmd = Command::new("/usr/bin/sips");
            if shrink {
                cmd.args(["-Z", &LONG_SIDE_MAX.to_string()]);
            }
            cmd.args(["-s", "format", "jpeg", "-s", "formatOptions", quality]).arg(real).arg("--out").arg(&out);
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

/// The longer side of a picture in pixels, as `sips` reads it (None when it can't say).
fn source_long_side(real: &Path) -> Option<u32> {
    let mut cmd = Command::new("/usr/bin/sips");
    cmd.args(["-g", "pixelWidth", "-g", "pixelHeight"]).arg(real);
    let run = run_sips(cmd).ok()?;
    let text = String::from_utf8_lossy(&run.stdout);
    let side = |key: &str| text.lines().find_map(|l| l.trim().strip_prefix(key)?.trim_start_matches(':').trim().parse::<u32>().ok());
    Some(side("pixelWidth")?.max(side("pixelHeight")?))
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
        let picture = prepare(&real)?;
        let mut one = json!({"label": v["label"], "width": picture.width, "height": picture.height});
        if let Some(note) = v.get("note").filter(|n| n.is_string()) {
            one["note"] = note.clone();
        }
        shown.push(one);
        pictures.push(picture);
    }
    Ok((json!({"title": input["title"], "variations": shown}), pictures))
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
