//! The simulator commands a coordinator may allow: looking, booting one, installing the thread's own build, running it and
//! photographing the screen. Nothing creates, clones, erases or deletes a simulator, or writes outside the thread's folder.
//! Only an app built from that folder is installed, launched or stopped.

use super::commands::At;
use super::{builds, tree_ok};
use crate::permission::rules;
use std::io::Read as _;
use std::path::{Component, Path, PathBuf};

const ONLY: &str = "only `xcrun simctl` list, boot, install, launch and terminate (only an app built from the thread's folder) and `io <device> screenshot <a .png or .jpg in the thread's folder>`";

/// `booted`, a UDID or a device's name.
fn device(name: &str) -> bool {
    !name.is_empty() && !name.starts_with('-') && name.chars().all(|c| c.is_ascii_alphanumeric() || " -_().".contains(c))
}

/// An app's identifier, never one of Apple's own (which open pages and reach the network).
fn bundle(id: &str) -> bool {
    !id.starts_with(['-', '.']) && !id.to_ascii_lowercase().starts_with("com.apple.") && id.contains('.') && id.chars().all(|c| c.is_ascii_alphanumeric() || ".-_".contains(c))
}

/// How many of the folder's entries are looked through for the app it built.
const APP_WALK: usize = 200_000;
/// A built app's Info.plist is a few kilobytes: a much larger one is not read, as the thread can write it.
const PLIST_LIMIT: u64 = 64 * 1024;

/// Where Xcode keeps each project's build output unless told otherwise.
fn derived_data() -> Option<PathBuf> {
    Some(Path::new(&std::env::var_os("HOME")?).join("Library/Developer/Xcode/DerivedData"))
}

/// The directories directly in `dir`, leaving out links to directories.
fn dirs_in(dir: &Path) -> impl Iterator<Item = PathBuf> {
    std::fs::read_dir(dir).into_iter().flatten().flatten().filter(|e| e.file_type().is_ok_and(|t| t.is_dir())).map(|e| e.path())
}

/// The text of `key` in a property list, text or binary, as macOS's own `plutil` reads it.
fn said(info: &Path, key: &str) -> Option<String> {
    let out = std::process::Command::new("/usr/bin/plutil").args(["-extract", key, "raw", "-o", "-", "--"]).arg(info).output().ok()?;
    out.status.success().then(|| String::from_utf8(out.stdout).ok()).flatten().map(|s| s.trim_end_matches('\n').to_owned())
}

/// Whether `app` is a built app called `id`: its Info.plist says so and names a program beside it that is compiled code. A
/// thread's edits write text and none of these first bytes is text, so writing a name down does not make an app of it.
fn is_app(app: &Path, id: &str) -> bool {
    let plain = |p: &Path| std::fs::symlink_metadata(p).ok().filter(std::fs::Metadata::is_file);
    let info = app.join("Info.plist");
    if !plain(&info).is_some_and(|m| m.len() <= PLIST_LIMIT) {
        return false;
    }
    if said(&info, "CFBundleIdentifier").as_deref() != Some(id) {
        return false;
    }
    let Some(name) = said(&info, "CFBundleExecutable").filter(|n| !n.contains('/') && !n.starts_with('.')) else { return false };
    let program = app.join(name);
    let mut magic = [0u8; 4];
    plain(&program).is_some()
        && std::fs::File::open(&program).and_then(|mut f| f.read_exact(&mut magic)).is_ok()
        // Mach-O, either byte order, one architecture or several.
        && matches!(u32::from_be_bytes(magic), 0xfeed_face | 0xfeed_facf | 0xcefa_edfe | 0xcffa_edfe | 0xcafe_babe | 0xcafe_babf)
}

/// Whether `id` is the identifier of an app built from `folder`: among the products of a DerivedData folder (under `shared`)
/// that was built from it, or inside the folder itself.
fn built_here(folder: &Path, shared: Option<&Path>, id: &str) -> bool {
    let products = shared.into_iter().flat_map(dirs_in).filter(|own| builds::own_derived_data(folder, own));
    if products.flat_map(|own| dirs_in(&own.join("Build/Products"))).flat_map(|kind| dirs_in(&kind)).any(|app| app.extension().is_some_and(|e| e == "app") && is_app(&app, id)) {
        return true;
    }
    let mut pending = vec![folder.to_path_buf()];
    let mut seen = 0usize;
    while let Some(dir) = pending.pop() {
        for at in dirs_in(&dir) {
            seen += 1;
            if seen > APP_WALK {
                return false;
            }
            if at.extension().is_some_and(|e| e == "app") {
                if is_app(&at, id) {
                    return true;
                }
            } else if !at.file_name().is_some_and(|n| n == ".git" || n == "node_modules" || n == "target") {
                pending.push(at);
            }
        }
    }
    false
}

/// An app bundle the thread built: inside its folder, or among the products of an Xcode DerivedData folder that was built from it.
fn built_app(at: &At, name: &str) -> bool {
    let name = name.trim_end_matches('/');
    if !name.ends_with(".app") {
        return false;
    }
    if let Ok(path) = at.path(name) {
        return Path::new(&path).is_dir() && at.contents(name).is_ok();
    }
    let Some(shared) = derived_data() else { return false };
    let app = Path::new(name);
    let Ok(below) = app.strip_prefix(&shared) else { return false };
    let parts: Vec<Component> = below.components().collect();
    let [Component::Normal(own), Component::Normal(build), Component::Normal(products), ..] = parts.as_slice() else { return false };
    let derived: PathBuf = shared.join(own);
    *build == "Build" && *products == "Products" && parts.iter().all(|p| matches!(p, Component::Normal(_))) && app.is_dir() && builds::own_derived_data(at.folder, &derived) && std::fs::canonicalize(app).is_ok_and(|real| std::fs::canonicalize(&derived).is_ok_and(|d| real.starts_with(d))) && tree_ok(&derived, name, true)
}

/// Where a picture may be written: a new or plain .png or .jpg inside the folder, not in a place that matters.
fn picture(at: &At, name: &str) -> bool {
    at.path(name).is_ok_and(|p| {
        let path = Path::new(&p);
        let kind = path.extension().and_then(|e| e.to_str()).map(str::to_ascii_lowercase);
        matches!(kind.as_deref(), Some("png" | "jpg" | "jpeg")) && !rules::sensitive_file(path)
    })
}

pub(super) fn ok(args: &[&str], at: &At) -> Result<(), &'static str> {
    let own = |id: &str| bundle(id) && built_here(at.folder, derived_data().as_deref(), id);
    let fine = match args {
        ["simctl", "list", rest @ ..] => rest.iter().all(|a| ["devices", "devicetypes", "runtimes", "pairs", "available", "booted", "--json", "-j"].contains(a)),
        ["simctl", "boot", dev] => device(dev),
        ["simctl", "install", dev, app] => device(dev) && built_app(at, app),
        // What follows the identifier is the app's own.
        ["simctl", "launch", "--terminate-running-process", dev, id, ..] | ["simctl", "launch", dev, id, ..] => device(dev) && own(id),
        ["simctl", "terminate", dev, id] => device(dev) && own(id),
        ["simctl", "io", dev, "screenshot", name] | ["simctl", "io", dev, "screenshot", "--type=png" | "--type=jpeg", name] => device(dev) && picture(at, name),
        _ => false,
    };
    if fine { Ok(()) } else { Err(ONLY) }
}

#[cfg(test)]
mod tests {
    use super::built_here;

    #[test]
    fn an_app_in_the_derived_data_built_from_the_folder_is_its_own() {
        let t = tempfile::tempdir().unwrap();
        let (folder, shared) = (t.path().join("wt"), t.path().join("DerivedData"));
        std::fs::create_dir_all(&folder).unwrap();
        for (own, from, id) in [("App-a", folder.clone(), "com.example.mine"), ("App-b", t.path().join("elsewhere"), "com.example.theirs")] {
            let app = shared.join(own).join("Build/Products/Debug-iphonesimulator/App.app");
            std::fs::create_dir_all(&app).unwrap();
            std::fs::write(shared.join(own).join("info.plist"), format!("<string>{}/App.xcodeproj</string>", from.display())).unwrap();
            std::fs::write(app.join("Info.plist"), format!("<plist version=\"1.0\"><dict><key>CFBundleIdentifier</key><string>{id}</string><key>CFBundleExecutable</key><string>App</string></dict></plist>")).unwrap();
            std::fs::write(app.join("App"), [0xcf, 0xfa, 0xed, 0xfe]).unwrap();
        }
        assert!(built_here(&folder, Some(&shared), "com.example.mine"));
        assert!(!built_here(&folder, Some(&shared), "com.example.theirs"));
        assert!(!built_here(&folder, None, "com.example.mine"));
    }
}
