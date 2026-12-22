//! The Ship card's plain rules, with nothing to run: which of the Mac and the phone a change needs, the version a build is for, and
//! how a commit's title is shown. Commit titles, file names and release notes come from the repository (and from anyone who
//! can push to it), so they are untrusted text: they are cleaned here before anything shows them.

use serde::Serialize;

/// What a set of changes needs released.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
pub struct Needs {
    /// The Mac app (a new Lantern to install).
    pub mac: bool,
    /// The phone app (a new TestFlight build).
    pub phone: bool,
}

impl Needs {
    pub fn or(self, other: Needs) -> Needs {
        Needs { mac: self.mac || other.mac, phone: self.phone || other.phone }
    }
    pub fn none(self) -> bool {
        !self.mac && !self.phone
    }
}

/// Where in the repository each kind of change lives (from the recipe): a path ending in `/` is a folder, any other is one file.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct PathRules {
    pub mac: Vec<String>,
    pub phone: Vec<String>,
    /// Changes here need both: a new request, push or setting between the two, and the phone half does nothing until that Mac is installed.
    pub both: Vec<String>,
}

fn matches(path: &str, rule: &str) -> bool {
    if rule.ends_with('/') { path.starts_with(rule) } else { path == rule }
}

/// What the changed `files` need. `both` wins over the folder a file is in; a file in none of them needs nothing (docs, scripts,
/// workflows).
pub fn needs_of<'a>(files: impl IntoIterator<Item = &'a str>, rules: &PathRules) -> Needs {
    let mut needs = Needs::default();
    for file in files {
        if rules.both.iter().any(|r| matches(file, r)) {
            needs.mac = true;
            needs.phone = true;
        } else if rules.mac.iter().any(|r| matches(file, r)) {
            needs.mac = true;
        } else if rules.phone.iter().any(|r| matches(file, r)) {
            needs.phone = true;
        }
    }
    needs
}

// MARK: - Versions

/// A release as GitHub lists it, for counting the versions held.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Rel {
    pub tag: String,
    pub draft: bool,
    pub prerelease: bool,
}

/// `X.Y.Z` from a tag named `<prefix>X.Y.Z`; None for anything else (a phone build's tag, a name with more or less).
pub fn parse_version(tag: &str, prefix: &str) -> Option<(u64, u64, u64)> {
    let rest = tag.strip_prefix(prefix)?;
    let mut parts = rest.split('.');
    let mut next = || -> Option<u64> {
        let p = parts.next()?;
        (!p.is_empty() && p.len() <= 9 && p.bytes().all(|b| b.is_ascii_digit())).then(|| p.parse().ok()).flatten()
    };
    let v = (next()?, next()?, next()?);
    parts.next().is_none().then_some(v)
}

/// The newest version anyone holds: a tag, or a published release (a prerelease too: a release marked bad still holds its number).
/// A draft holds none, since it is what gets replaced. The same rule as scripts/release/draft.mjs (they share the cases in
/// scripts/release/next-version.cases.json).
pub fn newest_held(tags: &[String], releases: &[Rel], prefix: &str) -> Option<(u64, u64, u64)> {
    tags.iter().map(String::as_str).chain(releases.iter().filter(|r| !r.draft).map(|r| r.tag.as_str())).filter_map(|t| parse_version(t, prefix)).max()
}

/// The version the next build is for: the newest held plus one patch. None when nothing is held.
pub fn next_version(tags: &[String], releases: &[Rel]) -> Option<String> {
    newest_held(tags, releases, "v").map(|(a, b, c)| format!("{a}.{b}.{}", c + 1))
}

/// The number the newest phone build has, from its tags (`<prefix>N`), whether or not the lane has pushed them.
pub fn newest_build(tags: &[String], prefix: &str) -> Option<u32> {
    tags.iter().filter_map(|t| t.strip_prefix(prefix)).filter(|n| !n.is_empty() && n.len() <= 9 && n.bytes().all(|b| b.is_ascii_digit())).filter_map(|n| n.parse().ok()).max()
}

/// The tag names in `git ls-remote --tags` output (`<sha>\trefs/tags/<name>`, with a `^{}` line for each annotated tag).
pub fn remote_tag_names(text: &str) -> Vec<String> {
    let mut names: Vec<String> = text.lines().filter_map(|l| l.split('\t').nth(1)).filter_map(|r| r.trim().strip_prefix("refs/tags/")).map(|n| n.trim_end_matches("^{}").to_string()).filter(|n| !n.is_empty()).collect();
    names.sort();
    names.dedup();
    names
}

/// A version as text, `X.Y.Z`: the only shape a placeholder may be filled with.
pub fn is_version(text: &str) -> bool {
    parse_version(text, "").is_some()
}

pub fn is_sha(text: &str) -> bool {
    text.len() == 40 && text.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

// MARK: - Commits

/// One commit that is worth telling the user about.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Change {
    pub sha: String,
    /// "feat", "fix", "perf", "revert", or "change" (a commit that changes the apps' code without saying so in its title).
    pub kind: String,
    /// The title with the "feat:" removed, cleaned for showing.
    pub title: String,
    pub needs: Needs,
}

/// Text from the repository as it may be shown: one line, no control characters (an escape sequence, a bidirectional override),
/// not long. Never trusted to be anything but words.
pub fn clean_text(text: &str, max: usize) -> String {
    let flat: String = text.chars().map(|c| if c.is_control() || matches!(c, '\u{200e}' | '\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}') { ' ' } else { c }).collect();
    let squeezed = flat.split_whitespace().collect::<Vec<_>>().join(" ");
    if squeezed.chars().count() <= max {
        squeezed
    } else {
        let cut: String = squeezed.chars().take(max.saturating_sub(1)).collect();
        format!("{}…", cut.trim_end())
    }
}

/// Code that ships in the apps. A commit that changes a file under one of these is a change worth a release, whatever its title says
/// (a refactor, a plain title, a chore): a version bump or a docs change touches other files and is not. A recipe's own folders can't
/// be used for this, since the Mac's paths include files (Cargo.toml, tauri.conf.json) that every version bump changes.
const CODE_PATHS: [&str; 2] = ["src-tauri/src/", "apple/"];

/// Whether a changed file is part of what ships in an app. A test (a `Tests` or `tests` folder, a file called `…Tests.swift` outside a Sources folder, the
/// apple/ folder of a test target like `apple/LanternTests/`), the App Store text and pictures (apple/fastlane/metadata and
/// screenshots) and the notes and docs under apple/ (`.md` files, apple/docs/) change nothing a person using the app gets, so they never
/// ask for a release by themselves, and a feat or fix that only touched them asks for none. Nothing else is left out: a `.txt` or `.html`
/// under apple/ is bundled into the app, and a Rust test written inside a source file can't be told apart by its name.
pub fn ships(file: &str) -> bool {
    let parts: Vec<&str> = file.split('/').collect();
    let (name, dirs) = parts.split_last().map_or(("", &parts[..0]), |(n, d)| (*n, d));
    let test_dir = dirs.iter().any(|d| matches!(*d, "Tests" | "tests")) || (dirs.len() >= 2 && dirs[0] == "apple" && dirs[1].ends_with("Tests"));
    // A file called …Tests.swift counts only outside Sources/: the protocol's generated RemoteMergeTests.swift and RemoteThreadTests.swift ship.
    let test_file = name.ends_with("Tests.swift") && !dirs.contains(&"Sources");
    let apple = dirs.first() == Some(&"apple");
    let not_the_app = apple && (name.ends_with(".md") || file.starts_with("apple/docs/") || file.starts_with("apple/fastlane/metadata/") || file.starts_with("apple/fastlane/screenshots/"));
    !(test_dir || test_file || not_the_app)
}

/// "feat", "fix", "perf" or "revert", and what follows `feat:` / `fix(scope)!:`, for a commit subject that is one (a revert made by
/// git has the title `Revert "…"`); None for anything else (a chore, a docs change, a version bump, a plain title).
pub fn typed_change(subject: &str) -> Option<(&'static str, &str)> {
    if let Some(rest) = subject.strip_prefix("Revert \"") {
        return Some(("revert", rest.strip_suffix('"').unwrap_or(rest)));
    }
    for kind in ["feat", "fix", "perf", "revert"] {
        let Some(rest) = subject.strip_prefix(kind) else { continue };
        let rest = match rest.strip_prefix('(') {
            Some(scoped) => scoped.split_once(')').map(|(_, after)| after)?,
            None => rest,
        };
        let rest = rest.strip_prefix('!').unwrap_or(rest);
        if let Some(title) = rest.strip_prefix(": ") {
            return Some((kind, title));
        }
    }
    None
}

/// Reads `git log --reverse --format=%x1e%H%x1f%s --name-only` (a record per commit: the id, the subject, then its files).
/// Kept, oldest first: feat, fix, perf and revert commits, and any other commit that changes code the apps ship (CODE_PATHS), as a
/// "change". Each says what it needs by the files it changed.
pub fn parse_log(text: &str, rules: &PathRules) -> Vec<Change> {
    let mut out = Vec::new();
    for record in text.split('\u{1e}').filter(|r| !r.trim().is_empty()) {
        let (head, files) = record.split_once('\n').unwrap_or((record, ""));
        let Some((sha, subject)) = head.split_once('\u{1f}') else { continue };
        let sha = sha.trim();
        if !is_sha(sha) {
            continue;
        }
        let files: Vec<&str> = files.lines().map(str::trim).filter(|l| !l.is_empty() && ships(l)).collect();
        let subject = subject.trim();
        let (kind, title) = match typed_change(subject) {
            Some(found) => found,
            None if files.iter().any(|f| CODE_PATHS.iter().any(|p| f.starts_with(p))) => ("change", subject),
            None => continue,
        };
        let needs = needs_of(files.iter().copied(), rules);
        out.push(Change { sha: sha.to_string(), kind: kind.to_string(), title: clean_text(title, 140), needs });
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rules() -> PathRules {
        PathRules {
            mac: vec!["src-tauri/".into(), "src/".into()],
            phone: vec!["apple/".into()],
            both: vec!["src-tauri/src/remote/protocol.rs".into(), "src-tauri/src/remote/notifier.rs".into(), "src-tauri/src/remote/gateway.rs".into()],
        }
    }
    fn needs(files: &[&str]) -> Needs {
        needs_of(files.iter().copied(), &rules())
    }
    const MAC: Needs = Needs { mac: true, phone: false };
    const PHONE: Needs = Needs { mac: false, phone: true };
    const BOTH: Needs = Needs { mac: true, phone: true };

    #[test]
    fn apple_only_needs_testflight_and_not_the_mac() {
        assert_eq!(needs(&["apple/Lantern/Home/HomeView.swift", "apple/LanternKit/Sources/LanternView/Home.swift"]), PHONE);
    }

    #[test]
    fn src_tauri_or_src_needs_the_mac_and_not_the_phone() {
        assert_eq!(needs(&["src-tauri/src/lib.rs"]), MAC);
        assert_eq!(needs(&["src/App.tsx"]), MAC);
    }

    #[test]
    fn a_change_to_protocol_notifier_or_gateway_needs_both() {
        for f in ["src-tauri/src/remote/protocol.rs", "src-tauri/src/remote/notifier.rs", "src-tauri/src/remote/gateway.rs"] {
            assert_eq!(needs(&[f]), BOTH, "{f}");
        }
    }

    #[test]
    fn changes_on_both_sides_need_both_and_unrelated_files_need_nothing() {
        assert_eq!(needs(&["src/App.tsx", "apple/Lantern/RootView.swift"]), BOTH);
        assert!(needs(&["docs/notes.md", "scripts/release/draft.mjs", ".github/workflows/ci.yml", "README.md"]).none());
        assert!(needs(&[]).none());
    }

    #[test]
    fn a_folder_rule_is_a_folder_not_a_prefix_of_a_name() {
        assert!(needs(&["src-tauri-evil/x.rs", "srcs/a.ts", "apple-notes/a.md", "applesauce"]).none());
        // A file rule is that file only.
        assert!(needs(&["src-tauri/src/remote/protocol.rs.bak", "src-tauri/src/remote/protocol.rs/x"]).mac);
        assert!(!needs(&["src-tauri/src/remote/protocol.rs.bak"]).phone);
    }

    #[test]
    fn next_version_follows_the_cases_the_ci_script_is_tested_with() {
        let cases: serde_json::Value = serde_json::from_str(include_str!("../../../scripts/release/next-version.cases.json")).unwrap();
        for case in cases.as_array().unwrap() {
            let tags: Vec<String> = case["tags"].as_array().unwrap().iter().map(|t| t.as_str().unwrap().to_string()).collect();
            let releases: Vec<Rel> = case["releases"].as_array().map(|a| a.iter().map(|r| Rel { tag: r["tag"].as_str().unwrap().into(), draft: r["draft"].as_bool().unwrap(), prerelease: r["prerelease"].as_bool().unwrap() }).collect()).unwrap_or_default();
            let want = case["next"].as_str().map(str::to_string);
            assert_eq!(next_version(&tags, &releases), want, "{}", case["name"]);
        }
    }

    #[test]
    fn tests_store_text_and_docs_under_apple_are_not_a_change_worth_a_release() {
        for f in [
            "apple/LanternKit/Tests/LanternViewTests/ShipTests.swift",
            "apple/LanternKit/Tests/LanternLinkTests/Helpers.swift",
            "apple/LanternTests/ThemeTests.swift",
            "apple/LanternTests/Fixture.swift",
            "apple/LanternTweaks/Tests/LanternTweaksTests/WireTests.swift",
            "src-tauri/src/ship/tests/lock.rs",
            "src-tauri/tests/api.rs",
            "apple/fastlane/metadata/en-US/release_notes.txt",
            "apple/fastlane/screenshots/en-US/a.png",
            "apple/docs/design.md",
            "apple/LanternTweaks/README.md",
        ] {
            assert!(!ships(f), "{f}");
        }
        // What is left counted: code, resources bundled into the app (a .txt, an .html), the Fastfile, a test written without its marker,
        // and a name that only looks like a test folder.
        for f in [
            "apple/Lantern/Ship/ShipCard.swift",
            "apple/LanternKit/Sources/LanternView/Home.swift",
            "apple/LanternKit/Sources/LanternProtocol/Generated/RemoteMergeTests.swift",
            "apple/LanternKit/Sources/LanternProtocol/Generated/RemoteThreadTests.swift",
            "apple/Lantern/Chat/Diagram/mermaid-LICENSE.txt",
            "apple/Lantern/Chat/Diagram/diagram-renderer.html",
            "apple/fastlane/Fastfile",
            "apple/project.yml",
            "apple/LanternKit/Sources/LanternTestSupport/FakeMac.swift",
            "apple/Lantern/Ship/ShipCardTest.swift",
            "src-tauri/src/ship/lock.rs",
            "src-tauri/src/ship/lock_tests.rs",
            "src-tauri/src/contests/a.rs",
            "src/App.tsx",
            "src/components/ShipCard.test.tsx",
        ] {
            assert!(ships(f), "{f}");
        }
        let sha = "a".repeat(40);
        let log = |subject: &str, files: &str| format!("\u{1e}{sha}\u{1f}{subject}\n{files}\n");
        // A plain title that only touched tests, store text or docs isn't listed; one that touched code too still is, needing what the code needs.
        assert!(parse_log(&log("tidy the tests", "apple/LanternKit/Tests/LanternLinkTests/PairingLinkTests.swift\nsrc-tauri/src/ship/tests/lock.rs"), &rules()).is_empty());
        assert!(parse_log(&log("new words", "apple/fastlane/metadata/en-US/release_notes.txt\napple/README.md"), &rules()).is_empty());
        let mixed = parse_log(&log("tidy the card", "apple/LanternKit/Tests/LanternLinkTests/PairingLinkTests.swift\nsrc-tauri/src/ship/lock.rs"), &rules());
        assert_eq!((mixed.len(), mixed[0].needs), (1, MAC), "{mixed:?}");
        // A fix whose only files were tests is still a fix in the list, but it asks for no release.
        let fix = parse_log(&log("fix: a flaky test", "apple/LanternKit/Tests/LanternLinkTests/PairingLinkTests.swift"), &rules());
        assert_eq!((fix.len(), fix[0].kind.as_str(), fix[0].needs.none()), (1, "fix", true), "{fix:?}");
    }

    #[test]
    fn the_newest_phone_build_is_read_from_its_tags_as_a_number() {
        let tags: Vec<String> = ["mobile-build-0.1.0-9", "mobile-build-0.1.0-143", "mobile-build-0.1.0-x", "mobile-build-0.1.0-", "v0.1.190"].iter().map(|s| s.to_string()).collect();
        assert_eq!(newest_build(&tags, "mobile-build-0.1.0-"), Some(143));
        assert_eq!(newest_build(&[], "mobile-build-0.1.0-"), None);
    }

    #[test]
    fn only_a_plain_version_or_commit_id_may_fill_a_placeholder() {
        assert!(is_version("0.1.191"));
        for bad in ["0.1", "0.1.191-rc", "v0.1.191", "0.1.191; rm -rf ~", "", "1.2.3.4", "-1.2.3", "0.1.$(id)"] {
            assert!(!is_version(bad), "{bad}");
        }
        assert!(is_sha(&"a".repeat(40)));
        assert!(!is_sha("main") && !is_sha(&"A".repeat(40)) && !is_sha(&"a".repeat(39)));
    }

    #[test]
    fn a_title_is_one_clean_short_line() {
        assert_eq!(clean_text("a\u{1b}[31mred\u{1b}[0m \n\t  line", 80), "a [31mred [0m line");
        assert_eq!(clean_text("looks \u{202e}safe", 80), "looks safe");
        let long = "word ".repeat(100);
        let cut = clean_text(&long, 20);
        assert!(cut.chars().count() <= 20 && cut.ends_with('…'));
        assert_eq!(clean_text("   ", 10), "");
    }

    #[test]
    fn only_feat_and_fix_commits_are_listed_with_their_titles_and_what_each_needs() {
        let sha = |c: char| c.to_string().repeat(40);
        let log = format!(
            "\u{1e}{a}\u{1f}feat: Threads line progress\nsrc/App.tsx\napple/Lantern/RootView.swift\n\u{1e}{b}\u{1f}chore: release 0.1.190\npackage.json\n\u{1e}{c}\u{1f}fix(remote)!: a note that\u{1b}[31m arrives\nsrc-tauri/src/remote/gateway.rs\n\u{1e}{d}\u{1f}docs: words\nREADME.md\n\u{1e}{e}\u{1f}feature: not one\nsrc/x.ts\n\u{1e}{f}\u{1f}fix: apple only\napple/A.swift\n",
            a = sha('a'),
            b = sha('b'),
            c = sha('c'),
            d = sha('d'),
            e = sha('e'),
            f = sha('f')
        );
        let got = parse_log(&log, &rules());
        let summary: Vec<(String, String, Needs)> = got.iter().map(|c| (c.kind.clone(), c.title.clone(), c.needs)).collect();
        assert_eq!(summary, vec![("feat".into(), "Threads line progress".into(), BOTH), ("fix".into(), "a note that [31m arrives".into(), BOTH), ("fix".into(), "apple only".into(), PHONE)]);
        assert_eq!(got[0].sha, sha('a'));
    }

    #[test]
    fn perf_and_revert_commits_are_listed_and_so_is_any_commit_that_changes_the_apps_code() {
        let sha = |c: char| c.to_string().repeat(40);
        let rec = |c: char, subject: &str, file: &str| format!("\u{1e}{}\u{1f}{subject}\n{file}\n", sha(c));
        let log = [
            rec('a', "perf(list): faster", "src/List.tsx"),
            rec('b', "revert: take the card out", "apple/Lantern/Card.swift"),
            rec('c', "Revert \"feat: the card\"", "src-tauri/src/ship/mod.rs"),
            rec('d', "refactor: the status", "src-tauri/src/ship/status.rs"),
            rec('e', "Make the card quieter", "apple/Lantern/Ship/ShipView.swift"),
            rec('f', "chore: release 0.1.190", "src-tauri/Cargo.toml"),
            rec('g', "docs: words", "docs/a.md"),
            rec('h', "ci: a workflow", ".github/workflows/ci.yml"),
            rec('i', "test: more", "src/App.test.tsx"),
        ]
        .concat();
        let got: Vec<(String, String, Needs)> = parse_log(&log, &rules()).iter().map(|c| (c.kind.clone(), c.title.clone(), c.needs)).collect();
        assert_eq!(
            got,
            vec![
                ("perf".into(), "faster".into(), MAC),
                ("revert".into(), "take the card out".into(), PHONE),
                ("revert".into(), "feat: the card".into(), MAC),
                ("change".into(), "refactor: the status".into(), MAC),
                ("change".into(), "Make the card quieter".into(), PHONE),
            ]
        );
    }

    #[test]
    fn the_tags_origin_has_are_read_from_ls_remote_without_the_peeled_lines_twice() {
        let text = "1111111111111111111111111111111111111111\trefs/tags/v0.1.190\n2222222222222222222222222222222222222222\trefs/tags/v0.1.190^{}\n3333333333333333333333333333333333333333\trefs/tags/mobile-build-0.1.0-142\nnoise\n";
        assert_eq!(remote_tag_names(text), vec!["mobile-build-0.1.0-142".to_string(), "v0.1.190".to_string()]);
        assert!(remote_tag_names("").is_empty());
    }

    #[test]
    fn a_log_with_a_broken_record_skips_it_and_reads_the_rest() {
        let log = format!("\u{1e}not a commit\nsrc/x\n\u{1e}{}\u{1f}fix: fine\nsrc/App.tsx\n\u{1e}{}\u{1f}fix: bad id\n", "a".repeat(40), "zz");
        let got = parse_log(&log, &rules());
        assert_eq!(got.len(), 1);
        assert_eq!(got[0].title, "fine");
    }
}
