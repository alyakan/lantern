//! A project's pull requests, for the Pull requests tab of its chats: the open ones of the repository the chat's folder is in,
//! with what the tab needs beyond the Desk's list (status.rs): the review threads still waiting on you, and how far a pull
//! request's branch is behind its base (a stacked one whose base moved on needs rebasing). Read-only. `gh` runs outside any
//! checkout and is told the repository by GraphQL variables, never by text put into a query. What comes back (titles, branch
//! names, logins) is shown, never handed to a model.

use std::collections::HashMap;
use std::path::Path;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use crate::checks::{run_program, Keep};
use crate::git;
use crate::status::{gh_failed, github_of, Gh};

const GH_TIMEOUT: Duration = Duration::from_secs(30);
/// How long what GitHub said is used before it is asked again.
const GH_FRESH: Duration = Duration::from_secs(90);
/// Asked for fresh at most this often (the tab's Refresh).
const FRESH_MIN: Duration = Duration::from_secs(15);
/// The open pull requests looked at, most recently updated first.
const PULLS_MAX: usize = 50;
/// The pull requests whose distance from their base is asked, at most (one aliased field each).
const COMPARE_MAX: usize = 30;

const PULLS_QUERY: &str = r#"query($owner: String!, $name: String!) {
  viewer { login }
  repository(owner: $owner, name: $name) {
    defaultBranchRef { name }
    pullRequests(states: OPEN, first: 50, orderBy: {field: UPDATED_AT, direction: DESC}) {
      nodes {
        number title url isDraft updatedAt
        author { login }
        headRefName baseRefName isCrossRepository
        mergeable mergeStateStatus reviewDecision
        totalCommentsCount
        commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }
        reviewRequests(first: 20) { nodes { requestedReviewer { ... on User { login } } } }
        reviewThreads(first: 100) { nodes { isResolved opener: comments(first: 1) { nodes { author { login } } } latest: comments(last: 1) { nodes { author { login } reactionGroups { viewerHasReacted } } } } }
      }
    }
  }
}"#;

#[derive(Clone, Debug, PartialEq, serde::Serialize)]
pub struct Pull {
    pub number: u32,
    pub title: String,
    /// GitHub's page for it (always https://github.com/…, or empty).
    pub url: String,
    pub author: String,
    pub branch: String,
    pub base: String,
    /// Its branch is in a fork, not this repository: it never joins a stack (a fork's branch can share a name with one here).
    pub fork: bool,
    pub draft: bool,
    /// ISO 8601, as GitHub has it.
    pub updated_at: String,
    /// "pass", "fail", "pending" or "none".
    pub checks: &'static str,
    /// APPROVED, CHANGES_REQUESTED, REVIEW_REQUIRED; None when there is none.
    pub review: Option<String>,
    /// MERGEABLE, CONFLICTING or UNKNOWN.
    pub mergeable: Option<String>,
    /// CLEAN, BEHIND, BLOCKED, DIRTY, DRAFT, HAS_HOOKS, UNSTABLE or UNKNOWN.
    pub merge_state: Option<String>,
    /// Comments of every kind, as GitHub counts them.
    pub comments: u32,
    /// Your review is asked for (you, not a team you are in).
    pub review_asked: bool,
    /// Review threads not resolved.
    pub threads_open: u32,
    /// Of those, the ones waiting on you: someone else wrote the last word and you haven't reacted to it, on your pull request
    /// or in a thread you started.
    pub threads_waiting: u32,
    /// Commits on its base branch that its branch doesn't have; None when it wasn't asked or GitHub couldn't say.
    pub behind: Option<u32>,
}

#[derive(Clone, Debug, PartialEq, serde::Serialize)]
pub struct CheckedOut {
    pub path: String,
    pub branch: Option<String>,
}

#[derive(Clone, Debug, PartialEq, serde::Serialize)]
pub struct ProjectPulls {
    /// "owner/name" on GitHub, when it is there.
    pub github: Option<String>,
    pub gh: Gh,
    pub error: Option<String>,
    /// Who gh is logged in as.
    pub viewer: Option<String>,
    pub default_branch: Option<String>,
    pub pulls: Vec<Pull>,
    /// The repository's checkouts (the main one first) and the branch each is on, so a step goes to the chat on its branch.
    pub checkouts: Vec<CheckedOut>,
}

#[derive(Clone, Debug, PartialEq)]
struct FromGh {
    gh: Gh,
    error: Option<String>,
    viewer: Option<String>,
    default_branch: Option<String>,
    pulls: Vec<Pull>,
}

static CACHE: Mutex<Option<HashMap<String, (Instant, FromGh)>>> = Mutex::new(None);

/// Checks rolled up from GraphQL's `statusCheckRollup.state`.
fn checks_of(state: Option<&str>) -> &'static str {
    match state {
        Some("SUCCESS") => "pass",
        Some("FAILURE" | "ERROR") => "fail",
        Some("PENDING" | "EXPECTED") => "pending",
        _ => "none",
    }
}

fn word(v: &serde_json::Value) -> Option<String> {
    v.as_str().filter(|s| !s.is_empty()).map(String::from)
}

fn same(a: &str, b: &str) -> bool {
    a.eq_ignore_ascii_case(b)
}

/// Who is asking, the repository's default branch, and its open pull requests.
type Parsed = (Option<String>, Option<String>, Vec<Pull>);

/// The open pull requests in what `PULLS_QUERY` answered, and who is asking, with the threads waiting on `viewer` counted.
/// A GraphQL error with no data is an error; one with data (a field GitHub left out) keeps what came.
fn parse_pulls(json: &[u8]) -> Result<Parsed, String> {
    let v: serde_json::Value = serde_json::from_slice(json).map_err(|e| format!("gh api graphql: {e}"))?;
    let data = &v["data"];
    if data.is_null() {
        let why = v["errors"][0]["message"].as_str().unwrap_or("GitHub answered without data");
        return Err(why.chars().take(200).collect());
    }
    let viewer = word(&data["viewer"]["login"]);
    let repo = &data["repository"];
    if repo.is_null() {
        return Err("GitHub doesn't know this repository, or gh can't see it.".into());
    }
    let default_branch = word(&repo["defaultBranchRef"]["name"]);
    let me = viewer.clone().unwrap_or_default();
    let nodes = repo["pullRequests"]["nodes"].as_array().cloned().unwrap_or_default();
    let pulls = nodes
        .iter()
        .take(PULLS_MAX)
        .filter_map(|p| {
            let number = u32::try_from(p["number"].as_u64()?).ok()?;
            let author = p["author"]["login"].as_str().unwrap_or("").to_string();
            let mine = !me.is_empty() && same(&author, &me);
            let url = p["url"].as_str().filter(|u| u.starts_with("https://github.com/")).unwrap_or("").to_string();
            let threads = p["reviewThreads"]["nodes"].as_array().cloned().unwrap_or_default();
            let open: Vec<_> = threads.iter().filter(|t| t["isResolved"].as_bool() == Some(false)).collect();
            let login = |t: &serde_json::Value, which: &str| t[which]["nodes"][0]["author"]["login"].as_str().unwrap_or("").to_string();
            // An emoji on the last word is an answer too: you saw it and had nothing to add.
            let reacted = |t: &serde_json::Value| t["latest"]["nodes"][0]["reactionGroups"].as_array().is_some_and(|g| g.iter().any(|r| r["viewerHasReacted"].as_bool() == Some(true)));
            let waiting = open
                .iter()
                .filter(|t| {
                    let (opener, latest) = (login(t, "opener"), login(t, "latest"));
                    !me.is_empty() && !same(&latest, &me) && !reacted(t) && (mine || same(&opener, &me))
                })
                .count();
            let review_asked = !me.is_empty()
                && p["reviewRequests"]["nodes"].as_array().is_some_and(|l| l.iter().any(|r| r["requestedReviewer"]["login"].as_str().is_some_and(|x| same(x, &me))));
            Some(Pull {
                number,
                title: p["title"].as_str().unwrap_or("").to_string(),
                url,
                author,
                branch: p["headRefName"].as_str().unwrap_or("").to_string(),
                base: p["baseRefName"].as_str().unwrap_or("").to_string(),
                fork: p["isCrossRepository"].as_bool().unwrap_or(false),
                draft: p["isDraft"].as_bool().unwrap_or(false),
                updated_at: p["updatedAt"].as_str().unwrap_or("").to_string(),
                checks: checks_of(p["commits"]["nodes"][0]["commit"]["statusCheckRollup"]["state"].as_str()),
                review: word(&p["reviewDecision"]),
                mergeable: word(&p["mergeable"]),
                merge_state: word(&p["mergeStateStatus"]),
                comments: p["totalCommentsCount"].as_u64().and_then(|n| u32::try_from(n).ok()).unwrap_or(0),
                review_asked,
                threads_open: open.len() as u32,
                threads_waiting: waiting as u32,
                behind: None,
            })
        })
        .collect();
    Ok((viewer, default_branch, pulls))
}

/// A branch name safe to hand GitHub as a ref (and to show): what git allows, less anything that could read as an option or a range.
pub fn safe_ref(s: &str) -> bool {
    !s.is_empty() && s.len() <= 200 && !s.starts_with('-') && !s.contains("..") && s.bytes().all(|b| b.is_ascii_alphanumeric() || b"._/-".contains(&b))
}

/// The pull requests whose distance from their base is asked: yours, with branch names safe to ask about, at most `COMPARE_MAX`.
fn to_compare(pulls: &[Pull], viewer: &str) -> Vec<usize> {
    pulls.iter().enumerate().filter(|(_, p)| !p.fork && same(&p.author, viewer) && safe_ref(&p.base) && safe_ref(&p.branch)).map(|(i, _)| i).take(COMPARE_MAX).collect()
}

/// The compare query for `picked` pull requests: one aliased `ref(…){compare(…)}` per pull request, the branch names as variables.
fn compare_query(n: usize) -> String {
    let vars: String = (0..n).map(|i| format!(", $b{i}: String!, $h{i}: String!")).collect();
    let fields: String = (0..n).map(|i| format!(" p{i}: ref(qualifiedName: $b{i}) {{ compare(headRef: $h{i}) {{ behindBy }} }}")).collect();
    format!("query($owner: String!, $name: String!{vars}) {{ repository(owner: $owner, name: $name) {{{fields} }} }}")
}

/// Each asked pull request's `behindBy` in what `compare_query` answered, in order (None when GitHub couldn't say).
fn parse_behind(json: &[u8], n: usize) -> Vec<Option<u32>> {
    let v: serde_json::Value = serde_json::from_slice(json).unwrap_or_default();
    let repo = &v["data"]["repository"];
    (0..n).map(|i| repo[format!("p{i}")]["compare"]["behindBy"].as_u64().and_then(|n| u32::try_from(n).ok())).collect()
}

fn ask_github(github: &str, path_env: Option<&str>) -> FromGh {
    let outside = std::env::temp_dir();
    let (owner, name) = github.split_once('/').unwrap_or((github, ""));
    let owner_arg = format!("owner={owner}");
    let name_arg = format!("name={name}");
    let query_arg = format!("query={PULLS_QUERY}");
    let mut got = FromGh { gh: Gh::Ready, error: None, viewer: None, default_branch: None, pulls: Vec::new() };
    let out = run_program("gh", &outside, &["api", "graphql", "-f", &query_arg, "-f", &owner_arg, "-f", &name_arg], path_env, GH_TIMEOUT, Keep::Head);
    let out = match out {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return FromGh { gh: Gh::Missing, ..got },
        Err(e) => return FromGh { gh: Gh::Failed, error: Some(e.to_string()), ..got },
        // GraphQL errors come back on a failed exit with the JSON on stdout: read it first.
        Ok(out) => match parse_pulls(&out.stdout) {
            Ok(parsed) => parsed,
            Err(_) if !out.success => {
                let (gh, why) = gh_failed(&out.stderr);
                return FromGh { gh, error: Some(why), ..got };
            }
            Err(why) => return FromGh { gh: Gh::Failed, error: Some(why), ..got },
        },
    };
    (got.viewer, got.default_branch, got.pulls) = out;
    let Some(viewer) = got.viewer.clone() else { return got };
    let picked = to_compare(&got.pulls, &viewer);
    if picked.is_empty() {
        return got;
    }
    let query_arg = format!("query={}", compare_query(picked.len()));
    let mut args: Vec<String> = vec!["api".into(), "graphql".into(), "-f".into(), query_arg, "-f".into(), owner_arg, "-f".into(), name_arg];
    for (i, &at) in picked.iter().enumerate() {
        let p = &got.pulls[at];
        args.extend(["-f".into(), format!("b{i}=refs/heads/{}", p.base), "-f".into(), format!("h{i}={}", p.branch)]);
    }
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    // Partial answers are fine (a branch deleted since): each field stands alone.
    if let Ok(out) = run_program("gh", &outside, &args, path_env, GH_TIMEOUT, Keep::Head) {
        for (at, behind) in picked.iter().zip(parse_behind(&out.stdout, picked.len())) {
            got.pulls[*at].behind = behind;
        }
    }
    got
}

fn from_github(github: &str, fresh: bool, path_env: Option<&str>) -> FromGh {
    if let Some((at, kept)) = CACHE.lock().ok().and_then(|c| c.as_ref()?.get(github).cloned()) {
        let limit = if fresh { FRESH_MIN } else { GH_FRESH };
        if at.elapsed() < limit {
            return kept;
        }
    }
    let got = ask_github(github, path_env);
    if let Ok(mut cache) = CACHE.lock() {
        cache.get_or_insert_with(HashMap::new).insert(github.to_string(), (Instant::now(), got.clone()));
    }
    got
}

/// The checkouts in `git worktree list --porcelain -z`, the main one first.
fn checkouts_of(porcelain_z: &str) -> Vec<CheckedOut> {
    crate::storage::scan::parse_worktrees(porcelain_z).into_iter().map(|w| CheckedOut { path: w.path.to_string_lossy().into_owned(), branch: w.branch }).collect()
}

/// The pull requests of the repository `folder` is in. Blocking: call it off the async threads.
pub fn project_pulls(folder: &Path, fresh: bool, path_env: Option<&str>) -> ProjectPulls {
    let none = |gh: Gh, error: Option<String>| ProjectPulls { github: None, gh, error, viewer: None, default_branch: None, pulls: Vec::new(), checkouts: Vec::new() };
    if !folder.is_absolute() || !folder.is_dir() || git::common_dir(folder, path_env).is_none() {
        return none(Gh::NotGithub, Some("This folder isn't in a git repository.".into()));
    }
    let checkouts = git::run_raw(folder, &["--no-optional-locks", "worktree", "list", "--porcelain", "-z"], path_env).map(|p| checkouts_of(&p)).unwrap_or_default();
    let Some(github) = git::run(folder, &["remote", "get-url", "origin"], path_env).ok().and_then(|u| github_of(&u)) else {
        return ProjectPulls { checkouts, ..none(Gh::NotGithub, None) };
    };
    let got = from_github(&github, fresh, path_env);
    ProjectPulls { github: Some(github), gh: got.gh, error: got.error, viewer: got.viewer, default_branch: got.default_branch, pulls: got.pulls, checkouts }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pr(extra: &str) -> String {
        format!(
            r#"{{"number":7,"title":"Number rules","url":"https://github.com/o/r/pull/7","isDraft":false,"updatedAt":"2026-12-08T10:00:00Z","author":{{"login":"Aly"}},"headRefName":"feat/b","baseRefName":"feat/a","mergeable":"MERGEABLE","mergeStateStatus":"CLEAN","reviewDecision":"APPROVED","totalCommentsCount":9,"commits":{{"nodes":[{{"commit":{{"statusCheckRollup":{{"state":"SUCCESS"}}}}}}]}},"reviewRequests":{{"nodes":[]}}{extra}}}"#
        )
    }

    fn thread(resolved: bool, opener: &str, latest: &str) -> String {
        format!(r#"{{"isResolved":{resolved},"opener":{{"nodes":[{{"author":{{"login":"{opener}"}}}}]}},"latest":{{"nodes":[{{"author":{{"login":"{latest}"}}}}]}}}}"#)
    }

    /// A thread whose last comment carries a reaction of yours (and one of someone else's, which doesn't count).
    fn reacted(opener: &str, latest: &str, mine: bool) -> String {
        thread(false, opener, latest).replace(r#""}}]}}"#, &format!(r#""}},"reactionGroups":[{{"viewerHasReacted":false}},{{"viewerHasReacted":{mine}}}]}}]}}}}"#))
    }

    fn answer(nodes: &[String]) -> Vec<u8> {
        format!(r#"{{"data":{{"viewer":{{"login":"aly"}},"repository":{{"defaultBranchRef":{{"name":"main"}},"pullRequests":{{"nodes":[{}]}}}}}}}}"#, nodes.join(",")).into_bytes()
    }

    #[test]
    fn counts_the_threads_waiting_on_you_on_your_pull_request() {
        let threads = [thread(false, "sara", "sara"), thread(false, "sara", "aly"), thread(true, "sara", "sara"), thread(false, "coderabbitai", "coderabbitai")].join(",");
        let json = answer(&[pr(&format!(r#","reviewThreads":{{"nodes":[{threads}]}}"#))]);
        let (viewer, base, pulls) = parse_pulls(&json).unwrap();
        assert_eq!((viewer.as_deref(), base.as_deref()), (Some("aly"), Some("main")));
        let p = &pulls[0];
        // Unresolved: three. Waiting on you: sara's last word and the bot's; the one you answered last isn't.
        assert_eq!((p.threads_open, p.threads_waiting), (3, 2));
        assert_eq!((p.checks, p.comments, p.review.as_deref(), p.base.as_str()), ("pass", 9, Some("APPROVED"), "feat/a"));
        assert!(!p.review_asked);
    }

    #[test]
    fn an_emoji_of_yours_on_the_last_word_answers_a_thread() {
        let threads = [reacted("sara", "sara", true), reacted("sara", "sara", false), thread(false, "sara", "sara")].join(",");
        let (_, _, pulls) = parse_pulls(&answer(&[pr(&format!(r#","reviewThreads":{{"nodes":[{threads}]}}"#))])).unwrap();
        assert_eq!((pulls[0].threads_open, pulls[0].threads_waiting), (3, 2));
    }

    #[test]
    fn on_someone_elses_pull_request_only_your_own_threads_wait_on_you() {
        let threads = [thread(false, "aly", "bob"), thread(false, "sara", "bob"), thread(false, "aly", "aly")].join(",");
        let theirs = pr(&format!(r#","reviewThreads":{{"nodes":[{threads}]}}"#)).replace(r#""login":"Aly""#, r#""login":"bob""#).replace(r#""reviewRequests":{"nodes":[]}"#, r#""reviewRequests":{"nodes":[{"requestedReviewer":{"login":"ALY"}},{"requestedReviewer":{}}]}"#);
        let (_, _, pulls) = parse_pulls(&answer(&[theirs])).unwrap();
        assert_eq!((pulls[0].threads_open, pulls[0].threads_waiting), (3, 1));
        assert!(pulls[0].review_asked);
    }

    #[test]
    fn reads_checks_and_leaves_a_link_that_isnt_githubs_out() {
        let odd = pr("").replace("https://github.com/o/r/pull/7", "javascript:alert(1)").replace(r#""state":"SUCCESS""#, r#""state":"FAILURE""#);
        let (_, _, pulls) = parse_pulls(&answer(&[odd])).unwrap();
        assert_eq!((pulls[0].url.as_str(), pulls[0].checks), ("", "fail"));
        assert_eq!(checks_of(Some("PENDING")), "pending");
        assert_eq!(checks_of(None), "none");
    }

    #[test]
    fn a_graphql_error_without_data_is_an_error() {
        assert_eq!(parse_pulls(br#"{"errors":[{"message":"Bad credentials"}]}"#).unwrap_err(), "Bad credentials");
        assert!(parse_pulls(br#"{"data":{"viewer":{"login":"aly"},"repository":null}}"#).is_err());
        assert!(parse_pulls(b"nope").is_err());
    }

    #[test]
    fn asks_how_far_behind_only_your_pull_requests_with_safe_branch_names() {
        let p = |author: &str, base: &str, branch: &str| Pull {
            number: 1, title: String::new(), url: String::new(), author: author.into(), branch: branch.into(), base: base.into(), fork: branch == "fork", draft: false, updated_at: String::new(), checks: "none", review: None, mergeable: None, merge_state: None, comments: 0, review_asked: false, threads_open: 0, threads_waiting: 0, behind: None,
        };
        let pulls = [p("aly", "main", "feat/a"), p("bob", "main", "feat/x"), p("aly", "feat/a", "feat/b"), p("aly", "main", "-oops"), p("ALY", "feat/b", "x..y"), p("aly", "main", "fork")];
        assert_eq!(to_compare(&pulls, "aly"), vec![0, 2]);
        let q = compare_query(2);
        assert!(q.contains("$b1: String!, $h1: String!"));
        assert!(q.contains("p1: ref(qualifiedName: $b1) { compare(headRef: $h1) { behindBy } }"));
        let json = br#"{"data":{"repository":{"p0":{"compare":{"behindBy":0}},"p1":null}},"errors":[{"message":"x"}]}"#;
        assert_eq!(parse_behind(json, 2), vec![Some(0), None]);
    }

    #[test]
    fn safe_refs() {
        assert!(safe_ref("feature/lum-2679-number-rules"));
        for bad in ["", "-x", "a..b", "a b", "a;b", "a\"b"] {
            assert!(!safe_ref(bad), "{bad}");
        }
    }

    #[test]
    fn lists_the_checkouts_main_first() {
        let z = "worktree /r\0HEAD abc\0branch refs/heads/main\0\0worktree /r-wt/a\0HEAD def\0branch refs/heads/feat/a\0\0";
        assert_eq!(checkouts_of(z), vec![CheckedOut { path: "/r".into(), branch: Some("main".into()) }, CheckedOut { path: "/r-wt/a".into(), branch: Some("feat/a".into()) }]);
    }

    /// Asks GitHub for real: `cargo test --lib real_pulls -- --ignored --nocapture` (needs gh logged in).
    #[test]
    #[ignore]
    fn real_pulls() {
        // LANTERN_PULLS_FOLDER picks another checkout (this repository may have none open).
        let here = std::env::var("LANTERN_PULLS_FOLDER").map(std::path::PathBuf::from).unwrap_or_else(|_| std::env::current_dir().unwrap().parent().unwrap().to_path_buf());
        let path = std::env::var("PATH").ok();
        let got = project_pulls(&here, true, path.as_deref());
        println!("{got:#?}");
        assert_eq!(got.gh, Gh::Ready, "{:?}", got.error);
    }
}
