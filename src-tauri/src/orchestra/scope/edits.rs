//! Which files a coordinator may allow a thread to write: one inside its folder that doesn't decide what runs, or what an agent
//! or a tool may do there. The coordinator is shown all of what is written (see `text::exact_block`); a request too long to show
//! is the user's.

use super::within;
use crate::permission::rules;
use serde_json::Value;
use std::path::{Component, Path};

/// Folder and file names (in lower case) under which a write is the user's, on top of what `rules::sensitive_file` keeps (`.git`,
/// `.claude`, `.mcp.json`, `.husky`, `.env*`, `package.json`, `Cargo.toml`, `build.rs`, `Makefile` and more): hooks, CI, the
/// settings and instructions of agents, and the files that say what a build fetches or runs.
const THE_USERS: &[&str] = &[
    ".github", ".gitlab", ".gitlab-ci.yml", ".circleci", "ci_scripts", ".lantern", ".agents", ".opencode", ".qwen", "claude.md", "claude.local.md", "agents.md", "agents.override.md", "gemini.md", "qwen.md", ".cursorrules", ".windsurfrules", "opencode.json", "settings.json", "settings.local.json", "hooks.json", "rust-toolchain", "rust-toolchain.toml", "mise.toml", ".mise.toml", ".tool-versions", "lefthook.yml", "lefthook.yaml", "gnumakefile", "justfile", ".justfile", "tauri.conf.json", "project.yml", "project.yaml", "package.swift", "project.pbxproj",
];

const OUTSIDE: &str = "it writes a file that isn't inside the thread's own folder";
const DECIDES: &str = "it writes a file that decides what runs or what an agent may do (git, hooks, CI, agent and tool settings, instructions, manifests), or one with a name that isn't plain ASCII";

/// Below the folder, every name is plain ASCII (another letter may look like one, or be read as one by the file system) and none
/// of them is one of the user's.
fn ordinary(below: &Path) -> bool {
    below.components().all(|c| match c {
        Component::CurDir => true,
        Component::Normal(name) => name.to_str().is_some_and(|n| {
            let n = n.to_ascii_lowercase();
            n.chars().all(|c| c.is_ascii() && !c.is_ascii_control()) && !THE_USERS.contains(&n.as_str()) && !n.starts_with("package@swift") && !(n.starts_with("tauri.") && n.ends_with(".conf.json")) && !n.ends_with(".xcscheme") && !n.ends_with(".xcconfig")
        }),
        _ => false,
    })
}

pub(super) fn ok(tool: &str, input: &Value, folder: &Path) -> Result<(), &'static str> {
    let (key, keys): (&str, &[&str]) = match tool {
        "Write" => ("file_path", &["file_path", "content"]),
        "Edit" => ("file_path", &["file_path", "old_string", "new_string", "replace_all"]),
        "MultiEdit" => ("file_path", &["file_path", "edits"]),
        "NotebookEdit" => ("notebook_path", &["notebook_path", "cell_id", "cell_type", "edit_mode", "new_source"]),
        _ => return Err("not an editing tool"),
    };
    if !input.as_object().is_some_and(|o| o.keys().all(|k| keys.contains(&k.as_str()))) {
        return Err("it has a setting a coordinator doesn't judge");
    }
    let path = input[key].as_str().ok_or("it names no file")?;
    if !within(folder, path) || Path::new(path).is_dir() {
        return Err(OUTSIDE);
    }
    let full = Path::new(path);
    if rules::sensitive_file(full) {
        return Err(DECIDES);
    }
    // Both as written and where it really is: a link inside the folder may lead to one of the user's names.
    let (Ok(root), Some(real)) = (std::fs::canonicalize(folder), rules::resolve(full)) else { return Err(OUTSIDE) };
    let written = full.strip_prefix(folder).or_else(|_| full.strip_prefix(&root));
    match (written, real.strip_prefix(&root)) {
        (Ok(written), Ok(resolved)) if ordinary(written) && ordinary(resolved) => Ok(()),
        (Ok(_), Ok(_)) => Err(DECIDES),
        _ => Err(OUTSIDE),
    }
}
