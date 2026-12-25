//! The programs that read and search, each with the only options it may have: an option that isn't listed here is refused,
//! whatever it does, so one that writes a file, runs a program or follows a link never gets through by being unknown. In a
//! thread's shell `grep`, `find` and `rg` may be Claude Code's own wrappers (ugrep, bfs, rg), which have more such options than
//! the system's.

use super::commands::{At, NEEDS_FILE};

/// The options a program may have. Short ones may be bundled (`-rn`); a short one with a value takes the rest of its bundle or
/// the next word; a long one takes `=value`, written so.
#[derive(Default)]
struct Spec {
    short: &'static str,
    short_text: &'static str,
    short_number: &'static str,
    long: &'static [&'static str],
    long_text: &'static [&'static str],
    long_number: &'static [&'static str],
    /// `-5` for five lines.
    count: bool,
    /// Options may come after the files (the GNU way); for the system's own tools they come first, or they are file names.
    anywhere: bool,
}

struct Args<'a> {
    /// The options given, without their dashes.
    options: Vec<&'a str>,
    operands: Vec<&'a str>,
}

impl Args<'_> {
    fn has(&self, names: &[&str]) -> bool {
        self.options.iter().any(|o| names.contains(o))
    }
}

const OPTION: &str = "an option it may not have here";
const ORDER: &str = "options go before the file names";

fn number(text: &str) -> bool {
    let digits = text.strip_prefix('+').unwrap_or(text);
    !digits.is_empty() && digits.chars().all(|c| c.is_ascii_digit())
}

fn options<'a>(spec: &Spec, args: &[&'a str]) -> Result<Args<'a>, &'static str> {
    let mut found = Args { options: Vec::new(), operands: Vec::new() };
    let mut i = 0;
    while i < args.len() {
        let arg = args[i];
        i += 1;
        if arg == "--" {
            found.operands.extend_from_slice(&args[i..]);
            break;
        }
        if arg == "-" || !arg.starts_with('-') {
            found.operands.push(arg);
            continue;
        }
        if !spec.anywhere && !found.operands.is_empty() {
            return Err(ORDER);
        }
        if let Some(long) = arg.strip_prefix("--") {
            let (name, value) = long.split_once('=').map_or((long, None), |(n, v)| (n, Some(v)));
            if value.is_none() && spec.long.contains(&name) {
                found.options.push(name);
                continue;
            }
            let numeric = spec.long_number.contains(&name);
            if !numeric && !spec.long_text.contains(&name) {
                return Err(OPTION);
            }
            // Only as `--name=value`: a program that didn't take the next word as the value would read it as a file.
            let Some(value) = value else { return Err(OPTION) };
            if numeric && !number(value) {
                return Err(OPTION);
            }
            found.options.push(name);
            continue;
        }
        let bundle = &arg[1..];
        if spec.count && number(bundle) {
            continue;
        }
        for (at, c) in bundle.char_indices() {
            let name = &bundle[at..at + c.len_utf8()];
            if spec.short.contains(c) {
                found.options.push(name);
                continue;
            }
            let numeric = spec.short_number.contains(c);
            if !numeric && !spec.short_text.contains(c) {
                return Err(OPTION);
            }
            let rest = &bundle[at + c.len_utf8()..];
            let value = if rest.is_empty() {
                i += 1;
                args.get(i - 1).ok_or(OPTION)?
            } else {
                rest
            };
            if numeric && !number(value) {
                return Err(OPTION);
            }
            found.options.push(name);
            break;
        }
    }
    Ok(found)
}

/// The files a program reads and prints: at least one, unless it reads what the command before it prints.
fn files(at: &At, names: &[&str]) -> Result<(), &'static str> {
    if names.is_empty() {
        return if at.piped { Ok(()) } else { Err(NEEDS_FILE) };
    }
    names.iter().try_for_each(|n| at.path(n).map(drop))
}

/// Names a program lists without opening them (and without following a link among them): the directory the line went to when
/// none are given.
fn listed(at: &At, names: &[&str]) -> Result<(), &'static str> {
    if names.is_empty() {
        return at.dir().map(drop);
    }
    names.iter().try_for_each(|n| at.path(n).map(drop))
}

pub(super) fn ok(program: &str, args: &[&str], at: &At) -> Result<(), &'static str> {
    match program {
        "ls" => listed(at, &options(&Spec { short: "alhdtSrA1", ..Spec::default() }, args)?.operands),
        "cat" => files(at, &options(&Spec { short: "nbs", ..Spec::default() }, args)?.operands),
        "head" | "tail" => files(at, &options(&Spec { short: "q", short_number: "nc", count: true, ..Spec::default() }, args)?.operands),
        "wc" => files(at, &options(&Spec { short: "lwcm", ..Spec::default() }, args)?.operands),
        // Never `-o` (writes), `-T` or `--compress-program` (runs one).
        "sort" => files(at, &options(&Spec { short: "nrufhVbdisc", short_text: "kt", ..Spec::default() }, args)?.operands),
        "uniq" => {
            let found = options(&Spec { short: "cdui", short_number: "fs", ..Spec::default() }, args)?;
            if found.operands.len() > 1 {
                return Err("its second file is one it writes");
            }
            files(at, &found.operands)
        }
        "cut" => files(at, &options(&Spec { short: "s", short_text: "dfcb", ..Spec::default() }, args)?.operands),
        // It takes no file: its words are sets of characters.
        "tr" => {
            let sets = options(&Spec { short: "dsc", ..Spec::default() }, args)?.operands.len();
            if (1..=2).contains(&sets) { Ok(()) } else { Err("it takes one or two sets of characters") }
        }
        "grep" => grep(args, at),
        "rg" => rg(args, at),
        "find" => find(args, at),
        "sed" => sed(args, at),
        "diff" => {
            let found = options(&Spec { short: "urqNwbiBa", short_number: "U", long: &["brief", "unified", "recursive", "new-file"], ..Spec::default() }, args)?;
            if found.operands.len() != 2 {
                return Err("name the two files or folders to compare");
            }
            // It follows the links it meets inside a folder, so a folder it compares holds none.
            found.operands.iter().try_for_each(|n| at.unlinked(n))
        }
        "stat" => {
            let found = options(&Spec { short: "xlnqrs", short_text: "ft", ..Spec::default() }, args)?;
            if found.operands.is_empty() { Err(NEEDS_FILE) } else { listed(at, &found.operands) }
        }
        "du" => listed(at, &options(&Spec { short: "shkmcax", short_number: "d", ..Spec::default() }, args)?.operands),
        "file" => {
            let found = options(&Spec { short: "biI", ..Spec::default() }, args)?;
            if found.operands.is_empty() { Err(NEEDS_FILE) } else { listed(at, &found.operands) }
        }
        "pwd" => if args.iter().all(|a| matches!(*a, "-L" | "-P")) { Ok(()) } else { Err(OPTION) },
        "echo" => Ok(()),
        "which" => {
            let name = |a: &&str| *a == "-a" || *a == "-s" || (!a.starts_with('-') && a.chars().all(|c| c.is_ascii_alphanumeric() || "_.+-".contains(c)));
            if args.iter().all(name) { Ok(()) } else { Err("name the programs, without paths") }
        }
        _ => Err(super::commands::NOT_LISTED),
    }
}

/// Never `-R` (follows links), `-f` and `--exclude-from` (read a file of patterns), `-Z`/`-z`, `--filter`, `--pager`, `--view`,
/// `--config` or `--save-config` (ugrep's, which run programs and write).
fn grep(args: &[&str], at: &At) -> Result<(), &'static str> {
    let found = options(
        &Spec {
            short: "rnilLcwxvEFHhosqIa",
            short_text: "e",
            short_number: "ABCm",
            long: &["line-number", "ignore-case", "recursive", "files-with-matches", "files-without-match", "count", "word-regexp", "line-regexp", "invert-match", "extended-regexp", "fixed-strings", "no-filename", "with-filename", "only-matching", "quiet", "no-messages", "color"],
            long_text: &["include", "exclude", "exclude-dir", "color", "regexp"],
            long_number: &["after-context", "before-context", "context", "max-count"],
            anywhere: true,
            ..Spec::default()
        },
        args,
    )?;
    let names = match found.has(&["e", "regexp"]) {
        true => &found.operands[..],
        false => found.operands.get(1..).ok_or("there is no pattern")?,
    };
    search(at, names, found.has(&["r", "recursive"]))
}

/// Never `-L`/`--follow`, `--pre`, `--hostname-bin`, `-z`/`--search-zip` or `-f`.
fn rg(args: &[&str], at: &At) -> Result<(), &'static str> {
    let found = options(
        &Spec {
            short: "nNilcwxvFoHIsSuUPa.",
            short_text: "egtT",
            short_number: "ABCmMd",
            long: &["line-number", "no-line-number", "ignore-case", "smart-case", "case-sensitive", "files", "files-with-matches", "files-without-match", "count", "count-matches", "hidden", "no-ignore", "no-heading", "heading", "no-messages", "column", "trim", "word-regexp", "line-regexp", "fixed-strings", "invert-match", "only-matching", "multiline", "multiline-dotall", "json", "stats", "vimgrep", "no-filename", "with-filename", "pcre2"],
            long_text: &["glob", "iglob", "type", "type-not", "regexp", "color", "sort", "sortr"],
            long_number: &["context", "after-context", "before-context", "max-count", "max-depth", "max-columns"],
            anywhere: true,
            ..Spec::default()
        },
        args,
    )?;
    let listing = found.has(&["files"]);
    let names = match listing || found.has(&["e", "regexp"]) {
        true => &found.operands[..],
        false => found.operands.get(1..).ok_or("there is no pattern")?,
    };
    // With no file it searches the directory it is in, unless something is piped to it.
    search(at, names, listing || !at.piped)
}

/// What a content search reads: the files and folders named, else the directory it is in (`here`), else its input.
fn search(at: &At, names: &[&str], here: bool) -> Result<(), &'static str> {
    if !names.is_empty() {
        names.iter().try_for_each(|n| at.contents(n))
    } else if here {
        at.contents_here()
    } else {
        files(at, names)
    }
}

/// `find <folders> <tests>`: it lists names and follows no link, so only the folders it starts in matter; of its tests, those
/// that only choose and print. Never `-exec`, `-ok`, `-delete`, `-rm`, `-fprint*`, `-fls`, `-L` or `-follow`.
fn find(args: &[&str], at: &At) -> Result<(), &'static str> {
    const ALONE: [&str; 14] = ["-not", "!", "-a", "-o", "-and", "-or", "(", ")", "-print", "-print0", "-prune", "-empty", "-ls", "-quit"];
    const WITH: [&str; 12] = ["-name", "-iname", "-path", "-ipath", "-regex", "-iregex", "-type", "-size", "-mtime", "-mmin", "-maxdepth", "-mindepth"];
    let first = args.iter().position(|a| a.starts_with('-') || matches!(*a, "(" | "!")).unwrap_or(args.len());
    listed(at, &args[..first])?;
    let mut i = first;
    while i < args.len() {
        let arg = args[i];
        i += 1;
        if ALONE.contains(&arg) {
            continue;
        }
        if !WITH.contains(&arg) && arg != "-newer" {
            return Err("only tests that choose and print: -name, -iname, -path, -type, -size, -mtime, -newer, -maxdepth, -prune, -not, -o, -print (never -exec, -delete or -L), with the folders before them");
        }
        let value = args.get(i).ok_or("a test is missing its value")?;
        if arg == "-newer" {
            at.path(value)?;
        }
        i += 1;
    }
    Ok(())
}

/// `sed -n` with a script that only prints: line numbers, `$` or `/pattern/`, one or two of them, then `p`, several joined by
/// `;`. A pattern has no `[`, `\` or `/` in it, so sed can't read its end anywhere else.
fn sed(args: &[&str], at: &At) -> Result<(), &'static str> {
    static SCRIPT: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let script = SCRIPT.get_or_init(|| {
        let address = r"(?:[0-9]+|\$|/[^/\\\[\]\n]*/)";
        let print = format!("(?:{address}(?:,{address})?)?p");
        regex::Regex::new(&format!("^{print}(?:;{print})*;?$")).expect("a valid pattern")
    });
    const ONLY: &str = "only `sed -n` with a script that prints, such as '1,20p' or '/fn main/,$p', then the files";
    let [flag, text, names @ ..] = args else { return Err(ONLY) };
    if !matches!(*flag, "-n" | "-En" | "-nE") || !script.is_match(text) || names.iter().any(|n| n.starts_with('-')) {
        return Err(ONLY);
    }
    files(at, names)
}
