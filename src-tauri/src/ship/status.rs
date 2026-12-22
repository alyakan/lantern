//! What the Ship card shows: the project's state against its recipe. What is on main since each side's last release (feat, fix, perf
//! and revert commits, and any commit that changes the apps' code, with what each needs), the numbers the next release gets, the draft CI has built for it, what is published, and what is
//! installed on this Mac.
//!
//! Everything is read, never changed: `git fetch` (no pruning, so no local branch or tag is lost) and reads of GitHub. The
//! commands go through a `Probe`, so tests answer them from a script and nothing here calls the real `gh` unless the app does.

use super::recipe::{self, Recipe, TrackInfo};
use super::rules::{self, clean_text, Change, Needs, Rel};
use serde::Serialize;
use serde_json::Value;
use std::collections::HashSet;
use std::path::Path;
use std::time::Duration;

/// How a read command is run: the program, its arguments, the folder, and how long it may take. The answer is what it printed.
pub trait Probe: Send + Sync {
    fn run(&self, folder: &Path, program: &str, args: &[&str], timeout: Duration) -> Result<String, String>;
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum DraftState {
    /// Nothing is needed from the Mac, or CI has not started on this commit yet.
    None,
    Building,
    Ready,
    Failed,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Draft {
    pub state: DraftState,
    /// The version it is for, as CI names it.
    pub version: Option<String>,
    /// A link to the CI run (or the draft), for the person to open. Always a github.com link.
    pub url: Option<String>,
    /// A line for the person: "Building 0.1.191", "CI failed".
    pub note: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub title: String,
    /// The commit id of origin/main: what a release ships.
    pub head: Option<String>,
    /// The newest version anyone holds (a tag, or a published release, even one held back).
    pub last_version: Option<String>,
    /// The version people get from the updater now: the newest published release that is not held back.
    pub published: Option<String>,
    /// The version of the build before the newest, which a rollback goes back to.
    pub previous: Option<String>,
    pub next_version: Option<String>,
    pub next_build: Option<u32>,
    /// True when the build number came from tags alone (the recipe isn't trusted, so TestFlight wasn't asked).
    pub build_from_tags: bool,
    pub changes: Vec<Change>,
    /// More commits than are listed (the list is cut at a hundred).
    pub more_changes: bool,
    pub needs: Needs,
    pub draft: Draft,
    /// Things that went wrong reading, in words (no network, no gh sign-in).
    pub problems: Vec<String>,
}

const LOG_LIMIT: usize = 100;
const READ: Duration = Duration::from_secs(30);
const FETCH: Duration = Duration::from_secs(90);

fn releases_of(json: &str) -> Result<Vec<Value>, String> {
    let v: Value = serde_json::from_str(json).map_err(|_| "GitHub's list of releases wasn't readable".to_string())?;
    v.as_array().cloned().ok_or_else(|| "GitHub's list of releases wasn't a list".to_string())
}

fn rel_of(v: &Value) -> Option<Rel> {
    Some(Rel { tag: v.get("tag_name")?.as_str()?.to_string(), draft: v.get("draft")?.as_bool()?, prerelease: v.get("prerelease").and_then(Value::as_bool).unwrap_or(false) })
}

/// A github.com link and nothing else: what a release or a run points at is data from the network.
fn github_link(url: &str) -> Option<String> {
    (url.starts_with("https://github.com/") && !url.chars().any(|c| c.is_control() || c.is_whitespace()) && url.len() < 300).then(|| url.to_string())
}

const ASSETS: [&str; 4] = [".dmg", ".app.tar.gz", ".app.tar.gz.sig", "latest.json"];

fn assets_complete(release: &Value) -> bool {
    let names: Vec<&str> = release.get("assets").and_then(Value::as_array).map(|a| a.iter().filter_map(|x| x.get("name")?.as_str()).collect()).unwrap_or_default();
    ASSETS.iter().all(|suffix| names.iter().any(|n| n.ends_with(suffix)))
}

/// What the builds a hand-pushed tag started for this commit say about its draft: the same rule as `tagBuildOf` in
/// scripts/release/draft.mjs, so the card never says Ready for a draft that publishing then refuses.
#[derive(Debug, Clone, PartialEq)]
enum TagGate {
    /// No such build, or each ended well, or was refused before it built anything (a draft of the tag was already there).
    Clear,
    /// One is still building: the dmg in the draft is replaced by the notarized one in its last steps.
    Running(Option<String>),
    /// One ended any other way: it may have been building over this draft. For a person to publish by hand.
    Blocked(Option<String>, String),
    /// They couldn't be read.
    Unknown(String),
}

/// Whether a tag build that failed was the release job's check that refused because a draft or a published release of its tag was
/// already there (`draft.mjs tag-clear`): it built nothing, so it says nothing about the draft. Only that step failed.
fn refused_before_building(probe: &dyn Probe, folder: &Path, recipe: &Recipe, id: u64) -> bool {
    let id = id.to_string();
    let Ok(text) = probe.run(folder, "gh", &["run", "view", &id, "--repo", &recipe.repo, "--json", "jobs"], READ) else { return false };
    let Some(jobs) = serde_json::from_str::<Value>(&text).ok().and_then(|v| v.get("jobs").and_then(Value::as_array).cloned()) else { return false };
    let steps: Vec<&Value> = jobs.iter().flat_map(|j| j.get("steps").and_then(Value::as_array).into_iter().flatten()).collect();
    let failed: Vec<&&Value> = steps.iter().filter(|s| s.get("conclusion").and_then(Value::as_str) == Some("failure")).collect();
    let no_job_failed = jobs.iter().all(|j| j.get("conclusion").and_then(Value::as_str) != Some("failure") || j.get("steps").and_then(Value::as_array).is_some_and(|st| st.iter().any(|s| s.get("conclusion").and_then(Value::as_str) == Some("failure"))));
    no_job_failed && !failed.is_empty() && failed.iter().all(|s| s.get("name").and_then(Value::as_str).is_some_and(|n| n.starts_with("No draft")))
}

fn tag_gate(probe: &dyn Probe, folder: &Path, recipe: &Recipe, head: &str, version: &str) -> TagGate {
    let args = ["run", "list", "--repo", &recipe.repo, "--workflow", &recipe.workflow, "--commit", head, "--limit", "20", "--json", "databaseId,headSha,status,conclusion,url,event,headBranch"];
    let text = match probe.run(folder, "gh", &args, READ) {
        Ok(t) => t,
        Err(e) => return TagGate::Unknown(clean_text(&e, 120)),
    };
    let Some(runs) = serde_json::from_str::<Value>(&text).ok().and_then(|v| v.as_array().cloned()) else { return TagGate::Unknown("the list wasn't readable".into()) };
    let field = |r: &Value, k: &str| r.get(k).and_then(Value::as_str).map(str::to_string);
    let tag = format!("v{version}");
    let mine: Vec<&Value> = runs.iter().filter(|r| field(r, "headSha").as_deref() == Some(head) && field(r, "event").as_deref() == Some("push") && field(r, "headBranch").as_deref() == Some(tag.as_str())).collect();
    let url = |r: &Value| field(r, "url").and_then(|u| github_link(&u));
    if let Some(r) = mine.iter().find(|r| field(r, "status").as_deref() != Some("completed")) {
        return TagGate::Running(url(r));
    }
    for r in mine {
        let conclusion = field(r, "conclusion").unwrap_or_default();
        if conclusion == "success" || r.get("databaseId").and_then(Value::as_u64).is_some_and(|id| refused_before_building(probe, folder, recipe, id)) {
            continue;
        }
        return TagGate::Blocked(url(r), if conclusion.is_empty() { "did not finish".into() } else { clean_text(&conclusion, 30) });
    }
    TagGate::Clear
}

/// The state of the Mac's draft for `head`: from the CI runs of the release workflow for that commit and the draft they make.
fn draft_state(releases: &[Value], runs: &[Value], head: &str, next: &Option<String>, needs_mac: bool, gate: &TagGate) -> Draft {
    let none = |note: &str| Draft { state: DraftState::None, version: next.clone(), url: None, note: note.into() };
    if !needs_mac {
        return none("The Mac needs no new release.");
    }
    let Some(version) = next.clone() else { return none("The next version isn't known.") };
    let tag = format!("v{version}");
    let draft = releases.iter().find(|r| r.get("draft").and_then(Value::as_bool) == Some(true) && r.get("tag_name").and_then(Value::as_str) == Some(tag.as_str()) && r.get("target_commitish").and_then(Value::as_str) == Some(head));
    let run = runs.iter().find(|r| r.get("headSha").and_then(Value::as_str) == Some(head));
    let run_url = run.and_then(|r| r.get("url")?.as_str()).and_then(github_link);
    let finished = |r: &Value| r.get("status").and_then(Value::as_str) == Some("completed");
    let ok = |r: &Value| r.get("conclusion").and_then(Value::as_str) == Some("success");
    match (draft, run) {
        // Ready for main's build, but a build the tag started for this commit says otherwise: publishing would refuse, so it isn't offered.
        (Some(_), Some(r)) if finished(r) && ok(r) && *gate != TagGate::Clear => match gate {
            TagGate::Running(u) => Draft { state: DraftState::Building, version: Some(version.clone()), url: u.clone().or(run_url), note: format!("A build the tag v{version} started is still running, and it is making this draft.") },
            TagGate::Blocked(u, how) => Draft { state: DraftState::Failed, version: Some(version.clone()), url: u.clone().or(run_url), note: format!("A build the tag v{version} started ended with \"{how}\", so the draft may be half made. Look at it, and publish by hand if it is right.") },
            TagGate::Unknown(why) => Draft { state: DraftState::Building, version: Some(version.clone()), url: run_url, note: format!("Couldn't check the builds the tag v{version} started: {why}") },
            TagGate::Clear => unreachable!(),
        },
        (Some(d), Some(r)) if finished(r) && ok(r) && assets_complete(d) => Draft { state: DraftState::Ready, version: Some(version.clone()), url: d.get("html_url").and_then(Value::as_str).and_then(github_link).or(run_url), note: format!("Mac {version} is built, signed and ready.") },
        (_, Some(r)) if finished(r) && !ok(r) => Draft { state: DraftState::Failed, version: Some(version), url: run_url, note: "CI could not build the Mac release.".into() },
        (_, Some(r)) if !finished(r) => Draft { state: DraftState::Building, version: Some(version.clone()), url: run_url, note: format!("CI is building {version}.") },
        // The run says success but the draft isn't there whole yet (the release step is still uploading), or no run found for this commit.
        (_, Some(_)) => Draft { state: DraftState::Building, version: Some(version.clone()), url: run_url, note: format!("{version} is being finished.") },
        (_, None) => none("CI hasn't started on the newest commit yet."),
    }
}

/// The phone's newest build numbers from a command that prints TestFlight's builds (`"version" : "142"` lines).
fn builds_from(text: &str) -> Vec<u32> {
    text.lines()
        .filter(|l| l.contains("\"version\""))
        .filter_map(|l| l.split('"').find(|p| !p.is_empty() && p.bytes().all(|b| b.is_ascii_digit())).and_then(|n| n.parse().ok()))
        .collect()
}

/// Reads the project's state against its recipe (see `gather_checked`, which also says whether the scripts here are main's).
pub fn gather(probe: &dyn Probe, folder: &Path, recipe: &Recipe, trusted: bool) -> Status {
    gather_checked(probe, folder, recipe, trusted).0
}

/// Reads the project's state against its recipe, and checks the scripts here against the commit it just read (`scripts_problem`).
/// `trusted` says whether the user trusted this exact recipe: only then is a recipe command (the phone's `latest`) run, and only
/// when the scripts are main's and clean: it is one of the scripts the person trusted, so an edited or added one is never run, not
/// even to read a build number. The second part is that problem, in words, for the caller to show and to refuse a start for.
pub fn gather_checked(probe: &dyn Probe, folder: &Path, recipe: &Recipe, trusted: bool) -> (Status, Option<String>) {
    let mut problems = Vec::new();
    let mut note = |what: String| problems.push(what);
    if let Err(e) = probe.run(folder, "git", &["fetch", "origin", "--tags", "--quiet"], FETCH) {
        note(format!("Couldn't fetch from origin: {}", clean_text(&e, 120)));
    }
    let head = probe.run(folder, "git", &["rev-parse", &recipe.base], READ).ok().map(|s| s.trim().to_string()).filter(|s| rules::is_sha(s));
    if head.is_none() {
        note(format!("{} isn't known here.", recipe.base));
    }
    let scripts = scripts_problem(probe, folder, recipe, head.as_deref().unwrap_or(&recipe.base));
    let local_tags: Vec<String> = probe.run(folder, "git", &["tag", "--list"], READ).map(|s| s.lines().map(|l| l.trim().to_string()).filter(|l| !l.is_empty()).collect()).unwrap_or_default();
    // The Mac's version counts the tags the remote has (as CI does): a tag only in this folder holds no number for anyone else. When
    // the remote can't be asked, the number is not guessed from this folder's tags.
    let (tags, remote_known) = match probe.run(folder, "git", &["ls-remote", "--tags", "origin"], FETCH) {
        Ok(text) => (rules::remote_tag_names(&text), true),
        Err(e) => {
            note(format!("Couldn't ask origin for its tags, so the next version isn't known: {}", clean_text(&e, 120)));
            (local_tags.clone(), false)
        }
    };
    // A phone build's tag is made here by the lane and pushed later (the last step): it counts as soon as it exists.
    let phone_tags: Vec<String> = tags.iter().chain(local_tags.iter()).cloned().collect();
    let releases_raw = match probe.run(folder, "gh", &["api", &format!("repos/{}/releases?per_page=100", recipe.repo)], READ) {
        Ok(text) => releases_of(&text).unwrap_or_else(|e| {
            note(e);
            Vec::new()
        }),
        Err(e) => {
            note(format!("Couldn't read the releases from GitHub: {}", clean_text(&e, 120)));
            Vec::new()
        }
    };
    let rels: Vec<Rel> = releases_raw.iter().filter_map(rel_of).collect();
    let mac_prefix = recipe.mac.as_ref().map_or("v", |m| m.tag_prefix.as_str());
    let newest = rules::newest_held(&tags, &rels, mac_prefix);
    let last_version = newest.map(|(a, b, c)| format!("{a}.{b}.{c}"));
    let next_version = if remote_known { rules::next_version(&tags, &rels) } else { None };
    // What the updater serves: GitHub's "latest" is the newest published release that is not a prerelease.
    let mut served: Vec<(u64, u64, u64)> = rels.iter().filter(|r| !r.draft && !r.prerelease).filter_map(|r| rules::parse_version(&r.tag, "v")).collect();
    served.sort();
    let published = served.last().map(|(a, b, c)| format!("{a}.{b}.{c}"));
    let previous = (served.len() >= 2).then(|| served[served.len() - 2]).map(|(a, b, c)| format!("{a}.{b}.{c}"));
    // The Mac's changes are the commits since its newest version, the phone's since its newest build's tag: each side needs a release
    // for what came after its own last one, not after the other's. One of the two lists holds the other (both end at the base), so
    // that one gives the order and each commit is marked by which of the two it is in.
    let phone_tag = recipe.phone.as_ref().and_then(|p| rules::newest_build(&phone_tags, &p.tag_prefix).map(|n| format!("{}{n}", p.tag_prefix)));
    let mut read_log = |range: String, since: &str| -> Option<Vec<Change>> {
        match probe.run(folder, "git", &["log", "--reverse", "--format=%x1e%H%x1f%s", "--name-only", &range], READ) {
            Ok(text) => Some(rules::parse_log(&text, &recipe.rules)),
            Err(e) => {
                note(format!("Couldn't list the changes since {since}: {}", clean_text(&e, 120)));
                None
            }
        }
    };
    let mac_log = match (&last_version, &head) {
        (Some(last), Some(_)) => read_log(format!("{mac_prefix}{last}..{}", recipe.base), &format!("{mac_prefix}{last}")),
        _ => None,
    };
    let phone_log = match (&phone_tag, &head) {
        (Some(tag), Some(_)) => read_log(format!("{tag}..{}", recipe.base), tag),
        _ => None,
    };
    // No Mac version is held at all (and the phone has a build): there is no Mac range to count from. The Mac is then judged by the phone's
    // range, as the phone is by the Mac's when it has no build, and it is said, so a Mac change is never dropped without a word. (When
    // a Mac range exists but couldn't be listed, that is already said above, and the Mac's side stays unknown.)
    let mac_by_phone = recipe.mac.is_some() && mac_log.is_none() && last_version.is_none() && phone_log.is_some();
    if mac_by_phone {
        note(format!("No Mac version ({mac_prefix}…) was found here, so the Mac's changes are counted from the phone's last build."));
    }
    let (changes, more_changes, needs) = {
        let shas = |log: &Option<Vec<Change>>| -> HashSet<String> { log.iter().flatten().map(|c| c.sha.clone()).collect() };
        let (mac_shas, phone_shas) = (shas(&mac_log), shas(&phone_log));
        let order = match (&mac_log, &phone_log) {
            (Some(m), Some(p)) if p.len() > m.len() => p.clone(),
            (Some(m), _) => m.clone(),
            (None, Some(p)) => p.clone(),
            (None, None) => Vec::new(),
        };
        let mut all: Vec<Change> = order
            .into_iter()
            .filter_map(|mut c| {
                let in_mac = mac_by_phone || mac_shas.contains(&c.sha);
                // Without a phone range (no build tag yet) the phone is judged by the Mac's range, as it always was.
                let in_phone = if phone_log.is_some() { phone_shas.contains(&c.sha) } else { in_mac };
                let wanted = c.needs;
                c.needs = Needs { mac: wanted.mac && in_mac, phone: wanted.phone && in_phone };
                (!c.needs.none() || (wanted.none() && in_mac)).then_some(c)
            })
            .collect();
        // What is needed comes from every commit, not only the ones listed: a Mac change past the hundredth is still a Mac release.
        let needs = all.iter().fold(Needs::default(), |n, c| n.or(c.needs));
        let more = all.len() > LOG_LIMIT;
        all.truncate(LOG_LIMIT);
        (all, more, needs)
    };
    let mut build_from_tags = true;
    let mut build_base = recipe.phone.as_ref().and_then(|p| rules::newest_build(&phone_tags, &p.tag_prefix));
    if let (true, Some(TrackInfo { latest: Some(_), .. }), Some(_)) = (trusted, &recipe.phone, &scripts) {
        // Nothing of the recipe is run while its scripts aren't main's: the build number is counted from the tags alone.
        note("TestFlight wasn't asked for its newest build, because the release scripts here aren't main's.".into());
    }
    if let (true, Some(TrackInfo { latest: Some(cmd), .. }), None) = (trusted, &recipe.phone, &scripts) {
        let args: Vec<&str> = cmd[1..].iter().map(String::as_str).collect();
        match probe.run(folder, &cmd[0], &args, Duration::from_secs(60)) {
            Ok(text) => {
                build_from_tags = false;
                build_base = build_base.into_iter().chain(builds_from(&text)).max();
            }
            Err(e) => note(format!("Couldn't ask TestFlight for its newest build: {}", clean_text(&e, 120))),
        }
    }
    let next_build = recipe.phone.as_ref().map(|_| build_base.map_or(1, |b| b + 1));
    let runs: Vec<Value> = if needs.mac && head.is_some() {
        match probe.run(folder, "gh", &["run", "list", "--repo", &recipe.repo, "--workflow", &recipe.workflow, "--branch", "main", "--event", "push", "--limit", "10", "--json", "databaseId,headSha,status,conclusion,url"], READ) {
            Ok(text) => serde_json::from_str::<Value>(&text).ok().and_then(|v| v.as_array().cloned()).unwrap_or_default(),
            Err(e) => {
                note(format!("Couldn't read the CI runs: {}", clean_text(&e, 120)));
                Vec::new()
            }
        }
    } else {
        Vec::new()
    };
    let gate = match (&head, &next_version) {
        (Some(head), Some(version)) if needs.mac => tag_gate(probe, folder, recipe, head, version),
        _ => TagGate::Clear,
    };
    let draft = draft_state(&releases_raw, &runs, head.as_deref().unwrap_or(""), &next_version, needs.mac, &gate);
    let status = Status {
        title: recipe.title.clone(),
        head,
        last_version,
        published,
        previous,
        next_version,
        next_build,
        build_from_tags,
        changes,
        more_changes,
        needs,
        draft,
        problems,
    };
    (status, scripts)
}

/// Why a run must not start from this folder, or None when it may. A run executes the scripts in this checkout, and the user trusted
/// the recipe's commands, not whatever those scripts say today: so the recipe's folder and every folder of a script it names must be
/// exactly what `against` has (the commit the person confirmed, once a run is under way: the base branch moves when a script fetches),
/// with nothing changed, added or staged in them. Called after `gather` has fetched.
pub fn scripts_problem(probe: &dyn Probe, folder: &Path, recipe: &Recipe, against: &str) -> Option<String> {
    let pins = recipe::pinned_paths(recipe);
    let shown = pins.join(", ");
    let names = |text: &str| clean_text(&text.lines().take(4).map(|l| l.get(3..).filter(|_| l.len() > 3 && l.as_bytes()[2] == b' ').unwrap_or(l)).collect::<Vec<_>>().join(", "), 120);
    let mut diff = vec!["diff", "--name-only", against, "--"];
    diff.extend(pins.iter().map(String::as_str));
    match probe.run(folder, "git", &diff, READ) {
        Ok(out) if out.trim().is_empty() => {}
        Ok(out) => return Some(format!("The release scripts here ({shown}) are not the same as on {}: {}. Pull, or put them back, before a release.", recipe.base, names(&out))),
        Err(e) => return Some(format!("Couldn't check the release scripts ({shown}) against {}: {}", recipe.base, clean_text(&e, 120))),
    }
    // --ignored too: a file the project's .gitignore (or the user's) hides, like a node_modules or a .env in a script's folder, is still
    // read by the script and is in neither the diff nor a plain status.
    let mut status = vec!["status", "--porcelain", "--untracked-files=all", "--ignored", "--"];
    status.extend(pins.iter().map(String::as_str));
    match probe.run(folder, "git", &status, READ) {
        Ok(out) if out.trim().is_empty() => {}
        Ok(out) => return Some(format!("The release scripts here ({shown}) have changes that aren't committed, or files git is told to ignore (a `!!` line is one of those: delete it): {}. Commit or discard them before a release.", names(&out))),
        Err(e) => return Some(format!("Couldn't check the release scripts ({shown}) for changes: {}", clean_text(&e, 120))),
    }
    hidden_or_leaving(probe, folder, &pins, &recipe::script_files(recipe), &shown)
}

/// How many links in the pinned places are followed before the check gives up (a release's scripts have none or a handful).
const MAX_LINKS: usize = 50;

/// What `git diff` and `git status` can't see. A file marked assume-unchanged or skip-worktree (`git update-index`) is left out of both,
/// so a changed script in the pinned places would pass; and a link committed in them (the same on main) can point outside them, to a
/// file nothing here checks. Either one is a problem, said in words.
fn hidden_or_leaving(probe: &dyn Probe, folder: &Path, pins: &[String], scripts: &[String], shown: &str) -> Option<String> {
    let mut hidden = vec!["ls-files", "-v", "--"];
    hidden.extend(pins.iter().map(String::as_str));
    match probe.run(folder, "git", &hidden, READ) {
        // `-v` puts one letter before each name: H is a file as git has it; h is assume-unchanged, S skip-worktree, s both.
        Ok(out) => {
            let marked: Vec<&str> = out.lines().filter(|l| l.as_bytes().first().is_some_and(|c| c.is_ascii_lowercase() || *c == b'S')).map(|l| l.get(2..).unwrap_or(l)).collect();
            if !marked.is_empty() {
                let list = clean_text(&marked.iter().take(4).copied().collect::<Vec<_>>().join(", "), 120);
                return Some(format!("The release scripts here ({shown}) have files that git is told to ignore changes to (assume-unchanged or skip-worktree): {list}. Undo that with `git update-index --no-assume-unchanged --no-skip-worktree` before a release."));
            }
        }
        Err(e) => return Some(format!("Couldn't check the release scripts ({shown}) for hidden changes: {}", clean_text(&e, 120))),
    }
    let mut staged = vec!["ls-files", "-s", "--"];
    staged.extend(pins.iter().map(String::as_str));
    let listing = match probe.run(folder, "git", &staged, READ) {
        Ok(out) => out,
        Err(e) => return Some(format!("Couldn't check the release scripts ({shown}) for links: {}", clean_text(&e, 120))),
    };
    // Every script the recipe runs is a file git tracks (a plain one, not a link): a script that is ignored by .gitignore, or that sits
    // behind a folder that is a link, shows up in none of the checks above, and would run unchecked.
    let tracked: HashSet<&str> = listing.lines().filter_map(|l| l.split_once('\t')).filter(|(head, _)| head.starts_with("100644 ") || head.starts_with("100755 ")).map(|(_, path)| path).collect();
    if let Some(missing) = scripts.iter().find(|f| !tracked.contains(f.as_str())) {
        return Some(format!("The release scripts here ({shown}) don't include {} as a file git tracks (it may be ignored, new, or behind a link), so it can't be checked.", clean_text(missing, 80)));
    }
    let links: Vec<(&str, &str)> = listing.lines().filter_map(|l| l.strip_prefix("120000 ")).filter_map(|l| l.split_once('\t').map(|(head, path)| (head.split(' ').next().unwrap_or(""), path))).collect();
    if links.len() > MAX_LINKS {
        return Some(format!("The release scripts here ({shown}) have more than {MAX_LINKS} links, which is too many to check."));
    }
    for (blob, path) in links {
        if blob.len() < 40 || !blob.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Some(format!("Couldn't check the release scripts ({shown}) for links: {}", clean_text(path, 80)));
        }
        let target = match probe.run(folder, "git", &["cat-file", "blob", blob], READ) {
            Ok(t) => t,
            Err(e) => return Some(format!("Couldn't read the link {} in the release scripts: {}", clean_text(path, 80), clean_text(&e, 120))),
        };
        if !link_stays_inside(pins, path, target.trim_end_matches('\n')) {
            return Some(format!("The release scripts here ({shown}) have a link, {}, that points out of them, to a file nothing here checks. Replace it with the file itself before a release.", clean_text(path, 80)));
        }
    }
    None
}

/// Whether a link at `path` (from the project's root) with this `target` ends up inside the pinned place that holds it, worked out from the
/// words alone: an absolute target, or one that climbs out of that place, doesn't. A link that is the pinned place itself can't.
fn link_stays_inside(pins: &[String], path: &str, target: &str) -> bool {
    let Some(pin) = pins.iter().filter(|p| path == p.as_str() || path.strip_prefix(p.as_str()).is_some_and(|r| r.starts_with('/'))).max_by_key(|p| p.len()) else { return false };
    if path == pin || target.is_empty() || target.starts_with('/') || target.contains('\0') {
        return false;
    }
    let mut at: Vec<&str> = path.split('/').collect();
    at.pop();
    for part in target.split('/') {
        match part {
            "" | "." => {}
            ".." => {
                if at.pop().is_none() {
                    return false;
                }
            }
            p => at.push(p),
        }
    }
    let inside = pin.split('/').collect::<Vec<_>>();
    at.len() >= inside.len() && at[..inside.len()] == inside[..]
}

/// Whether a PATH can be run a release, or read one's state, with: every folder in it is a full path. An empty entry, ".", or a relative one stands for the
/// current folder (the project's own), where a file of that project could take the place of `git` or `node`.
pub fn path_is_safe(path: &str) -> bool {
    !path.trim().is_empty() && path.split(':').all(|e| e.starts_with('/') && !e.split('/').any(|p| p == "." || p == ".."))
}

/// The real thing: runs the command in the folder with the login shell's PATH (the app opened from Finder has a bare one), no stdin,
/// and kills it when it takes longer than allowed.
pub struct SystemProbe {
    pub path: Box<dyn Fn() -> Option<String> + Send + Sync>,
}

const MAX_OUTPUT: usize = 4 << 20;

impl Probe for SystemProbe {
    fn run(&self, folder: &Path, program: &str, args: &[&str], timeout: Duration) -> Result<String, String> {
        use std::io::Read;
        use std::process::{Command, Stdio};
        let mut cmd = Command::new(program);
        // A git read is never run with what the repository's own settings and hooks could make it run (see gitsafe).
        cmd.args(super::gitsafe::args_for(program, args)).current_dir(folder).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
        cmd.envs(super::gitsafe::ENV);
        // A read must never wait for a person: no password or sign-in prompt.
        cmd.env("GIT_TERMINAL_PROMPT", "0").env("GH_PROMPT_DISABLED", "1").env("GIT_OPTIONAL_LOCKS", "0");
        if let Some(path) = (self.path)() {
            // The reads run in the project's folder too (git, gh, the recipe's newest-build command): a PATH that stands for that folder
            // is refused here as it is when a release starts, not used.
            if !path_is_safe(&path) {
                return Err("your shell's PATH has an empty or relative folder in it, so nothing is run with it".into());
            }
            cmd.env("PATH", path);
        }
        let mut child = cmd.spawn().map_err(|e| format!("couldn't start {program}: {e}"))?;
        let mut out = child.stdout.take().ok_or("no output")?;
        let mut err = child.stderr.take().ok_or("no output")?;
        let reader = std::thread::spawn(move || {
            let mut text = Vec::new();
            let _ = (&mut out).take(MAX_OUTPUT as u64).read_to_end(&mut text);
            text
        });
        let err_reader = std::thread::spawn(move || {
            let mut text = Vec::new();
            let _ = (&mut err).take(64 << 10).read_to_end(&mut text);
            text
        });
        let started = std::time::Instant::now();
        let status = loop {
            match child.try_wait().map_err(|e| e.to_string())? {
                Some(s) => break s,
                None if started.elapsed() > timeout => {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err(format!("{program} took longer than {} seconds", timeout.as_secs()));
                }
                None => std::thread::sleep(Duration::from_millis(25)),
            }
        };
        let stdout = String::from_utf8_lossy(&reader.join().unwrap_or_default()).into_owned();
        let stderr = String::from_utf8_lossy(&err_reader.join().unwrap_or_default()).into_owned();
        if status.success() {
            Ok(stdout)
        } else {
            Err(clean_text(stderr.lines().rev().find(|l| !l.trim().is_empty()).unwrap_or("it failed"), 200))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ship::recipe;
    use std::sync::Mutex;

    const SHA: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const OLD: &str = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

    /// Answers each command from a table (keyed by its words) and keeps the list of what was asked.
    struct Fake {
        answers: Vec<(String, Result<String, String>)>,
        asked: Mutex<Vec<String>>,
    }
    impl Probe for Fake {
        fn run(&self, _folder: &Path, program: &str, args: &[&str], _t: Duration) -> Result<String, String> {
            let line = format!("{program} {}", args.join(" "));
            self.asked.lock().unwrap().push(line.clone());
            self.answers.iter().find(|(k, _)| line.starts_with(k.as_str())).map(|(_, v)| v.clone()).unwrap_or_else(|| Err(format!("not faked: {line}")))
        }
    }
    /// What `git ls-remote --tags origin` prints for these tags (an annotated one has a second, peeled line).
    fn remote_list(tags: &[&str]) -> String {
        tags.iter().enumerate().map(|(i, t)| format!("{:040x}\trefs/tags/{t}\n{:040x}\trefs/tags/{t}^{{}}\n", i + 1, i + 100)).collect()
    }
    fn fake(extra: &[(&str, Result<String, String>)]) -> Fake {
        let mut answers: Vec<(String, Result<String, String>)> = extra.iter().map(|(k, v)| (k.to_string(), v.clone())).collect();
        let base: Vec<(String, Result<String, String>)> = vec![
            ("git fetch".into(), Ok(String::new())),
            ("git merge-base".into(), Ok(String::new())),
            ("git diff --name-only".into(), Ok(String::new())),
            ("git status --porcelain".into(), Ok(String::new())),
            ("git ls-files -s".into(), Ok(tracked_scripts(&lantern()))),
            ("git ls-files".into(), Ok(String::new())),
            ("git rev-parse origin/main".into(), Ok(format!("{SHA}\n"))),
            ("git tag --list".into(), Ok("v0.1.189\nv0.1.190\nmobile-build-0.1.0-141\nmobile-build-0.1.0-142\nnot-a-release\n".into())),
            ("git ls-remote --tags origin".into(), Ok(remote_list(&["v0.1.189", "v0.1.190", "mobile-build-0.1.0-141", "mobile-build-0.1.0-142", "not-a-release"]))),
            (
                "gh api repos/alyakan/lantern/releases".into(),
                Ok(r#"[{"tag_name":"v0.1.190","draft":false,"prerelease":false,"html_url":"https://github.com/alyakan/lantern/releases/tag/v0.1.190"},
                       {"tag_name":"v0.1.189","draft":false,"prerelease":false}]"#
                    .into()),
            ),
            (
                "git log --reverse".into(),
                Ok(format!(
                    "\u{1e}{SHA}\u{1f}feat: the Ship card\n\nsrc/components/ShipCard.tsx\nsrc-tauri/src/ship/mod.rs\n\u{1e}{OLD}\u{1f}chore: bump\n\nREADME.md\n\u{1e}{OLD}\u{1f}fix: phone thing\n\napple/Lantern/Foo.swift\n"
                )),
            ),
            ("gh run list".into(), Ok("[]".into())),
        ];
        answers.extend(base);
        Fake { answers, asked: Mutex::new(Vec::new()) }
    }
    fn lantern() -> Recipe {
        recipe::parse(&std::fs::read_to_string(Path::new(env!("CARGO_MANIFEST_DIR")).join("../.lantern/ship.json")).unwrap()).unwrap()
    }
    /// What `git ls-files -s` prints for every script a recipe runs, as plain tracked files.
    fn tracked_scripts(r: &Recipe) -> String {
        recipe::script_files(r).iter().map(|f| format!("100755 {} 0\t{f}\n", "c".repeat(40))).collect()
    }
    fn status(f: &Fake, trusted: bool) -> Status {
        gather(f, Path::new("."), &lantern(), trusted)
    }

    #[test]
    fn it_lists_the_feat_and_fix_commits_since_the_last_version_with_what_each_needs() {
        let s = status(&fake(&[]), false);
        assert_eq!(s.last_version.as_deref(), Some("0.1.190"));
        assert_eq!(s.next_version.as_deref(), Some("0.1.191"));
        assert_eq!(s.changes.len(), 2, "the chore is not listed");
        assert_eq!(s.changes[0].title, "the Ship card");
        assert!(s.changes[0].needs.mac && !s.changes[0].needs.phone);
        assert!(s.changes[1].needs.phone && !s.changes[1].needs.mac);
        assert_eq!(s.needs, Needs { mac: true, phone: true });
        assert!(fake(&[]).asked.lock().unwrap().is_empty());
    }

    #[test]
    fn the_range_is_from_the_newest_version_held_to_origin_main() {
        let f = fake(&[]);
        status(&f, false);
        assert!(f.asked.lock().unwrap().iter().any(|a| a.ends_with("v0.1.190..origin/main")), "{:?}", f.asked.lock().unwrap());
    }

    const MAC_LOG: &str = "git log --reverse --format=%x1e%H%x1f%s --name-only v0.1.190..origin/main";
    const PHONE_LOG: &str = "git log --reverse --format=%x1e%H%x1f%s --name-only mobile-build-0.1.0-142..origin/main";
    fn rec(sha: &str, subject: &str, file: &str) -> String {
        format!("\u{1e}{}\u{1f}{subject}\n\n{file}\n", sha.repeat(40))
    }

    #[test]
    fn the_mac_is_counted_from_its_newest_version_and_the_phone_from_its_newest_build() {
        let f = fake(&[]);
        status(&f, false);
        let asked = f.asked.lock().unwrap().clone();
        assert!(asked.iter().any(|a| a.ends_with("--name-only v0.1.190..origin/main")), "{asked:?}");
        assert!(asked.iter().any(|a| a.ends_with("--name-only mobile-build-0.1.0-142..origin/main")), "{asked:?}");
    }

    #[test]
    fn a_change_older_than_a_sides_last_release_does_not_ask_that_side_for_another() {
        // The phone's newest build (142) is older than the Mac's newest version: the apple change between them is the phone's to
        // ship and not the Mac's; the Mac change after both is the Mac's.
        let phone = format!("{}{}", rec("a", "fix: an old phone thing", "apple/Lantern/Foo.swift"), rec("b", "feat: a new Mac thing", "src-tauri/src/lib.rs"));
        let mac = rec("b", "feat: a new Mac thing", "src-tauri/src/lib.rs");
        let s = status(&fake(&[(PHONE_LOG, Ok(phone)), (MAC_LOG, Ok(mac))]), false);
        let got: Vec<(String, Needs)> = s.changes.iter().map(|c| (c.title.clone(), c.needs)).collect();
        assert_eq!(got, vec![("an old phone thing".to_string(), Needs { mac: false, phone: true }), ("a new Mac thing".to_string(), Needs { mac: true, phone: false })]);
        assert_eq!(s.needs, Needs { mac: true, phone: true });
    }

    #[test]
    fn with_a_phone_build_and_no_mac_version_a_mac_change_is_counted_and_it_is_said_how() {
        let log = format!("{}{}", rec("a", "feat: a Mac thing", "src-tauri/src/lib.rs"), rec("b", "fix: a phone thing", "apple/Lantern/Foo.swift"));
        let no_versions = ("git tag --list", Ok("mobile-build-0.1.0-141\nmobile-build-0.1.0-142\n".to_string()));
        let remote = ("git ls-remote --tags origin", Ok(remote_list(&["mobile-build-0.1.0-141", "mobile-build-0.1.0-142"])));
        let none = ("gh api repos/alyakan/lantern/releases", Ok("[]".to_string()));
        let s = status(&fake(&[(PHONE_LOG, Ok(log)), no_versions, remote, none]), false);
        let got: Vec<(String, Needs)> = s.changes.iter().map(|c| (c.title.clone(), c.needs)).collect();
        assert_eq!(got, vec![("a Mac thing".to_string(), Needs { mac: true, phone: false }), ("a phone thing".to_string(), Needs { mac: false, phone: true })]);
        assert_eq!(s.needs, Needs { mac: true, phone: true });
        assert!(s.problems.iter().any(|p| p.contains("No Mac version")), "{:?}", s.problems);
        // A recipe with no Mac part has nothing to count for the Mac and nothing to say about it.
        let log = rec("a", "fix: a phone thing", "apple/Lantern/Foo.swift");
        let f = fake(&[(PHONE_LOG, Ok(log)), ("git tag --list", Ok("mobile-build-0.1.0-142\n".to_string())), ("git ls-remote --tags origin", Ok(remote_list(&["mobile-build-0.1.0-142"]))), ("gh api repos/alyakan/lantern/releases", Ok("[]".to_string()))]);
        let mut phone_only = lantern();
        phone_only.mac = None;
        let s = gather(&f, Path::new("."), &phone_only, false);
        assert!(!s.problems.iter().any(|p| p.contains("No Mac version")), "{:?}", s.problems);
        assert_eq!(s.needs, Needs { mac: false, phone: true });
    }

    #[test]
    fn what_a_release_already_shipped_is_not_asked_for_again() {
        // The phone's newest build is newer than the Mac's newest version: the apple change before that build is shipped, the Mac
        // change before it is still the Mac's, and the apple change after it is the phone's.
        let mac = format!("{}{}{}", rec("a", "feat: for the mac", "src-tauri/src/lib.rs"), rec("b", "feat: apple, already in build 142", "apple/Lantern/Foo.swift"), rec("c", "fix: after the build", "apple/Lantern/Bar.swift"));
        let phone = rec("c", "fix: after the build", "apple/Lantern/Bar.swift");
        let s = status(&fake(&[(MAC_LOG, Ok(mac)), (PHONE_LOG, Ok(phone))]), false);
        let got: Vec<(String, Needs)> = s.changes.iter().map(|c| (c.title.clone(), c.needs)).collect();
        assert_eq!(got, vec![("for the mac".to_string(), Needs { mac: true, phone: false }), ("after the build".to_string(), Needs { mac: false, phone: true })]);
        assert_eq!(s.needs, Needs { mac: true, phone: true });
    }

    #[test]
    fn a_perf_a_revert_and_a_plain_title_that_change_the_apps_code_are_counted() {
        let log = [
            rec("a", "perf: faster lists", "src-tauri/src/ship/status.rs"),
            rec("b", "Revert \"feat: a thing\"", "apple/Lantern/Foo.swift"),
            rec("c", "tidy the card", "src-tauri/src/ship/mod.rs"),
            rec("d", "chore: bump to 0.1.191", "src-tauri/Cargo.toml"),
            rec("e", "docs: words", "docs/a.md"),
        ]
        .concat();
        let s = status(&fake(&[(MAC_LOG, Ok(log.clone())), (PHONE_LOG, Ok(log))]), false);
        let got: Vec<(String, String, Needs)> = s.changes.iter().map(|c| (c.kind.clone(), c.title.clone(), c.needs)).collect();
        assert_eq!(
            got,
            vec![
                ("perf".into(), "faster lists".into(), Needs { mac: true, phone: false }),
                ("revert".into(), "feat: a thing".into(), Needs { mac: false, phone: true }),
                ("change".into(), "tidy the card".into(), Needs { mac: true, phone: false }),
            ]
        );
    }

    #[test]
    fn what_is_needed_is_counted_from_every_commit_and_not_only_the_hundred_that_are_listed() {
        let mut log: String = (0..100).map(|i| rec("a", &format!("fix: docs-like {i}"), "docs/a.md")).collect();
        log.push_str(&rec("b", "feat: a mac change past the hundredth", "src-tauri/src/lib.rs"));
        let s = status(&fake(&[(MAC_LOG, Ok(log.clone())), (PHONE_LOG, Ok(log))]), false);
        assert_eq!(s.changes.len(), 100);
        assert!(s.more_changes);
        assert!(s.needs.mac, "the Mac change at 101 still asks for a Mac release");
        assert_eq!(s.draft.version.as_deref(), Some("0.1.191"));
    }

    #[test]
    fn the_next_version_counts_the_tags_origin_has_and_not_the_ones_only_here() {
        let local = "v0.1.189\nv0.1.190\nv0.1.250\nmobile-build-0.1.0-142\n";
        let s = status(&fake(&[("git tag --list", Ok(local.into()))]), false);
        assert_eq!(s.next_version.as_deref(), Some("0.1.191"), "a tag only in this folder holds no number");
        // A tag origin has and this folder never fetched does.
        let s = status(&fake(&[("git ls-remote --tags origin", Ok(remote_list(&["v0.1.190", "v0.1.195", "mobile-build-0.1.0-142"])))]), false);
        assert_eq!(s.next_version.as_deref(), Some("0.1.196"));
    }

    #[test]
    fn when_origin_cant_be_asked_for_its_tags_the_next_version_is_not_guessed() {
        let s = status(&fake(&[("git ls-remote", Err("could not resolve host".into()))]), false);
        assert_eq!(s.next_version, None);
        assert!(s.problems.iter().any(|p| p.contains("origin") && p.contains("tags")), "{:?}", s.problems);
        // The rest still shows: the last version is read from what is here.
        assert_eq!(s.last_version.as_deref(), Some("0.1.190"));
    }

    #[test]
    fn a_phone_build_tagged_here_and_not_pushed_yet_still_holds_its_number() {
        let local = "v0.1.190\nmobile-build-0.1.0-142\nmobile-build-0.1.0-143\n";
        let s = status(&fake(&[("git tag --list", Ok(local.into()))]), false);
        assert_eq!(s.next_build, Some(144));
    }

    #[test]
    fn a_release_held_back_still_holds_its_number_but_is_not_what_the_updater_serves() {
        let f = fake(&[(
            "gh api repos/alyakan/lantern/releases",
            Ok(r#"[{"tag_name":"v0.1.191","draft":false,"prerelease":true},{"tag_name":"v0.1.190","draft":false,"prerelease":false},{"tag_name":"v0.1.189","draft":false,"prerelease":false}]"#.into()),
        )]);
        let s = status(&f, false);
        assert_eq!(s.last_version.as_deref(), Some("0.1.191"));
        assert_eq!(s.next_version.as_deref(), Some("0.1.192"));
        assert_eq!(s.published.as_deref(), Some("0.1.190"));
        assert_eq!(s.previous.as_deref(), Some("0.1.189"));
    }

    #[test]
    fn the_next_build_follows_the_tags_and_testflight_only_when_the_recipe_is_trusted() {
        let latest = r#"        "version" : "144",
        "processingState" : "VALID"
        "version" : "143",
"#;
        let f = fake(&[("bash scripts/release/testflight-latest.sh", Ok(latest.into()))]);
        let untrusted = status(&f, false);
        assert_eq!((untrusted.next_build, untrusted.build_from_tags), (Some(143), true));
        assert!(!f.asked.lock().unwrap().iter().any(|a| a.contains("testflight-latest")), "an untrusted recipe's command is never run");
        let trusted = status(&f, true);
        assert_eq!((trusted.next_build, trusted.build_from_tags), (Some(145), false));
    }

    #[test]
    fn the_phones_latest_command_is_only_run_once_the_scripts_are_checked_and_clean() {
        let latest = "\"version\" : \"150\"\n";
        let f = fake(&[("bash scripts/release/testflight-latest.sh", Ok(latest.into())), ("git diff --name-only", Ok("scripts/release/testflight-latest.sh\n".into()))]);
        let (s, problem) = gather_checked(&f, Path::new("."), &lantern(), true);
        assert!(problem.unwrap().contains("testflight-latest.sh"));
        let asked = f.asked.lock().unwrap().clone();
        assert!(!asked.iter().any(|a| a.contains("testflight-latest")), "an edited latest script is never run: {asked:?}");
        assert_eq!((s.next_build, s.build_from_tags), (Some(143), true), "the number comes from the tags");
        assert!(s.problems.iter().any(|p| p.contains("TestFlight wasn't asked")), "{:?}", s.problems);
        // The scripts are asked about before the command is, in the order they were read.
        let check = asked.iter().position(|a| a.starts_with("git diff --name-only")).unwrap();
        let clean = fake(&[("bash scripts/release/testflight-latest.sh", Ok(latest.into()))]);
        let (s, problem) = gather_checked(&clean, Path::new("."), &lantern(), true);
        assert!(problem.is_none());
        assert_eq!(s.next_build, Some(151));
        let order = clean.asked.lock().unwrap().clone();
        assert!(order.iter().position(|a| a.starts_with("git diff --name-only")).unwrap() < order.iter().position(|a| a.contains("testflight-latest")).unwrap(), "{order:?}");
        assert!(check > 0);
    }

    fn with_runs(runs: &str, releases: &str) -> Status {
        status(&fake(&[("gh run list", Ok(runs.into())), ("gh api repos/alyakan/lantern/releases", Ok(releases.into()))]), false)
    }
    fn full_draft(sha: &str) -> String {
        format!(
            r#"{{"tag_name":"v0.1.191","draft":true,"prerelease":false,"target_commitish":"{sha}","html_url":"https://github.com/alyakan/lantern/releases/tag/untagged-1","assets":[{{"name":"Lantern_0.1.191_aarch64.dmg"}},{{"name":"Lantern_aarch64.app.tar.gz"}},{{"name":"Lantern_aarch64.app.tar.gz.sig"}},{{"name":"latest.json"}}]}}"#
        )
    }

    #[test]
    fn the_draft_is_ready_only_when_ci_succeeded_for_this_commit_and_every_asset_is_there() {
        let published = r#"{"tag_name":"v0.1.190","draft":false,"prerelease":false}"#;
        let run = |status: &str, conclusion: &str, sha: &str| format!(r#"[{{"databaseId":1,"headSha":"{sha}","status":"{status}","conclusion":"{conclusion}","url":"https://github.com/alyakan/lantern/actions/runs/1"}}]"#);
        let ready = with_runs(&run("completed", "success", SHA), &format!("[{},{published}]", full_draft(SHA)));
        assert_eq!(ready.draft.state, DraftState::Ready);
        assert_eq!(ready.draft.version.as_deref(), Some("0.1.191"));
        // Running: building, with the link to watch.
        let building = with_runs(&run("in_progress", "", SHA), &format!("[{published}]"));
        assert_eq!(building.draft.state, DraftState::Building);
        assert_eq!(building.draft.url.as_deref(), Some("https://github.com/alyakan/lantern/actions/runs/1"));
        // Failed.
        let failed = with_runs(&run("completed", "failure", SHA), &format!("[{published}]"));
        assert_eq!(failed.draft.state, DraftState::Failed);
        // A draft built for an older commit is not this commit's.
        let stale = with_runs(&run("completed", "success", SHA), &format!("[{},{published}]", full_draft(OLD)));
        assert_ne!(stale.draft.state, DraftState::Ready);
        // A draft missing an asset is not ready.
        let partial = full_draft(SHA).replace("latest.json", "other.txt");
        let half = with_runs(&run("completed", "success", SHA), &format!("[{partial},{published}]"));
        assert_ne!(half.draft.state, DraftState::Ready);
        // Nothing yet.
        assert_eq!(with_runs("[]", &format!("[{published}]")).draft.state, DraftState::None);
    }

    #[test]
    fn a_phone_only_change_needs_no_mac_draft() {
        let log = format!("\u{1e}{SHA}\u{1f}fix: phone thing\n\napple/Lantern/Foo.swift\n");
        let s = status(&fake(&[("git log --reverse", Ok(log))]), false);
        assert_eq!(s.needs, Needs { mac: false, phone: true });
        assert_eq!(s.draft.state, DraftState::None);
    }

    #[test]
    fn a_run_is_refused_unless_the_scripts_are_what_origin_main_has_and_nothing_in_them_is_uncommitted() {
        let clean = [("git diff --name-only", Ok(String::new())), ("git status --porcelain", Ok(String::new()))];
        let f = fake(&clean);
        assert_eq!(scripts_problem(&f, Path::new("."), &lantern(), "origin/main"), None);
        let asked = f.asked.lock().unwrap().clone();
        assert!(asked.iter().any(|a| a == "git diff --name-only origin/main -- .lantern/ship.json scripts/release"), "{asked:?}");
        assert!(asked.iter().any(|a| a == "git status --porcelain --untracked-files=all --ignored -- .lantern/ship.json scripts/release"), "{asked:?}");
        // A script that differs from main (a checkout behind main, or edited and committed on a branch).
        let changed = fake(&[("git diff --name-only", Ok("scripts/release/testflight.sh\n".into())), clean[1].clone()]);
        let why = scripts_problem(&changed, Path::new("."), &lantern(), "origin/main").unwrap();
        assert!(why.contains("testflight.sh") && why.contains("origin/main"), "{why}");
        // An edited, a staged and a brand new file in those folders.
        for line in [" M scripts/release/draft.mjs", "M  scripts/release/lock.sh", "?? scripts/release/evil.sh", " M .lantern/ship.json", "!! scripts/release/node_modules/x/index.js", "!! scripts/release/.env"] {
            let dirty = fake(&[clean[0].clone(), ("git status --porcelain", Ok(format!("{line}\n")))]);
            let why = scripts_problem(&dirty, Path::new("."), &lantern(), "origin/main").unwrap();
            assert!(why.contains("aren't committed") && why.contains(line.get(3..).unwrap()), "{why}");
        }
        // What can't be checked is not assumed fine.
        assert!(scripts_problem(&fake(&[("git diff --name-only", Err("fatal: bad revision".into())), clean[1].clone()]), Path::new("."), &lantern(), "origin/main").unwrap().contains("Couldn't check"));
        assert!(scripts_problem(&fake(&[clean[0].clone(), ("git status --porcelain", Err("boom".into()))]), Path::new("."), &lantern(), "origin/main").unwrap().contains("Couldn't check"));
        // A file name from git is shown as plain words.
        let odd = fake(&[("git diff --name-only", Ok("scripts/release/a\u{1b}[31m.sh\n".into())), clean[1].clone()]);
        assert!(!scripts_problem(&odd, Path::new("."), &lantern(), "origin/main").unwrap().contains('\u{1b}'));
    }

    #[test]
    fn a_file_git_is_told_to_ignore_and_a_link_leading_out_of_the_scripts_are_both_a_problem() {
        let blob = "b".repeat(40);
        // Assume-unchanged (h), skip-worktree (S) and both (s) are left out of git diff and git status, so each one is refused.
        for letter in ["h", "S", "s"] {
            let f = fake(&[("git ls-files -v", Ok(format!("H .lantern/ship.json\n{letter} scripts/release/draft.mjs\n")))]);
            let why = scripts_problem(&f, Path::new("."), &lantern(), "origin/main").unwrap();
            assert!(why.contains("ignore changes") && why.contains("scripts/release/draft.mjs") && why.contains("skip-worktree): scripts/release/draft.mjs."), "{letter}: {why}");
        }
        assert_eq!(scripts_problem(&fake(&[("git ls-files -v", Ok("H scripts/release/draft.mjs\n".into()))]), Path::new("."), &lantern(), "origin/main"), None);
        assert!(scripts_problem(&fake(&[("git ls-files -v", Err("boom".into()))]), Path::new("."), &lantern(), "origin/main").unwrap().contains("Couldn't check"));
        // A link: fine while it stays in its folder, refused when it leaves it, is absolute, or is the pinned place itself.
        let link = |path: &str, target: &str| fake(&[("git ls-files -s", Ok(format!("120000 {blob} 0\t{path}\n100644 {blob} 0\tscripts/release/other.sh\n{}", tracked_scripts(&lantern())))), ("git cat-file blob", Ok(target.to_string()))]);
        for (path, target, ok) in [
            ("scripts/release/a.sh", "draft.mjs", true),
            ("scripts/release/a.sh", "./sub/../draft.mjs\n", true),
            ("scripts/release/sub/a.sh", "../draft.mjs", true),
            ("scripts/release/a.sh", "../../build.sh", false),
            ("scripts/release/a.sh", "/usr/bin/evil", false),
            ("scripts/release/a.sh", "../release/../../x", false),
            ("scripts/release/sub/a.sh", "../../../etc/passwd", false),
            ("scripts/release/a.sh", "", false),
            (".lantern/ship.json", "../scripts/x.json", false),
            (".lantern", "scripts/release", false),
            (".lantern/other.json", "ship.json", false),
        ] {
            let why = scripts_problem(&link(path, target), Path::new("."), &lantern(), "origin/main");
            assert_eq!(why.is_none(), ok, "{path} -> {target:?}: {why:?}");
            if !ok {
                assert!(why.unwrap().contains("points out"), "{path} -> {target:?}");
            }
        }
        // Every script the recipe runs has to be a plain tracked file: one that git doesn't list (ignored, new, or behind a link) or lists as a link
        // passes every check above on empty answers, so its absence is the problem.
        for listing in [String::new(), tracked_scripts(&lantern()).replace("scripts/release/draft.mjs", "scripts/release/other.mjs"), tracked_scripts(&lantern()).replace("100755", "120000")] {
            let f = fake(&[("git ls-files -s", Ok(listing.clone())), ("git cat-file blob", Ok("x.sh".to_string()))]);
            let why = scripts_problem(&f, Path::new("."), &lantern(), "origin/main");
            assert!(why.as_deref().is_some_and(|w| w.contains("tracks") || w.contains("points out")), "{why:?}");
        }
        // A link that can't be read, or a listing that can't be made, is not taken as fine.
        let unreadable = fake(&[("git ls-files -s", Ok(format!("120000 {blob} 0\tscripts/release/a.sh\n{}", tracked_scripts(&lantern())))), ("git cat-file blob", Err("missing".into()))]);
        assert!(scripts_problem(&unreadable, Path::new("."), &lantern(), "origin/main").unwrap().contains("Couldn't read the link"));
        assert!(scripts_problem(&fake(&[("git ls-files -s", Err("boom".into()))]), Path::new("."), &lantern(), "origin/main").unwrap().contains("Couldn't check"));
        // A listing with a made-up blob name never reaches git as an argument.
        let odd = fake(&[("git ls-files -s", Ok(format!("120000 --upload-pack=x 0\tscripts/release/a.sh\n{}", tracked_scripts(&lantern()))))]);
        assert!(scripts_problem(&odd, Path::new("."), &lantern(), "origin/main").is_some());
        assert!(!odd.asked.lock().unwrap().iter().any(|a| a.contains("--upload-pack")));
    }

    /// The checks above have only seen made-up answers; this one asks the real git, in this repository, about Lantern's own recipe.
    #[test]
    fn lanterns_own_scripts_pass_the_hidden_change_and_link_checks_with_the_real_git() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("..");
        let probe = SystemProbe { path: Box::new(|| None) };
        if probe.run(&root, "git", &["rev-parse", "--git-dir"], READ).is_err() {
            return; // not a git checkout (a source archive): nothing to ask
        }
        let r = lantern();
        let pins = recipe::pinned_paths(&r);
        let scripts = recipe::script_files(&r);
        assert!(scripts.len() >= 6, "{scripts:?}");
        assert_eq!(hidden_or_leaving(&probe, &root, &pins, &scripts, &pins.join(", ")), None);
    }

    /// A repository's own fsmonitor and hooks run nothing when the Ship code runs git, and do when plain git does: shown on a real repository.
    #[test]
    fn the_repositorys_own_fsmonitor_and_hooks_are_not_run_by_the_cards_git() {
        let dir = tempfile::tempdir().unwrap();
        let repo = dir.path().join("r");
        let marks = dir.path().join("marks");
        std::fs::create_dir_all(&repo).unwrap();
        std::fs::create_dir_all(&marks).unwrap();
        let plain = |args: &[&str]| std::process::Command::new("git").current_dir(&repo).args(["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false"]).args(args).output().unwrap();
        assert!(plain(&["init", "-q"]).status.success());
        let hook = repo.join(".git/hooks/pre-commit");
        let touch = |name: &str| format!("#!/bin/sh\ntouch '{}'\n", marks.join(name).display());
        std::fs::write(&hook, touch("hook")).unwrap();
        std::fs::write(repo.join("fsmon.sh"), touch("fsmonitor")).unwrap();
        {
            use std::os::unix::fs::PermissionsExt;
            for f in [&hook, &repo.join("fsmon.sh")] {
                std::fs::set_permissions(f, std::fs::Permissions::from_mode(0o755)).unwrap();
            }
        }
        assert!(plain(&["config", "core.fsmonitor", &repo.join("fsmon.sh").display().to_string()]).status.success());
        let probe = SystemProbe { path: Box::new(|| None) };
        probe.run(&repo, "git", &["status", "--porcelain"], READ).unwrap();
        probe.run(&repo, "git", &["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", "commit", "-q", "--allow-empty", "-m", "x"], READ).unwrap();
        let made: Vec<_> = std::fs::read_dir(&marks).unwrap().map(|e| e.unwrap().file_name()).collect();
        assert!(made.is_empty(), "the repository's own settings ran: {made:?}");
        // The same two, through plain git, do run (so the check above can fail).
        plain(&["status", "--porcelain"]);
        plain(&["commit", "-q", "--allow-empty", "-m", "y"]);
        assert!(marks.join("hook").exists(), "the hook is a real one");
        assert!(marks.join("fsmonitor").exists() || std::process::Command::new("git").arg("--version").output().is_err(), "the fsmonitor setting is a real one");
    }

    /// What Lantern itself writes into .lantern (artifacts, dashboards) is ignored by git and is not a script: only the recipe is pinned, and an
    /// ignored file next to a script is still refused. Shown with the real git, on the recipe's own pins.
    #[test]
    fn ignored_files_next_to_a_script_are_refused_and_lanterns_own_ignored_artifacts_are_not() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let r = lantern();
        let git = |args: &[&str]| assert!(std::process::Command::new("git").current_dir(root).args(["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false"]).args(args).output().unwrap().status.success(), "{args:?}");
        git(&["init", "-q"]);
        let mut files = recipe::script_files(&r);
        files.push(".lantern/ship.json".into());
        for f in &files {
            std::fs::create_dir_all(root.join(f).parent().unwrap()).unwrap();
            std::fs::write(root.join(f), "x").unwrap();
        }
        std::fs::write(root.join(".gitignore"), ".lantern/artifacts/\n.lantern/dashboards/\n.env\n").unwrap();
        git(&["add", "-A"]);
        git(&["commit", "-q", "-m", "x"]);
        let probe = SystemProbe { path: Box::new(|| None) };
        assert_eq!(scripts_problem(&probe, root, &r, "HEAD"), None);
        std::fs::create_dir_all(root.join(".lantern/artifacts/ship-proof")).unwrap();
        std::fs::write(root.join(".lantern/artifacts/ship-proof/a.png"), "x").unwrap();
        std::fs::create_dir_all(root.join(".lantern/dashboards")).unwrap();
        std::fs::write(root.join(".lantern/dashboards/d.json"), "x").unwrap();
        assert_eq!(scripts_problem(&probe, root, &r, "HEAD"), None, "Lantern's own files in .lantern are not the recipe");
        std::fs::write(root.join("scripts/release/.env"), "SECRET=1").unwrap();
        let why = scripts_problem(&probe, root, &r, "HEAD").unwrap();
        assert!(why.contains("scripts/release/.env") && why.contains("ignore"), "{why}");
        std::fs::remove_file(root.join("scripts/release/.env")).unwrap();
        std::fs::create_dir_all(root.join("scripts/release/node_modules/x")).unwrap();
        std::fs::write(root.join("scripts/release/node_modules/x/i.js"), "x").unwrap();
        std::fs::write(root.join(".gitignore"), "node_modules/\n.lantern/artifacts/\n").unwrap();
        git(&["add", ".gitignore"]);
        git(&["commit", "-q", "-m", "y"]);
        assert!(scripts_problem(&probe, root, &r, "HEAD").unwrap().contains("node_modules"));
    }

    #[test]
    fn a_read_is_not_run_with_a_path_that_stands_for_the_projects_own_folder() {
        let dir = tempfile::tempdir().unwrap();
        let with = |path: &'static str| SystemProbe { path: Box::new(move || Some(path.to_string())) };
        for bad in ["/usr/bin::/bin", ":/usr/bin", "/usr/bin:", ".:/usr/bin", "bin:/usr/bin"] {
            let err = with(bad).run(dir.path(), "true", &[], READ).unwrap_err();
            assert!(err.contains("PATH"), "{bad:?}: {err}");
        }
        assert!(with("/usr/bin:/bin").run(dir.path(), "true", &[], READ).is_ok());
    }

    /// The same cases as draft.test.mjs, for the card: it says Ready only when `draft.mjs publish` would not refuse.
    #[test]
    fn a_draft_a_hand_pushed_tags_build_is_still_making_or_spoiled_is_not_ready_but_one_that_tag_refused_before_building_is() {
        let main_run = format!(r#"[{{"databaseId":1,"headSha":"{SHA}","status":"completed","conclusion":"success","url":"https://github.com/alyakan/lantern/actions/runs/1"}}]"#);
        let releases = format!("[{},{}]", full_draft(SHA), r#"{"tag_name":"v0.1.190","draft":false,"prerelease":false}"#);
        let tag_run = |branch: &str, status: &str, conclusion: &str| format!(r#"[{{"databaseId":9,"headSha":"{SHA}","status":"{status}","conclusion":"{conclusion}","url":"https://github.com/alyakan/lantern/actions/runs/9","event":"push","headBranch":"{branch}"}}]"#);
        let state = |tags: String, view: Result<String, String>| {
            let f = fake(&[
                ("gh run list --repo alyakan/lantern --workflow release.yml --commit", Ok(tags)),
                ("gh run view 9", view),
                ("gh run list", Ok(main_run.clone())),
                ("gh api repos/alyakan/lantern/releases", Ok(releases.clone())),
            ]);
            status(&f, false).draft
        };
        let nothing = || Err("not asked".to_string());
        assert_eq!(state("[]".into(), nothing()).state, DraftState::Ready);
        assert_eq!(state(tag_run("v0.1.191", "completed", "success"), nothing()).state, DraftState::Ready, "a tag run that finished well, or skipped everything, changes nothing");
        assert_eq!(state(tag_run("v0.1.192", "completed", "failure"), nothing()).state, DraftState::Ready, "another version's tag is not this one's");
        assert_eq!(state(tag_run("main", "completed", "failure"), nothing()).state, DraftState::Ready, "and a run of main is not a tag's");
        let running = state(tag_run("v0.1.191", "in_progress", ""), nothing());
        assert_eq!(running.state, DraftState::Building);
        assert!(running.note.contains("still running") && running.url.as_deref() == Some("https://github.com/alyakan/lantern/actions/runs/9"), "{running:?}");
        let jobs = |steps: &[(&str, &str)]| Ok(format!(r#"{{"jobs":[{{"name":"release","conclusion":"failure","steps":[{}]}}]}}"#, steps.iter().map(|(n, c)| format!(r#"{{"name":"{n}","conclusion":"{c}"}}"#)).collect::<Vec<_>>().join(",")));
        let spoiled = state(tag_run("v0.1.191", "completed", "failure"), jobs(&[("Build", "failure")]));
        assert_eq!(spoiled.state, DraftState::Failed);
        assert!(spoiled.note.contains("by hand") && spoiled.note.contains("failure"), "{spoiled:?}");
        assert_eq!(state(tag_run("v0.1.191", "completed", "cancelled"), nothing()).state, DraftState::Failed, "what can't be looked into blocks");
        // The tag's build that was refused at the draft check built nothing: it doesn't block.
        let refused = jobs(&[("Checkout", "success"), ("No draft or published release of this tag is in the way", "failure"), ("Build", "skipped")]);
        assert_eq!(state(tag_run("v0.1.191", "completed", "failure"), refused).state, DraftState::Ready);
        // ... unless something else failed too.
        let both = jobs(&[("No draft or published release of this tag is in the way", "failure"), ("Notarize", "failure")]);
        assert_eq!(state(tag_run("v0.1.191", "completed", "failure"), both).state, DraftState::Failed);
        // When the tag's builds can't be read, it isn't called ready.
        let f = fake(&[("gh run list --repo alyakan/lantern --workflow release.yml --commit", Err("HTTP 502".into())), ("gh run list", Ok(main_run.clone())), ("gh api repos/alyakan/lantern/releases", Ok(releases.clone()))]);
        let unknown = status(&f, false).draft;
        assert_eq!(unknown.state, DraftState::Building);
        assert!(unknown.note.contains("Couldn't check"), "{unknown:?}");
    }

    #[test]
    fn a_link_that_is_not_github_is_never_shown() {
        let runs = r#"[{"databaseId":1,"headSha":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","status":"in_progress","conclusion":"","url":"https://evil.example/x"}]"#;
        let s = with_runs(runs, r#"[{"tag_name":"v0.1.190","draft":false,"prerelease":false}]"#);
        assert_eq!(s.draft.url, None);
        assert_eq!(github_link("javascript:alert(1)"), None);
        assert_eq!(github_link("https://github.com/a b"), None);
    }

    #[test]
    fn what_could_not_be_read_is_said_in_words_and_the_rest_still_shows() {
        let s = status(&fake(&[("gh api repos/alyakan/lantern/releases", Err("HTTP 401: bad credentials".into())), ("git fetch", Err("could not resolve host".into()))]), false);
        assert!(s.problems.iter().any(|p| p.contains("fetch")));
        assert!(s.problems.iter().any(|p| p.contains("releases")));
        // The tags still give a version to count from.
        assert_eq!(s.next_version.as_deref(), Some("0.1.191"));
    }

    #[test]
    fn a_commit_title_from_the_repository_is_shown_as_plain_words() {
        let log = format!("\u{1e}{SHA}\u{1f}feat: \u{1b}[31mred\u{202e}evil\u{0}\n\nsrc/a.ts\n");
        let s = status(&fake(&[("git log --reverse", Ok(log))]), false);
        assert_eq!(s.changes[0].title, "[31mred evil");
    }
}
