//! The simulator commands a coordinator may allow: looking, booting one, installing the thread's own build, running it and
//! photographing the screen. Nothing creates, clones, erases or deletes a simulator, or writes outside the thread's folder.

use super::commands::At;
use super::{builds, tree_ok};
use crate::permission::rules;
use std::path::{Component, Path, PathBuf};

const ONLY: &str = "only `xcrun simctl` list, boot, install (an app built in the thread's folder), launch, terminate and `io <device> screenshot <a .png or .jpg in the thread's folder>`";

/// `booted`, a UDID or a device's name.
fn device(name: &str) -> bool {
    !name.is_empty() && !name.starts_with('-') && name.chars().all(|c| c.is_ascii_alphanumeric() || " -_().".contains(c))
}

/// An app's identifier, never one of Apple's own (which open pages and reach the network).
fn bundle(id: &str) -> bool {
    !id.starts_with(['-', '.']) && !id.to_ascii_lowercase().starts_with("com.apple.") && id.contains('.') && id.chars().all(|c| c.is_ascii_alphanumeric() || ".-_".contains(c))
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
    let Some(home) = std::env::var_os("HOME") else { return false };
    let shared = Path::new(&home).join("Library/Developer/Xcode/DerivedData");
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
    let fine = match args {
        ["simctl", "list", rest @ ..] => rest.iter().all(|a| ["devices", "devicetypes", "runtimes", "pairs", "available", "booted", "--json", "-j"].contains(a)),
        ["simctl", "boot", dev] => device(dev),
        ["simctl", "install", dev, app] => device(dev) && built_app(at, app),
        // What follows the identifier is the app's own.
        ["simctl", "launch", "--terminate-running-process", dev, id, ..] | ["simctl", "launch", dev, id, ..] => device(dev) && bundle(id),
        ["simctl", "terminate", dev, id] => device(dev) && bundle(id),
        ["simctl", "io", dev, "screenshot", name] | ["simctl", "io", dev, "screenshot", "--type=png" | "--type=jpeg", name] => device(dev) && picture(at, name),
        _ => false,
    };
    if fine { Ok(()) } else { Err(ONLY) }
}
