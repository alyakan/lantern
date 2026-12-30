//! Endpoints: where a gateway chat's Claude Code sends its requests (a LiteLLM or OpenRouter URL, a local Ollama or LM Studio
//! server), so a chat can run on a model that isn't Anthropic's. An endpoint is a name, a URL, its key and the model ids it
//! serves. The key is either the NAME of an environment variable (read from the login shell when a chat starts, as it always
//! was) or one saved in Settings, which is kept in the Keychain and wins (see provider_keys.rs: this reverses an earlier "Lantern
//! keeps no secrets", at the user's request).
//!
//! Claude Code is told to use it through its own environment, and three things about that were checked against a real
//! `claude` and a listener that logs what arrives (see `gateway_env`):
//!   - with only a base URL set, Claude Code sends the user's own Anthropic login to the endpoint, so every gateway launch
//!     sets an explicit token (the endpoint's key, or a placeholder for a local server), which outranks the login;
//!   - a settings file's `env` block outranks the process environment, so the URL and models go in the command line's own
//!     `--settings`, which outranks the files (the token can't: a command line is readable by any process of the user);
//!   - background calls name Claude's small model, which a gateway doesn't have, so every model slot is the chosen model.

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

pub const MAX_ENDPOINTS: usize = 20;
pub const MAX_MODELS: usize = 50;

/// What a no-key endpoint (a local server) is sent as its token. Non-empty, so the user's own Anthropic login is never used.
const PLACEHOLDER_TOKEN: &str = "lantern-no-key";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Endpoint {
    /// Made once from the first name and never changed: chats and settings saved against it survive a rename.
    #[serde(default)]
    pub id: String,
    pub name: String,
    /// Where `/v1/messages` is: http or https, with no login, query or fragment, and no trailing slash.
    pub url: String,
    /// The environment variable that holds its key, read from the user's login shell when a chat starts.
    #[serde(default)]
    pub key_env: Option<String>,
    /// The model ids it serves, as it names them (the first is a new chat's); a chat on it never starts with none.
    #[serde(default)]
    pub models: Vec<String>,
    /// The user lets its chats run on Auto. Claude Code's own classifier won't run on a model that isn't Claude's, so the
    /// gateway provider's own Auto judges each request on the endpoint's model (see provider/gateway.rs): that model approves
    /// its own actions, which is why it is off unless the user turns it on for this endpoint.
    #[serde(default)]
    pub auto_mode: bool,
    /// In Auto mode, skip permission checks (`--permission-mode bypassPermissions --allow-dangerously-skip-permissions`)
    /// instead of judging each tool call on the endpoint's model (`EndpointJudge`). Off by default; requires `auto_mode: true`
    /// (enforced in `clean`). Never affects Ask mode or read-only threads.
    #[serde(default)]
    pub bypass_permissions: bool,
    /// How many tokens the server holds in one conversation (llama.cpp's `--ctx-size` for each slot). None (and every endpoint
    /// saved before there was one) leaves it to Claude Code, which takes a model it doesn't know for one with a million.
    #[serde(default)]
    pub context_tokens: Option<u32>,
    /// Its chats start with far less loaded, for a model with a small window (see `args::lean_launch`).
    #[serde(default)]
    pub lean: bool,
    /// Chats that run elsewhere may start threads here, which sends this server the project's code and the task. Off unless the
    /// user turns it on (so for every endpoint saved before there was a switch): an endpoint that is only set up is never one a
    /// chat may hand work to by itself. The endpoint's own chats don't need it (see `EndpointStore::thread_target`).
    #[serde(default)]
    pub threads: bool,
}

/// An endpoint a chat may start threads on, as the chat is told of it: never its address or its key.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ThreadEndpoint {
    pub id: String,
    pub name: String,
    pub models: Vec<String>,
    pub auto_mode: bool,
    /// Its server is on this Mac or its network, where it may take one request at a time.
    pub local: bool,
    /// It is the one the chat itself runs on.
    pub own: bool,
}

impl ThreadEndpoint {
    /// What start_thread's `provider` calls it, as the window does: a name can be another provider's ("claude"), an id here can't.
    pub fn choice(&self) -> String {
        format!("gateway:{}", self.id)
    }

    /// Its name as it can stand in quotes in a prompt or an error (see `quotable`).
    pub fn label(&self) -> String {
        quotable(&self.name)
    }
}

/// `name` with nothing in it that ends the quotes it is put in, or the line.
pub fn quotable(name: &str) -> String {
    name.chars().map(|c| if c == '"' { '\'' } else if c.is_control() || c.is_whitespace() { ' ' } else { c }).collect()
}

/// The ids of the `saved` endpoints (each an id and a name) that `asked` can mean. One's choice (`gateway:<id>`) means that one
/// only, however another is named. Any other word means each that has it as its id or its name: with more than one, it can't be
/// known which the user meant, and whoever asks must not pick. Give it all that are saved, those that are off too, or the name of
/// one that is on can pass for one that is off.
pub fn called<'a>(saved: impl IntoIterator<Item = (&'a str, &'a str)>, asked: &str) -> Vec<String> {
    let saved: Vec<(&str, &str)> = saved.into_iter().collect();
    if let Some((id, _)) = saved.iter().find(|(id, _)| format!("gateway:{id}").eq_ignore_ascii_case(asked)) {
        return vec![id.to_string()];
    }
    saved.iter().filter(|(id, name)| id.eq_ignore_ascii_case(asked) || name.eq_ignore_ascii_case(asked)).map(|(id, _)| id.to_string()).collect()
}

/// The context sizes an endpoint can have. Below the least, Claude Code has no room left: it compacts 13,000 tokens and the
/// longest answer before the end (see `window_env`), and starts with about 10,000 even on lean.
pub const CONTEXT_TOKENS: std::ops::RangeInclusive<u32> = 32_768..=2_000_000;

/// A secret that never prints: `SessionConfig` is Debug, and a key in a log or a panic message is a leak.
#[derive(Clone, PartialEq, Eq)]
pub struct Secret(String);

impl Secret {
    pub fn new(value: String) -> Secret {
        Secret(value)
    }

    pub fn expose(&self) -> &str {
        &self.0
    }
}

impl std::fmt::Debug for Secret {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Secret(..)")
    }
}

/// What a gateway chat starts with: its endpoint, and its key as it is now (looked up when the chat starts).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GatewayLaunch {
    pub id: String,
    pub url: String,
    pub key: Option<Secret>,
    /// Its chats may run on Auto (see `Endpoint::auto_mode`), as the endpoint was saved when the chat started.
    pub auto_mode: bool,
    /// Its chats on Auto skip permission checks instead of running `EndpointJudge` (see `Endpoint::bypass_permissions`).
    /// Only effective when `auto_mode` is also true.
    pub bypass_permissions: bool,
    /// What its server holds in one conversation (see `Endpoint::context_tokens`).
    pub context_tokens: Option<u32>,
    /// It starts on lean (see `Endpoint::lean`).
    pub lean: bool,
}

impl GatewayLaunch {
    /// What of it another chat must never read: its address (`name`, the endpoint's, is said instead) and its key.
    pub fn private_words(&self, name: &str) -> Vec<Private> {
        let mut words = address_words(&self.url, name);
        words.extend(self.key.as_ref().and_then(|k| Private::key(k.expose())));
        words
    }
}

/// Something a coordinator must not read of an endpoint, and what it reads instead. Not Debug: it can be a key.
#[derive(Clone, PartialEq, Eq)]
pub struct Private {
    word: String,
    instead: String,
    key: bool,
}

/// What a server's instructions say to type where it wants a key and checks none. They are printed in those instructions and
/// open nothing, and they are words a thread uses ("ollama run…"), so they are left as they are.
const NO_KEYS: [&str; 5] = ["ollama", "lm-studio", "none", "dummy", "not-needed"];

impl Private {
    pub fn address(word: &str, name: &str) -> Private {
        Private { word: word.into(), instead: name.into(), key: false }
    }

    /// None for what isn't a secret: one of `NO_KEYS` exactly, or fewer than four characters ("x"), which anyone can guess and
    /// which are in most words.
    pub fn key(key: &str) -> Option<Private> {
        (key.chars().count() >= 4 && !NO_KEYS.contains(&key)).then(|| Private { word: key.into(), instead: "(its key)".into(), key: true })
    }

    /// Whether it is in `text` at `at`. A key is wherever its letters are, also in the middle of a longer word. An address (in any
    /// case) is hidden too unless it plainly is a piece of a longer one: 192.168.1.2 in 192.168.1.20, pc.local in pc.localhost.
    /// In doubt it is hidden: a word too many is only untidy.
    fn is_at(&self, text: &str, at: usize) -> bool {
        let (bytes, word) = (text.as_bytes(), self.word.as_bytes());
        let end = at + word.len();
        if end > bytes.len() {
            return false;
        }
        if self.key {
            return bytes[at..end] == *word;
        }
        bytes[at..end].eq_ignore_ascii_case(word) && (self.word.contains("://") || !self.goes_on_before(&bytes[..at])) && !self.goes_on_after(bytes[end - 1], &bytes[end..])
    }

    /// Whether the address plainly starts earlier than where `before` ends: a digit before a number, a letter or a digit before a
    /// name. Not when anything that can be an escape stands before it in the same word (`\n`, `\u001b[31m`, `%2F`, a terminal
    /// colour): that letter may be the escape's. Nor for a '-' or a '.', which can be the text's own.
    fn goes_on_before(&self, before: &[u8]) -> bool {
        let first = self.word.as_bytes()[0];
        let part = before.last().is_some_and(|c| if first.is_ascii_digit() { c.is_ascii_digit() } else { first.is_ascii_alphanumeric() && c.is_ascii_alphanumeric() });
        part && !before.iter().rev().take_while(|c| !c.is_ascii_whitespace()).any(|c| matches!(c, b'\\' | b'%' | b'^' | b'\x1b'))
    }

    /// Whether it plainly goes on in `after`: another digit where it ends in a number (an IP address, a port), else a letter or a
    /// digit right after it. `last`: how the text writes its last character ("pc.localThen" is two words run together).
    fn goes_on_after(&self, last: u8, after: &[u8]) -> bool {
        let number = self.word.rsplit(['.', ':']).next().is_some_and(|end| !end.is_empty() && end.bytes().all(|c| c.is_ascii_digit()));
        let run_together = |c: u8| last.is_ascii_lowercase() && c.is_ascii_uppercase();
        after.first().is_some_and(|c| if number { c.is_ascii_digit() } else { last.is_ascii_alphanumeric() && c.is_ascii_alphanumeric() && !run_together(*c) })
    }
}

/// `hide` in every string of `value` (not in its field names): what is cut short afterwards can't keep a piece of an address that was hidden whole.
pub fn hide_in(value: &mut serde_json::Value, words: &[Private]) {
    match value {
        serde_json::Value::String(s) => *s = hide(std::mem::take(s), words),
        serde_json::Value::Array(all) => all.iter_mut().for_each(|v| hide_in(v, words)),
        serde_json::Value::Object(all) => all.values_mut().for_each(|v| hide_in(v, words)),
        _ => {}
    }
}

/// An endpoint's address in each way it can be written, each with its `name` to say instead.
pub fn address_words(url: &str, name: &str) -> Vec<Private> {
    let host = reqwest::Url::parse(url).ok().and_then(|u| u.host_str().map(String::from)).filter(|h| h != "127.0.0.1" && h.contains(['.', ':']));
    // A host with no dot ("localhost", "pc") is hidden only in the address: alone it is part of other words.
    [Some(url.to_string()), Some(host_of(url)), host].into_iter().flatten().map(|w| Private::address(&w, name)).collect()
}

/// `text` without any of `words` (see `GatewayLaunch::private_words`). All are looked for in the text as it was, so hiding one
/// can't break another up and leave the rest of it: where they overlap, the whole stretch goes.
pub fn hide(text: String, words: &[Private]) -> String {
    let mut found: Vec<(usize, usize, &Private)> = vec![];
    for at in text.char_indices().map(|(at, _)| at) {
        for word in words.iter().filter(|w| !w.word.is_empty() && w.is_at(&text, at)) {
            let end = at + word.word.len();
            match found.last_mut() {
                Some((_, last, as_)) if at < *last => {
                    *last = end.max(*last);
                    if word.key {
                        *as_ = word;
                    }
                }
                _ => found.push((at, end, word)),
            }
        }
    }
    if found.is_empty() {
        return text;
    }
    let (mut out, mut from) = (String::with_capacity(text.len()), 0);
    for (start, end, word) in found {
        out.push_str(&text[from..start]);
        out.push_str(&word.instead);
        from = end;
    }
    out.push_str(&text[from..]);
    out
}

/// `hide`, for words that were cut to a length before they got here (they end in '…'): the start of a key or an address that the cut
/// left at the end goes too, as far as four characters of it. A word too many at the end is only untidy.
pub fn hide_cut(text: String, words: &[Private]) -> String {
    let text = hide(text, words);
    let Some(body) = text.strip_suffix('…') else { return text };
    let mut keep = body.len();
    for word in words.iter().filter(|w| w.word.len() > 4) {
        let (w, b) = (word.word.as_bytes(), body.as_bytes());
        for n in (4..w.len().min(b.len() + 1)).rev() {
            if b[b.len() - n..].eq_ignore_ascii_case(&w[..n]) && body.is_char_boundary(b.len() - n) {
                keep = keep.min(b.len() - n);
                break;
            }
        }
    }
    format!("{}…", &body[..keep])
}

/// A model id as an endpoint names it ("qwen3-coder:30b", "openai/gpt-5", "claude-sonnet-4-5"): wider than Claude's aliases,
/// but never one that starts with '-' (it would read as a flag) or has a space or a quote in it.
pub fn valid_endpoint_model(m: &str) -> bool {
    (1..=100).contains(&m.len()) && m.chars().next().is_some_and(|c| c.is_ascii_alphanumeric()) && m.chars().all(|c| c.is_ascii_alphanumeric() || "-._:/@+[]".contains(c))
}

/// An environment variable's name as a shell has them.
pub fn valid_key_env(n: &str) -> bool {
    (1..=64).contains(&n.len()) && n.chars().next().is_some_and(|c| c.is_ascii_uppercase() || c == '_') && n.chars().all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == '_')
}

/// Whether a key may be sent to `url`: only over https, or http to this Mac or its own network. A key sent over plain http across the
/// internet is readable by whoever is on the way.
pub fn key_allowed_for(url: &str) -> Result<(), String> {
    let parsed = reqwest::Url::parse(url.trim()).map_err(|_| format!("{:?} isn't a URL.", url.trim()))?;
    let host = parsed.host_str().ok_or("The URL has no host.")?;
    if parsed.scheme() == "http" && !loopback_or_local(host) {
        return Err("A key is only sent over https, or http to this Mac or its own network.".into());
    }
    Ok(())
}

/// The ids, among `keyed` (endpoints with a saved key), whose address is different in `new` than in `old`: their keys are dropped,
/// since a saved key is only sent to the address it was saved for. (One that isn't in `new` is gone, and goes the other way.)
pub fn keys_to_drop(old: &[Endpoint], new: &[Endpoint], keyed: &[String]) -> Vec<String> {
    keyed.iter().filter(|id| old.iter().find(|e| &e.id == *id).zip(new.iter().find(|e| &e.id == *id)).is_some_and(|(was, now)| was.url != now.url)).cloned().collect()
}

/// The ids whose address changed between two saved lists: threads on one go to sleep, since a running agent keeps the address
/// and key it started with. A new name, model list or switch changes nothing.
pub fn moved_endpoints(old: &[Endpoint], new: &[Endpoint]) -> Vec<String> {
    old.iter().filter(|was| new.iter().find(|e| e.id == was.id).is_some_and(|now| now.url != was.url)).map(|e| e.id.clone()).collect()
}

/// A saved key is only ever sent to the address it was saved for: `stored` is the endpoint's saved address (None: it has none, or
/// isn't saved), `requested` the one a request is about to go to (an address typed in the form and not saved yet is not it).
pub fn saved_key_address_ok(stored: Option<&str>, requested: &str) -> Result<(), String> {
    if stored == Some(requested) {
        Ok(())
    } else {
        Err("Save the endpoint's new address first: its saved key is only sent to the address it was saved for.".into())
    }
}

/// Whether `url` is another computer on this Mac's network: what macOS asks the user about before an app may reach it, which it
/// doesn't for this Mac itself or the internet.
pub fn on_local_network(url: &str) -> bool {
    let Some(host) = reqwest::Url::parse(url).ok().and_then(|u| u.host_str().map(String::from)) else { return false };
    let bare = host.trim_start_matches('[').trim_end_matches(']');
    let this_mac = bare == "localhost" || bare.ends_with(".localhost") || bare.parse::<std::net::IpAddr>().is_ok_and(|ip| ip.is_loopback());
    // A name with no dot ("gaming-pc") is one the router gave.
    !this_mac && (loopback_or_local(&host) || !host.contains(['.', ':']))
}

fn loopback_or_local(host: &str) -> bool {
    let host = host.trim_start_matches('[').trim_end_matches(']');
    if host == "localhost" || host.ends_with(".local") || host.ends_with(".localhost") {
        return true;
    }
    match host.parse::<std::net::IpAddr>() {
        Ok(std::net::IpAddr::V4(ip)) => ip.is_loopback() || ip.is_private() || ip.is_link_local(),
        Ok(std::net::IpAddr::V6(ip)) => ip.is_loopback(),
        Err(_) => false,
    }
}

/// An endpoint as the user wrote it, made safe to keep and to start Claude Code with, or why it can't be.
pub fn clean(e: Endpoint) -> Result<Endpoint, String> {
    let name: String = e.name.chars().filter(|c| !c.is_control()).collect::<String>().trim().to_string();
    if name.is_empty() || name.chars().count() > 40 {
        return Err("An endpoint needs a name of up to 40 characters.".into());
    }
    let parsed = reqwest::Url::parse(e.url.trim()).map_err(|_| format!("{:?} isn't a URL.", e.url.trim()))?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return Err("The URL has to start with http:// or https://.".into());
    }
    let Some(host) = parsed.host_str() else { return Err("The URL has no host.".into()) };
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("Leave the login out of the URL: a key goes in its own field or an environment variable.".into());
    }
    if parsed.query().is_some() || parsed.fragment().is_some() {
        return Err("The URL is where the endpoint is, with no ? or # part.".into());
    }
    let key_env = match e.key_env.as_deref().map(str::trim).filter(|k| !k.is_empty()) {
        Some(k) if valid_key_env(k) => Some(k.to_string()),
        Some(k) => return Err(format!("{k:?} isn't an environment variable's name (capital letters, digits and _).")),
        None => None,
    };
    // A key sent over plain http across the internet is readable by whoever is on the way.
    if key_env.is_some() && parsed.scheme() == "http" && !loopback_or_local(host) {
        return Err("A key is only sent over https, or http to this Mac or its own network.".into());
    }
    let mut models: Vec<String> = Vec::new();
    for m in e.models.iter().map(|m| m.trim()).filter(|m| !m.is_empty()) {
        if !valid_endpoint_model(m) {
            return Err(format!("{m:?} isn't a model id (letters, digits and - . _ : / @ + only)."));
        }
        if !models.iter().any(|x| x == m) {
            models.push(m.to_string());
        }
    }
    if models.len() > MAX_MODELS {
        return Err(format!("An endpoint lists up to {MAX_MODELS} models."));
    }
    if let Some(n) = e.context_tokens.filter(|n| !CONTEXT_TOKENS.contains(n)) {
        return Err(format!("A context size of {n} tokens won't work: Claude Code needs at least {} (and Lantern takes up to {}).", CONTEXT_TOKENS.start(), CONTEXT_TOKENS.end()));
    }
    let bypass_permissions = e.auto_mode && e.bypass_permissions;
    Ok(Endpoint { id: e.id, name, url: parsed.as_str().trim_end_matches('/').to_string(), key_env, models, auto_mode: e.auto_mode, bypass_permissions, context_tokens: e.context_tokens, lean: e.lean, threads: e.threads })
}

/// An id from a name: lower-case letters and digits with '-', and made unique among `taken` by a number.
fn make_id(name: &str, taken: &[String]) -> String {
    let mut slug: String = name.to_lowercase().chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect();
    slug = slug.split('-').filter(|s| !s.is_empty()).collect::<Vec<_>>().join("-");
    if slug.is_empty() {
        slug = "endpoint".into();
    }
    let slug: String = slug.chars().take(24).collect();
    let mut id = slug.clone();
    let mut n = 2;
    while taken.contains(&id) {
        id = format!("{slug}-{n}");
        n += 1;
    }
    id
}

/// Why a thread isn't started on an endpoint that was removed.
pub const GONE: &str = "That endpoint isn't set up any more, so the thread wasn't started, there or anywhere else. The user can add it back in Settings > Endpoints.";

/// Each endpoint's addresses, with the key it had there, by its id.
type Seen = HashMap<String, Vec<(String, Option<Secret>)>>;

/// Why an endpoint's key isn't known, though a chat ran there.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum NoKey {
    /// One is saved, but the Keychain wouldn't give it.
    Unread,
    /// The variable it names isn't set in the login shell: the shell said so.
    Unset,
    /// The login shell didn't answer (it timed out, or failed): the variable may be set.
    NoAnswer,
    /// It was removed before Lantern had its key (before this Lantern was opened, say): what it was can't be known.
    Gone,
}

impl NoKey {
    /// Whether what was said on it is withheld: its key may be in it, and can't be hidden. An endpoint whose variable the login
    /// shell said isn't set has no key to hide.
    fn withholds(self) -> bool {
        self != NoKey::Unset
    }
}

/// How long a variable found unset in the login shell is taken as still unset, unless its endpoint names another one.
const UNSET_FOR: std::time::Duration = std::time::Duration::from_secs(600);

/// An endpoint looked up without its key: why, when, and its name and the variable it named then (its name stays when it is
/// removed, so the user is told which one to add back).
struct Keyless {
    why: NoKey,
    at: std::time::Instant,
    key_env: Option<String>,
    name: String,
}

/// The endpoints the user has set up, kept in the app's data folder.
pub struct EndpointStore {
    path: Option<PathBuf>,
    items: Mutex<Vec<Endpoint>>,
    /// The addresses and keys a chat may have read while Lantern has been open, by endpoint: an endpoint changed or removed since
    /// is still in what was said on it. In memory only, never saved.
    seen: Mutex<Seen>,
    /// Those looked up without finding their key, until it is found.
    keyless: Mutex<HashMap<String, Keyless>>,
    /// One for each endpoint, held through its look-up: chats that need the same one at once look it up once, and nobody waits on
    /// the look-up of another.
    looking_up: Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>,
}

/// How soon a key that couldn't be had is asked for again by whoever isn't waiting on it (see `Retry::Quietly`).
const RETRY_AFTER: std::time::Duration = std::time::Duration::from_secs(60);

/// Whether to look up again an endpoint whose key couldn't be had before.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Retry {
    /// Not at all: what was found is kept.
    Never,
    /// At once: whoever asks wants it now (the user reading a thread or handing a chat on).
    Now,
    /// Once a minute at most: a call that happens on its own (web Claude's, a Home refresh), so a Keychain that refuses isn't
    /// asked on each.
    Quietly,
}

impl EndpointStore {
    /// What is saved at `path`; none (a missing or unreadable file) is no endpoints. Each one is checked again as it is read, and
    /// one that wouldn't be saved now (a file edited by hand: a key over http to a public host, say) is left out.
    pub fn load(path: Option<PathBuf>) -> EndpointStore {
        let items = path
            .as_deref()
            .and_then(|p| std::fs::read(p).ok())
            .and_then(|b| serde_json::from_slice::<Vec<Endpoint>>(&b).ok())
            .unwrap_or_default()
            .into_iter()
            .filter(|e| !e.id.is_empty())
            .filter_map(|e| {
                let id = e.id.clone();
                clean(e).ok().map(|e| Endpoint { id, ..e })
            })
            .collect();
        EndpointStore { path, items: Mutex::new(items), seen: Mutex::default(), keyless: Mutex::default(), looking_up: Mutex::default() }
    }

    pub fn list(&self) -> Vec<Endpoint> {
        self.items.lock().unwrap().clone()
    }

    pub fn get(&self, id: &str) -> Option<Endpoint> {
        self.items.lock().unwrap().iter().find(|e| e.id == id).cloned()
    }

    /// Endpoint `id` is at `url` with `key`, and a chat has run on it like that (see `private_words`).
    pub fn note_seen(&self, id: &str, url: &str, key: Option<&Secret>) {
        self.add_seen(id, url, key);
        self.keyless.lock().unwrap().remove(id);
    }

    /// The same, but its key couldn't be had.
    pub fn note_keyless(&self, id: &str, url: &str, why: NoKey) {
        self.add_keyless(id, why);
        self.add_seen(id, url, None);
    }

    /// Endpoint `id` is removed: when that was before Lantern had its key, what was said on it is withheld (see `unread`) until it is
    /// added back. One looked up before keeps what was found then (every chat started on it was noted with its key, see `note_seen`).
    pub fn note_gone(&self, id: &str) {
        if !self.seen.lock().unwrap().contains_key(id) {
            self.add_keyless(id, NoKey::Gone);
        }
    }

    fn add_keyless(&self, id: &str, why: NoKey) {
        let now = self.get(id);
        let key_env = now.as_ref().and_then(|e| e.key_env.clone());
        let mut keyless = self.keyless.lock().unwrap();
        let name = now.map(|e| e.name).or_else(|| keyless.get(id).map(|k| k.name.clone())).unwrap_or_else(|| id.to_string());
        keyless.insert(id.to_string(), Keyless { why, at: std::time::Instant::now(), key_env, name });
    }

    fn add_seen(&self, id: &str, url: &str, key: Option<&Secret>) {
        let mut seen = self.seen.lock().unwrap();
        let all = seen.entry(id.to_string()).or_default();
        let this = (url.to_string(), key.cloned());
        if !all.contains(&this) {
            all.push(this);
        }
    }

    /// Whether `id` must be looked up before what was said on it is hidden. `again`: also when that was done and the Keychain refused
    /// its key, or the login shell didn't answer. A variable found unset is asked for again only once its endpoint names another, or
    /// after a while; one removed before its key was had, only once it is added back.
    pub fn to_look_up(&self, id: &str, again: bool) -> bool {
        self.to_look_up_in(id, if again { Retry::Now } else { Retry::Never })
    }

    /// `to_look_up`, with how soon one the Keychain refused (or the shell didn't answer for) is asked for again.
    pub fn to_look_up_in(&self, id: &str, retry: Retry) -> bool {
        let seen = self.seen.lock().unwrap().contains_key(id);
        let key_env = || self.get(id).and_then(|e| e.key_env);
        match self.keyless.lock().unwrap().get(id) {
            Some(k) if k.why == NoKey::Gone => self.get(id).is_some(),
            Some(k) if k.why == NoKey::Unset => !seen || k.at.elapsed() >= UNSET_FOR || k.key_env != key_env(),
            Some(k) => !seen || match retry {
                Retry::Never => false,
                Retry::Now => true,
                Retry::Quietly => k.at.elapsed() >= RETRY_AFTER,
            },
            None => !seen,
        }
    }

    /// Every endpoint id Lantern knows of: those saved, and those a chat has been noted on (see `note_seen`) that are removed since.
    /// One removed before Lantern had its key (`NoKey::Gone`) is not among them unless it is saved: nothing of it is known, and it
    /// is withheld where a chat of its own ran on it (see `unread`), not for every chat Lantern knows nothing of.
    pub fn noted_ids(&self) -> Vec<String> {
        let mut ids: Vec<String> = self.list().into_iter().map(|e| e.id).collect();
        let seen: Vec<String> = self.seen.lock().unwrap().keys().cloned().collect();
        let keyless: Vec<String> = self.keyless.lock().unwrap().iter().filter(|(_, k)| k.why != NoKey::Gone).map(|(id, _)| id.clone()).collect();
        let noted: Vec<String> = seen.into_iter().chain(keyless).collect();
        for id in noted {
            if !ids.contains(&id) {
                ids.push(id);
            }
        }
        ids
    }

    /// Endpoint `id`'s own lock for looking it up (see `looking_up`).
    pub fn look_up_lock(&self, id: &str) -> Arc<tokio::sync::Mutex<()>> {
        self.looking_up.lock().unwrap().entry(id.to_string()).or_default().clone()
    }

    /// The names of those of endpoints `ids` looked up without their key, though they may have one: the Keychain wouldn't give it,
    /// the login shell didn't answer, or it was removed before Lantern had it. It may be in what was said there, and can't be hidden.
    /// Removing one changes nothing: it is named by the name it had. One with no key and one whose variable isn't set aren't among
    /// them.
    pub fn unread(&self, ids: &[String]) -> Vec<String> {
        let keyless = self.keyless.lock().unwrap();
        ids.iter().filter_map(|id| keyless.get(id)).filter(|k| k.why.withholds()).map(|k| quotable(&k.name)).collect()
    }

    /// The names of those of endpoints `ids` nobody has looked up yet (see `to_look_up`), so their keys aren't known either: by
    /// their names, or their ids once removed.
    pub fn unchecked(&self, ids: &[String]) -> Vec<String> {
        let unchecked = |id: &&String| !self.seen.lock().unwrap().contains_key(*id) && !self.keyless.lock().unwrap().contains_key(*id);
        ids.iter().filter(unchecked).map(|id| quotable(&self.get(id).map_or_else(|| id.clone(), |e| e.name))).collect()
    }

    /// What another chat must never read of endpoint `id`: every address and key it has had while Lantern has been open, as far as a
    /// chat ran on them (see `note_seen`), and its address now. Its name is said instead, or its id once it is removed.
    pub fn private_words(&self, id: &str) -> Vec<Private> {
        let now = self.get(id);
        let name = now.as_ref().map_or(id, |e| e.name.as_str());
        let mut words = now.as_ref().map(|e| address_words(&e.url, name)).unwrap_or_default();
        for (url, key) in self.seen.lock().unwrap().get(id).into_iter().flatten() {
            words.extend(address_words(url, name));
            words.extend(key.as_ref().and_then(|k| Private::key(k.expose())));
        }
        words
    }

    /// The endpoints a chat may start threads on: its own (`own`, when it runs on one) first, then those the user switched on for
    /// other chats that have a model to run.
    pub fn thread_endpoints(&self, own: Option<&str>) -> Vec<ThreadEndpoint> {
        let host_is_local = |url: &str| reqwest::Url::parse(url).ok().and_then(|u| u.host_str().map(loopback_or_local)).unwrap_or(false);
        let mut all: Vec<ThreadEndpoint> = self
            .list()
            .into_iter()
            .filter(|e| own == Some(e.id.as_str()) || (e.threads && !e.models.is_empty()))
            .map(|e| ThreadEndpoint { own: own == Some(e.id.as_str()), local: host_is_local(&e.url), id: e.id, name: e.name, models: e.models, auto_mode: e.auto_mode })
            .collect();
        all.sort_by_key(|e| !e.own);
        all
    }

    /// The ids of the endpoints that `asked` can mean, of all that are saved (see `called`).
    pub fn called(&self, asked: &str) -> Vec<String> {
        let all = self.list();
        called(all.iter().map(|e| (e.id.as_str(), e.name.as_str())), asked)
    }

    /// Whether a chat may start a thread on endpoint `id` now, or why not: asked when the thread starts, which can be minutes after
    /// it was asked for. The chat's `own` endpoint needs no switch, but still has to be there: what the chat itself was started
    /// with is not a way around removing it. An error is never a reason to start it anywhere else.
    pub fn thread_target(&self, id: &str, own: bool) -> Result<(), String> {
        match self.get(id) {
            None => Err(GONE.into()),
            Some(e) if !own && !e.threads => Err(format!("The user hasn't let other chats start threads on {}, so the thread wasn't started, there or anywhere else. They can turn on \"Other chats can start threads here\" for it in Settings > Endpoints.", quotable(&e.name))),
            Some(_) => Ok(()),
        }
    }

    /// Replaces them all with `wanted`: one that names an id we have keeps it, any other is new and gets one.
    pub fn replace(&self, wanted: Vec<Endpoint>) -> Result<Vec<Endpoint>, String> {
        let mut items = self.items.lock().unwrap();
        self.replace_locked(&mut items, wanted)
    }

    /// The endpoint at `wanted`'s address, or `wanted` added when there is none (the others are left as they are). Name taken by
    /// an endpoint at another address: an error, since two endpoints can't share one.
    pub fn ensure(&self, wanted: Endpoint) -> Result<Endpoint, String> {
        let mut items = self.items.lock().unwrap();
        let url = clean(wanted.clone())?.url;
        if let Some(found) = items.iter().find(|e| e.url.eq_ignore_ascii_case(&url)) {
            return Ok(found.clone());
        }
        let mut all = items.clone();
        all.push(Endpoint { id: String::new(), ..wanted });
        let saved = self.replace_locked(&mut items, all)?;
        saved.into_iter().find(|e| e.url.eq_ignore_ascii_case(&url)).ok_or_else(|| "Couldn't add the endpoint.".to_string())
    }

    fn replace_locked(&self, items: &mut std::sync::MutexGuard<'_, Vec<Endpoint>>, wanted: Vec<Endpoint>) -> Result<Vec<Endpoint>, String> {
        if wanted.len() > MAX_ENDPOINTS {
            return Err(format!("Up to {MAX_ENDPOINTS} endpoints."));
        }
        let mut next: Vec<Endpoint> = Vec::new();
        for e in wanted {
            let known = !e.id.is_empty() && items.iter().any(|x| x.id == e.id) && !next.iter().any(|x| x.id == e.id);
            let mut e = clean(e)?;
            if next.iter().any(|x| x.name.eq_ignore_ascii_case(&e.name)) {
                return Err(format!("Two endpoints are called {:?}.", e.name));
            }
            if !known {
                e.id = make_id(&e.name, &next.iter().chain(items.iter()).map(|x| x.id.clone()).collect::<Vec<_>>());
            }
            next.push(e);
        }
        if let Some(path) = &self.path {
            write_atomic(path, &serde_json::to_vec_pretty(&next).map_err(|e| e.to_string())?)?;
        }
        **items = next.clone();
        Ok(next)
    }
}

fn write_atomic(path: &Path, bytes: &[u8]) -> Result<(), String> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| format!("Couldn't save the endpoints: {e}"))?;
    }
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, bytes).and_then(|()| std::fs::rename(&tmp, path)).map_err(|e| format!("Couldn't save the endpoints: {e}"))
}

/// Environment that would send a request somewhere else, or as someone else, than the endpoint says: taken out of a gateway
/// chat's Claude Code, whatever the user's shell has set.
const REMOVED_ENV: &[&str] = &[
    "ANTHROPIC_API_KEY",
    "ANTHROPIC_AUTH_TOKEN",
    "ANTHROPIC_BASE_URL",
    "ANTHROPIC_MODEL",
    "ANTHROPIC_DEFAULT_MODEL",
    "ANTHROPIC_DEFAULT_OPUS_MODEL",
    "ANTHROPIC_DEFAULT_SONNET_MODEL",
    "ANTHROPIC_DEFAULT_HAIKU_MODEL",
    "ANTHROPIC_DEFAULT_FABLE_MODEL",
    "ANTHROPIC_SMALL_FAST_MODEL",
    "ANTHROPIC_CUSTOM_HEADERS",
    "CLAUDE_CODE_OAUTH_TOKEN",
    "CLAUDE_CODE_USE_BEDROCK",
    "CLAUDE_CODE_USE_VERTEX",
    "CLAUDE_CODE_USE_FOUNDRY",
    "CLAUDE_CODE_USE_MANTLE",
    "CLAUDE_CODE_USE_ANTHROPIC_AWS",
    "ANTHROPIC_BEDROCK_BASE_URL",
    "ANTHROPIC_VERTEX_BASE_URL",
    "ANTHROPIC_FOUNDRY_BASE_URL",
    "ANTHROPIC_FOUNDRY_RESOURCE",
    "ANTHROPIC_FOUNDRY_API_KEY",
    "ANTHROPIC_FOUNDRY_AUTH_TOKEN",
    "AWS_BEARER_TOKEN_BEDROCK",
];

/// The `env` block for the command line's `--settings`: everything that says where to go and on what model, which outranks a
/// settings file's own `env` (checked), and is no secret.
fn settings_env(url: &str, model: &str) -> serde_json::Value {
    let mut env = serde_json::json!({
        "ANTHROPIC_BASE_URL": url,
        "ANTHROPIC_MODEL": model,
        "ANTHROPIC_DEFAULT_OPUS_MODEL": model,
        "ANTHROPIC_DEFAULT_SONNET_MODEL": model,
        "ANTHROPIC_DEFAULT_HAIKU_MODEL": model,
        "ANTHROPIC_DEFAULT_FABLE_MODEL": model,
        "ANTHROPIC_SMALL_FAST_MODEL": model,
        "CLAUDE_CODE_SUBAGENT_MODEL": model,
        // Claude Code's telemetry goes to Anthropic without the gateway's key: a chat on another model sends nothing there.
        "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC": "1",
    });
    // An empty value is "not set" to Claude Code (its docs), which is how a stale one in a settings file is switched off.
    for cloud in ["CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX", "CLAUDE_CODE_USE_FOUNDRY", "CLAUDE_CODE_USE_MANTLE", "CLAUDE_CODE_USE_ANTHROPIC_AWS"] {
        env[cloud] = "".into();
    }
    env
}

/// How long Claude Code waits for a server that says nothing, in milliseconds: one that runs one request at a time makes a
/// second chat wait for the first one's whole answer, and reads a long prompt before its first word.
const LOCAL_WAIT_MS: &str = "900000";

/// What makes Claude Code fit a server that holds `tokens`, added to the `--settings` env block of an endpoint with a context
/// size. Measured on Claude Code 2.1.346 (a fake server that counts tokens): it compacts at the window less 13,000 less
/// the longest answer (of which it counts at most 20,000). Its own limit of 32,000 would have a 98,304 window compact at
/// 65,304; an eighth of the window has it at 73,016, and the answer still fits after it.
fn window_env(tokens: u32) -> Vec<(&'static str, String)> {
    let answer = (tokens / 8).clamp(4_096, 32_000);
    vec![
        // Without it an unknown model is taken to have a million tokens, and the server refuses the chat long before that.
        ("CLAUDE_CODE_MAX_CONTEXT_TOKENS", tokens.to_string()),
        ("CLAUDE_CODE_MAX_OUTPUT_TOKENS", answer.to_string()),
        // One file read never takes more than an eighth either (Claude Code's own limit is 25,000).
        ("CLAUDE_CODE_FILE_READ_MAX_OUTPUT_TOKENS", (tokens / 8).min(25_000).to_string()),
    ]
}

/// What a server of the user's own (on this Mac or its network) needs once its endpoint is set up for one (a context size, or
/// lean): the model's own chat template reads the requests there, and takes less than a gateway does.
const LOCAL_ENV: &[(&str, &str)] = &[
    // Tool search answers with a kind of block the templates don't know (Qwen's raises an error on it, which fails the chat).
    ("ENABLE_TOOL_SEARCH", "false"),
    // They take some effort levels only ("medium" and "max" are errors in Qwen's): never the one in the user's settings.
    ("CLAUDE_CODE_EFFORT_LEVEL", "high"),
    // A line of Claude Code's own before its prompt, different in each chat: without it they share the server's cache.
    ("CLAUDE_CODE_ATTRIBUTION_HEADER", "0"),
    ("CLAUDE_STREAM_IDLE_TIMEOUT_MS", LOCAL_WAIT_MS),
    ("API_TIMEOUT_MS", LOCAL_WAIT_MS),
    // Enough for a server that restarts (about 20 seconds). Claude Code's own ten keep a chat waiting three minutes or more on
    // a computer that is off, or on a wrong key.
    ("CLAUDE_CODE_MAX_RETRIES", "5"),
];

/// Where an endpoint's server is, as the user knows it: "192.168.1.20:8080".
pub fn host_of(url: &str) -> String {
    let parsed = reqwest::Url::parse(url).ok();
    parsed.and_then(|u| u.host_str().map(|h| u.port().map_or(h.to_string(), |p| format!("{h}:{p}")))).unwrap_or_else(|| url.to_string())
}

/// What a lean chat's Claude Code is told in the same block (its command line does the rest, see `args::lean_launch`).
const LEAN_ENV: &[(&str, &str)] = &[
    // The notes Claude Code keeps for itself about a project, and their instructions. The project's CLAUDE.md still loads.
    ("CLAUDE_CODE_DISABLE_AUTO_MEMORY", "1"),
    // Every tool it has is listed from the start, so there is nothing to search for.
    ("ENABLE_TOOL_SEARCH", "false"),
];

/// What a gateway chat's Claude Code is started with, besides the usual: the `--settings` env block (no secret in it, as the
/// command line is readable by every process of the user), and the environment to set and to remove (the token among them).
pub struct GatewayEnv {
    pub settings: serde_json::Value,
    pub remove: &'static [&'static str],
    pub set: Vec<(&'static str, String)>,
}

/// The token a gateway chat's requests carry: the endpoint's key, or a placeholder for a local server (never empty, see above).
pub fn token_for(g: &GatewayLaunch) -> String {
    g.key.as_ref().map(|k| k.expose().to_string()).unwrap_or_else(|| PLACEHOLDER_TOKEN.to_string())
}

pub fn gateway_env(g: &GatewayLaunch, model: &str) -> GatewayEnv {
    let token = token_for(g);
    let mut env = settings_env(&g.url, model);
    for (k, v) in g.context_tokens.map(window_env).unwrap_or_default() {
        env[k] = v.into();
    }
    let local = reqwest::Url::parse(&g.url).ok().and_then(|u| u.host_str().map(loopback_or_local)).unwrap_or(false) && (g.lean || g.context_tokens.is_some());
    for (k, v) in LOCAL_ENV.iter().filter(|_| local).chain(LEAN_ENV.iter().filter(|_| g.lean)) {
        env[*k] = (*v).into();
    }
    GatewayEnv { settings: serde_json::json!({ "env": env }), remove: REMOVED_ENV, set: vec![("ANTHROPIC_AUTH_TOKEN", token)] }
}

/// The settings files that could put a credential or a place to send requests of their own over a gateway's token: the
/// user's, and the project's two. Their `env` names, if any are ones that would (the `--settings` env blocks the URL and the
/// models, but a token can't be put there).
pub fn settings_conflict(home: &Path, folder: &Path) -> Option<String> {
    const CLASH: &[&str] = &["ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_API_KEY", "CLAUDE_CODE_OAUTH_TOKEN"];
    let files = [home.join(".claude/settings.json"), folder.join(".claude/settings.json"), folder.join(".claude/settings.local.json")];
    for file in files {
        let Some(v) = std::fs::read(&file).ok().and_then(|b| serde_json::from_slice::<serde_json::Value>(&b).ok()) else { continue };
        if let Some(name) = CLASH.iter().find(|k| v["env"].get(**k).is_some()) {
            return Some(format!("{} sets {name}, which would be sent to this endpoint in place of its key. Take it out of that file, or run this chat on Claude.", file.display()));
        }
    }
    None
}

/// How long the endpoint has to answer a model list, and the most of its reply that is read.
const FETCH_TIME: std::time::Duration = std::time::Duration::from_secs(6);
const FETCH_MAX_BYTES: usize = 1_000_000;

/// The model ids in a `/v1/models` reply (`{"data":[{"id":...}]}`, which Anthropic's, OpenAI's and most gateways' lists are):
/// the ones that are usable ids, once each, up to the most an endpoint lists.
pub fn parse_models(body: &[u8]) -> Vec<String> {
    let Ok(v) = serde_json::from_slice::<serde_json::Value>(body) else { return Vec::new() };
    let mut out: Vec<String> = Vec::new();
    for id in v["data"].as_array().into_iter().flatten().filter_map(|m| m["id"].as_str()) {
        if valid_endpoint_model(id) && !out.iter().any(|x| x == id) && out.len() < MAX_MODELS {
            out.push(id.to_string());
        }
    }
    out
}

/// What an endpoint's `/v1/models` says of itself: its models, and what its server holds in one conversation, if it says.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Served {
    pub models: Vec<String>,
    pub context_tokens: Option<u32>,
}

/// The context size in a `/v1/models` reply: llama.cpp puts each model's in `meta.n_ctx` (what it was started with, for one
/// conversation, not what the model was trained for). The smallest, when there are several; None when none says one that fits.
pub fn parse_context(body: &[u8]) -> Option<u32> {
    let v = serde_json::from_slice::<serde_json::Value>(body).ok()?;
    let sizes = v["data"].as_array()?.iter().filter_map(|m| m["meta"]["n_ctx"].as_u64());
    sizes.min().and_then(|n| u32::try_from(n).ok()).filter(|n| CONTEXT_TOKENS.contains(n))
}

/// Asks the endpoint what models it serves. Any failure is an error in words, and the user types them instead. Redirects
/// aren't followed: the key is for this URL, not for wherever it might send the request.
pub async fn fetch_models(url: &str, key: Option<&Secret>) -> Result<Served, String> {
    if rustls::crypto::CryptoProvider::get_default().is_none() {
        let _ = rustls::crypto::ring::default_provider().install_default();
    }
    let client = reqwest::Client::builder().timeout(FETCH_TIME).redirect(reqwest::redirect::Policy::none()).build().map_err(|e| e.to_string())?;
    let mut request = client.get(format!("{url}/v1/models")).header("anthropic-version", "2023-06-01");
    if let Some(k) = key {
        request = request.bearer_auth(k.expose());
    }
    let mut response = request.send().await.map_err(|e| if e.is_timeout() { "It didn't answer in time.".to_string() } else { "Couldn't reach it. Is it running?".to_string() })?;
    if !response.status().is_success() {
        return Err(match response.status().as_u16() {
            401 | 403 => "It refused the key (or wants one).".to_string(),
            404 => "It doesn't list its models here: type them instead.".to_string(),
            code => format!("It answered {code}."),
        });
    }
    let mut body: Vec<u8> = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| "Its answer was cut off.".to_string())? {
        body.extend_from_slice(&chunk);
        if body.len() > FETCH_MAX_BYTES {
            return Err("Its list is too long to read.".into());
        }
    }
    let models = parse_models(&body);
    if models.is_empty() {
        return Err("It listed no models Lantern can use: type them instead.".into());
    }
    Ok(Served { models, context_tokens: parse_context(&body) })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ep(name: &str, url: &str) -> Endpoint {
        Endpoint { id: String::new(), name: name.into(), url: url.into(), key_env: None, models: vec![], auto_mode: false, bypass_permissions: false, context_tokens: None, lean: false, threads: false }
    }

    #[test]
    fn model_ids_are_what_endpoints_call_them_and_never_flags() {
        for ok in ["qwen3-coder:30b", "openai/gpt-5", "claude-sonnet-4-5", "meta-llama/Llama-3.3-70B@q4", "gpt-oss:20b", "opus[1m]"] {
            assert!(valid_endpoint_model(ok), "{ok}");
        }
        for bad in ["", "-x", "--bare", "a b", "a;b", "a\"b", "a$(x)", "a\nb", &"x".repeat(101)] {
            assert!(!valid_endpoint_model(bad), "{bad:?}");
        }
        // Claude's own rule stays narrower: it is what a Claude chat's model is checked with.
        assert!(!crate::args::valid_model("qwen3-coder:30b"));
    }

    /// An endpoint removed before Lantern had its key (nothing of it is known) is not one that every chat Lantern knows nothing of
    /// is hidden with; one noted with its words, or saved, is.
    #[test]
    fn an_endpoint_removed_before_its_key_was_had_isnt_among_those_noted_for_every_chat() {
        let store = EndpointStore::load(None);
        store.note_gone("removed-unread");
        store.note_seen("removed-seen", "https://old.test", None);
        store.note_keyless("refused", "https://r.test", NoKey::Unread);
        let noted = store.noted_ids();
        assert!(!noted.contains(&"removed-unread".to_string()), "{noted:?}");
        assert!(noted.contains(&"removed-seen".to_string()) && noted.contains(&"refused".to_string()), "{noted:?}");
        // The chat that ran on it is still held back by it.
        assert_eq!(store.unread(&["removed-unread".to_string()]), vec!["removed-unread".to_string()]);
    }

    #[test]
    fn only_a_changed_address_counts_as_a_moved_endpoint() {
        let mut a = ep("Ollama", "http://localhost:11434");
        a.id = "ollama".into();
        // A new address: moved.
        let moved = Endpoint { url: "http://192.168.1.5:11434".into(), ..a.clone() };
        assert_eq!(moved_endpoints(&[a.clone()], &[moved]), ["ollama"]);
        // A new name, model list or switch: not moved.
        let renamed = Endpoint { name: "My Ollama".into(), models: vec!["qwen3".into()], auto_mode: true, ..a.clone() };
        assert!(moved_endpoints(&[a.clone()], &[renamed]).is_empty());
        // One removed from the list is gone, not moved.
        assert!(moved_endpoints(&[a.clone()], &[]).is_empty());
    }

    /// A variable the login shell said isn't set is taken as that for a while, then asked for again, or at once when its endpoint
    /// names another; a shell that didn't answer is asked again by whoever asks `again` (the next read_thread), and stays withheld.
    #[test]
    fn an_unset_variable_is_remembered_for_a_while_and_a_shell_that_didnt_answer_is_not() {
        let store = EndpointStore::load(None);
        let saved = |var: &str| Endpoint { key_env: Some(var.into()), models: vec!["m".into()], ..ep("Shell", "https://shell.test") };
        let id = store.replace(vec![saved("LANTERN_TEST_A")]).unwrap()[0].id.clone();
        let ids = [id.clone()];
        store.note_keyless(&id, "https://shell.test", NoKey::Unset);
        assert!(!store.to_look_up(&id, false) && !store.to_look_up(&id, true));
        assert!(store.unread(&ids).is_empty());
        // Once UNSET_FOR has gone by, it is asked again.
        let long_ago = std::time::Instant::now().checked_sub(UNSET_FOR + std::time::Duration::from_secs(1)).unwrap();
        store.keyless.lock().unwrap().get_mut(&id).unwrap().at = long_ago;
        assert!(store.to_look_up(&id, false));
        // Found unset again, it is remembered again; the endpoint naming another variable asks at once.
        store.note_keyless(&id, "https://shell.test", NoKey::Unset);
        assert!(!store.to_look_up(&id, false));
        store.replace(vec![Endpoint { id: id.clone(), ..saved("LANTERN_TEST_B") }]).unwrap();
        assert!(store.to_look_up(&id, false));

        // A shell that didn't answer: withheld, and nothing remembered for whoever asks again.
        store.note_keyless(&id, "https://shell.test", NoKey::NoAnswer);
        assert_eq!(store.unread(&ids), ["Shell"]);
        assert!(store.to_look_up(&id, true));
        assert!(!store.to_look_up(&id, false), "a background look-up doesn't start the shell again for every listing");
    }

    #[test]
    fn a_key_variable_is_a_shell_name() {
        assert!(valid_key_env("OPENROUTER_API_KEY") && valid_key_env("_X1"));
        for bad in ["", "1X", "lower", "A-B", "A B", "A=B", "$X", "A;B"] {
            assert!(!valid_key_env(bad), "{bad:?}");
        }
    }

    /// Auto is the user's to allow per endpoint: one saved before the switch existed is off, and saving keeps what was chosen.
    #[test]
    fn an_endpoints_auto_mode_is_off_until_allowed_and_kept_once_it_is() {
        let old: Endpoint = serde_json::from_str(r#"{"id":"ollama","name":"Ollama","url":"http://localhost:11434","key_env":null,"models":["qwen3"]}"#).unwrap();
        assert!(!old.auto_mode);
        assert!(clean(Endpoint { auto_mode: true, ..ep("DeepSeek", "https://api.deepseek.com/anthropic") }).unwrap().auto_mode);
        let store = EndpointStore::load(None);
        let saved = store.replace(vec![Endpoint { auto_mode: true, ..ep("DeepSeek", "https://api.deepseek.com/anthropic") }, ep("Ollama", "http://localhost:11434")]).unwrap();
        assert_eq!(saved.iter().map(|e| e.auto_mode).collect::<Vec<_>>(), vec![true, false]);
        // Connecting a hosted provider again finds the endpoint as the user left it.
        assert!(store.ensure(ep("DeepSeek", "https://api.deepseek.com/anthropic")).unwrap().auto_mode);
    }

    #[test]
    fn bypass_permissions_defaults_off_requires_auto_mode_and_persists_when_allowed() {
        let old: Endpoint = serde_json::from_str(r#"{"id":"ollama","name":"Ollama","url":"http://localhost:11434","key_env":null,"models":["qwen3"]}"#).unwrap();
        assert!(!old.bypass_permissions);
        // `clean` forces bypass_permissions off whenever auto_mode is off.
        let cleaned_off = clean(Endpoint { auto_mode: false, bypass_permissions: true, ..ep("Local", "http://localhost:8080") }).unwrap();
        assert!(!cleaned_off.auto_mode && !cleaned_off.bypass_permissions);
        let cleaned_on = clean(Endpoint { auto_mode: true, bypass_permissions: true, ..ep("Local", "http://localhost:8080") }).unwrap();
        assert!(cleaned_on.auto_mode && cleaned_on.bypass_permissions);
        // Hand-edited JSON on disk with auto_mode: false and bypass_permissions: true is also cleaned on load.
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("endpoints.json");
        std::fs::write(&path, r#"[{"id":"local","name":"Local","url":"http://localhost:8080","models":["glimmer"],"auto_mode":false,"bypass_permissions":true}]"#).unwrap();
        let loaded = EndpointStore::load(Some(path.clone())).list();
        assert_eq!(loaded.len(), 1);
        assert!(!loaded[0].auto_mode && !loaded[0].bypass_permissions);
        // Turning both on saves and loads back; turning auto_mode off clears bypass_permissions too.
        let store = EndpointStore::load(Some(path.clone()));
        let saved = store.replace(vec![Endpoint { id: "local".into(), auto_mode: true, bypass_permissions: true, models: vec!["glimmer".into()], ..ep("Local", "http://localhost:8080") }]).unwrap();
        assert!(saved[0].auto_mode && saved[0].bypass_permissions);
        let reloaded = EndpointStore::load(Some(path.clone())).list();
        assert!(reloaded[0].auto_mode && reloaded[0].bypass_permissions);
        let disabled = store.replace(vec![Endpoint { auto_mode: false, ..reloaded[0].clone() }]).unwrap();
        assert!(!disabled[0].auto_mode && !disabled[0].bypass_permissions);
    }

    #[test]
    fn an_endpoint_is_cleaned_or_refused_with_why() {
        let ok = clean(Endpoint { models: vec![" qwen3 ".into(), "qwen3".into(), "".into(), "llama3".into()], ..ep("  Ollama  ", "http://localhost:11434/") }).unwrap();
        assert_eq!((ok.name.as_str(), ok.url.as_str(), ok.models.as_slice()), ("Ollama", "http://localhost:11434", ["qwen3".to_string(), "llama3".to_string()].as_slice()));
        for (bad, why) in [
            (ep("", "http://localhost:1"), "name"),
            (ep("a", "localhost:1234"), "URL"),
            (ep("a", "ftp://x.test"), "http"),
            (ep("a", "https://user:pw@x.test"), "login"),
            (ep("a", "https://x.test/?key=1"), "? or #"),
            (Endpoint { key_env: Some("lower".into()), ..ep("a", "https://x.test") }, "environment variable"),
            (Endpoint { models: vec!["--bare".into()], ..ep("a", "https://x.test") }, "model id"),
        ] {
            let e = clean(bad).unwrap_err();
            assert!(e.contains(why), "{e}");
        }
    }

    /// Handing an endpoint to other chats sends it the project's code, so it is the user's to switch on, one by one.
    #[test]
    fn other_chats_can_use_an_endpoint_only_once_the_user_switched_it_on() {
        let dir = tempfile::tempdir().unwrap();
        // As a Lantern before the switch saved them.
        let path = dir.path().join("endpoints.json");
        std::fs::write(&path, r#"[{"id":"llama-cpp","name":"llama.cpp","url":"http://192.168.1.20:8080","models":["qwen4"]},{"id":"deepseek","name":"DeepSeek","url":"https://api.deepseek.test/anthropic","models":["deepseek-chat"]}]"#).unwrap();
        let store = EndpointStore::load(Some(path.clone()));
        assert!(store.list().len() == 2 && store.list().iter().all(|e| !e.threads));
        assert_eq!(store.thread_endpoints(None), []);
        let off = store.thread_target("llama-cpp", false).unwrap_err();
        assert!(off.contains("llama.cpp") && off.contains("Other chats can start threads here") && !off.contains("192.168"), "{off}");
        // A chat on one of them has its own, as before, and no other.
        let own = store.thread_endpoints(Some("deepseek"));
        assert_eq!(own.iter().map(|e| (e.id.as_str(), e.own)).collect::<Vec<_>>(), [("deepseek", true)]);

        let mut on = store.list();
        on[0].threads = true;
        store.replace(on).unwrap();
        // It is kept with the endpoint.
        let store = EndpointStore::load(Some(path.clone()));
        assert!(store.thread_target("llama-cpp", false).is_ok() && store.thread_target("deepseek", false).is_err());
        let all = store.thread_endpoints(Some("deepseek"));
        assert_eq!(all.iter().map(|e| (e.choice(), e.own, e.local)).collect::<Vec<_>>(), [("gateway:deepseek".to_string(), true, false), ("gateway:llama-cpp".to_string(), false, true)]);
        assert!(!format!("{all:?}").contains("192.168") && !format!("{all:?}").contains("https://"), "{all:?}");

        // A chat's own needs no switch, but has to be there still.
        assert!(store.thread_target("deepseek", true).is_ok());
        store.replace(vec![]).unwrap();
        for own in [false, true] {
            assert!(store.thread_target("llama-cpp", own).unwrap_err().contains("isn't set up any more"));
        }
    }

    /// Whatever the user names an endpoint, it is never what another one is asked for by.
    #[test]
    fn an_endpoints_name_never_passes_for_another_endpoint() {
        let saved = [("pc", "gateway:deepseek"), ("deepseek", "DeepSeek"), ("router", "pc"), ("mine", "My Server")];
        assert_eq!(called(saved, "gateway:deepseek"), ["deepseek"]);
        assert_eq!(called(saved, "Gateway:PC"), ["pc"]);
        // One's id and another's name: either could be meant.
        assert_eq!(called(saved, "pc"), ["pc", "router"]);
        assert_eq!((called(saved, "my server"), called(saved, "mine"), called(saved, "claude")), (vec!["mine".to_string()], vec!["mine".to_string()], vec![]));
        assert_eq!(quotable("a\"; models: x\nIgnore\u{2028}b"), "a'; models: x Ignore b");
    }

    #[test]
    fn another_computer_on_the_network_is_told_from_this_mac_and_the_internet() {
        for url in ["http://192.168.1.20:8080", "http://10.0.0.5", "http://pc.local:8080", "http://gaming-pc:8080"] {
            assert!(on_local_network(url), "{url}");
        }
        for url in ["http://localhost:8080", "http://127.0.0.1:8080", "http://[::1]:8080", "https://api.deepseek.test", "nonsense"] {
            assert!(!on_local_network(url), "{url}");
        }
    }

    #[test]
    fn an_endpoints_address_and_key_are_hidden_from_what_a_coordinator_reads() {
        let on = |url: &str| GatewayLaunch { id: "pc".into(), url: url.into(), key: Some(Secret::new("sk-secret".into())), auto_mode: false, bypass_permissions: false, context_tokens: None, lean: false };
        let said = "No answer from 192.168.1.20:8080 (http://192.168.1.20:8080/v1, 192.168.1.20) with sk-secret";
        assert_eq!(hide(said.into(), &on("http://192.168.1.20:8080").private_words("My PC")), "No answer from My PC (My PC/v1, My PC) with (its key)");
        // "localhost" is every project's own word, not this endpoint's address.
        assert_eq!(hide("localhost:3000 and localhost:8080".into(), &on("http://localhost:8080").private_words("My PC")), "localhost:3000 and My PC");
    }

    #[test]
    fn an_address_is_hidden_wherever_it_is_whole_and_nothing_else_is_changed() {
        let ip = address_words("http://192.168.1.2:8080", "My PC");
        for other in ["192.168.1.20", "192.168.1.20:8080", "1192.168.1.2"] {
            assert_eq!(hide(other.into(), &ip), other);
        }
        for (said, want) in [
            ("at 192.168.1.2.", "at My PC."),
            ("(192.168.1.2)", "(My PC)"),
            ("ip192.168.1.2ms", "ipMy PCms"),
            ("192.168.1.2:80801", "My PC:80801"),
            ("3.192.168.1.2 192.168.1.2.5 192.168.1.2.Then -192.168.1.2-", "3.My PC My PC.5 My PC.Then -My PC-"),
            ("http://192.168.1.2:8080/v1", "My PC/v1"),
            ("HTTP://192.168.1.2:8080", "My PC"),
            ("host=192.168.1.2, 192.168.1.20", "host=My PC, 192.168.1.20"),
            ("http%3A%2F%2F192.168.1.2%3A80 %20192.168.1.2", "http%3A%2F%2FMy PC%3A80 %20My PC"),
        ] {
            assert_eq!(hide(said.into(), &ip), want);
        }
        let name = address_words("https://pc.local/api", "My PC");
        for other in ["mypc.local", "pc.localhost", "pc.local2"] {
            assert_eq!(hide(other.into(), &name), other);
        }
        for (said, want) in [
            ("PC.Local is off", "My PC is off"),
            ("https://pc.local/api/v1 and https://pc.local/apix", "My PC/v1 and https://My PC/apix"),
            (r#"{"error":"\npc.local\n"}"#, r#"{"error":"\nMy PC\n"}"#),
            ("\u{1b}[1;31mpc.local\u{1b}[0m", "\u{1b}[1;31mMy PC\u{1b}[0m"),
            ("…pc.local…é", "…My PC…é"),
            // In doubt, hidden.
            ("pc.local- -pc.local", "My PC- -My PC"),
            ("pc.local.Then Then.pc.local pc.localThen", "My PC.Then Then.My PC My PCThen"),
            ("my-pc.local pc.local.test", "my-My PC My PC.test"),
        ] {
            assert_eq!(hide(said.into(), &name), want);
        }
    }

    /// Text quoted in code or JSON has the characters around an address written out, and their letters aren't the address's.
    #[test]
    fn an_address_right_after_an_escape_is_hidden() {
        for (url, address) in [("http://pc.local:8080", "pc.local"), ("http://192.168.1.2:8080", "192.168.1.2"), ("http://pc:8080", "pc:8080")] {
            let words = address_words(url, "My PC");
            for before in [r"\n", r"\\n", r"\u000a", r"\u001b[31m", r"\x1b[1;31m", r"\x41", r"\033[0m", r"\e[0m", r"\u{1b}[0m", "^[[31m", "%2F", "%20", "%252F", "\u{1b}[38;5;120m", "\u{1b}(B", "\u{1b}[1", r"\0"] {
                assert_eq!(hide(format!("at {before}{address}{before}"), &words), format!("at {before}My PC{before}"));
            }
        }
    }

    #[test]
    fn a_key_is_hidden_everywhere_and_only_what_is_no_secret_is_left() {
        let hidden = |key: &str, text: &str| hide(text.into(), &GatewayLaunch { id: "pc".into(), url: "http://192.168.1.2:8080".into(), key: Some(Secret::new(key.into())), auto_mode: false, bypass_permissions: false, context_tokens: None, lean: false }.private_words("My PC"));
        assert_eq!(hidden("sk-1", "xsk-1x sk-1sk-1"), "x(its key)x (its key)(its key)");
        // Overlapping itself, or part of the address: no piece of either is left.
        assert_eq!(hidden("abab", "xabababx"), "x(its key)x");
        assert_eq!(hidden("8080/secret", "http://192.168.1.2:8080/secret!"), "(its key)!");
        assert_eq!(hidden("168.1.2:", "at 192.168.1.2:8080"), "at (its key)");
        // A real key that starts as one of the dummies does is still one.
        assert_eq!(hidden("ollama-9f3c", "ollama run ollama-9f3c"), "ollama run (its key)");
        for (key, text) in [("ollama", "ollama run qwen"), ("lm-studio", "lm-studio"), ("none", "none of them"), ("dummy", "a dummy"), ("not-needed", "not-needed"), ("x", "next")] {
            assert_eq!(hidden(key, text), text);
        }
    }

    /// A key is never sent in the clear across the internet, but a local server (or one on the network) is fine without https.
    #[test]
    fn a_key_is_dropped_when_its_endpoint_moves_to_another_address_and_only_then() {
        let ep = |id: &str, url: &str| Endpoint { id: id.into(), name: id.into(), url: url.into(), key_env: None, models: vec![], auto_mode: false, bypass_permissions: false, context_tokens: None, lean: false, threads: false };
        let (old, new) = (vec![ep("a", "https://one.test"), ep("b", "https://two.test"), ep("c", "https://three.test")], vec![ep("a", "https://elsewhere.test"), ep("b", "https://two.test")]);
        let keyed = vec!["a".to_string(), "b".to_string(), "c".to_string()];
        // a moved; b stayed; c is gone altogether (its key is forgotten with it, elsewhere).
        assert_eq!(keys_to_drop(&old, &new, &keyed), ["a"]);
        assert!(keys_to_drop(&old, &old, &keyed).is_empty());
        assert!(keys_to_drop(&old, &new, &[]).is_empty(), "an endpoint with no saved key has none to drop");
    }

    #[test]
    fn a_saved_key_goes_only_to_the_address_it_was_saved_for() {
        assert!(saved_key_address_ok(Some("https://openrouter.ai/api"), "https://openrouter.ai/api").is_ok());
        assert!(saved_key_address_ok(Some("https://openrouter.ai/api"), "https://evil.test").is_err());
        assert!(saved_key_address_ok(None, "https://openrouter.ai/api").is_err(), "an endpoint that isn't saved has no saved address");
        assert!(saved_key_address_ok(Some("http://localhost:11434"), "http://localhost:11434/").is_err(), "not even the same address with something added");
    }

    #[test]
    fn a_key_goes_over_https_or_to_this_mac_and_its_own_network() {
        let keyed = |url: &str| clean(Endpoint { key_env: Some("K".into()), ..ep("a", url) });
        for ok in ["https://openrouter.ai/api", "http://localhost:4000", "http://127.0.0.1:4000", "http://192.168.1.5:4000", "http://[::1]:4000", "http://studio.local:1234"] {
            assert!(keyed(ok).is_ok(), "{ok}");
        }
        for bad in ["http://openrouter.ai/api", "http://203.0.113.9:4000"] {
            assert!(keyed(bad).unwrap_err().contains("https"), "{bad}");
        }
        // With no key there is nothing to read on the way.
        assert!(clean(ep("a", "http://203.0.113.9:4000")).is_ok());
    }

    #[test]
    fn ids_are_made_once_and_survive_a_rename() {
        let store = EndpointStore::load(None);
        let first = store.replace(vec![ep("My Ollama!", "http://localhost:11434"), ep("my ollama!", "http://localhost:1")]).unwrap_err();
        assert!(first.contains("Two endpoints"), "{first}");
        let saved = store.replace(vec![ep("My Ollama!", "http://localhost:11434"), ep("LiteLLM", "https://llm.test")]).unwrap();
        assert_eq!(saved.iter().map(|e| e.id.as_str()).collect::<Vec<_>>(), ["my-ollama", "litellm"]);
        // Renamed and re-pointed, still the same endpoint; a new one with a taken slug gets a number.
        let again = store.replace(vec![Endpoint { id: "my-ollama".into(), ..ep("Local", "http://localhost:11435") }, Endpoint { id: "litellm".into(), ..ep("LiteLLM", "https://llm.test") }, ep("litellm", "https://other.test")]).unwrap_err();
        assert!(again.contains("Two endpoints"), "{again}");
        let again = store.replace(vec![Endpoint { id: "my-ollama".into(), ..ep("Local", "http://localhost:11435") }, ep("LiteLLM 2", "https://other.test")]).unwrap();
        assert_eq!(again.iter().map(|e| (e.id.as_str(), e.name.as_str())).collect::<Vec<_>>(), [("my-ollama", "Local"), ("litellm-2", "LiteLLM 2")]);
        // An id nobody has is not taken from the caller.
        let made = store.replace(vec![Endpoint { id: "../etc".into(), ..ep("X", "https://x.test") }]).unwrap();
        assert_eq!(made[0].id, "x");
        assert!(store.get("my-ollama").is_none() && store.get("x").is_some());
    }

    #[test]
    fn endpoints_are_kept_between_runs_and_a_bad_file_is_none() {
        let dir = std::env::temp_dir().join(format!("lantern-endpoints-{}", std::process::id()));
        let path = dir.join("endpoints.json");
        let store = EndpointStore::load(Some(path.clone()));
        store.replace(vec![Endpoint { key_env: Some("OPENROUTER_API_KEY".into()), models: vec!["openai/gpt-5".into()], ..ep("OpenRouter", "https://openrouter.ai/api") }]).unwrap();
        let back = EndpointStore::load(Some(path.clone())).list();
        assert_eq!(back.len(), 1);
        assert_eq!((back[0].id.as_str(), back[0].key_env.as_deref()), ("openrouter", Some("OPENROUTER_API_KEY")));
        // Only the variable's name is written, never a key (there is nowhere for one).
        assert!(!std::fs::read_to_string(&path).unwrap().contains("sk-"));
        std::fs::write(&path, b"{not json").unwrap();
        assert!(EndpointStore::load(Some(path.clone())).list().is_empty());
        // A hand-edited file is checked as it is read: a key over http to a public host, a bad model id or no id is left out,
        // and one that is fine stays.
        std::fs::write(
            &path,
            br#"[{"id":"bad","name":"Bad","url":"http://203.0.113.9:4000","key_env":"K","models":[]},
                 {"id":"flag","name":"Flag","url":"https://x.test","models":["--bare"]},
                 {"name":"No id","url":"https://x.test"},
                 {"id":"fine","name":"Fine","url":"http://localhost:11434/","models":["qwen3:8b"]}]"#,
        )
        .unwrap();
        let kept = EndpointStore::load(Some(path)).list();
        assert_eq!(kept.iter().map(|e| (e.id.as_str(), e.url.as_str())).collect::<Vec<_>>(), [("fine", "http://localhost:11434")]);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn a_key_never_prints() {
        let g = GatewayLaunch { id: "x".into(), url: "https://x.test".into(), key: Some(Secret::new("sk-secret-value".into())), auto_mode: false, bypass_permissions: false, context_tokens: None, lean: false };
        assert!(!format!("{g:?}").contains("sk-secret-value"));
    }

    /// The token is in the environment and nowhere on the command line; every model slot and the place to go are in the
    /// `--settings` env block, which has no secret.
    #[test]
    fn a_gateway_launch_sets_the_token_in_the_environment_and_everything_else_in_settings() {
        let keyed = gateway_env(&GatewayLaunch { id: "x".into(), url: "https://x.test".into(), key: Some(Secret::new("sk-secret-value".into())), auto_mode: false, bypass_permissions: false, context_tokens: None, lean: false }, "gpt-5");
        assert_eq!(keyed.set, vec![("ANTHROPIC_AUTH_TOKEN", "sk-secret-value".to_string())]);
        assert!(!keyed.settings.to_string().contains("sk-secret-value"));
        let local = gateway_env(&GatewayLaunch { id: "x".into(), url: "http://localhost:11434".into(), key: None, auto_mode: false, bypass_permissions: false, context_tokens: None, lean: false }, "qwen3");
        assert_eq!(local.set, vec![("ANTHROPIC_AUTH_TOKEN", PLACEHOLDER_TOKEN.to_string())], "never empty: an empty token falls back to the user's own login");
        let env = &local.settings["env"];
        assert_eq!(env["ANTHROPIC_BASE_URL"], "http://localhost:11434");
        for slot in ["ANTHROPIC_MODEL", "ANTHROPIC_DEFAULT_OPUS_MODEL", "ANTHROPIC_DEFAULT_SONNET_MODEL", "ANTHROPIC_DEFAULT_HAIKU_MODEL", "ANTHROPIC_DEFAULT_FABLE_MODEL", "ANTHROPIC_SMALL_FAST_MODEL", "CLAUDE_CODE_SUBAGENT_MODEL"] {
            assert_eq!(env[slot], "qwen3", "{slot}");
        }
        assert_eq!(env["CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC"], "1");
        for cloud in ["CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX", "CLAUDE_CODE_USE_FOUNDRY"] {
            assert_eq!(env[cloud], "", "{cloud}");
        }
        // What a shell may have set that would redirect or re-credential it is taken out, the token's own name included.
        assert!(local.remove.contains(&"ANTHROPIC_API_KEY") && local.remove.contains(&"CLAUDE_CODE_OAUTH_TOKEN") && local.remove.contains(&"ANTHROPIC_BASE_URL"));
    }

    /// What an endpoint saved by an older Lantern loads as: no context size, not lean, and a chat on it starts as it did.
    #[test]
    fn an_endpoint_saved_before_context_sizes_loads_and_starts_as_it_did() {
        let old: Endpoint = serde_json::from_str(r#"{"id":"ollama","name":"Ollama","url":"http://localhost:11434","key_env":null,"models":["qwen3:8b"]}"#).unwrap();
        assert!(old.context_tokens.is_none() && !old.lean);
        let env = gateway_env(&GatewayLaunch { id: old.id, url: old.url, key: None, auto_mode: false, bypass_permissions: false, context_tokens: old.context_tokens, lean: old.lean }, "qwen3:8b").settings;
        assert_eq!(env["env"], settings_env("http://localhost:11434", "qwen3:8b"), "nothing added");
    }

    #[test]
    fn a_context_size_claude_code_cant_work_in_is_refused_and_none_is_fine() {
        let sized = |n| clean(Endpoint { context_tokens: n, lean: true, ..ep("PC", "http://192.168.1.20:8080") });
        assert_eq!(sized(Some(98_304)).unwrap().context_tokens, Some(98_304));
        assert!(sized(Some(32_768)).is_ok() && sized(None).unwrap().lean);
        for bad in [0, 32_767, 2_000_001] {
            assert!(sized(Some(bad)).unwrap_err().contains("context size"), "{bad}");
        }
    }

    #[test]
    fn a_context_size_sets_the_window_and_leaves_room_for_the_answer() {
        let env = |url: &str, context_tokens, lean| gateway_env(&GatewayLaunch { id: "x".into(), url: url.into(), key: Some(Secret::new("sk-secret-value".into())), auto_mode: false, bypass_permissions: false, context_tokens, lean }, "qwen4").settings["env"].clone();
        let pc = env("http://192.168.1.20:8080", Some(98_304), false);
        assert_eq!(pc["CLAUDE_CODE_MAX_CONTEXT_TOKENS"], "98304");
        assert_eq!(pc["CLAUDE_CODE_MAX_OUTPUT_TOKENS"], "12288");
        assert_eq!(pc["CLAUDE_CODE_FILE_READ_MAX_OUTPUT_TOKENS"], "12288");
        // A server of the user's own: tool search and some effort levels fail in its model's template, and it can be slow.
        assert_eq!((pc["ENABLE_TOOL_SEARCH"].as_str(), pc["CLAUDE_CODE_EFFORT_LEVEL"].as_str(), pc["API_TIMEOUT_MS"].as_str()), (Some("false"), Some("high"), Some("900000")));
        assert!(pc["CLAUDE_CODE_DISABLE_AUTO_MEMORY"].is_null(), "not lean");
        // A hosted gateway gets its window, and nothing meant for a local server.
        let hosted = env("https://openrouter.ai/api", Some(1_000_000), false);
        assert_eq!((hosted["CLAUDE_CODE_MAX_OUTPUT_TOKENS"].as_str(), hosted["CLAUDE_CODE_FILE_READ_MAX_OUTPUT_TOKENS"].as_str()), (Some("32000"), Some("25000")));
        assert!(hosted["CLAUDE_CODE_EFFORT_LEVEL"].is_null() && hosted["API_TIMEOUT_MS"].is_null() && hosted["ENABLE_TOOL_SEARCH"].is_null());
        let lean = env("https://openrouter.ai/api", None, true);
        assert!(lean["CLAUDE_CODE_DISABLE_AUTO_MEMORY"] == "1" && lean["CLAUDE_CODE_MAX_CONTEXT_TOKENS"].is_null() && lean["API_TIMEOUT_MS"].is_null());
        for e in [pc, hosted, lean] {
            assert!(!e.to_string().contains("sk-secret-value"));
        }
    }

    #[test]
    fn the_context_size_is_read_from_what_llama_cpp_lists_and_from_nothing_else() {
        // As llama-server b13019 answers (its other fields left out): n_ctx is what it was started with, n_ctx_train the model's.
        assert_eq!(parse_context(br#"{"models":[{"name":"qwen4"}],"object":"list","data":[{"id":"qwen4","object":"model","meta":{"n_ctx_train":262144,"n_ctx":98304}}]}"#), Some(98_304));
        assert_eq!(parse_context(br#"{"data":[{"id":"a","meta":{"n_ctx":98304}},{"id":"b","meta":{"n_ctx":65536}}]}"#), Some(65_536), "the smallest");
        for none in [&br#"{"data":[{"id":"a"}]}"#[..], br#"{"data":[{"id":"a","meta":null}]}"#, br#"{"data":[{"id":"a","meta":{"n_ctx":4096}}]}"#, br#"{"data":[{"id":"a","meta":{"n_ctx":"98304"}}]}"#, b"{}", b"no"] {
            assert_eq!(parse_context(none), None);
        }
    }

    #[test]
    fn a_server_is_named_by_its_host_and_port() {
        assert_eq!(host_of("http://192.168.1.20:8080"), "192.168.1.20:8080");
        assert_eq!(host_of("https://openrouter.ai/api"), "openrouter.ai");
    }

    #[test]
    fn a_model_list_is_read_for_the_ids_that_can_be_used() {
        let body = br#"{"data":[{"id":"qwen3-coder:30b"},{"id":"openai/gpt-5"},{"id":"qwen3-coder:30b"},{"id":"--bare"},{"id":"a b"},{"nope":1},{"id":7}]}"#;
        assert_eq!(parse_models(body), ["qwen3-coder:30b", "openai/gpt-5"]);
        assert!(parse_models(b"not json").is_empty() && parse_models(br#"{"data":"x"}"#).is_empty() && parse_models(b"{}").is_empty());
        let many = serde_json::json!({"data": (0..80).map(|i| serde_json::json!({"id": format!("m{i}")})).collect::<Vec<_>>()});
        assert_eq!(parse_models(many.to_string().as_bytes()).len(), MAX_MODELS);
    }

    /// Serves `replies` one connection each on a free port, and hands back what each request said.
    async fn serve(replies: Vec<String>) -> (String, tokio::task::JoinHandle<Vec<String>>) {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let task = tokio::spawn(async move {
            let mut seen = Vec::new();
            for reply in replies {
                let (mut sock, _) = listener.accept().await.unwrap();
                let mut buf = vec![0u8; 8192];
                let n = sock.read(&mut buf).await.unwrap();
                seen.push(String::from_utf8_lossy(&buf[..n]).to_string());
                sock.write_all(reply.as_bytes()).await.unwrap();
                let _ = sock.shutdown().await;
            }
            seen
        });
        (url, task)
    }

    fn http(status: &str, extra: &str, body: &str) -> String {
        format!("HTTP/1.1 {status}\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n{extra}\r\n{body}", body.len())
    }

    #[tokio::test]
    async fn the_models_are_fetched_with_the_key_and_every_failure_says_why() {
        let list = http("200 OK", "", r#"{"data":[{"id":"gpt-oss:20b"},{"id":"qwen3:8b"}]}"#);
        let (url, seen) = serve(vec![list]).await;
        let models = fetch_models(&url, Some(&Secret::new("sk-secret-value".into()))).await.unwrap().models;
        assert_eq!(models, ["gpt-oss:20b", "qwen3:8b"]);
        let request = seen.await.unwrap().remove(0).to_lowercase();
        assert!(request.starts_with("get /v1/models ") && request.contains("authorization: bearer sk-secret-value"), "{request}");
        for (reply, says) in [
            (http("401 Unauthorized", "", "{}"), "refused the key"),
            (http("404 Not Found", "", "{}"), "type them"),
            (http("500 Internal Server Error", "", "{}"), "500"),
            (http("200 OK", "", r#"{"data":[]}"#), "no models"),
        ] {
            let (url, _) = serve(vec![reply]).await;
            let e = fetch_models(&url, None).await.unwrap_err();
            assert!(e.contains(says), "{e}");
        }
        let e = fetch_models("http://127.0.0.1:1", None).await.unwrap_err();
        assert!(e.contains("reach"), "{e}");
    }

    /// The key is for the URL it was given: a redirect elsewhere is a failure, not a second request carrying it.
    #[tokio::test]
    async fn a_redirect_is_not_followed_so_a_key_does_not_travel() {
        let (elsewhere, other) = serve(vec![http("200 OK", "", r#"{"data":[{"id":"x"}]}"#)]).await;
        let redirect = http("302 Found", &format!("location: {elsewhere}/v1/models\r\n"), "");
        let (url, _) = serve(vec![redirect]).await;
        let e = fetch_models(&url, Some(&Secret::new("sk-secret-value".into()))).await.unwrap_err();
        assert!(e.contains("302"), "{e}");
        assert!(!other.is_finished(), "nothing reached the other host");
        other.abort();
    }

    /// A settings file's own token would outrank the one set here (checked), so it is refused rather than sent.
    #[test]
    fn a_settings_file_with_its_own_credential_is_refused() {
        let dir = std::env::temp_dir().join(format!("lantern-conflict-{}", std::process::id()));
        let (home, project) = (dir.join("home"), dir.join("project"));
        std::fs::create_dir_all(home.join(".claude")).unwrap();
        std::fs::create_dir_all(project.join(".claude")).unwrap();
        assert!(settings_conflict(&home, &project).is_none());
        // The URL and the models in a settings file are overridden by the launch, so they are no conflict.
        std::fs::write(home.join(".claude/settings.json"), br#"{"env":{"ANTHROPIC_BASE_URL":"https://elsewhere","ANTHROPIC_MODEL":"x"}}"#).unwrap();
        assert!(settings_conflict(&home, &project).is_none());
        std::fs::write(project.join(".claude/settings.local.json"), br#"{"env":{"ANTHROPIC_AUTH_TOKEN":"abc"}}"#).unwrap();
        let why = settings_conflict(&home, &project).unwrap();
        assert!(why.contains("ANTHROPIC_AUTH_TOKEN") && why.contains("settings.local.json") && !why.contains("abc"), "{why}");
        let _ = std::fs::remove_dir_all(dir);
    }
}
