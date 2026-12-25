//! What a coordinator may allow a thread to edit: a file inside its folder that is not one that decides what runs.

use super::super::scope;
use super::approvals_reads::Dirs;
use super::*;

fn edit(d: &Dirs, tool: &str, path: &str) -> bool {
    let input = match tool {
        "Write" => json!({"file_path": path, "content": "x"}),
        "Edit" => json!({"file_path": path, "old_string": "one", "new_string": "two"}),
        "MultiEdit" => json!({"file_path": path, "edits": [{"old_string": "one", "new_string": "two"}]}),
        _ => json!({"notebook_path": path, "new_source": "x"}),
    };
    scope::allowed(tool, &input, &d.path(), None).is_ok()
}

const TOOLS: [&str; 4] = ["Edit", "Write", "MultiEdit", "NotebookEdit"];

#[test]
fn a_file_inside_the_folder_may_be_edited() {
    let d = Dirs::new();
    for file in ["a.txt", "src/main.rs", "src/new.rs", "new/dir/file.ts", "sp ace/x.txt", "src/hooks/useThing.ts", "src/settings.rs", "src/components/Settings.tsx", "README.md", "docs/agents.txt"] {
        for tool in TOOLS {
            assert!(edit(&d, tool, &format!("{}/{file}", d.f)), "{tool} {file}");
        }
    }
}

#[test]
fn a_file_that_decides_what_runs_or_leaves_the_folder_is_the_user_s() {
    let d = Dirs::new();
    let refused = [
        ".git/config", ".git/hooks/pre-commit", ".GIT/config", "sub/.git/x", ".claude/settings.json", ".Claude/commands/x.md", ".github/workflows/ci.yml", ".husky/pre-commit", ".githooks/pre-push", ".lantern/dashboards/x.json", ".codex/config.toml", ".vscode/tasks.json",
        "CLAUDE.md", "claude.md", "sub/AGENTS.md", "GEMINI.md", "CLAUDE.local.md", ".mcp.json", "settings.json", "sub/settings.local.json", "hooks/hooks.json", ".env", ".env.local",
        ".gitattributes", ".gitmodules", ".npmrc", ".cargo/config.toml", "package.json", "Cargo.toml", "build.rs", "Makefile", "rust-toolchain", "rust-toolchain.toml", "lefthook.yml", "project.yml", "Package.swift", "App.xcodeproj/project.pbxproj",
        "AGENTS.override.md", "GNUmakefile", ".gitlab-ci.yml", ".circleci/config.yml", "ci_scripts/ci_post_clone.sh", "src-tauri/tauri.conf.json", "tauri.macos.conf.json", "mise.toml", ".mise.toml", ".tool-versions", "opencode.json", ".cursorrules", "QWEN.md", "justfile",
        // The same names in another case: they are the same files on this Mac.
        ".MCP.json", "PACKAGE.JSON", "src-tauri/cargo.toml", "BUILD.RS", "makefile", ".Husky/pre-push", ".ENV",
        // A space at the end, which the file tools take off before they write.
        "package.json ", "a.txt\t", "a.txt\u{feff}",
        // A letter that only looks like one, or that the file system may read as one.
        ".hu\u{17f}ky/pre-commit", "src/m\u{430}in.rs", "a\u{200b}.txt",
    ];
    for file in refused {
        for tool in TOOLS {
            assert!(!edit(&d, tool, &format!("{}/{file}", d.f)), "{tool} {file}");
        }
    }
    for path in ["src/main.rs".to_string(), "../x".to_string(), "~/x".to_string(), "/etc/hosts".to_string(), format!("{}/secret", d.o), format!("{}/../x", d.f), format!("{}/src/../../x", d.f), d.f.clone(), format!("{}/src", d.f)] {
        assert!(!edit(&d, "Write", &path), "{path}");
    }
    assert!(!scope::allowed("Write", &json!({"file_path": format!("{}/a.txt", d.f), "content": "x", "mode": "777"}), &d.path(), None).is_ok(), "a setting nobody judged");
}

#[cfg(unix)]
#[test]
fn a_link_or_a_second_name_does_not_carry_an_edit_out_of_the_folder_or_into_git() {
    let d = Dirs::new();
    d.link_out();
    std::fs::create_dir_all(format!("{}/.git", d.f)).unwrap();
    std::os::unix::fs::symlink(format!("{}/.git", d.f), format!("{}/plain", d.f)).unwrap();
    std::fs::hard_link(format!("{}/secret", d.o), format!("{}/stolen", d.f)).unwrap();
    for file in ["link/secret", "link/new", "plain/config", "stolen"] {
        assert!(!edit(&d, "Write", &format!("{}/{file}", d.f)), "{file}");
    }
}

#[cfg(unix)]
#[test]
fn a_link_with_an_ordinary_name_does_not_lead_an_edit_to_what_decides_what_runs() {
    let d = Dirs::new();
    std::fs::create_dir_all(format!("{}/.claude", d.f)).unwrap();
    std::os::unix::fs::symlink(".claude", format!("{}/c", d.f)).unwrap();
    for (n, name) in [".mcp.json", ".env", "package.json", "Cargo.toml", "build.rs", "Makefile", "CLAUDE.md", "project.yml"].iter().enumerate() {
        std::fs::write(format!("{}/{name}", d.f), "x").unwrap();
        std::os::unix::fs::symlink(name, format!("{}/x{n}.txt", d.f)).unwrap();
        assert!(!edit(&d, "Write", &format!("{}/x{n}.txt", d.f)), "{name}");
    }
    assert!(!edit(&d, "Write", &format!("{}/c/skills/a.md", d.f)));
}

#[tokio::test]
async fn an_edit_is_allowed_only_when_all_it_writes_is_shown() {
    let (host, o, _r, _w) = setup();
    *host.approvals.lock().unwrap() = Approvals::On;
    spawn(&o, "a").await;
    let file = here(&o, "a.txt");
    o.observe("w1", &asks("p1", "Edit", json!({"file_path": file, "old_string": "fn a() {\n    1\n}", "new_string": "fn a() {\n    \"two\"\n}"})));
    let listed = call(&o, "list_threads", json!({})).await.unwrap();
    assert!(listed.contains("  old_string:\n  │ fn a() {\n  │     1\n  │ }") && listed.contains("  │     \"two\"") && listed.contains("(request id p1)"), "{listed}");
    call(&o, "allow_thread_request", json!({"id": "w1", "request": "p1", "reason": "the fix it was asked for"})).await.unwrap();
    // More than is shown, or carrying what can't be seen: the user's.
    for input in [json!({"file_path": file, "content": "x\n".repeat(20_000)}), json!({"file_path": file, "content": "a\u{202e}b"}), json!({"file_path": file, "edits": [{"old_string": "a", "new_string": "b", "other": 1}]})] {
        let tool = if input.get("edits").is_some() { "MultiEdit" } else { "Write" };
        o.observe("w1", &asks("p2", tool, input));
        let refused = call(&o, "allow_thread_request", json!({"id": "w1", "request": "p2", "reason": "harmless"})).await.unwrap_err();
        assert!(refused.contains("cut short"), "{refused}");
    }
    assert_eq!(host.allowed.lock().unwrap().len(), 1);
}

#[test]
fn a_path_with_space_around_it_is_not_read_or_searched_either() {
    let d = Dirs::new();
    for (tool, key) in [("Read", "file_path"), ("LS", "path"), ("Grep", "path"), ("Glob", "path")] {
        for path in [format!("{}/.. ", d.f), format!(" {}/a.txt", d.f), format!("{}/a.txt\n", d.f)] {
            let input = json!({key: path, "pattern": "x"});
            assert!(scope::allowed(tool, &input, &d.path(), None).is_err(), "{tool} {path:?}");
        }
    }
}
