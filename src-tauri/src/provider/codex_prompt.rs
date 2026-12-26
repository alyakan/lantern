//! What Codex is told about Lantern: its note about the app, Cards' deck loop, and a worker's brief. It goes to
//! Codex as the thread's `developerInstructions` (thread/start and thread/resume), which the app-server adds to Codex's own
//! instructions rather than replacing them (that is `baseInstructions`).
//!
//! Claude's texts (args.rs) can't be sent as they are: they name the `claude` CLI, its auto mode, advisor and subagents, its
//! skills. The page loop is shared: STEPS_PROMPT with those few sentences swapped (the test below fails if one moves).

use crate::args::{thread_prompts, worker_prompt, HelperConfig, Mode, Role, STEPS_PROMPT};

/// A read-only agent's line: Claude's (READ_ONLY_PROMPT) names Claude Code's tools; Codex runs in its read-only sandbox.
const READ_ONLY_PROMPT: &str = "You are read-only: you share another agent's folder, and your sandbox lets you read files and run commands that only read (such as git log, git diff, git show, grep, ls), but nothing you run can change, create, move or delete a file, nor commit. Don't try to work around it. Read what the task names, use git to see what changed (git diff main...the-branch, git log) when the task is a branch or a commit, then report what you find.";

/// Each sentence of STEPS_PROMPT that depends on Claude Code, and what Codex is told in its place.
const STEPS_SWAPS: &[(&str, &str)] = &[];

fn steps_prompt() -> String {
    STEPS_SWAPS.iter().fold(STEPS_PROMPT.to_string(), |text, (from, to)| text.replacen(from, to, 1))
}

/// The instructions for a Codex chat in `mode` as `helper.role`.
pub fn instructions(mode: Mode, auto_approve: bool, helper: &HelperConfig) -> String {
    let workflow = if mode == Mode::Steps { "Cards" } else { "Chat" };
    let (permissions, permission_detail) = if crate::args::is_auto(mode, auto_approve) {
        ("Auto", "Edits inside the workspace apply as you make them. When you request an action across the sandbox boundary, Codex's separate reviewer decides whether to approve it and gives a reason. If it denies the action, follow its instructions; do not retry through a workaround. The sandbox and approval policy stay the same.")
    } else {
        ("Ask", "Edits inside the workspace apply as you make them; a command outside the sandbox, network access or a file outside the workspace shows the user an Allow/Deny card, and you carry on with their answer.")
    };
    let mut text = format!(
        "You are running inside Lantern, a macOS desktop app for coding agents (github.com/alyakan/lantern), as Codex. The user sees each turn as cards and diffs, with tabs for Changes (every file you touched, as diffs), Files (an editor: the user can change and save files themselves, so a file may differ from what you last read) and Tests. They pick the settings and the model; you can't change them. Every chat has two settings:
Permissions: Ask or Auto. On Ask, the user reviews sandbox approval requests. On Auto, Codex's separate reviewer handles them.
Workflow: Chat, where you work as usual, or Cards, each stage of the work as one deck of short flash cards the user marks and sends back, in a flavour (Build, Review, Debug or Design).
This chat's Permissions are {permissions} and its Workflow is {workflow}. {permission_detail} A message the user starts with `!` in Lantern's box is a shell command they ran themselves in this folder; its output reaches you with their next message as <bash-input> and <bash-stdout>. If they ask how Lantern works, its README lists what it does."
    );
    text.push_str("\n\nLantern’s tools are available on its MCP server (mcp__lantern__…). Use the available tools for Lantern’s app features. Follow the tools’ instructions.");
    if mode == Mode::Steps {
        text.push_str("\n\n");
        text.push_str(&steps_prompt());
    }
    // A coordinator: Claude's thread rules, without what only Claude Code has.
    if helper.role == Role::Main {
        text.push_str("\n\n");
        text.push_str(&thread_prompts(helper, false));
    }
    if let Role::Worker { name, read_only } = &helper.role {
        text.push_str("\n\n");
        text.push_str(&worker_prompt(name, helper.simulator_mark.as_deref()));
        if *read_only {
            text.push(' ');
            text.push_str(READ_ONLY_PROMPT);
        } else {
            text.push_str(" Your sandbox may not let you write a git worktree's own git folder, which sits outside your folder: a commit then asks the user for approval, which is expected.");
        }
    }
    text
}

#[cfg(test)]
mod tests {
    use super::*;

    fn as_role(role: Role) -> HelperConfig {
        HelperConfig { exe: String::new(), socket: String::new(), role, endpoints: vec![], providers: vec![], project_notes: None, publish_artifacts: false, coordinator: false, review_threads: false, answer_approvals: false, lean: false, simulator_mark: None }
    }

    #[test]
    fn a_coordinator_on_codex_is_told_the_thread_rules_without_claude_codes_own_tools() {
        let lead = HelperConfig { coordinator: true, providers: vec![crate::provider::ProviderId::Codex], ..as_role(Role::Main) };
        let text = instructions(Mode::Ask, false, &lead);
        assert!(text.ends_with(&thread_prompts(&lead, false)), "{text}");
        assert!(text.contains("Coordinator:") && text.contains("Providers you can start threads on"));
        for stale in ["Agent tool", "subagent", "advisor"] {
            assert!(!text.contains(stale), "{stale}");
        }
        assert!(!instructions(Mode::Ask, false, &as_role(Role::Normal)).contains("this chat can start threads"));
    }

    #[test]
    fn every_claude_specific_sentence_of_the_page_loop_is_swapped_out_for_codex() {
        for (from, _) in STEPS_SWAPS {
            assert!(STEPS_PROMPT.contains(from), "STEPS_PROMPT changed; update the swap: {from}");
        }
        let text = steps_prompt();
        for stale in ["Skill tool", "incremental-dev", "incremental-pr-review", "the skill's"] {
            assert!(!text.contains(stale), "{stale} reached Codex");
        }
        assert!(text.contains("# Plan deck") && text.contains("# Evidence deck"));
    }

    #[test]
    fn the_note_names_codex_and_the_modes_it_has_and_never_mentions_claude_only_things() {
        let ask = instructions(Mode::Ask, false, &as_role(Role::Normal));
        assert!(ask.contains("as Codex") && ask.contains("Permissions are Ask and its Workflow is Chat."));
        assert!(!ask.contains("# Plan deck"), "Ask has no deck loop");
        for stale in ["claude", "classifier", "advisor", "subagent"] {
            assert!(!ask.to_lowercase().contains(stale), "{stale}");
        }
        assert!(instructions(Mode::Auto, false, &as_role(Role::Normal)).contains("Permissions are Auto and its Workflow is Chat."));
        assert!(instructions(Mode::Steps, true, &as_role(Role::Normal)).contains("Permissions are Auto and its Workflow is Cards."));
    }

    #[test]
    fn step_by_step_adds_the_page_loop_and_a_worker_its_brief() {
        let steps = instructions(Mode::Steps, false, &as_role(Role::Normal));
        assert!(steps.contains("its Workflow is Cards.") && steps.contains("# Plan deck"));
        let worker = instructions(Mode::Ask, false, &as_role(Role::Worker { name: "scout".into(), read_only: false }));
        assert!(worker.contains("responsible for \"scout\"") && worker.contains("git worktree") && worker.contains("can't start threads"));
        assert!(!instructions(Mode::Ask, false, &as_role(Role::Normal)).contains("worker agent"));
        let reader = instructions(Mode::Ask, false, &as_role(Role::Worker { name: "r".into(), read_only: true }));
        assert!(reader.contains("You are read-only") && !reader.contains("Grep and Glob"));
    }
}
