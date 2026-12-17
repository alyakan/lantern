//! Opening Lantern again after an update, the way the Dock or Finder would.
//!
//! Tauri's own restart starts the new binary as a child of the old process (`Command::new(<bundle>/Contents/MacOS/<exe>)`),
//! not through LaunchServices. macOS's Local Network privacy doesn't carry the app's permission over to a process started
//! that way, so a chat on a model on the local network (llama.cpp on another computer) can't reach it until Lantern is
//! quit and opened again. Here a small shell waits for this process to be gone and then `open`s the bundle, a normal app
//! launch.

use std::ffi::OsString;
use std::path::{Path, PathBuf};

/// What the helper shell runs: `$1` is the old process's id, `$2` the bundle. It waits for the old Lantern to be gone first,
/// because `open` on an app that is still running only brings that one to the front.
const HELPER_SCRIPT: &str = r#"while kill -0 "$1" 2>/dev/null; do sleep 0.2; done; exec /usr/bin/open "$2""#;

/// The `.app` bundle an executable at `exe` belongs to (`…/Lantern.app/Contents/MacOS/lantern` → `…/Lantern.app`), or
/// `None` when it isn't inside one (a development build run from `target/`).
pub fn bundle_of(exe: &Path) -> Option<PathBuf> {
    let macos = exe.parent()?;
    let contents = macos.parent()?;
    let bundle = contents.parent()?;
    let is_bundle = macos.file_name()? == "MacOS"
        && contents.file_name()? == "Contents"
        && bundle.extension().is_some_and(|ext| ext.eq_ignore_ascii_case("app"));
    is_bundle.then(|| bundle.to_path_buf())
}

/// The helper's program and arguments: the id and the bundle go in as arguments of their own, never into the script's
/// text, so a path with spaces or quotes reaches `open` as one argument.
pub fn helper_command(pid: u32, bundle: &Path) -> (&'static str, Vec<OsString>) {
    ("/bin/sh", vec!["-c".into(), HELPER_SCRIPT.into(), "lantern-relaunch".into(), pid.to_string().into(), bundle.as_os_str().to_owned()])
}

/// Starts the helper that opens this app's bundle once this process has exited. Errors when Lantern isn't running from a
/// bundle or the helper couldn't start: the caller then restarts the old way.
#[cfg(target_os = "macos")]
pub fn spawn_relaunch() -> Result<(), String> {
    use std::os::unix::process::CommandExt;
    use std::process::{Command, Stdio};
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let bundle = bundle_of(&exe).ok_or_else(|| format!("{} isn't inside an app bundle", exe.display()))?;
    let (program, args) = helper_command(std::process::id(), &bundle);
    Command::new(program)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        // A group of its own, so nothing aimed at Lantern's group on the way out reaches it.
        .process_group(0)
        .spawn()
        .map(|_| ())
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_bundle_of_an_installed_app() {
        assert_eq!(bundle_of(Path::new("/Applications/Lantern.app/Contents/MacOS/lantern")), Some(PathBuf::from("/Applications/Lantern.app")));
    }

    #[test]
    fn the_bundle_of_an_app_in_a_folder_with_spaces_and_quotes() {
        let exe = Path::new("/Users/me/My Apps/Aly's \"Lantern\" copy.app/Contents/MacOS/lantern");
        assert_eq!(bundle_of(exe), Some(PathBuf::from("/Users/me/My Apps/Aly's \"Lantern\" copy.app")));
    }

    #[test]
    fn no_bundle_for_a_development_build() {
        assert_eq!(bundle_of(Path::new("/Users/me/lantern/src-tauri/target/debug/lantern")), None);
        assert_eq!(bundle_of(Path::new("/Users/me/Lantern/Contents/MacOS/lantern")), None);
        assert_eq!(bundle_of(Path::new("/lantern")), None);
    }

    #[test]
    fn the_helper_gets_the_id_and_the_bundle_as_arguments_of_their_own() {
        let bundle = Path::new("/Users/me/My Apps/Aly's \"Lantern\".app");
        let (program, args) = helper_command(4242, bundle);
        assert_eq!(program, "/bin/sh");
        assert_eq!(args.len(), 5);
        assert_eq!(args[0], "-c");
        assert_eq!(args[3], "4242");
        assert_eq!(args[4], bundle.as_os_str());
        // Neither is written into the script itself.
        let script = args[1].to_str().unwrap();
        assert!(!script.contains("4242") && !script.contains("Lantern.app"));
        assert!(script.contains(r#"kill -0 "$1""#) && script.contains(r#"/usr/bin/open "$2""#));
    }

    /// The script really hands `open`'s argument over whole: run it with `open` swapped for `printf`, and an id that is gone.
    #[cfg(unix)]
    #[test]
    fn the_shell_passes_a_path_with_spaces_and_quotes_as_one_argument() {
        let bundle = Path::new("/tmp/My Apps/Aly's \"Lantern\".app");
        let (_, args) = helper_command(999_999, bundle);
        let script = args[1].to_str().unwrap().replace("exec /usr/bin/open", r#"printf '[%s]'"#);
        let out = std::process::Command::new("/bin/sh").args(["-c", &script, "t", "999999"]).arg(bundle).output().unwrap();
        assert_eq!(String::from_utf8(out.stdout).unwrap(), "[/tmp/My Apps/Aly's \"Lantern\".app]");
    }
}
