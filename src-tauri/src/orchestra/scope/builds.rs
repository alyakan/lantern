//! The builds and checks a coordinator may allow, pinned to the thread's folder, in the form that fetches nothing where the tool
//! has one. They run the thread's own code (a build script, a test, a config file), with whatever network the thread's shell has:
//! what is checked here is what the command line itself reaches.

use super::commands::At;
use super::{digits, filter_word, within};
use serde_json::Value;
use std::path::{Component, Path, PathBuf};

fn name_ok(name: &str) -> bool {
    !name.is_empty() && !name.starts_with('-') && name.chars().all(|c| c.is_ascii_alphanumeric() || "_-".contains(c))
}

/// A file of the folder, by the name the command line gives it.
fn file(at: &At, name: &str) -> Option<String> {
    at.path(name).ok().filter(|p| Path::new(p).is_file())
}

/// `cargo test|clippy` as before, `cargo build|check` only offline, and `cargo fmt --check`, on a manifest inside the folder.
pub(super) fn cargo(args: &[&str], at: &At) -> Result<(), &'static str> {
    const ONLY: &str = "only `cargo test`, `clippy`, `build --offline`, `check --offline` or `fmt --check`, on a Cargo.toml inside the thread's folder (`--manifest-path`, or after a `cd` to it), with no other options";
    let (sub, rest) = args.split_first().ok_or(ONLY)?;
    let (test, clippy, build, fmt) = (*sub == "test", *sub == "clippy", matches!(*sub, "build" | "check"), *sub == "fmt");
    if !(test || clippy || build || fmt) {
        return Err(ONLY);
    }
    let (mut manifest, mut offline, mut check, mut after, mut i) = (false, false, false, false, 0);
    while i < rest.len() {
        let arg = rest[i];
        i += 1;
        if after {
            let fine = if test {
                ["--nocapture", "--exact", "--ignored", "--show-output"].contains(&arg) || arg.strip_prefix("--test-threads=").is_some_and(digits) || filter_word(arg)
            } else {
                matches!(arg, "-D" | "warnings")
            };
            if !fine {
                return Err(ONLY);
            }
            continue;
        }
        match arg {
            "--" if test || clippy => after = true,
            "--manifest-path" => {
                let path = rest.get(i).ok_or(ONLY)?;
                i += 1;
                if manifest || Path::new(path).file_name().is_none_or(|n| n != "Cargo.toml") || at.path(path).is_err() {
                    return Err(ONLY);
                }
                manifest = true;
            }
            "--offline" | "--frozen" if !fmt => offline = true,
            "--locked" | "--lib" | "--bins" | "--all-targets" if !fmt => {}
            "--no-fail-fast" if test => {}
            "--check" if fmt => check = true,
            "--tests" | "--release" | "--workspace" | "-q" | "--quiet" if build => {}
            "-p" | "--package" | "--features" | "-j" if build => {
                let value = rest.get(i).ok_or(ONLY)?;
                i += 1;
                let fine = match arg {
                    "-j" => digits(value),
                    "--features" => value.split([',', '/']).all(name_ok),
                    _ => name_ok(value),
                };
                if !fine {
                    return Err(ONLY);
                }
            }
            word if test && filter_word(word) => {}
            _ => return Err(ONLY),
        }
    }
    // With no manifest named, the one in the directory: cargo would otherwise search upwards, out of the folder.
    if !manifest && file(at, "Cargo.toml").is_none() {
        return Err(ONLY);
    }
    if build && !offline {
        return Err("a build may download crates: add `--offline`");
    }
    if fmt && !check {
        return Err("only `cargo fmt --check`: formatting can rewrite files outside the folder");
    }
    // rustup downloads the toolchain such a file names before cargo sees `--offline`, and reads it from wherever the shell is.
    if (build || fmt) && !none_of(at.folder, |name, _| matches!(name, "rust-toolchain" | "rust-toolchain.toml")) {
        return Err("the folder pins a Rust toolchain, which building may download: the user's to allow");
    }
    Ok(())
}

/// Folders whose manifests are not the project's own.
const BUILT: [&str; 5] = [".git", "node_modules", "target", ".build", "DerivedData"];

/// A Swift manifest without its comments, so one written between the parts of a name doesn't hide it. None when it holds
/// something this doesn't read, which could make what follows look like a comment or a string that it isn't: a string inside a
/// string (interpolation), a multi-line or raw string, or a `/` in the code (a regular expression).
fn code(text: &str) -> Option<String> {
    if ["\"\"\"", "#\"", "#/", "\\("].iter().any(|kind| text.contains(kind)) {
        return None;
    }
    let mut out = String::new();
    let mut chars = text.chars().peekable();
    let (mut string, mut line, mut block) = (false, false, 0usize);
    while let Some(c) = chars.next() {
        let next = chars.peek().copied();
        if line {
            line = !matches!(c, '\n' | '\r');
        } else if block > 0 {
            // Swift's block comments nest.
            if c == '*' && next == Some('/') {
                chars.next();
                block -= 1;
            } else if c == '/' && next == Some('*') {
                chars.next();
                block += 1;
            }
        } else if string {
            out.push(c);
            if c == '\\' {
                out.extend(chars.next());
            } else {
                string = c != '"';
            }
        } else if c == '/' && next == Some('/') {
            line = true;
        } else if c == '/' && next == Some('*') {
            chars.next();
            block = 1;
        } else if c == '/' {
            return None;
        } else {
            string = c == '"';
            out.push(c);
        }
    }
    Some(out)
}

/// Whether a Swift manifest names anything that comes from somewhere else.
fn fetches(manifest: &Path) -> bool {
    let Some(text) = std::fs::read_to_string(manifest).ok().and_then(|t| code(&t)) else { return true };
    let text: String = text.chars().filter(|c| !c.is_whitespace() && *c != '`').collect();
    [".package", "Package.Dependency", "binaryTarget", "url:"].iter().any(|sign| text.contains(sign))
}

fn is_manifest(name: &str) -> bool {
    name == "Package.swift" || (name.starts_with("Package@swift") && name.ends_with(".swift"))
}

/// Whether the package in `dir` has a manifest and needs nothing from elsewhere (`swift build` has no offline switch).
fn package_fetches_nothing(dir: &str) -> bool {
    let dir = Path::new(dir);
    let Ok(entries) = std::fs::read_dir(dir) else { return false };
    dir.join("Package.swift").is_file()
        && entries.flatten().all(|e| {
            let name = e.file_name().to_string_lossy().into_owned();
            name != "Package.resolved" && (!is_manifest(&name) || !fetches(&e.path()))
        })
}

/// Whether no file of the folder (what is built aside) is one `found` says, and the folder is small enough to tell.
fn none_of(folder: &Path, found: impl Fn(&str, &Path) -> bool) -> bool {
    let mut pending = vec![folder.to_path_buf()];
    let mut seen = 0usize;
    while let Some(dir) = pending.pop() {
        let Ok(entries) = std::fs::read_dir(&dir) else { return false };
        for entry in entries {
            seen += 1;
            let (Ok(entry), true) = (entry, seen <= super::WALK_LIMIT) else { return false };
            let name = entry.file_name().to_string_lossy().into_owned();
            let Ok(kind) = entry.file_type() else { return false };
            if kind.is_dir() {
                if !BUILT.contains(&name.as_str()) {
                    pending.push(entry.path());
                }
            } else if found(&name, &entry.path()) {
                return false;
            }
        }
    }
    true
}

/// Whether no Swift package anywhere in the folder needs anything from elsewhere.
fn packages_fetch_nothing(folder: &Path) -> bool {
    none_of(folder, |name, path| is_manifest(name) && fetches(path))
}

/// `swift test` as before, and `swift build` of a package that needs nothing from elsewhere.
pub(super) fn swift(args: &[&str], at: &At) -> Result<(), &'static str> {
    const ONLY: &str = "only `swift test` or `swift build --disable-automatic-resolution` on a package inside the thread's folder (`--package-path`, or after a `cd` to it), with --filter, --build-tests, -c, --product or --target";
    let (sub, rest) = args.split_first().ok_or(ONLY)?;
    let test = *sub == "test";
    if !test && *sub != "build" {
        return Err(ONLY);
    }
    let (mut dir, mut pinned, mut i) = (None, false, 0);
    while i < rest.len() {
        let arg = rest[i];
        i += 1;
        let mut value = || {
            i += 1;
            rest.get(i - 1).copied().ok_or(ONLY)
        };
        let fine = match arg {
            "--package-path" => {
                let path = at.path(value()?).map_err(|_| ONLY)?;
                dir.replace(path).is_none()
            }
            "--disable-automatic-resolution" => {
                pinned = true;
                true
            }
            "--filter" if test => {
                let name = value()?;
                !name.is_empty() && name.chars().all(|c| c.is_ascii_alphanumeric() || "_:./".contains(c)) && !name.contains("..")
            }
            "--build-tests" | "--quiet" if !test => true,
            "-c" | "--configuration" if !test => matches!(value()?, "debug" | "release"),
            "--product" | "--target" if !test => name_ok(value()?),
            _ => false,
        };
        if !fine {
            return Err(ONLY);
        }
    }
    let dir = match dir {
        Some(dir) => dir,
        None => file(at, "Package.swift").and(at.dir().ok()).ok_or(ONLY)?,
    };
    if test {
        return Ok(());
    }
    if !pinned {
        return Err("a build may download packages: add `--disable-automatic-resolution`");
    }
    if package_fetches_nothing(&dir) { Ok(()) } else { Err("the package needs something from elsewhere, which a build may download: the user's to allow") }
}

/// The first part of a script's name (`build:web` is a build) under which a coordinator may allow it.
const SCRIPTS: [&str; 9] = ["test", "build", "lint", "check", "typecheck", "type-check", "format", "fmt", "compile"];

const NPM: &str = "only `npm test` or `npm run <a test, build, lint, check, typecheck, format or compile script of the folder's package.json>`, after `cd` into the folder or with `--prefix <folder>`, and nothing after the name";

fn script(dir: &str, name: &str) -> Result<(), &'static str> {
    let listed = std::fs::read_to_string(Path::new(dir).join("package.json")).ok().and_then(|t| serde_json::from_str::<Value>(&t).ok());
    let kind = name.split(':').next().unwrap_or_default();
    if SCRIPTS.contains(&kind) && listed.is_some_and(|p| p["scripts"][name].is_string()) { Ok(()) } else { Err(NPM) }
}

pub(super) fn npm(args: &[&str], at: &At) -> Result<(), &'static str> {
    let folder = |dir: &str| at.path(dir).map_err(|_| NPM);
    match args {
        ["--prefix", dir, "test"] | ["--prefix", dir, "run", "test"] => folder(dir).map(drop),
        ["--prefix", dir, "run", name] => script(&folder(dir)?, name),
        ["test"] | ["run", "test"] => at.dir().map_err(|_| NPM).and_then(|dir| script(&dir, "test")),
        ["run", name] => script(&at.dir().map_err(|_| NPM)?, name),
        _ => Err(NPM),
    }
}

/// The nearest `node_modules/.bin/<tool>` from `dir` up to the thread's folder: what npx runs without fetching anything.
fn installed(folder: &Path, dir: &str, tool: &str) -> bool {
    Path::new(dir)
        .ancestors()
        .take_while(|up| within(folder, &up.to_string_lossy()))
        .map(|up| up.join("node_modules/.bin").join(tool))
        .find(|bin| std::fs::symlink_metadata(bin).is_ok())
        .is_some_and(|bin| within(folder, &bin.to_string_lossy()))
}

/// Whether nothing a linter or formatter would walk under `dir` leads out of the folder (it may rewrite what it finds).
fn sources_stay_inside(folder: &Path, dir: &str) -> bool {
    let mut pending = vec![PathBuf::from(dir)];
    let mut seen = 0usize;
    while let Some(here) = pending.pop() {
        let Ok(entries) = std::fs::read_dir(&here) else { continue };
        for entry in entries {
            seen += 1;
            let (Ok(entry), true) = (entry, seen <= super::WALK_LIMIT) else { return false };
            let Ok(kind) = entry.file_type() else { return false };
            if kind.is_dir() {
                if !BUILT.contains(&entry.file_name().to_string_lossy().as_ref()) {
                    pending.push(entry.path());
                }
            } else if !within(folder, &entry.path().to_string_lossy()) {
                return false;
            }
        }
    }
    true
}

/// A file or folder a linter or formatter is given, there under that very name: they expand any other themselves.
fn source(at: &At, name: &str) -> bool {
    !name.contains(['{', '}', '(', ')', '|']) && !name.starts_with('!') && at.path(name).is_ok_and(|p| Path::new(&p).exists() && (!Path::new(&p).is_dir() || sources_stay_inside(at.folder, &p)))
}

/// A pattern of names and `*` alone, from the directory the line went to and never up or out of it.
fn pattern(at: &At, name: &str) -> bool {
    name.contains('*') && !name.starts_with('-') && name.chars().all(|c| c.is_ascii_alphanumeric() || "._-/*".contains(c)) && at.dir().is_ok_and(|dir| super::glob_ok(at.folder, &dir, name) && sources_stay_inside(at.folder, &dir))
}

/// `npx --no-install <tsc|vitest|eslint|prettier>` where the tool is installed in the folder. Only `--no-install`: npx reads
/// the word after `--no` as that option's value, and then takes the tool's own options for itself (`tsc` would write files).
pub(super) fn npx(args: &[&str], at: &At) -> Result<(), &'static str> {
    const ONLY: &str = "only `npx --no-install` with tsc --noEmit (and the settings that stop it writing), vitest run, eslint or prettier, after a `cd` into the folder that has them in node_modules";
    let ["--no-install", tool, rest @ ..] = args else { return Err(ONLY) };
    let dir = at.dir().map_err(|_| ONLY)?;
    if !["tsc", "vitest", "eslint", "prettier"].contains(tool) {
        return Err(ONLY);
    }
    if !installed(at.folder, &dir, tool) {
        return Err("the tool isn't installed in the thread's folder, so npx would have to download it");
    }
    match *tool {
        "tsc" => tsc(rest, at),
        "vitest" => vitest(rest, at),
        "eslint" => eslint(rest, at),
        _ => prettier(rest, at),
    }
}

/// `--noEmit` alone still writes what a tsconfig asks for: an incremental or composite check writes the file `tsBuildInfoFile`
/// names (`--incremental false` doesn't stop a composite one, which writes it and then fails), and `generateTrace` writes
/// trace files, wherever they say. So all three are turned off by name.
fn tsc(args: &[&str], at: &At) -> Result<(), &'static str> {
    const ONLY: &str = "only `tsc --noEmit --incremental false --composite false --generateTrace null`, with -p, --pretty, --skipLibCheck or --strict";
    const OFF: [(&str, &str); 3] = [("--incremental", "false"), ("--composite", "false"), ("--generateTrace", "null")];
    let (mut quiet, mut off, mut i) = (false, [false; 3], 0);
    while i < args.len() {
        i += 1;
        if let Some(n) = OFF.iter().position(|(flag, _)| *flag == args[i - 1]) {
            if args.get(i) != Some(&OFF[n].1) {
                return Err(ONLY);
            }
            off[n] = true;
            i += 1;
            continue;
        }
        match args[i - 1] {
            "--noEmit" => quiet = true,
            "--pretty" | "--skipLibCheck" | "--strict" => {}
            "-p" | "--project" => {
                at.path(args.get(i).ok_or(ONLY)?)?;
                i += 1;
            }
            _ => return Err(ONLY),
        }
    }
    if quiet && off == [true; 3] { Ok(()) } else { Err(ONLY) }
}

fn vitest(args: &[&str], at: &At) -> Result<(), &'static str> {
    const ONLY: &str = "only `vitest run`, with test name filters, -t, --silent or a built-in --reporter";
    let ["run", rest @ ..] = args else { return Err(ONLY) };
    let mut i = 0;
    while i < rest.len() {
        let arg = rest[i];
        i += 1;
        let fine = match arg {
            "--silent" => true,
            "-t" => {
                i += 1;
                rest.get(i - 1).is_some_and(|v| !v.starts_with('-'))
            }
            // Only a reporter's plain name: a path would be a module to load.
            _ if arg.starts_with("--reporter=") => arg["--reporter=".len()..].chars().all(|c| c.is_ascii_lowercase() || c == '-'),
            _ => !arg.starts_with('-') && !arg.contains("..") && (!arg.starts_with('/') || at.path(arg).is_ok()),
        };
        if !fine {
            return Err(ONLY);
        }
    }
    Ok(())
}

fn eslint(args: &[&str], at: &At) -> Result<(), &'static str> {
    const ONLY: &str = "only `eslint` on files and folders inside the thread's folder, with --fix, --quiet, --no-warn-ignored or --max-warnings";
    let (mut named, mut i) = (false, 0);
    while i < args.len() {
        let arg = args[i];
        i += 1;
        match arg {
            "--fix" | "--quiet" | "--no-warn-ignored" => {}
            "--max-warnings" if args.get(i).is_some_and(|v| digits(v)) => i += 1,
            _ if !arg.starts_with('-') && source(at, arg) => named = true,
            _ => return Err(ONLY),
        }
    }
    // With none named it lints the directory it is in.
    if named || source(at, ".") { Ok(()) } else { Err(ONLY) }
}

fn prettier(args: &[&str], at: &At) -> Result<(), &'static str> {
    const ONLY: &str = "only `prettier --check`, `--list-different` or `--write` on files and folders inside the thread's folder";
    let mut names = 0;
    for arg in args {
        if ["--check", "-c", "--write", "-w", "--list-different", "-l"].contains(arg) {
            continue;
        }
        if !(!arg.starts_with('-') && source(at, arg)) && !pattern(at, arg) {
            return Err(ONLY);
        }
        names += 1;
    }
    if names > 0 { Ok(()) } else { Err(ONLY) }
}

/// `xcodegen generate` of a spec inside the folder, writing inside it.
pub(super) fn xcodegen(args: &[&str], at: &At) -> Result<(), &'static str> {
    const ONLY: &str = "only `xcodegen generate` with --spec (a project.yml) and --project inside the thread's folder, or after a `cd` to the folder of its project.yml";
    let ["generate", rest @ ..] = args else { return Err(ONLY) };
    let (mut spec, mut i) = (false, 0);
    while i < rest.len() {
        let arg = rest[i];
        i += 1;
        match arg {
            "--quiet" | "-q" => {}
            "--spec" | "-s" => {
                // By the names whose edits are the user's (see `edits`): a spec says what is run before and after it is read.
                let path = file(at, rest.get(i).ok_or(ONLY)?).ok_or(ONLY)?;
                if !Path::new(&path).file_name().is_some_and(|n| n == "project.yml" || n == "project.yaml") {
                    return Err(ONLY);
                }
                i += 1;
                spec = true;
            }
            "--project" | "-p" => {
                at.path(rest.get(i).ok_or(ONLY)?).map_err(|_| ONLY)?;
                i += 1;
            }
            _ => return Err(ONLY),
        }
    }
    if spec || file(at, "project.yml").is_some() { Ok(()) } else { Err(ONLY) }
}

/// A simulator, or this Mac with signing off: never a device, and never a build that signs.
fn destination(spec: &str, unsigned: bool) -> bool {
    let generic = spec.strip_prefix("generic/");
    let mut platform = None;
    for part in generic.unwrap_or(spec).split(',') {
        let Some((key, value)) = part.split_once('=') else { return false };
        match key {
            "platform" if platform.is_none() => platform = Some(value),
            "name" | "id" | "OS" | "arch" => {}
            _ => return false,
        }
    }
    platform.is_some_and(|p| p.ends_with(" Simulator") || (p == "macOS" && unsigned))
}

/// Whether the project at `project` (and every Swift package in the folder) takes nothing from elsewhere: `xcodebuild` has no
/// offline switch, so a package that isn't already there is downloaded.
fn project_fetches_nothing(folder: &Path, project: &str) -> bool {
    let project = Path::new(project);
    let Ok(text) = std::fs::read_to_string(project.join("project.pbxproj")) else { return false };
    // `\U0053` spells a letter of a name this looks for; a record of resolved packages says there are some.
    if ["XCRemoteSwiftPackageReference", "projectReferences", "repositoryURL", "\\U", "\\u"].iter().any(|sign| text.contains(sign)) || project.join("project.xcworkspace/xcshareddata/swiftpm/Package.resolved").exists() {
        return false;
    }
    // A local package is a folder beside the project: it has to be one of the folder's own, which are all looked at.
    let beside = project.parent().unwrap_or(folder);
    let local = text.split("relativePath").skip(1).all(|after| {
        let Some(path) = after.trim_start().strip_prefix('=').and_then(|v| v.split(';').next()) else { return false };
        let path = Path::new(path.trim().trim_matches('"'));
        !path.components().any(|c| matches!(c, Component::Normal(n) if BUILT.iter().any(|b| n == *b))) && within(folder, &beside.join(path).to_string_lossy())
    });
    local && packages_fetch_nothing(folder)
}

/// Where a build's output may go: inside the folder, or a folder of Xcode's DerivedData that is new or this folder's own.
fn derived_data(at: &At, path: &str) -> bool {
    if at.path(path).is_ok() {
        return true;
    }
    let Some(home) = std::env::var_os("HOME") else { return false };
    let shared = Path::new(&home).join("Library/Developer/Xcode/DerivedData");
    let path = Path::new(path);
    let one_below = path.parent() == Some(shared.as_path()) && path.file_name().is_some() && !path.components().any(|c| matches!(c, Component::ParentDir));
    one_below
        && match std::fs::symlink_metadata(path) {
            Err(e) => e.kind() == std::io::ErrorKind::NotFound,
            Ok(meta) => meta.is_dir() && own_derived_data(at.folder, path),
        }
}

/// Whether Xcode's record in a DerivedData folder says it was built from a project inside `folder`.
pub(super) fn own_derived_data(folder: &Path, derived: &Path) -> bool {
    let Ok(info) = std::fs::read(derived.join("info.plist")) else { return false };
    let inside = format!("{}/", folder.display());
    info.windows(inside.len()).any(|w| w == inside.as_bytes())
}

/// `xcodebuild build|build-for-testing|test-without-building` of a project inside the folder, for a simulator (or this Mac,
/// unsigned), with package resolution off and nothing to resolve.
pub(super) fn xcodebuild(args: &[&str], at: &At) -> Result<(), &'static str> {
    const ONLY: &str = "only `xcodebuild build`, `build-for-testing` or `test-without-building` with -project (inside the thread's folder), -scheme, a simulator -destination and -disableAutomaticPackageResolution; no other actions, settings or signing";
    let (action, rest) = args.split_first().ok_or(ONLY)?;
    if !["build", "build-for-testing", "test-without-building"].contains(action) {
        return Err(ONLY);
    }
    let unsigned = rest.contains(&"CODE_SIGNING_ALLOWED=NO");
    let (mut project, mut destinations, mut pinned, mut i) = (None, 0, false, 0);
    while i < rest.len() {
        let arg = rest[i];
        i += 1;
        let mut value = || {
            i += 1;
            rest.get(i - 1).copied().filter(|v| !v.starts_with('-')).ok_or(ONLY)
        };
        let fine = match arg {
            "-project" => {
                let name = value()?;
                let path = at.straight(name).map_err(|_| "name the project by a path inside the thread's folder with no link on the way")?;
                name.trim_end_matches('/').ends_with(".xcodeproj") && project.replace(path).is_none()
            }
            "-scheme" | "-configuration" => {
                value()?;
                true
            }
            "-destination" => {
                destinations += 1;
                destination(value()?, unsigned)
            }
            "-sdk" => value()? == "iphonesimulator",
            "-derivedDataPath" => derived_data(at, value()?),
            "-disableAutomaticPackageResolution" => {
                pinned = true;
                true
            }
            "-quiet" | "CODE_SIGNING_ALLOWED=NO" => true,
            _ => arg.starts_with("-only-testing:") || arg.starts_with("-skip-testing:"),
        };
        if !fine {
            return Err(ONLY);
        }
    }
    let Some(project) = project else { return Err(ONLY) };
    if destinations == 0 || !pinned {
        return Err(ONLY);
    }
    if project_fetches_nothing(at.folder, &project) { Ok(()) } else { Err("the project needs a package from elsewhere, which a build may download: the user's to allow") }
}
