//! Live views on the Mac: a widget of a reply (see widgets.rs) drawn in the window, in a web view of its own.
//!
//! A widget is a small page Claude wrote, so it is treated as a stranger's. It is never a frame of Lantern's own page: any
//! frame there, sandboxed or not, can post to `window.webkit.messageHandlers.ipc` (Tauri's door, which only its key keeps
//! shut) and shares the page's process, so one endless loop stops the whole window. So a view is what it is on the phone
//! (WidgetBox.swift): a second WKWebView with its own process and its own store, that has none of Tauri in it. The seals
//! are in mac.rs; here is what the page is made of.
//!
//! The chat's page holds the view's picture. The web view itself is put over that picture while a person uses it, and taken
//! away when the chat moves (see src/lib/liveViews.ts).

#[cfg(target_os = "macos")]
pub mod mac;

use serde::Serialize;

/// Whether this Mac's window draws live views, so Claude is told it can write them whoever wrote last.
pub const WINDOW_DRAWS: bool = cfg!(target_os = "macos");

/// The tallest a view stands; what is further down isn't shown. (14 KB of source can ask for any height at all.)
pub const TALLEST: f64 = 1600.0;
/// The most web views kept at once, each a process of its own: past it the one used longest ago goes, and its picture stays.
pub const MOST_KEPT: usize = 4;

/// What becomes of a view, told to the card that asked for it.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum LiveViewEvent {
    /// How it looks now, as a PNG in base64, and the size it stands at in points.
    Picture { png: String, width: f64, height: f64 },
    /// Its script threw: what it drew still shows, and its words say the rest.
    Failed,
    /// It never drew, stopped answering, or its process died. Its web view is gone.
    Stopped,
    /// It can't be sealed on this Mac (one before macOS 14 can't be given the proxy), so there is none: its words are shown.
    Unsealed,
    /// Its web view was let go to make room. Its picture still stands.
    Gone,
}

/// What the view's page may do: its own style and pictures, and its own script. The phone's, word for word (see the test).
pub const POLICY: &str = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; form-action 'none'; base-uri 'none'";
/// The rule every load is blocked by.
pub const BLOCK_ALL: &str = r#"[{"trigger":{"url-filter":".*"},"action":{"type":"block"}}]"#;

/// The phone's own scripts, word for word (the test holds them to WidgetBox.swift): what is taken away from the page before
/// anything of it runs, and the guard that keeps links from being followed, from a world the page can't reach.
const TELLS_LINKS: &str = include_str!("tells_links.js");
const HEARS_ROOTS: &str = include_str!("hears_roots.js");
const TAKE_AWAY: &str = include_str!("take_away.js");
const STAY_HERE: &str = include_str!("stay_here.js");
/// The Mac's own: how tall the page stands, that it was used, that its script threw. In the guard's world.
pub const REPORTS: &str = include_str!("reports.js");

pub fn take_away() -> String {
    TAKE_AWAY.replace(r"\(tellsLinks)", TELLS_LINKS)
}

pub fn stay_here() -> String {
    STAY_HERE.replace(r"\(tellsLinks)", TELLS_LINKS).replace(r"\(hearsRoots)", HEARS_ROOTS)
}

/// The start of both pages Lantern writes: the policy comes before anything the widget says.
fn head() -> String {
    format!("<!doctype html><html><head><meta http-equiv=\"Content-Security-Policy\" content=\"{POLICY}\"><meta http-equiv=\"x-dns-prefetch-control\" content=\"off\"><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">")
}

/// What the web view is given: a page of Lantern's own with nothing in it but the widget, in a frame that may run script and
/// nothing else. `style` is the window's (src/lib/liveViewStyle.ts), never the widget's.
pub fn document(source: &str, style: &str) -> String {
    let inside = format!("{}<style>{style}</style></head><body>{}</body></html>", head(), tamed(source));
    let inside = inside.replace('&', "&amp;").replace('"', "&quot;");
    format!("{}<style>html,body{{margin:0;padding:0;height:100%;overflow:hidden;background:transparent}}iframe{{display:block;border:0;width:100%;height:100%}}</style></head><body><iframe sandbox=\"allow-scripts\" srcdoc=\"{inside}\"></iframe></body></html>", head())
}

/// The two things markup can ask for that no script can take back in time, renamed wherever they are an attribute: a field
/// that takes the keyboard by itself, and a shadow root the guard can't see into.
const TAKEN: [(&str, &str); 2] = [("autofocus", "data-no-autofocus"), ("shadowrootmode", "data-no-shadow")];

#[derive(Clone, Copy, PartialEq)]
enum Reading {
    TagName,
    BeforeName,
    Name,
    AfterName,
    BeforeValue,
    DoubleQuoted,
    SingleQuoted,
    Unquoted,
    AfterQuoted,
    SelfClosing,
}

/// The widget's markup with those renamed. The phone's WidgetMarkup.tamed: it reads as WebKit's tokenizer does inside a tag,
/// from every `<` that could open one, without trying to know whether that place is in a comment, a script or a value.
pub fn tamed(source: &str) -> String {
    use Reading::*;
    let text = source.as_bytes();
    let space = |b: u8| matches!(b, b' ' | b'\t' | b'\n' | 0x0c | b'\r');
    let named = |name: &str, at: usize| {
        let end = at + name.len();
        end <= text.len() && text[at..end].eq_ignore_ascii_case(name.as_bytes()) && text.get(end).is_none_or(|&b| space(b) || matches!(b, b'/' | b'>' | b'='))
    };
    let mut renames: std::collections::BTreeMap<usize, (usize, &str)> = Default::default();
    // Where a reading has been, by state: a second one arriving there goes on the same way, so it stops.
    let mut seen = vec![0u16; text.len()];
    for start in 0..text.len() {
        if text[start] != b'<' || !text.get(start + 1).is_some_and(u8::is_ascii_alphabetic) {
            continue;
        }
        let (mut at, mut state) = (start + 1, TagName);
        while at < text.len() && seen[at] & (1 << state as u16) == 0 {
            seen[at] |= 1 << state as u16;
            let byte = text[at];
            state = match (state, byte) {
                (DoubleQuoted, b'"') | (SingleQuoted, b'\'') => AfterQuoted,
                (DoubleQuoted | SingleQuoted, _) => state,
                (_, b'>') => break,
                (TagName | Unquoted, b) if space(b) => BeforeName,
                (Unquoted, _) => Unquoted,
                (TagName | BeforeName | AfterName | Name | AfterQuoted, b'/') => SelfClosing,
                (TagName, _) => TagName,
                (BeforeName | AfterName | BeforeValue, b) if space(b) => state,
                (AfterName | Name, b'=') => BeforeValue,
                (BeforeName | AfterName, _) => {
                    // A name starts here.
                    for (name, to) in TAKEN {
                        if named(name, at) {
                            renames.insert(at, (name.len(), to));
                        }
                    }
                    Name
                }
                (Name, b) if space(b) => AfterName,
                (Name, _) => Name,
                (BeforeValue, b'"') => DoubleQuoted,
                (BeforeValue, b'\'') => SingleQuoted,
                (BeforeValue, _) => Unquoted,
                (AfterQuoted | SelfClosing, _) => {
                    // Read again as the space before a name, or the start of one.
                    state = BeforeName;
                    continue;
                }
            };
            at += 1;
        }
    }
    let mut out = String::with_capacity(source.len());
    let mut kept = 0;
    for (at, (length, to)) in renames {
        out.push_str(&source[kept..at]);
        out.push_str(to);
        kept = at + length;
    }
    out.push_str(&source[kept..]);
    out
}

/// Where a view stands in the window's page, in its CSS pixels, and the part of it that can be seen (the message box and
/// the pinned prompt cover some of it).
#[derive(Debug, Clone, Copy, PartialEq, serde::Deserialize)]
pub struct Place {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    /// The first and last line of it that show, from its own top.
    pub from: f64,
    pub to: f64,
}

impl Place {
    /// As it can be used: finite, no bigger than a view may be, the part that shows within it. None for one that isn't there.
    pub fn sound(self) -> Option<Place> {
        let Place { x, y, width, height, from, to } = self;
        if ![x, y, width, height, from, to].iter().all(|n| n.is_finite()) || !(40.0..=4000.0).contains(&width) {
            return None;
        }
        let height = height.min(TALLEST);
        let (from, to) = (from.max(0.0), to.min(height));
        (to - from >= 1.0).then_some(Place { x, y, width, height, from, to })
    }
}

/// A view is asked for only as the parser lets one through, and an id is one of the window's own.
fn fits(id: &str, source: &str, style: &str, width: f64) -> bool {
    (1..=200).contains(&id.len()) && source.len() <= crate::widgets::SOURCE && style.len() <= 64 * 1024 && !style.contains('<') && (40.0..=4000.0).contains(&width)
}

/// Runs `work` on the main thread with the window's web view, where every web view lives.
#[cfg(target_os = "macos")]
fn on_main(window: &tauri::WebviewWindow, work: impl FnOnce(*mut std::ffi::c_void) + Send + 'static) -> Result<(), String> {
    window.with_webview(move |webview| work(webview.inner())).map_err(|e| e.to_string())
}

/// Draws a view, afresh when it was drawn before: pictures of it come through `on_event`.
#[tauri::command]
pub async fn live_view_draw(window: tauri::WebviewWindow, id: String, source: String, style: String, width: f64, on_event: tauri::ipc::Channel<LiveViewEvent>) -> Result<(), String> {
    if window.label() != "main" || !fits(&id, &source, &style, width) {
        return Err("That view can't be drawn.".into());
    }
    #[cfg(target_os = "macos")]
    return on_main(&window, move |main| mac::draw(main, id, source, style, width, std::rc::Rc::new(move |event| {
        let _ = on_event.send(event);
    })));
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (source, style, on_event);
        Err("Views aren't drawn here.".into())
    }
}

/// Puts a view's web view over its picture, to be used, or moves it with it. False when it has none any more: draw it again.
#[tauri::command]
pub async fn live_view_place(window: tauri::WebviewWindow, id: String, place: Place) -> Result<bool, String> {
    let Some(place) = place.sound() else { return Ok(false) };
    #[cfg(target_os = "macos")]
    {
        let (said, hears) = tokio::sync::oneshot::channel();
        on_main(&window, move |main| {
            let _ = said.send(mac::place(main, &id, place));
        })?;
        return Ok(hears.await.unwrap_or(false));
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (window, id, place);
        Ok(false)
    }
}

/// Takes a view's web view away from over its picture. It goes on where it was when it is put back.
#[tauri::command]
pub async fn live_view_away(window: tauri::WebviewWindow, id: String) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    return on_main(&window, move |_| mac::away(&id));
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (window, id);
        Ok(())
    }
}

/// Lets a view's web view go, or every one (`None`: the window's page has just loaded, and knows of none).
#[tauri::command]
pub async fn live_view_drop(window: tauri::WebviewWindow, id: Option<String>) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    return on_main(&window, move |_| mac::let_go(id.as_deref()));
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (window, id);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const PHONE: &str = include_str!("../../../apple/Lantern/Chat/WidgetBox.swift");

    /// A string of the phone's box, as Swift reads it: without the indent of the quotes that close it.
    fn phones(name: &str) -> String {
        let start = PHONE.find(&format!("private static let {name} = \"\"\"\n")).unwrap_or_else(|| panic!("{name} is gone from WidgetBox.swift"));
        let body = &PHONE[start..];
        let body = &body[body.find('\n').unwrap() + 1..];
        let body = &body[..body.find("\n    \"\"\"").unwrap()];
        body.lines().map(|l| l.strip_prefix("    ").unwrap_or(l)).collect::<Vec<_>>().join("\n") + "\n"
    }

    /// A way out closed on the phone is closed here in the same change, or this fails.
    #[test]
    fn the_seals_are_the_phones_own() {
        for (name, ours) in [("tellsLinks", TELLS_LINKS), ("hearsRoots", HEARS_ROOTS), ("takeAway", TAKE_AWAY), ("stayHere", STAY_HERE)] {
            assert_eq!(phones(name), ours, "{name}: copy it from WidgetBox.swift again");
        }
        assert!(!take_away().contains(r"\(") && !stay_here().contains(r"\("));
        let policy = PHONE.split_once("static func policy(scripts: Bool) -> String {").unwrap().1.split_once("\n    }").unwrap().0;
        let policy: String = policy.replace("\\(scripts ? \"'unsafe-inline'\" : \"'none'\")", "'unsafe-inline'").split('"').skip(1).step_by(2).collect();
        assert_eq!(policy, POLICY);
        assert!(PHONE.contains(&format!("static let blockAll = #\"{BLOCK_ALL}\"#")));
    }

    #[test]
    fn a_view_sits_in_a_sandboxed_frame_and_cant_write_its_way_out_of_it() {
        let page = document("\"></iframe><script>top.x = 1</script>&quot;", "p{color:red}");
        assert_eq!(page.matches("<iframe").count(), 1);
        assert!(page.contains("<iframe sandbox=\"allow-scripts\" srcdoc=\""));
        // Its quotes and entities are the attribute's text, so the only closing tag there is Lantern's.
        let inside = page.split_once("srcdoc=\"").unwrap().1.split_once("\"></iframe>").unwrap().0;
        assert!(!inside.contains('"') && inside.contains("&quot;></iframe><script>top.x = 1</script>&amp;quot;"));
        // The policy is the first thing in both pages.
        assert!(page.starts_with("<!doctype html><html><head><meta http-equiv=\"Content-Security-Policy\""));
        assert!(inside.starts_with("<!doctype html><html><head><meta http-equiv=&quot;Content-Security-Policy&quot;"));
    }

    /// The phone's own cases (WidgetMarkupTests.swift), the ones that matter.
    #[test]
    fn what_takes_the_keyboard_or_hides_a_link_is_renamed_where_it_is_an_attribute() {
        for (from, to) in [
            ("<input autofocus>", "<input data-no-autofocus>"),
            ("<input AutoFocus=x>", "<input data-no-autofocus=x>"),
            ("<input/autofocus/>", "<input/data-no-autofocus/>"),
            ("<input value=\"a\"autofocus>", "<input value=\"a\"data-no-autofocus>"),
            ("<div><template shadowrootmode=closed><a href=x>é</a></template></div>", "<div><template data-no-shadow=closed><a href=x>é</a></template></div>"),
            ("<p title=\"<b autofocus>\">", "<p title=\"<b data-no-autofocus>\">"),
            ("<p>autofocus shadowrootmode</p>", "<p>autofocus shadowrootmode</p>"),
            ("<input data-autofocus autofocused>", "<input data-autofocus autofocused>"),
            ("<input x='>' autofocus", "<input x='>' data-no-autofocus"),
        ] {
            assert_eq!(tamed(from), to);
        }
    }

    #[test]
    fn a_long_run_of_tags_is_read_once() {
        let started = std::time::Instant::now();
        tamed(&"<a ".repeat(crate::widgets::SOURCE / 3));
        assert!(started.elapsed() < std::time::Duration::from_secs(1));
    }

    #[test]
    fn only_what_the_parser_lets_through_is_drawn() {
        assert!(fits("a", "<p>x</p>", "p{}", 600.0));
        assert!(!fits("a", &"x".repeat(crate::widgets::SOURCE + 1), "", 600.0));
        assert!(!fits("", "x", "", 600.0) && !fits("a", "x", "", f64::NAN) && !fits("a", "x", "", 1e9));
        assert!(!fits("a", "x", "</style><script>", 600.0), "the style is the window's and holds no markup");
    }

    #[test]
    fn a_place_is_kept_within_what_a_view_may_be() {
        let place = Place { x: 10.0, y: -200.0, width: 600.0, height: 9000.0, from: -5.0, to: 9000.0 };
        assert_eq!(place.sound(), Some(Place { height: TALLEST, from: 0.0, to: TALLEST, ..place }));
        assert_eq!(Place { to: 0.0, ..place }.sound(), None);
        assert_eq!(Place { x: f64::INFINITY, ..place }.sound(), None);
    }
}
