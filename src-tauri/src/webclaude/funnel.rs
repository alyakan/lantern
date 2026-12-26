//! Tailscale Funnel, through the `tailscale` command: what puts the connector (on 127.0.0.1) on the internet at
//! https://<this Mac's tailnet name>, port 443, for claude.ai's servers to call. Lantern only ever touches port 443's
//! entry, and only when it points at the connector or is free: anything else the user serves (another port, or 443 for
//! something of theirs) is left alone.

use serde_json::Value;
use std::path::{Path, PathBuf};
use std::time::Duration;

pub const FUNNEL_PORT: u16 = 443;
/// The phone's public way (remote/anywhere.rs) has a port of its own, so it and the connector are never one switch: Funnel
/// is turned on and off per port, and `off` clears a port whole. 8443 is left to whatever the user serves there.
pub const PHONE_PORT: u16 = 10000;

/// Where the `tailscale` command is: the Mac app's own, else one on PATH.
pub fn cli() -> Option<PathBuf> {
    let app = PathBuf::from("/Applications/Tailscale.app/Contents/MacOS/Tailscale");
    if app.exists() {
        return Some(app);
    }
    ["/opt/homebrew/bin/tailscale", "/usr/local/bin/tailscale"].iter().map(PathBuf::from).find(|p| p.exists())
}

/// What `tailscale status --json` says of this Mac: its tailnet name, and whether Funnel is allowed for it.
#[derive(Debug, Clone, PartialEq)]
pub struct Node {
    pub dns_name: String,
    pub funnel_allowed: bool,
    pub running: bool,
    /// Tailscale's servers see this Mac (one that doesn't say counts as seen).
    pub online: bool,
}

pub fn parse_status(v: &Value) -> Option<Node> {
    let me = v.get("Self")?;
    let dns_name = me["DNSName"].as_str()?.trim_end_matches('.').to_string();
    if dns_name.is_empty() {
        return None;
    }
    let caps: Vec<&str> = me["Capabilities"].as_array().map(|a| a.iter().filter_map(Value::as_str).collect()).unwrap_or_default();
    let in_map = me["CapMap"].as_object().is_some_and(|m| m.contains_key("funnel"));
    Some(Node { dns_name, funnel_allowed: caps.contains(&"funnel") || in_map, running: v["BackendState"] == "Running", online: me["Online"].as_bool().unwrap_or(true) })
}

/// What a port of `funnel status --json` serves now.
#[derive(Debug, Clone, PartialEq)]
pub enum PortState {
    Free,
    /// Proxied to Lantern's local port, and on the internet (AllowFunnel) or only on the tailnet.
    Ours { public: bool },
    /// Something else of the user's: Lantern leaves it.
    Taken(String),
}

pub fn parse_funnel(v: &Value, dns_name: &str, local: &str) -> PortState {
    parse_port(v, dns_name, FUNNEL_PORT, local)
}

fn parse_port(v: &Value, dns_name: &str, port: u16, local: &str) -> PortState {
    let key = format!("{dns_name}:{port}");
    let Some(web) = v["Web"].get(&key) else {
        return if v["TCP"].get(port.to_string()).is_some() { PortState::Taken("a TCP forward".into()) } else { PortState::Free };
    };
    let handlers = web["Handlers"].as_object();
    let ours = handlers.is_some_and(|h| h.len() == 1 && h.get("/").and_then(|r| r["Proxy"].as_str()) == Some(local));
    if ours {
        return PortState::Ours { public: v["AllowFunnel"][&key].as_bool().unwrap_or(false) };
    }
    let what = handlers.and_then(|h| h.values().next()).map(|r| r.to_string()).unwrap_or_else(|| "something".into());
    PortState::Taken(cut(&what))
}

/// The address Tailscale says to open, from what it printed (turning Funnel on for the tailnet).
pub fn url_in(text: &str) -> Option<String> {
    text.split_whitespace().find(|w| w.starts_with("https://login.tailscale.com/") && w.len() <= WORDS_MAX).map(|w| w.trim_end_matches(['.', ',', ')']).to_string())
}

/// What a run of the `tailscale` command said. Its JSON is on stdout alone: stderr may carry a warning beside it.
struct Said {
    ok: bool,
    out: String,
    err: String,
}

impl Said {
    fn all(&self) -> String {
        format!("{}{}", self.out, self.err).trim().to_string()
    }

    /// For the user, in an error.
    fn words(&self) -> String {
        cut(&self.all())
    }
}

/// The most of what Tailscale printed that goes into an error: Settings and the inbox show it whole.
const WORDS_MAX: usize = 300;

fn cut(text: &str) -> String {
    match text.char_indices().nth(WORDS_MAX) {
        Some((end, _)) => format!("{}…", &text[..end]),
        None => text.to_string(),
    }
}

/// Whether claude.ai can reach the connector.
#[derive(Debug, Clone, PartialEq)]
pub enum Reach {
    /// At this public base address (https://<name>).
    Open(String),
    /// Port 443 is free, or on the tailnet only, and it wasn't to be put back.
    Gone,
}

/// Why it couldn't be opened or closed. `started`: the command that does it was started, so Tailscale may have done it all the same.
#[derive(Debug, Clone, PartialEq)]
pub struct Fail {
    pub why: String,
    pub started: bool,
}

impl From<String> for Fail {
    fn from(why: String) -> Self {
        Self { why, started: false }
    }
}

/// Runs the `tailscale` command. Tailscale.app's binary is both the app and the command, and it acts as the command
/// only when TERM is set: an app opened from the Dock or Finder has none, and then it tries to open its own window
/// ("The Tailscale GUI failed to start") and prints no status. So TERM is always given, as `dumb` (no colours either).
async fn run(cli: &Path, args: &[&str], secs: u64) -> Result<Said, String> {
    let mut cmd = tokio::process::Command::new(cli);
    cmd.args(args).env("TERM", "dumb").kill_on_drop(true).stdin(std::process::Stdio::null());
    match tokio::time::timeout(Duration::from_secs(secs), cmd.output()).await {
        Ok(Ok(out)) => Ok(Said { ok: out.status.success(), out: String::from_utf8_lossy(&out.stdout).into_owned(), err: String::from_utf8_lossy(&out.stderr).into_owned() }),
        Ok(Err(e)) => Err(format!("Couldn't run tailscale: {e}")),
        Err(_) => Err("timeout".into()),
    }
}

/// `run`'s timeout in words: a Tailscale still starting (Lantern opened at login) doesn't answer at all.
fn no_answer(e: String) -> String {
    if e == "timeout" { "Tailscale didn't answer. It may still be starting.".into() } else { e }
}

async fn node(cli: &Path) -> Result<Node, String> {
    let said = run(cli, &["status", "--json", "--peers=false"], 10).await.map_err(no_answer)?;
    let v: Value = serde_json::from_str(&said.out).map_err(|_| if said.ok { "Tailscale's status couldn't be read.".to_string() } else { format!("Tailscale says: {}", said.words()) })?;
    let node = parse_status(&v).ok_or("Tailscale isn't signed in on this Mac.")?;
    if !node.running {
        return Err("Tailscale is off. Turn it on, then try again.".into());
    }
    Ok(node)
}

async fn port_state(cli: &Path, node: &Node, port: u16, local: &str) -> Result<PortState, String> {
    let said = run(cli, &["funnel", "status", "--json"], 10).await.map_err(no_answer)?;
    if !said.ok {
        return Err(format!("Tailscale couldn't say what it serves on port {port}: {}", said.words()));
    }
    // Nothing served is `{}`. Anything it can't be read as isn't "free": opening over it could replace what the user serves.
    match serde_json::from_str::<Value>(&said.out) {
        Ok(v) if v.is_object() || v.is_null() => Ok(parse_port(&v, &node.dns_name, port, local)),
        _ => Err(format!("What Tailscale serves on port {port} couldn't be read.")),
    }
}

/// Whether the connector is on the internet. One that isn't is put there when `put_back`, else it is `Gone`.
pub async fn open(local_port: u16, put_back: bool) -> Result<Reach, Fail> {
    open_with(cli().as_deref(), local_port, put_back).await
}

/// The same for the phone's public way, on its own port.
pub async fn open_phone(local_port: u16, put_back: bool) -> Result<Reach, Fail> {
    open_on(cli().as_deref(), PHONE_PORT, local_port, put_back).await
}

pub async fn close_phone(local_port: u16, before_off: impl FnOnce() + Send) -> Result<bool, Fail> {
    close_on(cli().as_deref(), PHONE_PORT, local_port, before_off).await
}

async fn open_with(cli: Option<&Path>, local_port: u16, put_back: bool) -> Result<Reach, Fail> {
    open_on(cli, FUNNEL_PORT, local_port, put_back).await
}

pub(crate) async fn open_on(cli: Option<&Path>, https_port: u16, local_port: u16, put_back: bool) -> Result<Reach, Fail> {
    let cli = cli.ok_or_else(|| "Tailscale isn't installed. Install it from tailscale.com and sign in, then try again.".to_string())?;
    let node = node(cli).await?;
    if !node.online {
        return Err("Tailscale isn't connected. Check this Mac's internet connection.".to_string().into());
    }
    let local = format!("http://127.0.0.1:{local_port}");
    let base = if https_port == FUNNEL_PORT { format!("https://{}", node.dns_name) } else { format!("https://{}:{https_port}", node.dns_name) };
    match port_state(cli, &node, https_port, &local).await? {
        PortState::Ours { public: true } => return Ok(Reach::Open(base)),
        PortState::Taken(what) => return Err(format!("Tailscale already serves {what} on port {https_port} of this Mac. Lantern won't replace it: turn that off (tailscale funnel --https={https_port} off) and try again.").into()),
        _ if !put_back => return Ok(Reach::Gone),
        _ => {}
    }
    if !node.funnel_allowed {
        return Err("Funnel isn't allowed for this Mac in your tailnet. Turn it on in the Tailscale admin console (Access controls → Funnel), then try again.".to_string().into());
    }
    let port = format!("--https={https_port}");
    let why = match run(cli, &["funnel", "--bg", &port, &local], 20).await {
        Ok(said) if said.ok => return Ok(Reach::Open(base)),
        Ok(said) => match url_in(&said.all()) {
            Some(url) => format!("Tailscale needs Funnel turned on for your tailnet first: open {url}, then try again."),
            None => format!("Tailscale couldn't start Funnel: {}", said.words()),
        },
        Err(e) if e == "timeout" => format!("Tailscale didn't answer in time. It may be waiting for Funnel to be turned on for your tailnet: run `tailscale funnel {https_port}` in Terminal to see what it asks."),
        Err(e) => e,
    };
    Err(Fail { why, started: true })
}

/// Takes the connector off port 443, if the port is still the connector's. Whether it was on the internet.
pub async fn close(local_port: u16) -> Result<bool, Fail> {
    close_with(cli().as_deref(), local_port).await
}

async fn close_with(cli: Option<&Path>, local_port: u16) -> Result<bool, Fail> {
    close_on(cli, FUNNEL_PORT, local_port, || {}).await
}

/// `before_off` runs just before a public Funnel is taken off, and not otherwise.
pub(crate) async fn close_on(cli: Option<&Path>, https_port: u16, local_port: u16, before_off: impl FnOnce() + Send) -> Result<bool, Fail> {
    // Not "nothing to close": while Tailscale.app is updated its command is away, and its Funnel comes back with it.
    let cli = cli.ok_or_else(|| "Lantern can't find Tailscale on this Mac.".to_string())?;
    let node = node(cli).await?;
    let local = format!("http://127.0.0.1:{local_port}");
    let PortState::Ours { public } = port_state(cli, &node, https_port, &local).await? else { return Ok(false) };
    let port = format!("--https={https_port}");
    if public {
        before_off();
    }
    match run(cli, &["funnel", &port, "off"], 15).await {
        Ok(said) if said.ok => Ok(public),
        Ok(said) => Err(Fail { why: format!("Tailscale couldn't stop Funnel: {}", said.words()), started: public }),
        Err(e) => Err(Fail { why: no_answer(e), started: public }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;


    #[test]
    fn the_status_gives_the_name_without_its_dot_and_whether_funnel_is_allowed() {
        let v = json!({"BackendState": "Running", "Self": {"DNSName": "mac.tail0.ts.net.", "Capabilities": ["funnel", "https"]}});
        assert_eq!(parse_status(&v), Some(Node { dns_name: "mac.tail0.ts.net".into(), funnel_allowed: true, running: true, online: true }));
        let off = json!({"BackendState": "Stopped", "Self": {"DNSName": "mac.tail0.ts.net.", "CapMap": {"https": null}}});
        assert_eq!(parse_status(&off), Some(Node { dns_name: "mac.tail0.ts.net".into(), funnel_allowed: false, running: false, online: true }));
        let offline = json!({"BackendState": "Running", "Self": {"DNSName": "mac.tail0.ts.net.", "Online": false}});
        assert!(!parse_status(&offline).unwrap().online);
        assert_eq!(parse_status(&json!({"Self": {"DNSName": ""}})), None);
    }

    #[test]
    fn port_443_is_free_ours_or_someone_elses_and_other_ports_dont_matter() {
        let local = "http://127.0.0.1:47124";
        // The user's Vaultwarden on 8443 is not in the way.
        let vault = json!({"TCP": {"8443": {"HTTPS": true}}, "Web": {"mac.ts.net:8443": {"Handlers": {"/": {"Proxy": "http://127.0.0.1:8222"}}}}});
        assert_eq!(parse_funnel(&vault, "mac.ts.net", local), PortState::Free);
        let ours = json!({"TCP": {"443": {"HTTPS": true}}, "Web": {"mac.ts.net:443": {"Handlers": {"/": {"Proxy": local}}}}, "AllowFunnel": {"mac.ts.net:443": true}});
        assert_eq!(parse_funnel(&ours, "mac.ts.net", local), PortState::Ours { public: true });
        let tailnet_only = json!({"Web": {"mac.ts.net:443": {"Handlers": {"/": {"Proxy": local}}}}});
        assert_eq!(parse_funnel(&tailnet_only, "mac.ts.net", local), PortState::Ours { public: false });
        let theirs = json!({"Web": {"mac.ts.net:443": {"Handlers": {"/": {"Proxy": "http://127.0.0.1:3000"}}}}});
        assert!(matches!(parse_funnel(&theirs, "mac.ts.net", local), PortState::Taken(_)));
        let more = json!({"Web": {"mac.ts.net:443": {"Handlers": {"/": {"Proxy": local}, "/x": {"Path": "/tmp"}}}}});
        assert!(matches!(parse_funnel(&more, "mac.ts.net", local), PortState::Taken(_)), "a path of theirs beside ours");
        assert!(matches!(parse_funnel(&json!({"TCP": {"443": {"TCPForward": "x"}}}), "mac.ts.net", local), PortState::Taken(_)));
    }

    #[tokio::test]
    async fn tailscale_is_run_with_a_term_so_it_acts_as_the_command_not_the_app() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let cli = dir.path().join("tailscale");
        std::fs::write(&cli, "#!/bin/sh\nprintf 'TERM=%s' \"$TERM\"\n").unwrap();
        std::fs::set_permissions(&cli, std::fs::Permissions::from_mode(0o755)).unwrap();
        let said = run(&cli, &["status"], 10).await.unwrap();
        assert!(said.ok);
        assert_eq!(said.out, "TERM=dumb");
    }

    /// A `tailscale` that is a script: signed in and online, its `funnel status --json` runs `serving`, and what it is told to
    /// change is written down.
    struct Script {
        dir: tempfile::TempDir,
    }
    impl Script {
        fn new(serving: &str) -> Self {
            use std::os::unix::fs::PermissionsExt;
            let dir = tempfile::tempdir().unwrap();
            let node = r#"{"BackendState":"Running","Self":{"DNSName":"mac.ts.net.","Online":true,"CapMap":{"funnel":null}}}"#;
            let body = format!("#!/bin/sh\ncase \"$*\" in\n'status --json --peers=false') echo 'Warning: another version' >&2; echo '{node}';;\n'funnel status --json') {serving};;\n*) echo \"$*\" >> '{}/changes';;\nesac\n", dir.path().display());
            let s = Self { dir };
            std::fs::write(s.cli(), body).unwrap();
            std::fs::set_permissions(s.cli(), std::fs::Permissions::from_mode(0o755)).unwrap();
            s
        }
        fn cli(&self) -> PathBuf {
            self.dir.path().join("tailscale")
        }
        fn changes(&self) -> String {
            std::fs::read_to_string(self.dir.path().join("changes")).unwrap_or_default()
        }
    }

    /// The connector on 443 and the phone's way on 10000, as `funnel status --json` shows them together.
    const BOTH: &str = r#"echo '{"TCP":{"443":{"HTTPS":true},"10000":{"HTTPS":true}},"Web":{"mac.ts.net:443":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:47124"}}},"mac.ts.net:10000":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:47125"}}}},"AllowFunnel":{"mac.ts.net:443":true,"mac.ts.net:10000":true}}'"#;

    #[tokio::test]
    async fn the_phones_way_opens_on_its_own_port_and_never_touches_the_connectors() {
        let only_connector = r#"echo '{"TCP":{"443":{"HTTPS":true}},"Web":{"mac.ts.net:443":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:47124"}}}},"AllowFunnel":{"mac.ts.net:443":true}}'"#;
        let t = Script::new(only_connector);
        assert_eq!(open_on(Some(&t.cli()), PHONE_PORT, 47125, true).await, Ok(Reach::Open("https://mac.ts.net:10000".into())));
        assert_eq!(close_on(Some(&t.cli()), PHONE_PORT, 47125, || {}).await, Ok(false), "nothing of the phone's to close");
        assert_eq!(t.changes().trim(), "funnel --bg --https=10000 http://127.0.0.1:47125");

        let t = Script::new(BOTH);
        assert_eq!(close_on(Some(&t.cli()), PHONE_PORT, 47125, || {}).await, Ok(true));
        assert_eq!(t.changes().trim(), "funnel --https=10000 off");
    }

    /// What runs before `off` is what records that Lantern itself closed it: not when there was nothing to close.
    #[tokio::test]
    async fn it_says_off_is_coming_only_when_it_is_about_to_run() {
        let t = Script::new(BOTH);
        let told = std::sync::Mutex::new(None);
        assert_eq!(close_on(Some(&t.cli()), PHONE_PORT, 47125, || *told.lock().unwrap() = Some(t.changes())).await, Ok(true));
        assert_eq!(told.lock().unwrap().as_deref(), Some(""), "told, before anything was changed");
        for serving in ["echo '{}'", "echo nonsense"] {
            let t = Script::new(serving);
            let _ = close_on(Some(&t.cli()), PHONE_PORT, 47125, || panic!("nothing was going to be closed: {serving}")).await;
        }
    }

    #[tokio::test]
    async fn turning_the_connector_on_and_off_leaves_the_phones_way() {
        let t = Script::new(BOTH);
        assert_eq!(close_with(Some(&t.cli()), 47124).await, Ok(true));
        assert_eq!(t.changes().trim(), "funnel --https=443 off");
        let only_phone = r#"echo '{"TCP":{"10000":{"HTTPS":true}},"Web":{"mac.ts.net:10000":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:47125"}}}},"AllowFunnel":{"mac.ts.net:10000":true}}'"#;
        let t = Script::new(only_phone);
        assert_eq!(open_with(Some(&t.cli()), 47124, true).await, Ok(Reach::Open("https://mac.ts.net".into())));
        assert_eq!(t.changes().trim(), "funnel --bg --https=443 http://127.0.0.1:47124");
    }

    #[tokio::test]
    async fn a_port_10000_the_user_serves_is_left_alone() {
        for theirs in [r#"echo '{"Web":{"mac.ts.net:10000":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:3000"}}}}}'"#, r#"echo '{"TCP":{"10000":{"TCPForward":"127.0.0.1:22"}}}'"#] {
            let t = Script::new(theirs);
            let why = open_on(Some(&t.cli()), PHONE_PORT, 47125, true).await.unwrap_err().why;
            assert!(why.contains("port 10000"), "{why}");
            assert_eq!(close_on(Some(&t.cli()), PHONE_PORT, 47125, || {}).await, Ok(false));
            assert_eq!(t.changes(), "");
        }
    }

    /// `tailscale funnel status --json` prints its config as JSON and exits 0, `{}` when nothing is served. Anything else says
    /// nothing of port 443, and `funnel --bg` over it could replace what the user serves there.
    #[tokio::test]
    async fn a_funnel_status_that_cant_be_read_is_an_error_and_nothing_is_changed() {
        for serving in ["echo 'getting serve config: refused' >&2; exit 1", "echo '{}'; exit 1", "echo 'not json'", "true", "echo '[]'"] {
            let t = Script::new(serving);
            assert!(open_with(Some(&t.cli()), 47124, true).await.is_err(), "{serving}");
            assert!(close_with(Some(&t.cli()), 47124).await.is_err(), "{serving}");
            assert_eq!(t.changes(), "", "{serving}");
        }
    }

    #[tokio::test]
    async fn a_mac_that_serves_nothing_reads_as_free_and_is_opened_only_when_asked() {
        for serving in ["echo '{}'", "echo null", "echo 'Warning: another version' >&2; echo '{}'"] {
            let t = Script::new(serving);
            assert_eq!(open_with(Some(&t.cli()), 47124, false).await, Ok(Reach::Gone), "{serving}");
            assert_eq!(t.changes(), "");
            assert_eq!(open_with(Some(&t.cli()), 47124, true).await, Ok(Reach::Open("https://mac.ts.net".into())), "{serving}");
            assert_eq!(t.changes().trim(), "funnel --bg --https=443 http://127.0.0.1:47124");
            assert_eq!(close_with(Some(&t.cli()), 47124).await, Ok(false));
        }
    }

    /// What Tailscale prints goes into Settings and the inbox: a long output is cut there, on a whole character.
    #[tokio::test]
    async fn a_long_output_is_cut_in_the_error_and_its_link_is_still_found() {
        // Three bytes a character, so a cut by bytes would land inside one.
        let long = "\u{20ac}".repeat(5_000);
        let t = Script::new(&format!("echo '{long}' >&2; exit 1"));
        for why in [open_with(Some(&t.cli()), 47124, true).await.unwrap_err().why, close_with(Some(&t.cli()), 47124).await.unwrap_err().why] {
            assert!(why.chars().count() < 500, "{}", why.chars().count());
            assert!(why.ends_with("\u{20ac}\u{2026}"), "{why}");
        }
        // What the user serves there is Tailscale's output too.
        let theirs = json!({"Web": {"mac.ts.net:443": {"Handlers": {"/": {"Text": long}}}}});
        let PortState::Taken(what) = parse_funnel(&theirs, "mac.ts.net", "http://127.0.0.1:47124") else { panic!() };
        assert!(what.chars().count() < 500, "{}", what.chars().count());
        // The link to open is looked for in all of it.
        let said = Said { ok: false, out: long, err: " https://login.tailscale.com/f/funnel?node=x".into() };
        assert_eq!(url_in(&said.all()).as_deref(), Some("https://login.tailscale.com/f/funnel?node=x"));
        // One too long to be a real one is none: cut, it wouldn't open.
        assert_eq!(url_in(&format!("https://login.tailscale.com/{}", "x".repeat(5_000))), None);
        let short = Said { ok: false, out: String::new(), err: "refused\n".into() };
        assert_eq!(short.words(), "refused");
    }

    /// Tailscale.app is away for a moment while it is updated, and the Funnel's config outlives that.
    #[tokio::test]
    async fn with_no_tailscale_command_a_close_isnt_done_and_an_open_never_started() {
        assert!(!close_with(None, 47124).await.unwrap_err().started);
        assert!(!open_with(None, 47124, true).await.unwrap_err().started, "a Mac with no Tailscale has nothing to close after it");
    }

    #[tokio::test]
    async fn an_open_funnel_is_found_and_taken_down_and_a_tailnet_only_one_is_gone() {
        let web = r#""Web":{"mac.ts.net:443":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:47124"}}}}"#;
        let t = Script::new(&format!(r#"echo '{{{web},"AllowFunnel":{{"mac.ts.net:443":true}}}}'"#));
        assert_eq!(open_with(Some(&t.cli()), 47124, false).await, Ok(Reach::Open("https://mac.ts.net".into())));
        assert_eq!(t.changes(), "");
        assert_eq!(close_with(Some(&t.cli()), 47124).await, Ok(true));
        assert_eq!(t.changes().trim(), "funnel --https=443 off");
        let t = Script::new(&format!("echo '{{{web}}}'"));
        assert_eq!(open_with(Some(&t.cli()), 47124, false).await, Ok(Reach::Gone));
        assert_eq!(t.changes(), "");
        assert_eq!(close_with(Some(&t.cli()), 47124).await, Ok(false), "taken off, and it wasn't on the internet");
        assert_eq!(t.changes().trim(), "funnel --https=443 off");
    }

    #[test]
    fn a_tailscale_that_doesnt_answer_is_said_in_words() {
        assert_eq!(no_answer("timeout".into()), "Tailscale didn't answer. It may still be starting.");
        assert_eq!(no_answer("Couldn't run tailscale: x".into()), "Couldn't run tailscale: x");
    }

    #[test]
    fn the_enable_link_is_found_in_what_tailscale_printed() {
        let out = "Funnel is not enabled on your tailnet.\nTo enable, visit:\n\n         https://login.tailscale.com/f/funnel?node=abc.\n";
        assert_eq!(url_in(out).as_deref(), Some("https://login.tailscale.com/f/funnel?node=abc"));
        assert_eq!(url_in("nothing here"), None);
    }
}
