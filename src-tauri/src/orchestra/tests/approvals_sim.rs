//! The simulator commands a coordinator may allow: looking, booting, running the thread's own app and photographing it.

use super::approvals_reads::Dirs;

fn app() -> Dirs {
    let d = Dirs::new();
    std::fs::create_dir_all(d.path().join("build/App.app")).unwrap();
    d
}

#[test]
fn a_simulator_may_be_listed_booted_given_the_threads_app_and_photographed() {
    let d = app();
    d.allows(&[
        "xcrun simctl list", "xcrun simctl list devices", "xcrun simctl list devices available --json", "xcrun simctl list runtimes | grep iOS",
        "xcrun simctl boot 'iPhone 16'", "xcrun simctl boot 2D8E9C2A-1111-2222-3333-444455556666", "xcrun simctl install booted {f}/build/App.app", "cd {f} && xcrun simctl install 'iPhone 16' build/App.app",
        "xcrun simctl launch booted com.example.app", "xcrun simctl launch --terminate-running-process booted com.example.app -fixture chat", "xcrun simctl terminate booted com.example.app",
        "xcrun simctl io booted screenshot {f}/shot.png", "cd {f} && xcrun simctl io booted screenshot --type=png 'sp ace/shot.png'",
    ]);
}

#[test]
fn a_simulator_is_never_made_erased_or_deleted_and_nothing_is_written_outside_the_folder() {
    let d = app();
    d.refuses(&[
        "xcrun simctl create x y", "xcrun simctl clone booted x", "xcrun simctl erase all", "xcrun simctl delete all", "xcrun simctl delete booted", "xcrun simctl shutdown all", "xcrun simctl spawn booted sh", "xcrun simctl openurl booted https://example.com", "xcrun simctl get_app_container booted x data", "xcrun simctl push booted x y", "xcrun simctl privacy booted grant all x", "xcrun simctl keychain booted reset", "xcrun simctl", "xcrun simctl --set /tmp/x list", "xcrun simctl list > {f}/x",
        "xcrun simctl install booted {o}/App.app", "xcrun simctl install booted {f}/a.txt", "xcrun simctl install booted {f}/build", "xcrun simctl install booted build/App.app",
        "xcrun simctl launch --console booted com.example.app", "xcrun simctl launch --stdout={f}/x booted com.example.app", "xcrun simctl launch --wait-for-debugger booted com.example.app", "xcrun simctl launch booted", "xcrun simctl launch booted -x", "xcrun simctl launch booted com.apple.mobilesafari",
        "xcrun simctl io booted recordVideo {f}/x.mov", "xcrun simctl io booted screenshot {o}/x.png", "xcrun simctl io booted screenshot /tmp/x.png", "xcrun simctl io booted screenshot x.png", "xcrun simctl io booted screenshot {f}/.git/x.png", "xcrun simctl io booted screenshot {f}/src/main.rs", "xcrun simctl io booted screenshot -", "xcrun simctl io booted screenshot {f}/../x.png",
        "xcrun altool --upload-app", "xcrun notarytool submit x", "xcrun devicectl list devices", "xcrun --sdk iphoneos clang x.c", "xcrun security find-identity", "SIMCTL_CHILD_X=1 xcrun simctl launch booted com.example.app", "simctl list",
    ]);
    #[cfg(unix)]
    {
        d.link_out();
        std::os::unix::fs::symlink(format!("{}/secret", d.o), d.path().join("shot.png")).unwrap();
        d.refuses(&["xcrun simctl io booted screenshot {f}/link/x.png", "xcrun simctl io booted screenshot {f}/shot.png"]);
    }
}

#[cfg(unix)]
#[test]
fn a_screenshot_is_not_written_through_a_link_onto_another_file() {
    let d = app();
    std::os::unix::fs::symlink(format!("{}/src/main.rs", d.f), d.path().join("shot.png")).unwrap();
    d.refuses(&["xcrun simctl io booted screenshot {f}/shot.png"]);
}
