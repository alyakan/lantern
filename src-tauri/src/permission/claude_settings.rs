//! Claude Code's own allow rules (`permissions.allow` in the user's settings.json), for a chat whose agent never reads them.
//! Claude Code answers its own chats by these before it asks Lantern anything; Antigravity doesn't, so Lantern applies the
//! ones it can read for certain to Antigravity's file changes: `Edit(//abs/dir/**)` and `Edit(~/dir/**)`.
//!
//! Only the user's own file is read (the chat's Claude account folder's settings.json, or ~/.claude/settings.json), never a
//! project's `.claude/settings.json` or `settings.local.json`: Antigravity can write the chat's folder without asking, and a
//! cloned repository brings its own, so neither may grant itself, or the agent, edits anywhere. Each entry becomes a folder
//! rule through `rules::validate`, so a link, a `..`, a protected or credential place (`.ssh`, `.git`, `.config`...) and
//! Lantern's own data folder are refused exactly as for a rule saved on a card.
//!
//! Not read, so not applied: a bare `Edit`, any other glob, a path with a `.` or `..` in it, a path relative to the working
//! folder, a folder with fewer than two names in its path (`/Users`, the whole disk), a tool but Edit and Write (Bash rules
//! too: Claude Code's matching of a command isn't Lantern's). And nothing at all when the file can't be read whole (too big,
//! not JSON), or when a `deny` or `ask` entry of it, or of the organisation's managed settings, names an editing tool or
//! can't be read: what those take back can't be told.

use super::rules::{self, Matcher, Rule};
use serde_json::Value;
use std::path::{Path, PathBuf};

/// Where the organisation's managed settings are on a Mac. They can take editing away, and are read for that alone.
pub const MANAGED_SETTINGS: &str = "/Library/Application Support/ClaudeCode/managed-settings.json";
/// A settings file is not read past this size: a bigger one is read as nothing.
const FILE_MAX_BYTES: u64 = 1 << 20;
/// How many `allow` entries are read (fewer rules, never more). The `deny` and `ask` lists are read whole.
const ALLOW_MAX: usize = 2000;
/// Claude Code's tools that change a file: a `deny` or `ask` entry for one of these turns every imported rule off.
const EDITING_TOOLS: [&str; 4] = ["Edit", "Write", "MultiEdit", "NotebookEdit"];

/// The user's own settings file for a chat: in its Claude account folder `config_dir`, or else `~/.claude`.
pub fn user_file(home: Option<&Path>, config_dir: Option<&Path>) -> Option<PathBuf> {
    match config_dir {
        Some(dir) => Some(dir.join("settings.json")),
        None => home.map(|h| h.join(".claude/settings.json")),
    }
}

/// A settings file as read.
enum Read {
    /// No such file.
    Missing,
    /// There is one that can't be read whole (too big, not JSON, not an object).
    Unreadable,
    Settings(Value),
}

fn read(file: &Path) -> Read {
    let meta = match std::fs::metadata(file) {
        Ok(meta) => meta,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Read::Missing,
        Err(_) => return Read::Unreadable,
    };
    if !meta.is_file() || meta.len() > FILE_MAX_BYTES {
        return Read::Unreadable;
    }
    match std::fs::read_to_string(file).ok().and_then(|text| serde_json::from_str::<Value>(&text).ok()) {
        Some(settings) if settings.is_object() => Read::Settings(settings),
        _ => Read::Unreadable,
    }
}

/// The tool an entry (`Edit(//a/**)`, `Bash`) is for.
fn tool_of(entry: &str) -> &str {
    entry.split('(').next().unwrap_or("").trim()
}

/// Whether `settings` takes editing back, or says something about it that can't be read: a `deny` or `ask` that isn't a list
/// of strings, or that has an entry for an editing tool.
fn takes_editing_back(settings: &Value) -> bool {
    let Some(permissions) = settings.get("permissions") else { return false };
    ["deny", "ask"].iter().any(|key| match permissions.get(key) {
        None => false,
        Some(Value::Array(list)) => list.iter().any(|entry| entry.as_str().is_none_or(|e| EDITING_TOOLS.contains(&tool_of(e)))),
        Some(_) => true,
    })
}

/// The folder an Edit or Write entry's spec names, when the spec is exactly a folder and everything under it: `//abs/dir` or
/// `~/dir`, with plain names only.
fn folder_of(spec: &str, home: Option<&Path>) -> Option<PathBuf> {
    let base = spec.trim().strip_suffix("/**")?;
    let (root, rest) = match (base.strip_prefix("//"), base.strip_prefix("~/")) {
        (Some(absolute), _) => (PathBuf::from("/"), absolute),
        (None, Some(under_home)) => (home?.to_path_buf(), under_home),
        (None, None) => return None,
    };
    let plain = |name: &str| !name.is_empty() && name != "." && name != ".." && !name.chars().any(|c| c.is_control() || "*?[]{}\\!".contains(c));
    rest.split('/').all(plain).then(|| root.join(rest))
}

/// The folder rules the user's settings allow, as `rules::validate` keeps them: for Edit (which covers Write too, as in
/// Claude Code) and for Write. None at all when `managed` or the user's file takes editing back, or the user's can't be read.
pub fn allow_rules(user: &Path, managed: &Path, home: Option<&Path>) -> Vec<Rule> {
    match read(managed) {
        Read::Missing => {}
        Read::Settings(settings) if !takes_editing_back(&settings) => {}
        _ => return Vec::new(),
    }
    let Read::Settings(settings) = read(user) else { return Vec::new() };
    if takes_editing_back(&settings) {
        return Vec::new();
    }
    let mut out: Vec<Rule> = Vec::new();
    for entry in settings["permissions"]["allow"].as_array().into_iter().flatten().take(ALLOW_MAX).filter_map(Value::as_str) {
        let Some((tool, spec)) = entry.trim().strip_suffix(')').and_then(|e| e.split_once('(')) else { continue };
        let tools: &[&str] = match tool.trim() {
            "Edit" => &["Edit", "Write"],
            "Write" => &["Write"],
            _ => continue,
        };
        let Some(folder) = folder_of(spec, home) else { continue };
        for tool in tools {
            let rule = Rule { tool: (*tool).into(), matcher: Matcher::Dir { path: folder.display().to_string() } };
            let Ok(rule) = rules::validate(&rule) else { continue };
            // With its links followed it is still a folder of its own: not a disk (`/Volumes/Macintosh HD`), not `/Users`.
            let Matcher::Dir { path } = &rule.matcher else { continue };
            if Path::new(path).components().count() < 3 || out.contains(&rule) {
                continue;
            }
            out.push(rule);
        }
    }
    out
}

/// The imported rule that allows this call to an editing tool, if any. `input` is the call as the agent made it.
pub fn rule_for(user: &Path, managed: &Path, home: Option<&Path>, tool: &str, input: &Value) -> Option<Rule> {
    let seen = rules::for_matching(tool, input);
    allow_rules(user, managed, home).into_iter().find(|rule| rules::matches(rule, tool, &seen))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    struct World {
        _dir: tempfile::TempDir,
        root: PathBuf,
        home: PathBuf,
        other: PathBuf,
        user: PathBuf,
        managed: PathBuf,
    }

    /// A home folder and another folder, real folders; the user's settings file and a managed one that are not there yet.
    fn world() -> World {
        let dir = tempfile::tempdir().unwrap();
        let root = std::fs::canonicalize(dir.path()).unwrap();
        let (home, other) = (root.join("home"), root.join("other/work"));
        for sub in [home.join("notes"), home.join(".claude/skills/x"), home.join(".ssh"), other.clone()] {
            std::fs::create_dir_all(sub).unwrap();
        }
        let (user, managed) = (home.join(".claude/settings.json"), root.join("managed-settings.json"));
        World { _dir: dir, root, home, other, user, managed }
    }

    impl World {
        fn rules(&self) -> Vec<Rule> {
            allow_rules(&self.user, &self.managed, Some(&self.home))
        }

        /// `Edit(//<other>/**)`.
        fn other_entry(&self, tool: &str) -> String {
            format!("{tool}(//{}/**)", self.other.display().to_string().trim_start_matches('/'))
        }

        /// What the rules are, without the temporary folder: `Edit /other/work`.
        fn short(&self) -> Vec<String> {
            self.rules().iter().map(|r| format!("{} {}", r.tool, if let Matcher::Dir { path } = &r.matcher { path.trim_start_matches(&self.root.display().to_string()) } else { "?" })).collect()
        }
    }

    fn write(file: &Path, settings: Value) {
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        std::fs::write(file, settings.to_string()).unwrap();
    }

    #[test]
    fn a_folder_entry_for_edit_or_write_becomes_a_folder_rule_and_nothing_else_does() {
        let w = world();
        std::os::unix::fs::symlink("/", w.root.join("disk")).unwrap();
        let other = w.other.display().to_string().trim_start_matches('/').to_string();
        write(
            &w.user,
            json!({"env": {"SECRET": "not read"}, "permissions": {"allow": [
                w.other_entry("Edit"),
                "Write(~/notes/**)",
                "Edit(/src/**)",
                "Edit(src/**)",
                "Edit",
                "Write",
                "Read(//tmp/**)",
                "Bash(ls:*)",
                format!("Edit(//{other}/*.py)"),
                format!("Edit(//{other}/**/x)"),
                format!("Edit(//{other})"),
                format!("Edit(//{other}/./**)"),
                format!("Edit(//{other}/../work/**)"),
                format!("Edit(//{other}//**)"),
                "Edit(~/**)",
                "Edit(~/./**)",
                "Edit(~/.claude/skills/x/**)",
                "Edit(~/.ssh/**)",
                "Edit(//**)",
                "Edit(///**)",
                "Edit(//./**)",
                "Edit(//Users/**)",
                format!("Edit(//{}/disk/**)", w.root.display().to_string().trim_start_matches('/')),
                7,
            ]}}),
        );
        assert_eq!(w.short(), ["Edit /other/work", "Write /other/work", "Write /home/notes"]);
    }

    #[test]
    fn a_deny_or_ask_entry_for_an_editing_tool_in_the_users_file_or_the_managed_one_turns_every_rule_off() {
        for taken_back in [json!({"deny": ["Edit(//x/**)"]}), json!({"ask": ["Write(~/a)"]}), json!({"deny": ["MultiEdit"]}), json!({"ask": ["NotebookEdit(x)"]}), json!({"deny": "Edit"}), json!({"deny": [7]}), json!({"ask": {"a": 1}})] {
            let w = world();
            write(&w.user, json!({"permissions": {"allow": [w.other_entry("Edit")]}}));
            assert_eq!(w.rules().len(), 2, "allowed to start with");
            let mut stricter = json!({"allow": [w.other_entry("Edit")]});
            stricter.as_object_mut().unwrap().extend(taken_back.as_object().unwrap().clone());
            write(&w.user, json!({"permissions": stricter}));
            assert!(w.rules().is_empty(), "the user's own: {taken_back}");
            // The managed settings, which the user's file knows nothing of.
            write(&w.user, json!({"permissions": {"allow": [w.other_entry("Edit")]}}));
            write(&w.managed, json!({"permissions": taken_back}));
            assert!(w.rules().is_empty(), "managed: {taken_back}");
        }
        // A deny for another tool takes nothing back, and a managed file that says nothing about editing changes nothing.
        let w = world();
        write(&w.user, json!({"permissions": {"allow": [w.other_entry("Edit")], "deny": ["Bash(rm:*)", "Read(~/.ssh/**)"]}}));
        write(&w.managed, json!({"permissions": {"deny": ["WebFetch"]}, "other": 1}));
        assert_eq!(w.rules().len(), 2);
        // A list longer than the allow list's cap is still read whole.
        let mut long: Vec<String> = (0..ALLOW_MAX + 500).map(|i| format!("Bash(echo {i})")).collect();
        long.push("Edit(//x/**)".into());
        write(&w.user, json!({"permissions": {"allow": [w.other_entry("Edit")], "deny": long}}));
        assert!(w.rules().is_empty());
    }

    #[test]
    fn a_file_that_cant_be_read_whole_gives_no_rules() {
        let w = world();
        assert!(w.rules().is_empty(), "no file");
        for body in ["not json", "[]", "7", "", r#"{"permissions": []}"#, r#"{"permissions": {"allow": "Edit"}}"#, r#"{"permissions": {"allow": {"a": 1}}}"#] {
            std::fs::write(&w.user, body).unwrap();
            assert!(w.rules().is_empty(), "{body}");
        }
        std::fs::write(&w.user, format!(r#"{{"permissions": {{"allow": ["{}"]}}, "pad": "{}"}}"#, w.other_entry("Edit"), "x".repeat(FILE_MAX_BYTES as usize))).unwrap();
        assert!(w.rules().is_empty(), "too big");
        write(&w.user, json!({"permissions": {"allow": [w.other_entry("Edit")]}}));
        assert_eq!(w.rules().len(), 2);
        // A managed file that is there and can't be read says nothing is safe either; one that isn't there says nothing.
        for body in ["not json", "[]", ""] {
            std::fs::write(&w.managed, body).unwrap();
            assert!(w.rules().is_empty(), "managed {body}");
        }
        std::fs::remove_file(&w.managed).unwrap();
        assert_eq!(w.rules().len(), 2);
        // A folder where the file should be is not a file.
        std::fs::remove_file(&w.user).unwrap();
        std::fs::create_dir(&w.user).unwrap();
        assert!(w.rules().is_empty());
    }

    #[test]
    fn the_users_file_is_in_the_account_folder_when_the_chat_has_one_and_never_a_projects() {
        let home = Path::new("/h");
        assert_eq!(user_file(Some(home), Some(Path::new("/acct"))), Some(PathBuf::from("/acct/settings.json")));
        assert_eq!(user_file(Some(home), None), Some(PathBuf::from("/h/.claude/settings.json")));
        assert_eq!(user_file(None, None), None);
    }

    #[test]
    fn an_imported_rule_allows_the_files_under_its_folder_and_never_a_place_that_matters() {
        let w = world();
        for sub in ["sub", ".config", ".ssh"] {
            std::fs::create_dir_all(w.other.join(sub)).unwrap();
        }
        std::os::unix::fs::symlink(w.home.join(".ssh"), w.other.join("link")).unwrap();
        write(&w.user, json!({"permissions": {"allow": [w.other_entry("Edit"), "Write(~/notes/**)"]}}));
        let at = |tool: &str, p: PathBuf| rule_for(&w.user, &w.managed, Some(&w.home), tool, &json!({"file_path": p.display().to_string()}));
        assert!(at("Edit", w.other.join("sub/a.py")).is_some());
        assert!(at("Write", w.other.join("new/b.py")).is_some(), "Edit covers Write, as in Claude Code");
        assert!(at("Write", w.home.join("notes/a.md")).is_some());
        // Write's rule is not Edit's.
        assert!(at("Edit", w.home.join("notes/a.md")).is_none());
        // Outside, in a place that matters, through a link, with a `..`.
        assert!(at("Edit", w.home.join("elsewhere/a.py")).is_none());
        assert!(at("Edit", w.other.join(".config/x")).is_none());
        assert!(at("Edit", w.other.join(".ssh/authorized_keys")).is_none());
        assert!(at("Edit", w.other.join("link/authorized_keys")).is_none());
        assert!(at("Edit", w.other.join("sub/../../elsewhere/a.py")).is_none());
        // Another tool's call is not for it.
        assert!(rule_for(&w.user, &w.managed, Some(&w.home), "Read", &json!({"file_path": w.other.join("sub/a.py").display().to_string()})).is_none());
        assert!(rule_for(&w.user, &w.managed, Some(&w.home), "Bash", &json!({"command": "ls"})).is_none());
    }
}
