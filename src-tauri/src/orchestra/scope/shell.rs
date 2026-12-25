//! The little of a shell's grammar a coordinator's allow goes by: commands of plain and quoted words, joined by `|`, `&&` and `;`,
//! with `2>&1` and output thrown away to `/dev/null`. Everything else (substitution, variables, other redirections, `&`, `||`,
//! globs, braces, heredocs, comments, escapes outside double quotes, a line break outside quotes) is refused, not interpreted:
//! what can't be read with certainty isn't allowed. The thread's shell may be bash or zsh, with the user's own options, so
//! whatever only one of them reads specially is refused too.

/// A word as the program gets it.
#[derive(Debug, PartialEq)]
pub(super) struct Word {
    pub text: String,
    /// Written with no quoting at all.
    pub bare: bool,
    /// Has a `~` outside quotes, which some shells read as more than a character (only git's revisions may have one).
    pub tilde: bool,
}

/// What comes before a command.
#[derive(Debug, PartialEq, Clone, Copy)]
pub(super) enum Join {
    /// Nothing: it is the first.
    Start,
    /// `&&`
    And,
    /// `;`
    Then,
    /// `|`
    Pipe,
}

#[derive(Debug, PartialEq)]
pub(super) struct Command {
    pub join: Join,
    /// Never empty.
    pub words: Vec<Word>,
}

const REDIRECTS: [&str; 7] = ["2>&1", "2>/dev/null", "2> /dev/null", ">/dev/null", "> /dev/null", "1>/dev/null", "1> /dev/null"];

/// The redirection that starts `rest` and ends a word there, if one does.
fn redirect(rest: &[char]) -> Option<usize> {
    REDIRECTS.iter().find_map(|r| {
        let n = r.len();
        let here = rest.len() >= n && r.chars().zip(rest).all(|(a, &b)| a == b);
        (here && rest.get(n).is_none_or(|c| matches!(c, ' ' | '\t' | ';' | '|' | '&'))).then_some(n)
    })
}

/// The characters a word may have outside quotes: none that a shell expands, splits on or reads as anything but itself.
fn plain(c: char) -> bool {
    c.is_ascii_alphanumeric() || "_./:@%+,-=~".contains(c)
}

/// Printable, or a tab or line break: what may stand between quotes.
fn quotable(c: char) -> bool {
    !c.is_control() || matches!(c, '\n' | '\t')
}

pub(super) fn parse(line: &str) -> Result<Vec<Command>, &'static str> {
    let chars: Vec<char> = line.chars().collect();
    let mut commands: Vec<Command> = Vec::new();
    let (mut words, mut word, mut join, mut i) = (Vec::new(), None::<Word>, Join::Start, 0);
    fn started(word: &mut Option<Word>) -> &mut Word {
        word.get_or_insert_with(|| Word { text: String::new(), bare: true, tilde: false })
    }
    while i < chars.len() {
        let c = chars[i];
        if word.is_none() && !words.is_empty() {
            if let Some(n) = redirect(&chars[i..]) {
                i += n;
                continue;
            }
        }
        match c {
            ' ' | '\t' => words.extend(word.take()),
            '&' | '|' | ';' => {
                words.extend(word.take());
                let next = chars.get(i + 1).copied();
                let joined = match (c, next) {
                    ('&', Some('&')) => {
                        i += 1;
                        Join::And
                    }
                    ('&', _) => return Err("`&` (running in the background) isn't allowed"),
                    ('|', Some('|' | '&')) => return Err("`||` and `|&` aren't allowed: join commands with `&&`, `;` or `|`"),
                    ('|', _) => Join::Pipe,
                    (_, Some(';')) => return Err("`;;` isn't allowed"),
                    _ => Join::Then,
                };
                if words.is_empty() {
                    return Err("there is no command before a `|`, `&&` or `;`");
                }
                commands.push(Command { join, words: std::mem::take(&mut words) });
                join = joined;
            }
            '\'' => {
                let w = started(&mut word);
                w.bare = false;
                i += 1;
                loop {
                    match chars.get(i) {
                        None => return Err("a quote isn't closed"),
                        Some('\'') => break,
                        Some(&c) if quotable(c) => w.text.push(c),
                        Some(_) => return Err("there is a control character between quotes"),
                    }
                    i += 1;
                }
                // Two quotes together are one quote in zsh with RC_QUOTES set, and nothing without it.
                if chars.get(i + 1) == Some(&'\'') {
                    return Err("two single quotes together aren't allowed: some shells read them as one quote");
                }
            }
            '"' => {
                let w = started(&mut word);
                w.bare = false;
                i += 1;
                loop {
                    match chars.get(i) {
                        None => return Err("a quote isn't closed"),
                        Some('"') => break,
                        Some('$' | '`') => return Err("`$` and backticks run or expand inside double quotes: use single quotes"),
                        Some('\\') => match chars.get(i + 1) {
                            Some(&e @ ('$' | '`' | '"' | '\\')) => {
                                w.text.push(e);
                                i += 1;
                            }
                            Some('\n') | None => return Err("a `\\` at the end of a line isn't allowed"),
                            Some(_) => w.text.push('\\'),
                        },
                        Some(&c) if quotable(c) => w.text.push(c),
                        Some(_) => return Err("there is a control character between quotes"),
                    }
                    i += 1;
                }
            }
            '\n' => return Err("a line break outside quotes isn't allowed: put the commands on one line, joined by `&&` or `;`"),
            '$' | '`' => return Err("`$` and backticks (substitution and variables) aren't allowed: write the value itself, or put it in single quotes"),
            '>' | '<' => return Err("redirecting to or from a file isn't allowed: only `2>&1`, `2>/dev/null` and `>/dev/null`"),
            '*' | '?' | '[' | ']' | '{' | '}' => return Err("an unquoted glob or brace isn't allowed: quote a pattern the program reads itself (`rg -g '*.rs'`, `find -name '*.rs'`), or name the files"),
            '(' | ')' => return Err("unquoted brackets (a subshell or a glob qualifier) aren't allowed"),
            '\\' => return Err("a `\\` outside quotes isn't allowed: quote the word"),
            '#' | '!' | '^' => return Err("an unquoted `#`, `!` or `^` isn't allowed: quote the word"),
            c if plain(c) => {
                let w = started(&mut word);
                if w.text.is_empty() && w.bare && matches!(c, '~' | '=') {
                    return Err("a word can't start with `~` or `=`: write the whole path");
                }
                if c == '~' && w.text.ends_with(['=', ':']) {
                    return Err("`~` after `=` or `:` may be read as a home folder: write the whole path");
                }
                w.tilde |= c == '~';
                w.text.push(c);
            }
            _ => return Err("an unquoted character that isn't plain ASCII isn't allowed: quote the word"),
        }
        i += 1;
    }
    words.extend(word.take());
    if !words.is_empty() {
        commands.push(Command { join, words });
    } else if join != Join::Then {
        return Err("the command line is empty or ends in the middle");
    }
    Ok(commands)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn words(line: &str) -> Vec<(Join, Vec<String>)> {
        parse(line).unwrap().into_iter().map(|c| (c.join, c.words.into_iter().map(|w| w.text).collect())).collect()
    }

    fn list(join: Join, words: &[&str]) -> (Join, Vec<String>) {
        (join, words.iter().map(|w| w.to_string()).collect())
    }

    #[test]
    fn words_are_what_a_shell_would_hand_the_program() {
        assert_eq!(words("  grep  -n\t'a b'  x "), vec![list(Join::Start, &["grep", "-n", "a b", "x"])]);
        assert_eq!(words("echo 'a'\"b\"c '' \"\""), vec![list(Join::Start, &["echo", "abc", "", ""])]);
        assert_eq!(words(r#"echo "a\|b \" \\ \$x \`y""#), vec![list(Join::Start, &["echo", r#"a\|b " \ $x `y"#])]);
        assert_eq!(words("echo 'two\nlines; $(x) > y'"), vec![list(Join::Start, &["echo", "two\nlines; $(x) > y"])]);
        assert_eq!(words("a|b&&c;d;"), vec![list(Join::Start, &["a"]), list(Join::Pipe, &["b"]), list(Join::And, &["c"]), list(Join::Then, &["d"])]);
        assert_eq!(words("a 2>&1 | b >/dev/null && c 2> /dev/null;d 1>/dev/null"), vec![list(Join::Start, &["a"]), list(Join::Pipe, &["b"]), list(Join::And, &["c"]), list(Join::Then, &["d"])]);
        // A number against a redirection is part of it only when it stands alone.
        assert_eq!(words("echo 2 >/dev/null"), vec![list(Join::Start, &["echo", "2"])]);
        assert_eq!(words("echo 2>/dev/null"), vec![list(Join::Start, &["echo"])]);
        assert!(parse("echo '2'>/dev/null").is_err());
    }

    #[test]
    fn what_it_cannot_read_with_certainty_is_refused() {
        for line in ["", "   ", ";", "|", "a |", "a &&", "a & b", "a || b", "a |& b", "a ;; b", "a\nb", "a $x", "a \"$x\"", "a `x`", "a \"`x`\"", "a > f", "a < f", "a >> f", "a 2>f", "a >/dev/null/x", "a2>&1", ">/dev/null a", "a *", "a ?", "a [x]", "a {b,c}", "(a)", "a \\x", "a #b", "a !b", "a ^b", "~/x", "=ls", "a x=~", "a 'b", "a \"b", "a 'b''c'", "a \"b\\\nc\"", "a \u{e9}", "a 'b\u{1b}'", "a b\u{a0}c"] {
            assert!(parse(line).is_err(), "{line:?}: {:?}", parse(line));
        }
    }

    #[test]
    fn a_word_remembers_whether_it_was_quoted_and_has_a_tilde() {
        let w = &parse("git HEAD~1 'x~y' l\"s\"").unwrap()[0].words;
        assert_eq!(w.iter().map(|w| (w.bare, w.tilde)).collect::<Vec<_>>(), vec![(true, false), (true, true), (false, false), (false, false)]);
    }
}
