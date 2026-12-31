//! What an artifact calls itself: a page's `<title>` or first heading, a note's first `#` heading, a diagram's `title:`.
//! For the window's gallery, where a wall of file names all look alike. Only the start of each file is read (see `HEAD`), so a
//! folder of big pages costs no more than one of small ones.

use crate::artifacts::{Artifact, Kind};
use regex::Regex;
use std::io::Read;
use std::path::Path;
use std::sync::OnceLock;

/// How much of a file is looked at: a title comes before a page's styles and pictures.
const HEAD: u64 = 32 * 1024;
/// The most of a title that is kept, in characters.
const LONGEST: usize = 120;
/// What tools and templates write where a title should be: worse than the file's name.
const EMPTY_WORDS: [&str; 6] = ["document", "untitled", "title", "artifact", "index", "page"];

/// `items` with each one's title, for those whose file has one. It reads files: call it off the main thread.
pub fn titled(mut items: Vec<Artifact>) -> Vec<Artifact> {
    for item in &mut items {
        item.title = head_of(Path::new(&item.path)).and_then(|head| title_in(item.kind, &head));
    }
    items
}

fn head_of(path: &Path) -> Option<String> {
    let mut bytes = Vec::new();
    std::fs::File::open(path).ok()?.take(HEAD).read_to_end(&mut bytes).ok()?;
    // The end may fall inside a character: that one is lost, which no title notices.
    Some(String::from_utf8_lossy(&bytes).into_owned())
}

fn title_in(kind: Kind, head: &str) -> Option<String> {
    static TITLE: OnceLock<Regex> = OnceLock::new();
    static H1: OnceLock<Regex> = OnceLock::new();
    static TAG: OnceLock<Regex> = OnceLock::new();
    match kind {
        Kind::Html | Kind::Svg => {
            let title = TITLE.get_or_init(|| Regex::new(r"(?is)<title\b[^>]*>(.*?)</title\s*>").unwrap());
            let h1 = H1.get_or_init(|| Regex::new(r"(?is)<h1\b[^>]*>(.*?)</h1\s*>").unwrap());
            let tag = TAG.get_or_init(|| Regex::new(r"(?s)<[^>]*>").unwrap());
            [title, h1].into_iter().find_map(|found| clean(&unescape(&tag.replace_all(&found.captures(head)?[1], " "))))
        }
        Kind::Markdown => in_front_matter(head).or_else(|| {
            let mut fenced = false;
            head.lines().find_map(|line| {
                let line = line.trim_start();
                if line.starts_with("```") || line.starts_with("~~~") {
                    fenced = !fenced;
                }
                // A heading as it reads: without the marks that make a word bold or code.
                (!fenced).then(|| line.strip_prefix("# ")).flatten().and_then(|h| clean(&h.trim_end_matches([' ', '#']).replace(['*', '`'], "")))
            })
        }),
        Kind::Mermaid => in_front_matter(head),
    }
}

/// The `title:` between a file's opening `---` lines.
fn in_front_matter(head: &str) -> Option<String> {
    let mut lines = head.trim_start_matches('\u{feff}').lines();
    if lines.next()?.trim_end() != "---" {
        return None;
    }
    lines.take_while(|l| l.trim_end() != "---").find_map(|l| clean(l.strip_prefix("title:")?.trim().trim_matches(['"', '\''])))
}

/// The characters a page writes by name or number, read back once: `&amp;lt;` stays `&lt;`.
fn unescape(text: &str) -> String {
    static ENTITY: OnceLock<Regex> = OnceLock::new();
    let entity = ENTITY.get_or_init(|| Regex::new(r"&(#[0-9]{1,7}|#[xX][0-9a-fA-F]{1,6}|[a-zA-Z]{2,8});").unwrap());
    entity
        .replace_all(text, |c: &regex::Captures| {
            let named = &c[1];
            let number = named.strip_prefix('#').and_then(|n| match n.strip_prefix(['x', 'X']) {
                Some(hex) => u32::from_str_radix(hex, 16).ok(),
                None => n.parse().ok(),
            });
            let read = number.and_then(char::from_u32).or(match named {
                "amp" => Some('&'),
                "lt" => Some('<'),
                "gt" => Some('>'),
                "quot" => Some('"'),
                "apos" => Some('\''),
                "nbsp" => Some(' '),
                "middot" => Some('·'),
                "ndash" => Some('–'),
                "mdash" => Some('—'),
                "rarr" => Some('→'),
                "hellip" => Some('…'),
                "rsquo" => Some('’'),
                _ => None,
            });
            read.map_or_else(|| c[0].to_string(), String::from)
        })
        .into_owned()
}

/// One line of plain words, or None when there are none. Characters that aren't seen, or that turn the words after them
/// around, are dropped: the file may come from anyone.
fn clean(text: &str) -> Option<String> {
    static UNSEEN: OnceLock<Regex> = OnceLock::new();
    let unseen = UNSEEN.get_or_init(|| Regex::new(r"[\p{Cf}\p{Co}]").unwrap());
    let spaced: String = text.chars().map(|c| if c.is_control() { ' ' } else { c }).collect();
    let words = unseen.replace_all(&spaced, "").split_whitespace().collect::<Vec<_>>().join(" ");
    if words.is_empty() || EMPTY_WORDS.contains(&words.to_lowercase().as_str()) {
        return None;
    }
    if words.chars().count() <= LONGEST {
        return Some(words);
    }
    Some(words.chars().take(LONGEST - 1).collect::<String>().trim_end().to_string() + "…")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::artifacts::{list, DIR};

    #[test]
    fn a_page_is_called_by_its_title_or_else_its_first_heading() {
        let html = |s: &str| title_in(Kind::Html, s);
        assert_eq!(html("<!doctype html><TITLE lang=en>\n  Sync &amp; drafts &#183; round&nbsp;2\n</TITLE><h1>Other</h1>").as_deref(), Some("Sync & drafts · round 2"));
        assert_eq!(html("<title>Document</title><h1 class=x>Home, <em>round 3</em></h1>").as_deref(), Some("Home, round 3"));
        assert_eq!(html("<title></title><p>words</p>"), None);
        assert_eq!(html("<title>never closed"), None);
        // Read back once only, and nothing that hides or turns words is kept.
        assert_eq!(html("<title>&amp;lt;b&gt; \u{202e}abc\u{200b}&#x202e;</title>").as_deref(), Some("&lt;b> abc"));
        assert_eq!(title_in(Kind::Svg, "<svg><title>Services</title></svg>").as_deref(), Some("Services"));
    }

    #[test]
    fn a_note_is_called_by_its_first_heading_and_a_diagram_by_its_title() {
        assert_eq!(title_in(Kind::Markdown, "```sh\n# a comment\n```\n\n# The **plan** for `sync` #\n").as_deref(), Some("The plan for sync"));
        assert_eq!(title_in(Kind::Markdown, "---\ntitle: \"Release 1.48\"\n---\n# Other").as_deref(), Some("Release 1.48"));
        assert_eq!(title_in(Kind::Markdown, "## Only a second-level one"), None);
        assert_eq!(title_in(Kind::Mermaid, "---\ntitle: Sign-in\n---\nflowchart LR").as_deref(), Some("Sign-in"));
        assert_eq!(title_in(Kind::Mermaid, "flowchart LR\n A-->B"), None);
    }

    #[test]
    fn a_long_title_is_cut_between_characters() {
        let long = title_in(Kind::Markdown, &format!("# {}", "é".repeat(500))).unwrap();
        assert_eq!(long.chars().count(), LONGEST);
        assert!(long.ends_with('…'));
    }

    #[test]
    fn a_listing_gets_its_titles_from_the_start_of_each_file() {
        let dir = tempfile::tempdir().unwrap();
        let at = dir.path().join(DIR);
        std::fs::create_dir_all(&at).unwrap();
        std::fs::write(at.join("big.html"), format!("<title>Big</title>{}", "x".repeat(HEAD as usize * 4))).unwrap();
        std::fs::write(at.join("late.html"), format!("{}<title>Late</title>", " ".repeat(HEAD as usize))).unwrap();
        std::fs::write(at.join("bytes.md"), [0xff, 0xfe, 0x00]).unwrap();
        let mut got: Vec<_> = titled(list(dir.path())).into_iter().map(|a| (a.name, a.title)).collect();
        got.sort();
        assert_eq!(got, [("big.html".into(), Some("Big".to_string())), ("bytes.md".into(), None), ("late.html".into(), None)]);
    }
}
