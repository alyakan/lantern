//! Which commands are heavy: by a tool's own arguments (what the stand-in gets), and by a shell command's text (what the
//! hook gets, before the command runs).

use std::ffi::OsString;

/// The kinds of job that take turns.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Xcode,
    Gradle,
    Cargo,
    Simulator,
}

impl Kind {
    /// The job in words, for the agent.
    pub fn words(self) -> &'static str {
        match self {
            Kind::Xcode => "Xcode build",
            Kind::Gradle => "Gradle build",
            Kind::Cargo => "Cargo build",
            Kind::Simulator => "simulator boot",
        }
    }
}

/// Whether running `tool` (its name, or a path ending in it) with `args` is a heavy job.
pub fn classify(tool: &str, args: &[OsString]) -> Option<Kind> {
    let args: Vec<String> = args.iter().map(|a| a.to_string_lossy().into_owned()).collect();
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    of(tool.rsplit('/').next().unwrap_or(tool), &args)
}

fn of(name: &str, args: &[&str]) -> Option<Kind> {
    match name {
        "cargo" => cargo(args),
        "xcodebuild" => xcodebuild(args),
        "gradle" | "gradlew" => {
            let asks = ["--version", "-v", "--help", "-h", "-?", "--stop", "--status"];
            (!args.iter().any(|a| asks.contains(a)) && !never_ends(args)).then_some(Kind::Gradle)
        }
        "xcrun" => xcrun(args),
        _ => None,
    }
}

/// A Gradle call that goes on until it is stopped, a server or one that watches for changes: not a job to hold a turn for.
/// A task that only sounds like one is let through too.
fn never_ends(args: &[&str]) -> bool {
    args.iter().any(|a| {
        if a.starts_with('-') {
            return ["-t", "--continuous", "--foreground"].contains(a);
        }
        let task = a.rsplit(':').next().unwrap_or(a);
        task == "run" || task == "quarkusDev" || task.ends_with("Run") || task.strip_prefix("run").is_some_and(|rest| rest.starts_with(|c: char| c.is_ascii_uppercase()))
    })
}

fn cargo(args: &[&str]) -> Option<Kind> {
    // Asked about itself rather than to work; what follows `--` is the tests', not cargo's.
    if args.iter().take_while(|a| **a != "--").any(|a| ["--help", "-h", "--version", "-V"].contains(a)) {
        return None;
    }
    let mut args = args.iter();
    while let Some(a) = args.next() {
        if ["-C", "-Z", "--config", "--color", "--manifest-path", "--lockfile-path"].contains(a) {
            args.next();
        } else if !a.starts_with(['-', '+']) {
            return ["build", "b", "test", "t", "clippy"].contains(a).then_some(Kind::Cargo);
        }
    }
    None
}

fn xcodebuild(args: &[&str]) -> Option<Kind> {
    // Each of these asks or moves something, and builds nothing.
    const NOT_A_BUILD: [&str; 22] = [
        "-version", "-help", "-h", "-usage", "-list", "-showsdks", "-showBuildSettings", "-showdestinations", "-showTestPlans", "-checkFirstLaunchStatus", "-runFirstLaunch", "-license", "-find", "-find-executable", "-find-library", "-downloadPlatform", "-downloadAllPlatforms", "-resolvePackageDependencies", "-exportArchive", "-exportNotarizedApp", "-create-xcframework", "-importLocalizations",
    ];
    if args.iter().any(|a| NOT_A_BUILD.contains(a)) {
        return None;
    }
    // With no action it builds; `clean` alone only deletes.
    let actions = ["build", "build-for-testing", "test", "test-without-building", "archive", "analyze", "install", "docbuild"];
    (!args.contains(&"clean") || args.iter().any(|a| actions.contains(a))).then_some(Kind::Xcode)
}

fn xcrun(args: &[&str]) -> Option<Kind> {
    let mut at = 0;
    while let Some(a) = args.get(at).filter(|a| a.starts_with('-')) {
        if ["--find", "-f", "--help", "-h", "--version"].contains(a) || a.starts_with("--show-") {
            return None;
        }
        at += if ["--sdk", "-sdk", "--toolchain", "-toolchain"].contains(a) { 2 } else { 1 };
    }
    let rest = args.get(at + 1..).unwrap_or_default();
    match *args.get(at)? {
        "xcodebuild" => xcodebuild(rest),
        "simctl" => {
            let mut at = 0;
            while let Some(a) = rest.get(at).filter(|a| a.starts_with('-')) {
                at += if ["--set", "--profiles"].contains(a) { 2 } else { 1 };
            }
            match *rest.get(at)? {
                "boot" => Some(Kind::Simulator),
                // `-b` boots the device when it isn't booted.
                "bootstatus" if rest[at..].contains(&"-b") => Some(Kind::Simulator),
                _ => None,
            }
        }
        _ => None,
    }
}

/// The command words a stand-in is reached by: a name on PATH, or a spelling of `./gradlew` the shell has a function for.
/// Any other path to a tool is never held, so a command using one is not worth making wait.
const CAUGHT: [&str; 8] = ["cargo", "xcodebuild", "gradle", "xcrun", "./gradlew", "../gradlew", "android/gradlew", "./android/gradlew"];

/// The first heavy job a stand-in will catch in the shell command `text`, if any; `has` says which of them the chat has. It reads the command as a shell would
/// only as far as it must to tell a command from the words in one: quotes, comments and here-documents are not commands.
pub fn heavy_in_command(text: &str, has: impl Fn(&str) -> bool) -> Option<Kind> {
    commands(text).iter().find_map(|words| {
        let mut words: &[String] = words;
        loop {
            let word = words.first()?.as_str();
            let skip = match word {
                "do" | "then" | "else" | "elif" | "if" | "while" | "until" | "!" | "{" | "time" | "nohup" | "exec" | "command" | "nice" | "noglob" | "builtin" => 1,
                "timeout" | "gtimeout" => 2,
                "env" => {
                    let mut n = 1;
                    while let Some(w) = words.get(n).filter(|w| w.starts_with('-') || assigns(w)) {
                        n += if w == "-u" { 2 } else { 1 };
                    }
                    n
                }
                w if assigns(w) => 1,
                _ => break,
            };
            words = words.get(skip..)?;
        }
        let word = words[0].as_str();
        (CAUGHT.contains(&word) && has(word)).then(|| of(word.rsplit('/').next().unwrap_or(word), &words[1..].iter().map(String::as_str).collect::<Vec<_>>())).flatten()
    })
}

/// `word` sets a variable for the command after it.
fn assigns(word: &str) -> bool {
    word.split_once('=').is_some_and(|(name, _)| !name.is_empty() && !name.starts_with(|c: char| c.is_ascii_digit()) && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_'))
}

/// The words of each simple command in `text`.
fn commands(text: &str) -> Vec<Vec<String>> {
    let mut commands = vec![Vec::new()];
    let mut word: Option<String> = None;
    // The delimiters of here-documents whose bodies start at the next new line, and whether tabs before them don't count.
    let mut documents: Vec<(String, bool)> = Vec::new();
    let mut wants: Option<bool> = None;
    let mut chars = text.chars().peekable();
    macro_rules! end_word {
        () => {
            if let Some(w) = word.take() {
                match wants.take() {
                    Some(tabs) => documents.push((w, tabs)),
                    None => commands.last_mut().expect("never empty").push(w),
                }
            }
        };
    }
    while let Some(c) = chars.next() {
        match c {
            '\'' => {
                let w = word.get_or_insert_default();
                w.extend(chars.by_ref().take_while(|c| *c != '\''));
            }
            '"' => {
                let w = word.get_or_insert_default();
                while let Some(c) = chars.next() {
                    match c {
                        '"' => break,
                        '\\' => w.extend(chars.next()),
                        c => w.push(c),
                    }
                }
            }
            '\\' => match chars.next() {
                Some('\n') | None => {}
                Some(c) => word.get_or_insert_default().push(c),
            },
            '#' if word.is_none() => while chars.next_if(|c| *c != '\n').is_some() {},
            ' ' | '\t' => end_word!(),
            '<' if chars.peek() == Some(&'<') => {
                end_word!();
                chars.next();
                // `<<<` gives a word, not a document.
                if chars.next_if_eq(&'<').is_none() {
                    wants = Some(chars.next_if_eq(&'-').is_some());
                }
            }
            // `2>&1` and `&>log` are redirections, not the end of the command.
            '&' if word.as_deref().is_some_and(|w| w.ends_with(['>', '<'])) || chars.peek() == Some(&'>') => word.get_or_insert_default().push(c),
            '\n' | ';' | '&' | '|' | '(' | ')' | '`' => {
                end_word!();
                commands.push(Vec::new());
                if c == '\n' {
                    for (delimiter, tabs) in documents.drain(..) {
                        loop {
                            let mut line = String::new();
                            let mut ended = true;
                            for c in chars.by_ref() {
                                if c == '\n' {
                                    ended = false;
                                    break;
                                }
                                line.push(c);
                            }
                            let line = if tabs { line.trim_start_matches('\t') } else { &line };
                            if line == delimiter || ended {
                                break;
                            }
                        }
                    }
                }
            }
            c => word.get_or_insert_default().push(c),
        }
    }
    end_word!();
    commands
}

#[cfg(test)]
mod tests {
    use super::*;

    fn kind(line: &str) -> Option<Kind> {
        let mut words = line.split(' ').map(OsString::from);
        let tool = words.next().unwrap().into_string().unwrap();
        classify(&tool, &words.collect::<Vec<_>>())
    }

    #[test]
    fn builds_tests_and_boots_are_heavy() {
        for (line, want) in [
            ("cargo build", Kind::Cargo),
            ("cargo b --release", Kind::Cargo),
            ("cargo test --offline", Kind::Cargo),
            ("cargo t", Kind::Cargo),
            ("cargo +nightly clippy --all-targets -- -D warnings", Kind::Cargo),
            ("cargo --color never --manifest-path x/Cargo.toml test", Kind::Cargo),
            ("cargo -C sub build", Kind::Cargo),
            ("xcodebuild", Kind::Xcode),
            ("xcodebuild -scheme App build", Kind::Xcode),
            ("xcodebuild test -scheme App", Kind::Xcode),
            ("xcodebuild -workspace A.xcworkspace -scheme App archive", Kind::Xcode),
            ("xcodebuild clean build", Kind::Xcode),
            ("xcodebuild -exportLocalizations -project A.xcodeproj", Kind::Xcode),
            ("gradle assembleDebug", Kind::Gradle),
            ("./gradlew test --info", Kind::Gradle),
            ("gradle", Kind::Gradle),
            ("xcrun xcodebuild -scheme App test", Kind::Xcode),
            ("xcrun --sdk iphonesimulator xcodebuild build", Kind::Xcode),
            ("xcrun simctl boot 1234", Kind::Simulator),
            ("xcrun simctl --set /tmp/devices boot 1234", Kind::Simulator),
            ("xcrun simctl bootstatus 1234 -b", Kind::Simulator),
        ] {
            assert_eq!(kind(line), Some(want), "{line}");
        }
    }

    #[test]
    fn everything_else_is_light() {
        for line in [
            "cargo --version",
            "cargo metadata --format-version 1",
            "cargo fmt --check",
            "cargo check",
            "cargo run",
            "cargo add serde",
            "cargo test --help",
            "cargo",
            "xcodebuild -version",
            "xcodebuild -list -json",
            "xcodebuild -showBuildSettings -scheme App",
            "xcodebuild -showdestinations -scheme App",
            "xcodebuild -showsdks",
            "xcodebuild -help",
            "xcodebuild clean",
            "xcodebuild -resolvePackageDependencies",
            "xcodebuild -exportArchive -archivePath A -exportPath B",
            "gradle --version",
            "gradle -v",
            "gradle --help",
            "gradle --stop",
            "gradle --status",
            "xcrun simctl list devices",
            "xcrun simctl shutdown all",
            "xcrun simctl bootstatus 1234",
            "xcrun simctl io booted screenshot a.png",
            "xcrun --find xcodebuild",
            "xcrun -f simctl",
            "xcrun --show-sdk-path --sdk iphonesimulator",
            "xcrun swiftc --version",
            "xcrun xcodebuild -version",
            "git build",
            // These don't end by themselves: holding the turn for them would hold it for good.
            "gradle run",
            "./gradlew bootRun",
            "./gradlew :app:run --args x",
            "gradle bootTestRun",
            "./gradlew runIde",
            "./gradlew jsBrowserDevelopmentRun",
            "gradle quarkusDev",
            "gradle -t build",
            "./gradlew --continuous test",
        ] {
            assert_eq!(kind(line), None, "{line}");
        }
    }

    #[test]
    fn a_commands_text_says_whether_a_stand_in_will_hold_it() {
        for (text, want) in [
            ("cargo test --offline", Kind::Cargo),
            ("cd src-tauri && cargo clippy --offline 2>&1 | tail -20", Kind::Cargo),
            ("CARGO_TARGET_DIR=/a/b cargo build", Kind::Cargo),
            ("env -u X FOO='a b' cargo build", Kind::Cargo),
            ("time nohup xcodebuild test -scheme A > log.txt 2>&1 &", Kind::Xcode),
            ("ls; xcrun simctl boot \"iPhone 17\"", Kind::Simulator),
            ("./gradlew assembleDebug", Kind::Gradle),
            ("cd android && ./gradlew test", Kind::Gradle),
            ("for i in 1 2; do cargo test; done", Kind::Cargo),
            ("echo start\ncargo build", Kind::Cargo),
            ("(cd x; gradle build)", Kind::Gradle),
            ("x=$(cargo build 2>&1)", Kind::Cargo),
        ] {
            assert_eq!(heavy_in_command(text, |_| true), Some(want), "{text:?}");
        }
        for text in [
            "grep -rn \"cargo test\" .",
            "echo 'run cargo build; xcodebuild'",
            "git commit -m \"fix: cargo build\"",
            "cat > build.sh <<'EOF'\ncargo build\nxcodebuild test\nEOF\nchmod +x build.sh",
            "cat <<-END\n\tcargo build\n\tEND",
            "# cargo build\nls",
            "xcodebuild -version && xcrun simctl list",
            "which cargo",
            // Never held, so never worth a wait: no stand-in is reached by a path.
            "/usr/bin/xcodebuild build",
            "~/.cargo/bin/cargo test",
            "sh build.sh",
        ] {
            assert_eq!(heavy_in_command(text, |_| true), None, "{text:?}");
        }
    }
}
