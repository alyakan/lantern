//! The switch for jobs from outside Lantern: what it writes into the user's own files, and takes out again. Everything here
//! is in a temporary home folder; the real one is never read.

use lantern_lib::turns::Turns;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

struct Home {
    dir: tempfile::TempDir,
    turns: Turns,
}

impl Home {
    fn new() -> Home {
        let dir = tempfile::tempdir().unwrap();
        // A space and a quote, as the real folder has a space ("Application Support").
        let turns = Turns::install(&dir.path().join("app's data"), Path::new(env!("CARGO_BIN_EXE_lantern"))).unwrap();
        std::fs::create_dir_all(dir.path().join("home")).unwrap();
        Home { dir, turns }
    }

    fn home(&self) -> PathBuf {
        self.dir.path().join("home")
    }

    fn settings(&self) -> PathBuf {
        self.home().join(".claude").join("settings.json")
    }

    fn write(&self, path: impl AsRef<Path>, text: &str) -> PathBuf {
        let path = self.home().join(path);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, text).unwrap();
        path
    }

    /// A configured runner in `folder` of the home folder; its `.env`.
    fn runner(&self, folder: &str, env: Option<&str>) -> PathBuf {
        self.write(format!("{folder}/.runner"), "{}");
        match env {
            Some(env) => self.write(format!("{folder}/.env"), env),
            None => self.home().join(folder).join(".env"),
        }
    }

    /// Switched on, and every runner that can join ticked.
    fn on(&self) -> Result<(), String> {
        let status = self.turns.set_outside(&self.home(), true)?;
        for runner in status.runners.iter().filter(|r| r.note.is_none()) {
            self.tick(&runner.name, true)?;
        }
        Ok(())
    }

    fn tick(&self, name: &str, ticked: bool) -> Result<(), String> {
        let status = self.turns.outside_status(&self.home());
        let runner = status.runners.iter().find(|r| r.name == name).unwrap_or_else(|| panic!("{name}: {status:?}"));
        self.turns.set_outside_runner(&self.home(), &runner.id, ticked).map(drop)
    }

    fn off(&self) -> Result<(), String> {
        self.turns.set_outside(&self.home(), false).map(drop)
    }

    fn is_on(&self) -> bool {
        self.turns.outside_status(&self.home()).on
    }

    fn parsed(&self) -> serde_json::Value {
        serde_json::from_str(&std::fs::read_to_string(self.settings()).unwrap()).unwrap()
    }

    /// The commands of our hooks for `event`, as Claude Code would read them.
    fn ours(&self, event: &str) -> Vec<String> {
        let settings = self.parsed();
        let entries = settings["hooks"][event].as_array().cloned().unwrap_or_default();
        entries.iter().flat_map(|e| e["hooks"].as_array().cloned().unwrap_or_default()).filter_map(|h| h["command"].as_str().map(String::from)).filter(|c| c.contains("outside")).collect()
    }
}

fn read(path: &Path) -> Option<String> {
    std::fs::read_to_string(path).ok()
}

const THEIRS: &str = r#"{
  "model": "opus",
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Write",
        "hooks": [
          { "type": "command", "command": "echo mine é \u00e9" }
        ]
      }
    ],
    "Stop": []
  },
  "env": {"A": "1"},
  "zz": [1,2,  3]
}
"#;

/// Turned on and off again, every file is as it was, byte for byte: however it was laid out.
#[test]
fn off_takes_out_exactly_what_on_added() {
    let four = THEIRS.replace("  ", "    ");
    let tabs = THEIRS.replace("  ", "\t");
    let settings: [Option<&str>; 9] = [
        Some(THEIRS),
        Some(&four),
        Some(&tabs),
        Some("{}"),
        Some("{}\n"),
        Some("{\"model\":\"opus\",\"hooks\":{}}"),
        Some("{\n  \"hooks\": {\n    \"SessionStart\": [],\n    \"PreToolUse\": [\n    ]\n  }\n}"),
        Some("{ \"hooks\": { \"SessionStart\": [ {\"hooks\":[]} ] } }\r\n"),
        None,
    ];
    let envs: [Option<&str>; 6] = [Some(""), Some("LANG=en_US.UTF-8\nA=b"), Some("LANG=x\n"), None, Some("LANG=x\r\nA=b"), Some("LANG=x\r\nA=b\r\n")];
    for (i, was) in settings.iter().enumerate() {
        let home = Home::new();
        std::fs::create_dir_all(home.home().join(".claude")).unwrap();
        if let Some(text) = was {
            home.write(".claude/settings.json", text);
        }
        let env = home.runner("actions-runner", envs[i % envs.len()]);
        home.on().unwrap();
        assert!(home.is_on(), "{i}");
        assert_eq!((home.ours("SessionStart").len(), home.ours("PreToolUse").len()), (1, 1), "{i}: {:?}", read(&home.settings()));
        assert!(read(&env).unwrap().contains("BASH_ENV="), "{i}");
        home.off().unwrap();
        assert!(!home.is_on(), "{i}");
        assert_eq!(read(&home.settings()).as_deref(), *was, "settings {i}");
        assert_eq!(read(&env).as_deref(), envs[i % envs.len()], "env {i}");
    }
}

/// A runner's `.env` changed around Lantern's line, by hand or by another program: unticking and off cut that line and
/// nothing of anyone else's, however the file ended when the line was added.
#[test]
fn taking_the_line_out_of_an_edited_env_keeps_every_other_line() {
    // What was there; what was done to it with the line in; what should be left.
    type Edit = fn(&str, &str) -> String;
    let cases: [(&str, Edit, &str); 7] = [
        ("LANG=en\nA=b", |with, _| format!("{with}C=d\n"), "LANG=en\nA=b\nC=d\n"),
        ("LANG=en\nA=b", |with, _| format!("Z=1\n{with}"), "Z=1\nLANG=en\nA=b"),
        ("LANG=en\nA=b", |with, line| with.replace(line, &format!("C=d\n{line}")), "LANG=en\nA=b\nC=d"),
        ("LANG=en\nA=b\n", |with, _| format!("{with}C=d\n"), "LANG=en\nA=b\nC=d\n"),
        ("LANG=en\r\nA=b", |with, _| format!("{with}C=d\r\n"), "LANG=en\r\nA=b\nC=d\r\n"),
        // Saved again by an editor that ends every line its own way.
        ("LANG=en\r\nA=b", |with, _| with.replace("\r\n", "\n").replace('\n', "\r\n"), "LANG=en\r\nA=b"),
        ("A=b", |with, _| format!("{with}C=d"), "A=b\nC=d"),
    ];
    for (i, (was, edit, left)) in cases.iter().enumerate() {
        for untick in [true, false] {
            let home = Home::new();
            let env = home.runner("actions-runner", Some(was));
            home.on().unwrap();
            let with = read(&env).unwrap();
            let line = with.lines().find(|l| l.starts_with("BASH_ENV=")).unwrap().to_string();
            std::fs::write(&env, edit(&with, &line)).unwrap();
            if untick {
                home.tick("~/actions-runner", false).unwrap();
            } else {
                home.off().unwrap();
            }
            assert_eq!(read(&env).as_deref(), Some(*left), "case {i}, untick {untick}");
        }
    }
}

#[test]
fn on_keeps_what_the_user_had_and_adds_after_it() {
    let home = Home::new();
    home.write(".claude/settings.json", THEIRS);
    home.on().unwrap();
    let text = read(&home.settings()).unwrap();
    // Nothing of theirs is rewritten: order, spacing and escapes stay.
    for part in ["\"model\": \"opus\",\n  \"hooks\"", "echo mine é \\u00e9", "\"Stop\": []", "\"env\": {\"A\": \"1\"},\n  \"zz\": [1,2,  3]\n}"] {
        assert!(text.contains(part), "{part}: {text}");
    }
    let settings = home.parsed();
    assert_eq!(settings["hooks"]["PreToolUse"][0]["matcher"], "Write");
    assert_eq!(settings["hooks"]["PreToolUse"][1]["matcher"], "Bash");
    assert!(settings["hooks"]["PreToolUse"][1]["hooks"][0]["timeout"].as_u64().unwrap() >= 300);
    // A second time, and at the next start of Lantern, nothing is written.
    let written = std::fs::metadata(home.settings()).unwrap().modified().unwrap();
    home.on().unwrap();
    home.turns.sync_outside(&home.home());
    assert_eq!(read(&home.settings()).unwrap(), text);
    assert_eq!(std::fs::metadata(home.settings()).unwrap().modified().unwrap(), written);
}

/// Until it is turned on, nothing outside Lantern's own folder is written, whatever is asked or synced.
#[test]
fn while_off_nothing_is_written() {
    let home = Home::new();
    home.write(".claude/settings.json", THEIRS);
    let env = home.runner("actions-runner", Some("A=b\n"));
    let status = home.turns.outside_status(&home.home());
    assert!(!status.on && status.files == ["~/.claude/settings.json"], "{:?}", status.files);
    home.turns.sync_outside(&home.home());
    home.off().unwrap();
    assert_eq!(read(&home.settings()).unwrap(), THEIRS);
    assert_eq!(read(&env).unwrap(), "A=b\n");
}

/// A file that can't be read as settings stays as it is, the message says which, and nothing else is changed either.
#[test]
fn a_settings_file_that_cant_be_parsed_is_left_alone() {
    for broken in ["{ \"model\": \"opus\", }", "// mine\n{}", "", "[]", "{\"hooks\": []}", "{\"hooks\": {\"PreToolUse\": {}}}"] {
        let home = Home::new();
        home.write(".claude/settings.json", broken);
        let env = home.runner("actions-runner", Some("A=b\n"));
        let said = home.on().unwrap_err();
        assert!(said.contains("settings.json"), "{broken:?}: {said}");
        assert!(!home.is_on(), "{broken:?}");
        assert_eq!(read(&home.settings()).unwrap(), broken);
        assert_eq!(read(&env).unwrap(), "A=b\n", "{broken:?}");
    }
}

fn mode(path: &Path, mode: u32) {
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(mode)).unwrap();
}

/// Switched on, the setting lists a file only while Lantern's lines are in it, and says why one isn't.
#[test]
fn only_files_that_have_the_lines_are_listed_as_having_them() {
    let home = Home::new();
    home.write(".claude/settings.json", THEIRS);
    home.runner("actions-runner", Some("A=b\n"));
    home.on().unwrap();
    let status = || home.turns.outside_status(&home.home());
    let note = |about: &str| status().notes.iter().find(|n| n.contains(about)).cloned().unwrap_or_default();
    assert_eq!(status().files, ["~/.claude/settings.json", "~/actions-runner/.env"]);

    // A runner set up since.
    let later = home.runner("actions-runner-later", None);
    assert_eq!(status().files, ["~/.claude/settings.json", "~/actions-runner/.env"]);
    home.tick("~/actions-runner-later", true).unwrap();
    assert_eq!(status().files.len(), 3, "{:?}", status());
    assert!(read(&later).is_some());

    // Broken since.
    home.write(".claude/settings.json", "{ broken");
    assert_eq!(status().files.len(), 2);
    assert!(note("settings.json").contains("can't be read as JSON"), "{:?}", status().notes);

    // The runner's line gone, and its folder not to be written: the start of Lantern can't put it back.
    std::fs::write(&later, "").unwrap();
    mode(later.parent().unwrap(), 0o555);
    home.turns.sync_outside(&home.home());
    mode(later.parent().unwrap(), 0o755);
    assert_eq!(status().files, ["~/actions-runner/.env"]);
    assert!(note("actions-runner-later").contains("couldn't be written"), "{:?}", status().notes);
}

/// A file the user has made read-only is left as it is, on and off, and the setting says so for as long as it matters.
#[test]
fn a_read_only_file_is_left_alone() {
    let home = Home::new();
    let settings = home.write(".claude/settings.json", THEIRS);
    let env = home.runner("actions-runner", Some("A=b\n"));
    mode(&settings, 0o444);
    let said = home.on().unwrap_err();
    assert!(said.contains("settings.json") && said.contains("read-only"), "{said}");
    assert_eq!((read(&settings).unwrap().as_str(), read(&env).unwrap().as_str()), (THEIRS, "A=b\n"));

    mode(&settings, 0o644);
    home.on().unwrap();
    let with_lines = read(&settings).unwrap();
    mode(&settings, 0o444);
    home.off().unwrap();
    assert_eq!(read(&settings).unwrap(), with_lines);
    // Still said when the setting is looked at again.
    let status = home.turns.outside_status(&home.home());
    assert!(!status.on && status.notes.iter().any(|n| n.contains("settings.json") && n.contains("read-only")), "{:?}", status.notes);
    mode(&settings, 0o644);
    home.turns.sync_outside(&home.home());
    assert_eq!(read(&settings).unwrap(), THEIRS);
    assert!(home.turns.outside_status(&home.home()).notes.iter().all(|n| !n.contains("still there")));
}

/// Switching it on changes only Claude Code's settings: each runner is ticked by itself, and only a ticked one is written to.
#[test]
fn a_runner_is_written_to_only_while_it_is_ticked() {
    let home = Home::new();
    std::fs::create_dir_all(home.home().join(".claude")).unwrap();
    let one = home.runner("actions-runner", Some("A=b\n"));
    let other = home.runner("actions-runner-work", None);
    // As the runner writes it, with a mark at the start.
    home.write("actions-runner/.runner", "\u{feff}{\"agentName\": \"mac\", \"gitHubUrl\": \"https://github.com/someone/app\"}");
    let status = home.turns.set_outside(&home.home(), true).unwrap();
    assert_eq!(status.files, ["~/.claude/settings.json"]);
    let shown: Vec<_> = status.runners.iter().map(|r| (r.name.as_str(), r.repo.as_deref(), r.ticked)).collect();
    assert_eq!(shown, [("~/actions-runner", Some("someone/app"), false), ("~/actions-runner-work", None, false)]);
    home.turns.sync_outside(&home.home());
    assert_eq!((read(&one).as_deref(), read(&other)), (Some("A=b\n"), None));

    home.tick("~/actions-runner", true).unwrap();
    assert!(read(&one).unwrap().contains("BASH_ENV="));
    assert_eq!(read(&other), None);
    assert_eq!(home.turns.outside_status(&home.home()).files, ["~/.claude/settings.json", "~/actions-runner/.env"]);
    // One set up since is unticked, and the start of Lantern leaves it so.
    let later = home.runner("actions-runner-z", None);
    home.turns.sync_outside(&home.home());
    assert_eq!(read(&later), None);
    assert!(home.turns.outside_status(&home.home()).runners.iter().any(|r| r.name == "~/actions-runner-z" && !r.ticked));

    home.tick("~/actions-runner", false).unwrap();
    assert_eq!(read(&one).as_deref(), Some("A=b\n"));
    home.turns.sync_outside(&home.home());
    assert_eq!(read(&one).as_deref(), Some("A=b\n"));
}

/// A tick is for a runner as it was set up: one removed and set up again in the same folder for something else is not
/// written to, and its line goes, both while Lantern is open and at its next start.
#[test]
fn a_tick_goes_when_the_folder_is_set_up_for_another_repository() {
    for at_start in [true, false] {
        let home = Home::new();
        std::fs::create_dir_all(home.home().join(".claude")).unwrap();
        let env = home.runner("actions-runner", Some("A=b\n"));
        let set_up = |repo: &str| {
            home.write("actions-runner/.runner", &format!("{{\"gitHubUrl\": \"https://github.com/{repo}\"}}"));
        };
        let look = || if at_start { home.turns.sync_outside(&home.home()) } else { home.turns.tend_outside(&home.home()) };
        let ticked = || home.turns.outside_status(&home.home()).runners[0].ticked;
        set_up("someone/app");
        home.on().unwrap();
        let with = read(&env).unwrap();

        // Half way through being set up, there is nothing to compare with: left as it is.
        std::fs::remove_file(home.home().join("actions-runner/.runner")).unwrap();
        look();
        set_up("someone/app");
        look();
        assert!(ticked(), "at start {at_start}");
        assert_eq!(read(&env).as_deref(), Some(with.as_str()));

        set_up("work/private");
        assert!(!ticked(), "at start {at_start}");
        look();
        assert_eq!(read(&env).as_deref(), Some("A=b\n"), "at start {at_start}");
        // Dropped, not only hidden: set up as before again, it still wants a tick.
        set_up("someone/app");
        look();
        assert!(!ticked(), "at start {at_start}");
        assert_eq!(read(&env).as_deref(), Some("A=b\n"), "at start {at_start}");
    }
}

/// Ticks don't outlast the switch, and only a runner that was found can be ticked, while it is on.
#[test]
fn a_tick_needs_the_switch_and_a_runner_and_goes_when_the_switch_does() {
    let home = Home::new();
    let env = home.runner("actions-runner", None);
    let folder = env.parent().unwrap().to_str().unwrap().to_string();
    assert!(home.turns.set_outside_runner(&home.home(), &folder, true).is_err());
    home.on().unwrap();
    assert!(read(&env).is_some());
    let elsewhere = home.dir.path().join("elsewhere");
    std::fs::create_dir_all(&elsewhere).unwrap();
    assert!(home.turns.set_outside_runner(&home.home(), elsewhere.to_str().unwrap(), true).is_err());
    assert_eq!(read(&elsewhere.join(".env")), None);
    home.off().unwrap();
    assert_eq!(read(&env), None);
    let status = home.turns.set_outside(&home.home(), true).unwrap();
    assert!(status.runners.iter().all(|r| !r.ticked), "{status:?}");
    assert_eq!(read(&env), None);
}

/// The note of what was added is replaced in one step: cut off half way, the old one would still be there.
#[test]
fn the_note_of_what_was_added_is_never_written_in_place() {
    let home = Home::new();
    home.write(".claude/settings.json", "{}\n");
    home.on().unwrap();
    let note = home.dir.path().join("app's data/outside/added.json");
    let was = read(&note).unwrap();
    let kept = home.dir.path().join("the old one");
    std::fs::hard_link(&note, &kept).unwrap();
    // Changes the note: the hooks are gone, and Lantern's start puts them back.
    home.write(".claude/settings.json", "{\n  \"model\": \"x\"\n}\n");
    home.turns.sync_outside(&home.home());
    assert_ne!(read(&note).unwrap(), was);
    assert_eq!(read(&kept).unwrap(), was);
}

/// Someone rewrites the file and takes a hook out, Lantern puts it back: off still knows which keys were made for them.
#[test]
fn keys_made_the_first_time_are_still_known_after_a_hook_was_put_back() {
    let home = Home::new();
    home.write(".claude/settings.json", "{\"model\":\"x\"}");
    home.on().unwrap();
    let mut settings = home.parsed();
    settings["hooks"].as_object_mut().unwrap().remove("PreToolUse");
    // Laid out anew, so no piece of what was added is left as it was put in.
    std::fs::write(home.settings(), serde_json::to_string_pretty(&settings).unwrap()).unwrap();
    home.turns.sync_outside(&home.home());
    assert_eq!(home.ours("PreToolUse").len(), 1);
    home.off().unwrap();
    assert_eq!(home.parsed(), serde_json::json!({"model": "x"}));
}

/// Broken while it was on, the file is left alone, and the switch still goes off.
#[test]
fn off_works_even_when_the_file_has_been_broken_since() {
    let home = Home::new();
    home.write(".claude/settings.json", THEIRS);
    let env = home.runner("actions-runner", Some("A=b\n"));
    home.on().unwrap();
    home.write(".claude/settings.json", "{ broken");
    let status = home.turns.set_outside(&home.home(), false).unwrap();
    assert!(!status.on);
    assert!(status.notes.iter().any(|n| n.contains("settings.json")), "{:?}", status.notes);
    assert_eq!(read(&home.settings()).unwrap(), "{ broken");
    assert_eq!(read(&env).unwrap(), "A=b\n");
}

/// The user, or Claude Code, changes the file while the switch is on: off takes out ours and nothing else.
#[test]
fn off_after_the_file_was_rewritten_takes_out_only_ours() {
    let home = Home::new();
    home.write(".claude/settings.json", THEIRS);
    home.on().unwrap();
    let mut settings = home.parsed();
    let ours = settings["hooks"]["PreToolUse"][1].clone();
    // A hook of theirs put beside ours, under our own matcher.
    settings["hooks"]["PreToolUse"][1]["hooks"].as_array_mut().unwrap().push(serde_json::json!({"type": "command", "command": "theirs"}));
    settings["added"] = true.into();
    std::fs::write(home.settings(), serde_json::to_string_pretty(&settings).unwrap()).unwrap();
    home.off().unwrap();
    let left = home.parsed();
    assert_eq!(left["added"], true);
    assert_eq!(left["hooks"]["PreToolUse"][0]["matcher"], "Write");
    assert_eq!(left["hooks"]["PreToolUse"][1]["hooks"], serde_json::json!([{"type": "command", "command": "theirs"}]), "{ours}");
    assert!(home.ours("SessionStart").is_empty() && home.ours("PreToolUse").is_empty(), "{left}");
    assert_eq!(left["hooks"]["Stop"], serde_json::json!([]));
}

#[test]
fn a_symlinked_settings_file_stays_a_link_and_keeps_its_mode() {
    let home = Home::new();
    let real = home.write("dotfiles/claude.json", THEIRS);
    std::fs::set_permissions(&real, std::fs::Permissions::from_mode(0o600)).unwrap();
    std::fs::create_dir_all(home.home().join(".claude")).unwrap();
    std::os::unix::fs::symlink(&real, home.settings()).unwrap();
    home.on().unwrap();
    assert!(std::fs::symlink_metadata(home.settings()).unwrap().is_symlink());
    assert!(read(&real).unwrap().contains("outside"));
    assert_eq!(std::fs::metadata(&real).unwrap().permissions().mode() & 0o777, 0o600);
    home.off().unwrap();
    assert!(std::fs::symlink_metadata(home.settings()).unwrap().is_symlink());
    assert_eq!(read(&real).unwrap(), THEIRS);
}

/// Runners are found by their launch agents and by their usual folders; one with a `BASH_ENV` of its own is left alone.
#[test]
fn runners_are_found_and_one_with_its_own_bash_env_is_left_alone() {
    let home = Home::new();
    let usual = home.runner("actions-runner-app", None);
    let elsewhere = home.runner("ci/mac", Some("A=b\n"));
    let taken = home.runner("actions-runner-taken", Some("BASH_ENV=/theirs.sh\n"));
    let not_one = home.write("actions-runner-old/.env", "A=b\n");
    let plist = |folder: &Path| format!("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<plist version=\"1.0\"><dict><key>Label</key><string>x</string><key>WorkingDirectory</key><string>{}</string></dict></plist>\n", folder.display());
    home.write("Library/LaunchAgents/actions.runner.a-b.mac.plist", &plist(&home.home().join("ci/mac")));
    home.write("Library/LaunchAgents/actions.runner.gone.plist", &plist(&home.home().join("gone")));
    home.on().unwrap();
    let status = home.turns.outside_status(&home.home());
    for env in [&usual, &elsewhere] {
        assert!(read(env).unwrap().contains("BASH_ENV="), "{env:?}");
    }
    assert_eq!(read(&taken).unwrap(), "BASH_ENV=/theirs.sh\n");
    assert_eq!(read(&not_one).unwrap(), "A=b\n");
    assert!(status.runners.iter().any(|r| r.name == "~/actions-runner-taken" && r.note.as_deref().is_some_and(|n| n.contains("BASH_ENV"))), "{status:?}");
    assert!(status.notes.iter().any(|n| n.contains("restart")), "{:?}", status.notes);
    home.off().unwrap();
    assert_eq!((read(&usual), read(&elsewhere).as_deref()), (None, Some("A=b\n")));
}

/// Going back to an older Lantern leaves the outside scripts and the switch in place, pointing at a program that doesn't
/// know them. Whatever is at that path, the job runs.
#[test]
fn an_older_lanterns_program_never_stops_a_job() {
    let dir = tempfile::tempdir().unwrap();
    let file = |path: &str, text: &str| {
        let path = dir.path().join(path);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, text).unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
        path
    };
    let cargo = file("tools/cargo", TOOL);
    let started = dir.path().join("started");
    // An older program's dispatch: it knows `run <queue> <tool> <args…>` and nothing added since.
    let older = |extra: &str| format!("#!/bin/sh\necho \"$2\" >> '{}'\n[ \"$2\" = run ] || exit 2\nshift 3\nexec \"$@\"\n{extra}", started.display());
    let exe = file("Lantern", &older(""));
    let turns = Turns::install(&dir.path().join("data"), &exe).unwrap();
    std::fs::write(turns.queue().join("outside"), "").unwrap();
    let path = format!("{}:/usr/bin:/bin", cargo.parent().unwrap().display());
    let run = |program: &Path| {
        let mut child = Command::new(program).env_clear().env("PATH", &path).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().unwrap();
        // A script that leaves without reading it closes the pipe first.
        let _ = std::io::Write::write_all(&mut child.stdin.take().unwrap(), br#"{"session_id":"s1","permission_mode":"auto","tool_input":{"command":"cargo build"}}"#);
        child.wait_with_output().unwrap()
    };
    let (stand_in, gradlew) = (dir.path().join("data/outside/bin/cargo/cargo"), dir.path().join("data/outside/gradlew"));
    let passed_on = || {
        assert_passes_on(&stand_in, None, &path);
        assert_passes_on(&gradlew, Some(&cargo), &path);
    };
    passed_on();
    assert_eq!(read(&started).as_deref(), Some("run\nrun\n"));

    // Replaced since the scripts were written: it isn't even started. (One from before the queue would open the app.)
    file("Lantern", &older("# another build\n"));
    let _ = std::fs::remove_file(&started);
    passed_on();
    assert_eq!(read(&started), None, "a stand-in started it");
    for hook in [turns.outside_session(), turns.outside_ask()] {
        let out = run(&hook);
        assert!(out.status.success(), "{hook:?}: {out:?}");
        assert_eq!(read(&started), None, "{hook:?} started it");
    }
}

/// A `BASH_ENV` the launch agent gives the runner would be overridden by a line in `.env`: that runner is left out too.
#[test]
fn a_bash_env_from_the_launch_agent_leaves_the_runner_out() {
    let home = Home::new();
    let env = home.runner("actions-runner", Some("A=b\n"));
    home.write("Library/LaunchAgents/actions.runner.a-b.mac.plist", &format!("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<plist version=\"1.0\"><dict><key>WorkingDirectory</key><string>{}</string><key>EnvironmentVariables</key><dict><key>BASH_ENV</key><string>/theirs.sh</string></dict></dict></plist>\n", env.parent().unwrap().display()));
    let status = home.turns.set_outside(&home.home(), true).unwrap();
    assert_eq!(read(&env).unwrap(), "A=b\n");
    assert!(status.runners[0].note.as_deref().is_some_and(|n| n.contains("launch agent") && n.contains("BASH_ENV")), "{status:?}");
    assert!(home.tick("~/actions-runner", true).is_err());
    assert_eq!(read(&env).unwrap(), "A=b\n");
}

/// A tool that shows everything a stand-in has to pass on: each argument, what it is given to read, and its exit code.
const TOOL: &str = "#!/bin/sh\nprintf '<%s>' \"$@\"\nprintf ' '\ncat\nexit 7\n";
const ARGS: [&str; 3] = ["build", "two words", ""];
const PASSED_ON: (Option<i32>, &str, &str) = (Some(7), "<build><two words><> piped in", "");

/// Runs a stand-in for `TOOL` with `ARGS` and something to read. `tool`: given first, as `gradlew`'s stand-in is.
fn pass_on(stand_in: &Path, tool: Option<&Path>, path: &str) -> (Option<i32>, String, String) {
    let mut child = Command::new(stand_in).args(tool).args(ARGS).env_clear().env("PATH", path).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().unwrap();
    std::io::Write::write_all(&mut child.stdin.take().unwrap(), b"piped in").unwrap();
    let out = child.wait_with_output().unwrap();
    (out.status.code(), String::from_utf8_lossy(&out.stdout).into_owned(), String::from_utf8_lossy(&out.stderr).into_owned())
}

fn assert_passes_on(stand_in: &Path, tool: Option<&Path>, path: &str) {
    let (code, said, errors) = pass_on(stand_in, tool, path);
    assert_eq!((code, said.as_str(), errors.as_str()), PASSED_ON, "{stand_in:?}");
}

/// A program that stands for a Lantern, somewhere of its own.
fn program(dir: &Path, path: &str, text: &str) -> PathBuf {
    let path = dir.join(path);
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::write(&path, text).unwrap();
    mode(&path, 0o755);
    path
}

/// A development build, or a second copy, starts while the switch is on: it writes nothing of the outside switch's, so
/// nothing comes to point at its program or its folder. Once the first one's program is gone, it takes over.
#[test]
fn a_second_lantern_leaves_the_outside_switch_to_the_first() {
    let home = Home::new();
    std::fs::create_dir_all(home.home().join(".claude")).unwrap();
    let env = home.runner("actions-runner", None);
    let first = program(home.dir.path(), "first/lantern", "#!/bin/sh\n");
    let second = program(home.dir.path(), "second/lantern", "#!/bin/sh\n# a development build\n");
    let data = home.dir.path().join("data");
    let installed = Turns::install(&data, &first).unwrap();
    let status = installed.set_outside(&home.home(), true).unwrap();
    installed.set_outside_runner(&home.home(), &status.runners[0].id, true).unwrap();
    let written = ["outside/session.sh", "outside/ask.sh", "outside/env.sh", "outside/gradlew", "outside/bin/cargo/cargo"];
    let all = || written.map(|f| read(&data.join(f)).unwrap());
    let (scripts, settings, line) = (all(), read(&home.settings()), read(&env));

    let dev = Turns::install(&data, &second).unwrap();
    dev.sync_outside(&home.home());
    assert_eq!((all(), read(&home.settings()), read(&env)), (scripts.clone(), settings.clone(), line.clone()));
    assert!(dev.outside_status(&home.home()).notes.iter().any(|n| n.contains("first/lantern")), "{:?}", dev.outside_status(&home.home()));
    // Lines taken out by hand are the first one's to put back.
    std::fs::write(&env, "").unwrap();
    dev.sync_outside(&home.home());
    assert_eq!(read(&env).as_deref(), Some(""));
    installed.sync_outside(&home.home());
    assert_eq!(read(&env), line);

    // One with a folder of its own has its own switch, which is off.
    let apart = Turns::install(&home.dir.path().join("other data"), &second).unwrap();
    apart.sync_outside(&home.home());
    assert_eq!((read(&home.settings()), read(&env)), (settings, line));

    std::fs::remove_file(&first).unwrap();
    Turns::install(&data, &second).unwrap();
    assert!(read(&data.join("outside/ask.sh")).unwrap().contains("second/lantern"));
}

/// The owner's program built again where it was: it is no longer the one the scripts start, so the Lantern that is open
/// looks after them from then on, with the ticks as they were.
#[test]
fn an_open_lantern_takes_over_from_a_rebuilt_owner() {
    let home = Home::new();
    std::fs::create_dir_all(home.home().join(".claude")).unwrap();
    let env = home.runner("actions-runner", None);
    let first = program(home.dir.path(), "first/lantern", "#!/bin/sh\n");
    let second = program(home.dir.path(), "second/lantern", "#!/bin/sh\n# the one that is open\n");
    let data = home.dir.path().join("data");
    let owner = Turns::install(&data, &first).unwrap();
    let status = owner.set_outside(&home.home(), true).unwrap();
    owner.set_outside_runner(&home.home(), &status.runners[0].id, true).unwrap();
    let open = Turns::install(&data, &second).unwrap();
    let ask = || read(&data.join("outside/ask.sh")).unwrap();
    let (scripts, line) = (ask(), read(&env));
    open.tend_outside(&home.home());
    assert_eq!(ask(), scripts, "taken from an owner that is still there");

    program(home.dir.path(), "first/lantern", "#!/bin/sh\n# built again\n");
    open.tend_outside(&home.home());
    assert!(ask().contains("second/lantern"), "{}", ask());
    let status = open.outside_status(&home.home());
    assert!(status.runners[0].ticked && status.notes.iter().all(|n| !n.contains("Another copy")), "{status:?}");
    assert_eq!(read(&env), line);
}

/// The owner updated in place, and started again: the scripts are written for what it is now.
#[test]
fn an_updated_owner_claims_the_switch_again() {
    let home = Home::new();
    std::fs::create_dir_all(home.home().join(".claude")).unwrap();
    let exe = program(home.dir.path(), "app/lantern", "#!/bin/sh\n");
    let data = home.dir.path().join("data");
    Turns::install(&data, &exe).unwrap().set_outside(&home.home(), true).unwrap();
    let was = read(&data.join("outside/ask.sh")).unwrap();
    program(home.dir.path(), "app/lantern", "#!/bin/sh\n# updated\n");
    let updated = Turns::install(&data, &exe).unwrap();
    assert_ne!(read(&data.join("outside/ask.sh")).unwrap(), was);
    assert!(updated.outside_status(&home.home()).notes.iter().all(|n| !n.contains("Another copy")));
}

/// Taken over while it was being updated, the one that had the switch has it again when it starts. A copy where the user
/// switched it on keeps it.
#[test]
fn an_owner_that_was_taken_over_from_gets_the_switch_back_when_it_starts() {
    let home = Home::new();
    std::fs::create_dir_all(home.home().join(".claude")).unwrap();
    let installed = program(home.dir.path(), "installed/lantern", "#!/bin/sh\n");
    let dev = program(home.dir.path(), "dev/lantern", "#!/bin/sh\n# a development build\n");
    let data = home.dir.path().join("data");
    let ask = || read(&data.join("outside/ask.sh")).unwrap();
    Turns::install(&data, &installed).unwrap().set_outside(&home.home(), true).unwrap();
    let open = Turns::install(&data, &dev).unwrap();

    // Replaced by an update, and not started yet.
    program(home.dir.path(), "installed/lantern", "#!/bin/sh\n# updated\n");
    open.tend_outside(&home.home());
    assert!(ask().contains("dev/lantern"), "{}", ask());
    // Built again meanwhile, and started again: still only in the other's place.
    program(home.dir.path(), "dev/lantern", "#!/bin/sh\n# built again\n");
    Turns::install(&data, &dev).unwrap();
    let updated = Turns::install(&data, &installed).unwrap();
    assert!(ask().contains("installed/lantern"), "{}", ask());
    assert!(updated.outside_status(&home.home()).notes.iter().all(|n| !n.contains("Another copy")));
    // And it is the first one's again, as before any of this.
    let open = Turns::install(&data, &dev).unwrap();
    assert!(ask().contains("installed/lantern"), "{}", ask());

    open.set_outside(&home.home(), true).unwrap();
    Turns::install(&data, &installed).unwrap();
    assert!(ask().contains("dev/lantern"), "switched on there, it stays: {}", ask());
}

/// Lantern's program deleted, everything else left: every stand-in runs its tool and every hook says nothing.
#[test]
fn a_deleted_program_lets_every_job_run() {
    let home = Home::new();
    std::fs::create_dir_all(home.home().join(".claude")).unwrap();
    let cargo = program(home.dir.path(), "tools/cargo", TOOL);
    let exe = program(home.dir.path(), "app/lantern", "#!/bin/sh\nexit 2\n");
    let data = home.dir.path().join("data");
    let turns = Turns::install(&data, &exe).unwrap();
    turns.set_outside(&home.home(), true).unwrap();
    std::fs::remove_file(&exe).unwrap();
    let path = format!("{}:/usr/bin:/bin", cargo.parent().unwrap().display());
    for stand_in in ["outside/bin/cargo/cargo", "bin/cargo/cargo"] {
        assert_passes_on(&data.join(stand_in), None, &path);
    }
    for gradlew in ["outside/gradlew", "gradlew"] {
        assert_passes_on(&data.join(gradlew), Some(&cargo), &path);
    }
    let run = |program: &Path| {
        let mut child = Command::new(program).env_clear().env("PATH", &path).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().unwrap();
        let _ = std::io::Write::write_all(&mut child.stdin.take().unwrap(), br#"{"session_id":"s1","permission_mode":"auto","tool_input":{"command":"cargo build"}}"#);
        child.wait_with_output().unwrap()
    };
    for hook in [turns.outside_session(), turns.outside_ask(), turns.hook_script()] {
        let out = run(&hook);
        assert!(out.status.success() && out.stdout.is_empty() && out.stderr.is_empty(), "{hook:?}: {out:?}");
    }
}

/// What was written works as it stands, in a folder with a space and a quote in its name.
#[test]
fn what_it_wrote_gives_the_stand_ins() {
    let home = Home::new();
    std::fs::create_dir_all(home.home().join(".claude")).unwrap();
    let env = home.runner("actions-runner", None);
    let cargo = home.write("tools/cargo", "#!/bin/sh\necho \"${LANTERN_TURN_OUTSIDE-unmarked}\"\n");
    std::fs::set_permissions(&cargo, std::fs::Permissions::from_mode(0o755)).unwrap();
    home.on().unwrap();
    let stand_ins = home.dir.path().join("app's data/outside/bin/cargo");
    // The mark the script gives Lantern's program isn't passed on to the tool.
    let ran = Command::new(stand_ins.join("cargo")).arg("build").env_remove("LANTERN_TURN_OUTSIDE").env("PATH", format!("{}:/usr/bin:/bin", home.home().join("tools").display())).output().unwrap();
    assert_eq!(String::from_utf8_lossy(&ran.stdout), "unmarked\n", "{ran:?}");
    let which = |bash_env: &str| {
        let path = format!("{}:/usr/bin:/bin", home.home().join("tools").display());
        let out = Command::new("/bin/bash").args(["-eo", "pipefail", "-c", "command -v cargo"]).env_clear().env("PATH", path).env("BASH_ENV", bash_env).output().unwrap();
        String::from_utf8(out.stdout).unwrap()
    };
    // The runner's way in.
    let line = read(&env).unwrap();
    assert_eq!(which(line.trim_end().strip_prefix("BASH_ENV=").unwrap()), format!("{}/cargo\n", stand_ins.display()));
    // Claude Code's way in: its hook writes to the file the chat's commands read.
    let theirs = home.home().join("session-env.sh");
    let mut hook = Command::new("/bin/sh").args(["-c", &home.ours("SessionStart")[0]]).env("CLAUDE_ENV_FILE", &theirs).env_remove("LANTERN_TURN_OWN").env_remove("LANTERN_TURN_CHAT").env_remove("LANTERN_TURN_PATH").stdin(Stdio::piped()).spawn().unwrap();
    std::io::Write::write_all(&mut hook.stdin.take().unwrap(), br#"{"session_id":"s1"}"#).unwrap();
    assert!(hook.wait().unwrap().success());
    assert_eq!(which(theirs.to_str().unwrap()), format!("{}/cargo\n", stand_ins.display()));
}

/// What was written, run as Claude Code and the runner run it, with Lantern's folder deleted: it says and does nothing.
#[test]
fn with_lanterns_folder_gone_what_it_wrote_does_nothing() {
    let home = Home::new();
    std::fs::create_dir_all(home.home().join(".claude")).unwrap();
    let env = home.runner("actions-runner", None);
    home.on().unwrap();
    let commands = [home.ours("SessionStart"), home.ours("PreToolUse")].concat();
    let bash_env = read(&env).unwrap().trim_end().strip_prefix("BASH_ENV=").unwrap().to_string();
    std::fs::remove_dir_all(home.dir.path().join("app's data")).unwrap();
    for command in commands {
        let out = Command::new("/bin/sh").args(["-c", &command]).stdin(Stdio::null()).output().unwrap();
        assert!(out.status.success() && out.stdout.is_empty() && out.stderr.is_empty(), "{command}: {out:?}");
    }
    let out = Command::new("/bin/bash").args(["-eo", "pipefail", "-c", "echo step"]).env_clear().env("BASH_ENV", bash_env).output().unwrap();
    assert_eq!((out.status.success(), out.stdout.as_slice(), out.stderr.as_slice()), (true, &b"step\n"[..], &b""[..]));
}
