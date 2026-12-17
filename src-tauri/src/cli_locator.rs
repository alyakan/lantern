use std::io::{Read, Seek, SeekFrom};
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};

/// Where Claude Code is usually installed. GUI apps don't inherit the shell PATH on macOS.
pub fn candidate_paths(home: &Path) -> Vec<PathBuf> {
    vec![
        home.join(".local/bin/claude"),
        home.join(".claude/local/claude"),
        PathBuf::from("/opt/homebrew/bin/claude"),
        PathBuf::from("/usr/local/bin/claude"),
    ]
}

pub fn locate(override_path: Option<&str>) -> Result<PathBuf, String> {
    locate_cli("claude", override_path, candidate_paths, "Could not find the `claude` CLI. Install Claude Code, or enter its path.")
}

/// Where Codex is usually installed (npm's global bin, Homebrew, its own installer, the desktop app's bundled CLI).
pub fn codex_candidate_paths(home: &Path) -> Vec<PathBuf> {
    vec![
        home.join(".local/bin/codex"),
        home.join(".npm-global/bin/codex"),
        home.join(".bun/bin/codex"),
        PathBuf::from("/opt/homebrew/bin/codex"),
        PathBuf::from("/usr/local/bin/codex"),
        PathBuf::from("/Applications/Codex.app/Contents/Resources/codex"),
    ]
}

/// The Hermes Agent CLI (see hermes.rs): the usual places, else the login shell's PATH. Most Macs have none, so a search
/// that found none stands for a while, as Codex's does: Settings asks each time it opens.
pub fn locate_hermes() -> Result<PathBuf, String> {
    static NOT_FOUND: std::sync::Mutex<Option<Instant>> = std::sync::Mutex::new(None);
    const MISSING: &str = "Hermes Agent isn't installed.";
    if NOT_FOUND.lock().unwrap().is_some_and(|at| at.elapsed() < NOT_FOUND_FOR) {
        return Err(MISSING.into());
    }
    let found = locate_cli("hermes", None, crate::hermes::candidate_paths, MISSING);
    *NOT_FOUND.lock().unwrap() = found.is_err().then(Instant::now);
    found
}

/// Where Gemini CLI is usually installed: npm's global bin (under nvm too, which a launcher with no shell has no PATH for),
/// Homebrew, bun.
pub fn gemini_candidate_paths(home: &Path) -> Vec<PathBuf> {
    let mut paths = vec![home.join(".local/bin/gemini"), home.join(".npm-global/bin/gemini"), home.join(".bun/bin/gemini"), PathBuf::from("/opt/homebrew/bin/gemini"), PathBuf::from("/usr/local/bin/gemini")];
    // Every Node nvm has installed, the newest name last so a later one wins on a tie (see `locate_cli`, which takes the first).
    if let Ok(versions) = std::fs::read_dir(home.join(".nvm/versions/node")) {
        let mut found: Vec<PathBuf> = versions.filter_map(Result::ok).map(|v| v.path().join("bin/gemini")).collect();
        found.sort();
        found.reverse();
        paths.extend(found);
    }
    paths
}

/// Where Antigravity CLI is installed: its install script puts `agy` in ~/.local/bin; Homebrew's cask is the other way.
pub fn antigravity_candidate_paths(home: &Path) -> Vec<PathBuf> {
    vec![home.join(".local/bin/agy"), PathBuf::from("/opt/homebrew/bin/agy"), PathBuf::from("/usr/local/bin/agy")]
}

/// The Antigravity CLI: `override_path` when the user gave one, else the usual places, else the login shell's PATH.
pub fn locate_antigravity(override_path: Option<&str>) -> Result<PathBuf, String> {
    static NOT_FOUND: std::sync::Mutex<Option<(Instant, String)>> = std::sync::Mutex::new(None);
    let default = override_path.map(str::trim).is_none_or(|p| p.is_empty());
    if default {
        if let Some((at, why)) = NOT_FOUND.lock().unwrap().as_ref() {
            if at.elapsed() < NOT_FOUND_FOR {
                return Err(why.clone());
            }
        }
    }
    let found = locate_cli("agy", override_path, antigravity_candidate_paths, "Could not find the `agy` CLI. Install Antigravity CLI (curl -fsSL https://antigravity.google/cli/install.sh | bash), or enter its path.");
    if default {
        *NOT_FOUND.lock().unwrap() = found.as_ref().err().map(|why| (Instant::now(), why.clone()));
    }
    found
}

/// How long a search that found no Codex stands: a main agent looks for it every time it starts, and without it each of
/// those would wait on the login shell.
const NOT_FOUND_FOR: Duration = Duration::from_secs(60);

/// The Codex CLI: `override_path` when the user gave one, else the usual places, else the login shell's PATH.
pub fn locate_codex(override_path: Option<&str>) -> Result<PathBuf, String> {
    static NOT_FOUND: std::sync::Mutex<Option<(Instant, String)>> = std::sync::Mutex::new(None);
    if override_path.map(str::trim).is_none_or(|p| p.is_empty()) {
        if let Some((at, why)) = NOT_FOUND.lock().unwrap().as_ref() {
            if at.elapsed() < NOT_FOUND_FOR {
                return Err(why.clone());
            }
        }
    }
    let found = locate_cli("codex", override_path, codex_candidate_paths, "Could not find the `codex` CLI. Install Codex (npm i -g @openai/codex), or enter its path.");
    if override_path.map(str::trim).is_none_or(|p| p.is_empty()) {
        *NOT_FOUND.lock().unwrap() = found.as_ref().err().map(|why| (Instant::now(), why.clone()));
    }
    found
}

/// The Gemini CLI: `override_path` when the user gave one, else the usual places, else the login shell's PATH.
pub fn locate_gemini(override_path: Option<&str>) -> Result<PathBuf, String> {
    static NOT_FOUND: std::sync::Mutex<Option<(Instant, String)>> = std::sync::Mutex::new(None);
    let default = override_path.map(str::trim).is_none_or(|p| p.is_empty());
    if default {
        if let Some((at, why)) = NOT_FOUND.lock().unwrap().as_ref() {
            if at.elapsed() < NOT_FOUND_FOR {
                return Err(why.clone());
            }
        }
    }
    let found = locate_cli("gemini", override_path, gemini_candidate_paths, "Could not find the `gemini` CLI. Install Gemini CLI (npm i -g @google/gemini-cli), or enter its path.");
    if default {
        *NOT_FOUND.lock().unwrap() = found.as_ref().err().map(|why| (Instant::now(), why.clone()));
    }
    found
}

/// `name`'s executable: `override_path` when it's given, else one of the `candidates` (for the home folder), else what the
/// login shell resolves `name` to.
fn locate_cli(name: &str, override_path: Option<&str>, candidates: fn(&Path) -> Vec<PathBuf>, missing: &str) -> Result<PathBuf, String> {
    if let Some(p) = override_path.map(str::trim).filter(|p| !p.is_empty()) {
        let p = PathBuf::from(p);
        return if is_executable(&p) { Ok(p) } else { Err(format!("{} is not an executable file", p.display())) };
    }
    let home = std::env::var_os("HOME").map(PathBuf::from).ok_or_else(|| "HOME is not set".to_string())?;
    if let Some(p) = candidates(&home).into_iter().find(|p| is_executable(p)) {
        return Ok(p);
    }
    from_login_shell(name).ok_or_else(|| missing.to_string())
}

const BEGIN: &str = "__LANTERN_BEGIN__";
const END: &str = "__LANTERN_END__";
/// A slow shell profile must never stall the app.
const SHELL_TIMEOUT: Duration = Duration::from_secs(5);

fn user_shell() -> String {
    std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into())
}

/// The text between the markers, ignoring anything the shell's rc files print around it: None when they aren't both there (the shell never got to say it), Some(None) when they are,
/// with nothing between them.
fn marked(stdout: &str) -> Option<Option<String>> {
    let value = between_markers(stdout)?.trim();
    Some((!value.is_empty()).then(|| value.to_string()))
}

/// Exactly what was printed between the markers, when both are there.
fn between_markers(stdout: &str) -> Option<&str> {
    let start = stdout.find(BEGIN)? + BEGIN.len();
    let len = stdout[start..].find(END)?;
    Some(&stdout[start..start + len])
}

/// Evaluates `expr` in an interactive login shell (`-ilc`), so both ~/.zprofile and ~/.zshrc are read.
/// nvm and similar tools usually set PATH in ~/.zshrc, which a plain login shell (`-lc`) skips.
fn shell_value(shell: &str, expr: &str, timeout: Duration) -> Option<String> {
    shell_answer(shell, expr, timeout).ok().flatten()
}

/// A shell that didn't answer: it couldn't start, timed out, or ended before it printed what it was asked.
#[derive(Debug, PartialEq, Eq)]
pub struct NoAnswer;

/// `shell_value`, but Err when the shell didn't answer (it couldn't start, timed out, or ended before it printed the value),
/// and Ok(None) only when it answered with nothing.
fn shell_answer(shell: &str, expr: &str, timeout: Duration) -> Result<Option<String>, NoAnswer> {
    marked(&shell_output(shell, &format!("printf '%s%s%s' '{BEGIN}' {expr} '{END}'"), timeout)?).ok_or(NoAnswer)
}

/// What `script` prints in an interactive login shell; Err when the shell couldn't start or didn't finish in time.
fn shell_output(shell: &str, script: &str, timeout: Duration) -> Result<String, NoAnswer> {
    static SEQ: AtomicU64 = AtomicU64::new(0);
    // The output goes to a file, not a pipe: a background job from an rc file can hold a pipe open forever, and
    // reading it would block past the timeout. The file is unlinked at once; only this handle reads it.
    let path = std::env::temp_dir().join(format!("lantern-shell-{}-{}", std::process::id(), SEQ.fetch_add(1, Ordering::Relaxed)));
    let mut out = std::fs::OpenOptions::new().read(true).write(true).create_new(true).open(&path).map_err(|_| NoAnswer)?;
    let _ = std::fs::remove_file(&path);
    let mut cmd = Command::new(shell);
    cmd.args(["-ilc", script]).stdin(Stdio::null()).stdout(Stdio::from(out.try_clone().map_err(|_| NoAnswer)?)).stderr(Stdio::null());
    // Its own session, which is its own group too (the pid is the group id), so a timeout stops what the rc files started
    // as well. A session, not just a group: an interactive shell in a background group of the terminal Lantern was started
    // from (`tauri dev`) is stopped by it, and the read below would only ever time out.
    unsafe {
        cmd.pre_exec(|| {
            libc::setsid();
            Ok(())
        });
    }
    let mut child = cmd.spawn().map_err(|_| NoAnswer)?;
    let deadline = Instant::now() + timeout;
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(20)),
            _ => {
                unsafe { libc::kill(-(child.id() as libc::pid_t), libc::SIGKILL) };
                let _ = child.kill();
                let _ = child.wait();
                return Err(NoAnswer);
            }
        }
    }
    let mut bytes = Vec::new();
    out.seek(SeekFrom::Start(0)).map_err(|_| NoAnswer)?;
    out.read_to_end(&mut bytes).map_err(|_| NoAnswer)?;
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

/// The variable `name` in `shell`, as `login_shell_var` reads it, telling a shell that answered without it apart from one that
/// didn't answer (it timed out, or ended before it said anything). The shell itself only starts `/bin/sh` with one quoted word,
/// which zsh, bash, fish and nushell all read alike; the variable is read by `printenv`, an outside program, so a shell's own
/// rules (nounset, another syntax for variables) can't stop it. Exported variables only, as a chat started with them gets.
/// `name` must be a variable's name (see `valid_key_env`): it goes into the command.
fn var_in(shell: &str, name: &str, timeout: Duration) -> Result<Option<String>, NoAnswer> {
    let script = format!("/bin/sh -c 'printf %s {BEGIN}; /usr/bin/printenv {name}; printf %s%s \"$?\" {END}'");
    printenv_answer(between_markers(&shell_output(shell, &script, timeout)?).ok_or(NoAnswer)?)
}

/// What `printenv` said between the markers: its output and then its exit status. 0 after the value (and its newline) is set, 1
/// alone is not set; anything else is no answer. Set but empty is no value either.
fn printenv_answer(said: &str) -> Result<Option<String>, NoAnswer> {
    if said == "1" {
        return Ok(None);
    }
    match said.rsplit_once('\n') {
        Some((value, "0")) => Ok(Some(value.trim()).filter(|v| !v.is_empty()).map(str::to_string)),
        _ => Err(NoAnswer),
    }
}

/// `login_shell_var`, but Err when the login shell didn't answer: the variable may well be set.
pub fn login_shell_var_answered(name: &str) -> Result<Option<String>, NoAnswer> {
    if !crate::endpoints::valid_key_env(name) {
        return Ok(None);
    }
    var_in(&user_shell(), name, SHELL_TIMEOUT)
}

/// `name` is one of this file's own constants, never user input: it goes into a shell command.
fn from_login_shell(name: &str) -> Option<PathBuf> {
    let p = PathBuf::from(shell_value(&user_shell(), &format!("\"$(command -v {name})\""), SHELL_TIMEOUT)?);
    is_executable(&p).then_some(p)
}

/// The PATH the user's terminal would have. GUI apps launched from Finder get a bare PATH,
/// but the user's hooks and MCP servers need node, Homebrew tools, and so on.
pub fn login_shell_path() -> Option<String> {
    shell_value(&user_shell(), "\"$PATH\"", SHELL_TIMEOUT)
}

/// An environment variable as the user's terminal would have it (a key in ~/.zshrc, say): GUI apps launched from Finder have
/// none of it. None when it isn't set or is empty, or `name` isn't a variable's name: it goes into a shell command, so
/// nothing but capital letters, digits and '_' ever does.
pub fn login_shell_var(name: &str) -> Option<String> {
    login_shell_var_answered(name).ok().flatten()
}

pub fn is_executable(p: &Path) -> bool {
    use std::os::unix::fs::PermissionsExt;
    std::fs::metadata(p).map(|m| m.is_file() && m.permissions().mode() & 0o111 != 0).unwrap_or(false)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    fn file_with_mode(dir: &Path, name: &str, mode: u32) -> PathBuf {
        let p = dir.join(name);
        std::fs::write(&p, "#!/bin/sh\n").unwrap();
        std::fs::set_permissions(&p, std::fs::Permissions::from_mode(mode)).unwrap();
        p
    }

    /// A key is read from the login shell by its name, and a name that isn't one is never put in a shell command.
    #[test]
    fn a_login_shell_variable_is_read_by_name_and_only_by_a_name() {
        unsafe { std::env::set_var("LANTERN_TEST_LOGIN_KEY_7", "sk-test-value") };
        assert_eq!(login_shell_var("LANTERN_TEST_LOGIN_KEY_7").as_deref(), Some("sk-test-value"));
        assert_eq!(login_shell_var("LANTERN_TEST_UNSET_KEY_7"), None);
        for bad in ["", "a", "A;touch /tmp/lantern-injected", "A$(id)", "A B", "A\"B"] {
            assert_eq!(login_shell_var(bad), None, "{bad:?}");
            assert_eq!(login_shell_var_answered(bad), Ok(None), "{bad:?}");
        }
        assert!(!Path::new("/tmp/lantern-injected").exists());
        // The user's own login shell answers, set or not.
        assert_eq!(login_shell_var_answered("LANTERN_TEST_LOGIN_KEY_7"), Ok(Some("sk-test-value".into())));
        assert_eq!(login_shell_var_answered("LANTERN_TEST_UNSET_KEY_7"), Ok(None));
    }

    /// A login shell that stops at an unset variable (nounset in zsh or bash), or doesn't know `${…}` (fish, nushell), still
    /// says whether a key variable is set: the variable is read by an outside program, not by the shell.
    #[test]
    fn a_shell_with_nounset_or_another_syntax_still_says_whether_a_variable_is_set() {
        let dir = tempfile::tempdir().unwrap();
        let shell = |name: &str, body: &str| {
            let p = dir.path().join(name);
            std::fs::write(&p, body).unwrap();
            std::fs::set_permissions(&p, std::fs::Permissions::from_mode(0o755)).unwrap();
            p.to_str().unwrap().to_string()
        };
        let set = "LANTERN_TEST_SET_9=made-up-value-9\nexport LANTERN_TEST_SET_9\n";
        let bash = shell("bash-nounset", &format!("#!/bin/bash\nset -u\n{set}eval \"$2\"\n"));
        let zsh = shell("zsh-nounset", &format!("#!/bin/zsh\nsetopt nounset\n{set}eval \"$2\"\n"));
        // Like fish or nushell: `${` and `$(` are syntax errors there.
        let fish = shell("fish-like", &format!("#!/bin/sh\n{set}case \"$2\" in *'${{'*|*'$('*) echo 'syntax error' >&2; exit 127;; esac\nexec /bin/sh -c \"$2\"\n"));
        for sh in [&bash, &zsh, &fish] {
            assert_eq!(var_in(sh, "LANTERN_TEST_SET_9", Duration::from_secs(5)), Ok(Some("made-up-value-9".into())), "{sh}");
            assert_eq!(var_in(sh, "LANTERN_TEST_UNSET_9", Duration::from_secs(5)), Ok(None), "{sh}");
        }
        // Set but empty is no key either.
        let empty = shell("empty", "#!/bin/sh\nLANTERN_TEST_EMPTY_9=\nexport LANTERN_TEST_EMPTY_9\nexec /bin/sh -c \"$2\"\n");
        assert_eq!(var_in(&empty, "LANTERN_TEST_EMPTY_9", Duration::from_secs(5)), Ok(None));
        let slow = shell("slow-nounset", "#!/bin/bash\nset -u\nsleep 10\n");
        assert_eq!(var_in(&slow, "LANTERN_TEST_SET_9", Duration::from_millis(300)), Err(NoAnswer));
    }

    /// A shell that answered without the variable is told apart from one that didn't answer: only the first means it isn't set.
    #[test]
    fn a_shell_that_answers_without_a_variable_is_told_apart_from_one_that_doesnt_answer() {
        let dir = tempfile::tempdir().unwrap();
        let shell = |name: &str, body: &str| {
            let p = dir.path().join(name);
            std::fs::write(&p, body).unwrap();
            std::fs::set_permissions(&p, std::fs::Permissions::from_mode(0o755)).unwrap();
            p.to_str().unwrap().to_string()
        };
        let answers = shell("answers", "#!/bin/sh\nLANTERN_TEST_SET_8=made-up-value\nexport LANTERN_TEST_SET_8\nshift\nexec /bin/sh -c \"$1\"\n");
        assert_eq!(var_in(&answers, "LANTERN_TEST_SET_8", Duration::from_secs(5)), Ok(Some("made-up-value".into())));
        assert_eq!(var_in(&answers, "LANTERN_TEST_UNSET_8", Duration::from_secs(5)), Ok(None));
        let slow = shell("slow", "#!/bin/sh\nsleep 10\n");
        assert_eq!(var_in(&slow, "LANTERN_TEST_SET_8", Duration::from_millis(300)), Err(NoAnswer));
        let fails = shell("fails", "#!/bin/sh\necho 'rc file broke'\nexit 1\n");
        assert_eq!(var_in(&fails, "LANTERN_TEST_SET_8", Duration::from_secs(5)), Err(NoAnswer));
        assert_eq!(var_in("/no/such/shell", "LANTERN_TEST_SET_8", Duration::from_secs(5)), Err(NoAnswer));
    }

    #[test]
    fn executable_detection() {
        let dir = tempfile::tempdir().unwrap();
        assert!(is_executable(&file_with_mode(dir.path(), "a", 0o755)));
        assert!(!is_executable(&file_with_mode(dir.path(), "b", 0o644)));
        assert!(!is_executable(&dir.path().join("missing")));
        assert!(!is_executable(dir.path()));
    }

    #[test]
    fn override_wins_when_executable() {
        let dir = tempfile::tempdir().unwrap();
        let p = file_with_mode(dir.path(), "claude", 0o755);
        assert_eq!(locate(Some(p.to_str().unwrap())).unwrap(), p);
    }

    #[test]
    fn override_that_is_not_executable_is_an_error() {
        let dir = tempfile::tempdir().unwrap();
        let p = file_with_mode(dir.path(), "claude", 0o644);
        assert!(locate(Some(p.to_str().unwrap())).unwrap_err().contains("not an executable"));
    }

    #[test]
    fn extracts_the_marked_value_from_noisy_shell_output() {
        let noisy = "Welcome to oh-my-zsh!\n__LANTERN_BEGIN__/opt/homebrew/bin:/Users/x/.nvm/versions/node/v22/bin__LANTERN_END__\nbye";
        assert_eq!(marked(noisy).flatten().as_deref(), Some("/opt/homebrew/bin:/Users/x/.nvm/versions/node/v22/bin"));
        assert_eq!(marked("__LANTERN_BEGIN____LANTERN_END__"), Some(None));
        assert_eq!(marked("no markers"), None);
        assert_eq!(marked("__LANTERN_BEGIN__cut off"), None);
        // printenv's output, then its status: only 0 after a value, or 1 alone, is an answer.
        assert_eq!(printenv_answer("sk-made-up\n0"), Ok(Some("sk-made-up".into())));
        assert_eq!(printenv_answer("1"), Ok(None));
        assert_eq!(printenv_answer("\n0"), Ok(None));
        for no in ["", "0", "2", "127", "sk-made-up\n1", "sk-made-up"] {
            assert_eq!(printenv_answer(no), Err(NoAnswer), "{no:?}");
        }
    }

    #[test]
    fn interactive_shell_output_reads_rc_files_and_times_out() {
        let dir = tempfile::tempdir().unwrap();
        // A fake $SHELL that behaves like zsh reading .zshrc: prints a banner, then runs the -c script.
        let shell = dir.path().join("fakeshell");
        std::fs::write(&shell, "#!/bin/sh\necho 'banner from rc file'\nPATH=/from/rc:$PATH\nexport PATH\nshift\nexec /bin/sh -c \"$1\"\n").unwrap();
        std::fs::set_permissions(&shell, std::fs::Permissions::from_mode(0o755)).unwrap();
        let path = shell_value(shell.to_str().unwrap(), "\"$PATH\"", std::time::Duration::from_secs(5)).unwrap();
        assert!(path.starts_with("/from/rc:"), "got {path}");

        let slow = dir.path().join("slowshell");
        std::fs::write(&slow, "#!/bin/sh\nsleep 10\n").unwrap();
        std::fs::set_permissions(&slow, std::fs::Permissions::from_mode(0o755)).unwrap();
        let started = std::time::Instant::now();
        assert_eq!(shell_value(slow.to_str().unwrap(), "\"$PATH\"", std::time::Duration::from_millis(300)), None);
        assert!(started.elapsed() < std::time::Duration::from_secs(3));

        // A job the rc files started keeps the shell's output open after the shell has answered.
        let bg = dir.path().join("bgshell");
        std::fs::write(&bg, "#!/bin/sh\nsleep 5 &\nshift\nexec /bin/sh -c \"$1\"\n").unwrap();
        std::fs::set_permissions(&bg, std::fs::Permissions::from_mode(0o755)).unwrap();
        let started = std::time::Instant::now();
        assert!(shell_value(bg.to_str().unwrap(), "\"$PATH\"", std::time::Duration::from_secs(5)).is_some());
        // Under 5s, the job's own length, but with room for a loaded machine running the whole suite.
        assert!(started.elapsed() < std::time::Duration::from_millis(4500), "waited on the background job");
    }

    #[test]
    fn codex_is_found_by_the_path_the_user_gives_and_by_its_usual_places() {
        let dir = tempfile::tempdir().unwrap();
        let p = file_with_mode(dir.path(), "codex", 0o755);
        assert_eq!(locate_codex(Some(p.to_str().unwrap())).unwrap(), p);
        let not_exec = file_with_mode(dir.path(), "codex2", 0o644);
        assert!(locate_codex(Some(not_exec.to_str().unwrap())).unwrap_err().contains("not an executable"));
        let c = codex_candidate_paths(Path::new("/Users/x"));
        assert!(c.contains(&PathBuf::from("/Users/x/.local/bin/codex")) && c.contains(&PathBuf::from("/opt/homebrew/bin/codex")));
        // Claude's own places are unchanged.
        assert!(candidate_paths(Path::new("/Users/x")).iter().all(|p| p.ends_with("claude")));
    }

    #[test]
    fn candidates_start_with_local_bin() {
        let c = candidate_paths(Path::new("/Users/x"));
        assert_eq!(c[0], PathBuf::from("/Users/x/.local/bin/claude"));
        assert!(c.contains(&PathBuf::from("/opt/homebrew/bin/claude")));
    }
}
