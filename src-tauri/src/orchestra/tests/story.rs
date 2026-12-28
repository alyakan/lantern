//! What a thread's story header and its Ready to merge sheet show (see `Orchestra::thread_story`).

use super::*;

fn todo(status: &str, content: &str) -> crate::ui_event::Todo {
    crate::ui_event::Todo { content: content.into(), status: status.into(), active_form: format!("{content}…") }
}

fn said(text: &str) -> UiEvent {
    UiEvent::AssistantText { parent: None, block_id: "b".into(), text: text.into(), at: None }
}

fn test_run(framework: &str, passed: u32, failed: u32) -> UiEvent {
    UiEvent::TestRun {
        parent: None,
        tool_use_id: "t".into(),
        command: "cargo test".into(),
        run: crate::test_runs::TestRun { framework: framework.into(), outcome: if failed == 0 { crate::test_runs::Outcome::Passed } else { crate::test_runs::Outcome::Failed }, passed, failed, skipped: 0, duration_ms: None, cases: vec![], tail: String::new() },
    }
}

const PNG: &[u8] = &[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0];

#[tokio::test]
async fn a_story_has_the_goal_the_model_the_steps_the_test_counts_and_the_files_against_its_base() {
    let (_host, o, _r, _w) = setup();
    call(&o, "start_thread", json!({"name": "Shape it live", "brief": "Shape your app with your hands\nMore detail on a second line."})).await.unwrap();
    o.observe("w1", &UiEvent::SessionStarted { session_id: "sess-1".into(), model: "claude-sonnet-5-5".into(), cwd: "/p".into(), permission_mode: "auto".into(), claude_version: "2".into() });
    o.observe("w1", &UiEvent::Todos { parent: None, items: vec![todo("completed", "Tests"), todo("in_progress", "Card")] });
    // A subagent's plan is not the thread's.
    o.observe("w1", &UiEvent::Todos { parent: Some("t".into()), items: vec![todo("pending", "other")] });
    o.observe("w1", &test_run("cargo", 2104, 0));
    o.observe("w1", &test_run("vitest", 40, 2));
    o.observe("w1", &test_run("cargo", 2110, 0));
    commit_in_worktree(&o, "w1", "b.txt", "one\ntwo\nthree\n");
    let story = o.thread_story("w1").await.unwrap();
    assert_eq!(story.goal, "Shape your app with your hands");
    assert_eq!(story.name, "Shape it live");
    assert_eq!(story.model.as_deref(), Some("claude-sonnet-5-5"));
    assert!(story.started_ms.is_some_and(|t| t > 1_700_000_000_000));
    assert!(story.branch.as_deref().is_some_and(|b| b.starts_with("lantern/")), "{:?}", story.branch);
    assert_eq!(story.base.as_deref(), Some("main"));
    assert_eq!(story.steps.iter().map(|s| s.status.as_str()).collect::<Vec<_>>(), ["completed", "in_progress"]);
    // The latest run of each framework, in the order they were first seen.
    assert_eq!(story.tests.iter().map(|t| (t.framework.as_str(), t.passed, t.failed)).collect::<Vec<_>>(), [("cargo", 2110, 0), ("vitest", 40, 2)]);
    assert_eq!((story.files_changed, story.added, story.removed), (Some(1), Some(3), Some(0)));
    assert!(story.merge.is_none() && story.tidy_bytes.is_none());
    assert!(o.thread_story("w9").await.is_err());
}

#[tokio::test]
async fn the_pictures_in_a_story_are_those_it_mentioned_inside_its_worktree_or_its_scratchpad_and_nothing_else() {
    let (_host, o, _r, outside) = setup();
    spawn_idle(&o, "login").await;
    let (_, _, wt) = o.worktree_of("w1").unwrap();
    o.observe("w1", &UiEvent::SessionStarted { session_id: "sess-1".into(), model: "m".into(), cwd: "/p".into(), permission_mode: "auto".into(), claude_version: "2".into() });
    let inside = wt.folder.join("shots");
    std::fs::create_dir_all(&inside).unwrap();
    std::fs::write(inside.join("threads.png"), PNG).unwrap();
    std::fs::write(inside.join("notes.txt"), "not a picture").unwrap();
    // Its scratchpad: a folder named scratchpad under the session's own.
    let pad = outside.path().join("claude-501").join("proj").join("sess-1").join("scratchpad");
    std::fs::create_dir_all(&pad).unwrap();
    std::fs::write(pad.join("sheet.png"), PNG).unwrap();
    // Somebody else's pictures, and a link out of the worktree.
    let other = outside.path().join("elsewhere");
    std::fs::create_dir_all(&other).unwrap();
    std::fs::write(other.join("secret.png"), PNG).unwrap();
    std::os::unix::fs::symlink(other.join("secret.png"), inside.join("link.png")).unwrap();
    // Too big to send to a phone.
    std::fs::write(inside.join("huge.png"), vec![0u8; crate::remote::protocol::IMAGE_BYTES_MAX + 1]).unwrap();
    for path in [inside.join("threads.png"), inside.join("notes.txt"), pad.join("sheet.png"), other.join("secret.png"), inside.join("link.png"), inside.join("huge.png"), inside.join("missing.png")] {
        o.observe("w1", &said(&format!("Saved it to {} for you.", path.display())));
    }
    let story = o.thread_story("w1").await.unwrap();
    let mut names: Vec<&str> = story.images.iter().map(|i| i.name.as_str()).collect();
    names.sort_unstable();
    assert_eq!(names, ["sheet.png", "threads.png"], "{:?}", story.images);
    // Each is fetched by the id the story gave, and by nothing else.
    for image in &story.images {
        let got = o.thread_picture("w1", &image.id).await.unwrap();
        assert_eq!((got.media_type.as_str(), got.data.is_empty()), ("image/png", false));
    }
    assert!(o.thread_picture("w1", "../../etc/passwd").await.is_err());
    assert!(o.thread_picture("w1", "0000").await.is_err());
}

#[tokio::test]
async fn the_newest_pictures_come_first_and_only_a_handful() {
    let (_host, o, _r, _w) = setup();
    spawn_idle(&o, "login").await;
    let (_, _, wt) = o.worktree_of("w1").unwrap();
    for n in 0..9 {
        std::fs::write(wt.folder.join(format!("s{n}.png")), PNG).unwrap();
        o.observe("w1", &said(&format!("Screenshot at {}/s{n}.png", wt.folder.display())));
    }
    let story = o.thread_story("w1").await.unwrap();
    assert_eq!(story.images.len(), 6);
    assert_eq!(story.images[0].name, "s8.png");
}

#[tokio::test]
async fn a_verdict_rides_on_the_proposal_and_a_new_one_replaces_the_card_without_a_second_proposal() {
    let (host, o, _r, _w) = setup();
    spawn_idle(&o, "login").await;
    commit_in_worktree(&o, "w1", "b.txt", "b\n");
    call(&o, "propose_merge", json!({"id": "w1", "summary": "Adds b"})).await.unwrap();
    let proposals = || host.events_for("s1").into_iter().filter_map(|e| if let UiEvent::MergeProposed { verdict, summary, .. } = e { Some((summary, verdict)) } else { None }).collect::<Vec<_>>();
    assert_eq!(proposals(), [("Adds b".to_string(), None)]);
    // Asked again with nothing new: still the one card.
    assert!(call(&o, "propose_merge", json!({"id": "w1", "summary": "Adds b"})).await.unwrap().contains("Already waiting"));
    assert_eq!(proposals().len(), 1);
    // Only the verdict is new: the card is drawn again with it, not left without.
    let reply = call(&o, "propose_merge", json!({"id": "w1", "summary": "Adds b", "verdict": "Reviewed: nothing serious. One small fix already made."})).await.unwrap();
    assert!(!reply.contains("Already waiting"), "{reply}");
    assert_eq!(proposals().last().unwrap().1.as_deref(), Some("Reviewed: nothing serious. One small fix already made."));
    assert_eq!(proposals().len(), 2);
    // Too long, or not a line of words: refused.
    assert!(call(&o, "propose_merge", json!({"id": "w1", "summary": "Adds b", "verdict": "x".repeat(400)})).await.is_err());
}

#[tokio::test]
async fn the_merge_sheet_has_what_changed_the_tests_the_verdict_and_then_what_tidying_up_frees() {
    let (_host, o, _r, _w) = setup();
    spawn_idle(&o, "login").await;
    o.observe("w1", &test_run("cargo", 12, 0));
    commit_in_worktree(&o, "w1", "b.txt", "b\nc\n");
    let (_, _, wt) = o.worktree_of("w1").unwrap();
    std::fs::create_dir_all(wt.folder.join("target")).unwrap();
    std::fs::write(wt.folder.join("target/big.bin"), vec![1u8; 50_000]).unwrap();
    call(&o, "propose_merge", json!({"id": "w1", "summary": "Adds b and c", "verdict": "Reviewed: fine."})).await.unwrap();
    let merge = o.thread_story("w1").await.unwrap().merge.unwrap();
    assert_eq!((merge.state.as_str(), merge.into.as_str(), merge.summary.as_str(), merge.commits), ("open", "main", "Adds b and c", 1));
    assert_eq!(merge.verdict.as_deref(), Some("Reviewed: fine."));
    assert_eq!(merge.files.iter().map(|f| (f.path.as_str(), f.added, f.removed)).collect::<Vec<_>>(), [("b.txt", 2, 0)]);
    // Nothing to tidy until it is merged.
    assert!(o.thread_story("w1").await.unwrap().tidy_bytes.is_none());
    o.approve_merge("w1").await.unwrap();
    let story = o.thread_story("w1").await.unwrap();
    assert_eq!(story.merge.as_ref().unwrap().state, "merged");
    assert!(story.tidy_bytes.is_some_and(|b| b >= 50_000), "{:?}", story.tidy_bytes);
}

fn picture(path: &std::path::Path) {
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::write(path, PNG).unwrap();
}

fn names(shots: &[super::super::story::Shot]) -> Vec<String> {
    shots.iter().map(|s| s.name.clone()).collect()
}

#[test]
fn with_no_worktree_and_no_session_there_is_no_place_a_picture_may_be_in() {
    use super::super::story::shots_of;
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("a.png");
    picture(&file);
    let said = vec![file.display().to_string()];
    let temp = [std::fs::canonicalize(dir.path()).unwrap()];
    // A thread that shares the main folder has no worktree and may have no session yet.
    assert!(shots_of(&said, None, None, &temp).is_empty());
    // An empty or a whole-disk root must not count as "everything is inside it".
    assert!(shots_of(&said, Some(std::path::Path::new("")), None, &temp).is_empty());
    assert!(shots_of(&said, Some(std::path::Path::new("/")), None, &temp).is_empty());
    // An empty session names no scratchpad.
    assert!(shots_of(&said, None, Some(""), &temp).is_empty());
    // And the real thing works.
    assert_eq!(names(&shots_of(&said, Some(dir.path()), None, &temp)), ["a.png"]);
}

#[test]
fn a_scratchpad_is_only_one_under_the_temp_folder_and_named_for_the_threads_own_session() {
    use super::super::story::shots_of;
    let temp = tempfile::tempdir().unwrap();
    let elsewhere = tempfile::tempdir().unwrap();
    let ok = temp.path().join("claude-501").join("proj").join("sess-1").join("scratchpad").join("ok.png");
    let wrong_session = temp.path().join("claude-501").join("proj").join("sess-2").join("scratchpad").join("other.png");
    // The right names, but not under the temp folder: someone's own folders can be named anything.
    let not_temp = elsewhere.path().join("sess-1").join("scratchpad").join("home.png");
    for p in [&ok, &wrong_session, &not_temp] {
        picture(p);
    }
    let said: Vec<String> = [&ok, &wrong_session, &not_temp].iter().map(|p| p.display().to_string()).collect();
    let roots = [std::fs::canonicalize(temp.path()).unwrap()];
    assert_eq!(names(&shots_of(&said, None, Some("sess-1"), &roots)), ["ok.png"]);
}

#[test]
fn a_path_with_spaces_is_found_in_what_a_thread_wrote_even_after_words_that_are_not_a_path() {
    use super::super::story::{shots_of, Story};
    let dir = tempfile::tempdir().unwrap();
    // The real worktrees live under "Application Support".
    let root = dir.path().join("Application Support").join("my work");
    let file = root.join("shots").join("sheet one.png");
    picture(&file);
    let mut story = Story::new();
    story.note(&said(&format!("Saved the sheet to {} for you, see /docs/notes and then {}.", file.display(), root.join("shots").join("two words.png").display())));
    picture(&root.join("shots").join("two words.png"));
    story.note(&said(&format!("Compare with the older /no/such/folder and also {} please", root.join("shots").join("sheet one.png").display())));
    let temp = [std::fs::canonicalize(dir.path()).unwrap()];
    let found = names(&shots_of(&story.shots, Some(&root), None, &temp));
    assert!(found.contains(&"sheet one.png".to_string()), "{found:?}");
    assert!(found.contains(&"two words.png".to_string()), "{found:?}");
}

#[test]
fn a_picture_that_is_overwritten_gets_a_new_id_and_what_is_sent_is_checked_as_read() {
    use super::super::story::shots_of;
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("shot.png");
    picture(&file);
    let said = vec![file.display().to_string()];
    let temp = [std::fs::canonicalize(dir.path()).unwrap()];
    let before = shots_of(&said, Some(dir.path()), None, &temp);
    let mut longer = PNG.to_vec();
    longer.extend_from_slice(&[1, 2, 3]);
    std::fs::write(&file, longer).unwrap();
    let after = shots_of(&said, Some(dir.path()), None, &temp);
    assert_ne!(before[0].id, after[0].id);
    // A file that stops being a picture between the list and the read is not sent.
    std::fs::write(&file, b"not a picture any more").unwrap();
    assert!(shots_of(&said, Some(dir.path()), None, &temp).is_empty());
}

#[tokio::test]
async fn a_picture_a_thread_swaps_for_a_link_after_the_story_listed_it_is_not_sent() {
    let (_host, o, _r, outside) = setup();
    spawn_idle(&o, "login").await;
    let (_, _, wt) = o.worktree_of("w1").unwrap();
    let file = wt.folder.join("shot.png");
    picture(&file);
    o.observe("w1", &said(&format!("Saved {}", file.display())));
    let story = o.thread_story("w1").await.unwrap();
    let id = story.images[0].id.clone();
    assert!(o.thread_picture("w1", &id).await.is_ok());
    let secret = outside.path().join("secret.png");
    picture(&secret);
    std::fs::remove_file(&file).unwrap();
    std::os::unix::fs::symlink(&secret, &file).unwrap();
    assert!(o.thread_picture("w1", &id).await.is_err());
}

#[tokio::test]
async fn a_verdict_with_text_that_reverses_or_hides_is_refused_like_one_with_a_newline() {
    let (_host, o, _r, _w) = setup();
    spawn_idle(&o, "login").await;
    commit_in_worktree(&o, "w1", "b.txt", "b\n");
    for bad in ["Reviewed \u{202e}fine", "Re\u{200b}viewed", "two\nlines"] {
        assert!(call(&o, "propose_merge", json!({"id": "w1", "summary": "Adds b", "verdict": bad})).await.is_err(), "{bad:?}");
    }
}

#[tokio::test]
async fn what_tidying_up_frees_is_counted_once_however_often_the_story_is_asked_for() {
    let (_host, o, _r, _w) = setup();
    spawn_idle(&o, "login").await;
    commit_in_worktree(&o, "w1", "b.txt", "b\n");
    let (_, _, wt) = o.worktree_of("w1").unwrap();
    std::fs::create_dir_all(wt.folder.join("target")).unwrap();
    std::fs::write(wt.folder.join("target/big.bin"), vec![1u8; 50_000]).unwrap();
    call(&o, "propose_merge", json!({"id": "w1", "summary": "Adds b"})).await.unwrap();
    o.approve_merge("w1").await.unwrap();
    let first = o.thread_story("w1").await.unwrap().tidy_bytes.unwrap();
    // Walking the tree again would see this; the count taken is the one kept.
    std::fs::write(wt.folder.join("target/more.bin"), vec![1u8; 70_000]).unwrap();
    assert_eq!(o.thread_story("w1").await.unwrap().tidy_bytes, Some(first));
}

async fn token_of(o: &Arc<Orchestra>) -> String {
    o.thread_story("w1").await.unwrap().merge.unwrap().token
}

#[tokio::test]
async fn the_phones_merge_asks_to_confirm_where_the_macs_button_does_and_not_elsewhere() {
    let (_host, o, _r, _w) = setup();
    proposed_worker(&o).await;
    // Never ran: the Mac's button merges with no question, and so does the phone's (and the story says nothing needs confirming).
    let merge = o.thread_story("w1").await.unwrap().merge.unwrap();
    assert!(merge.tests.as_ref().is_some_and(|t| !t.running && t.last.is_none() && t.confirm.is_none()), "{merge:?}");
    // A run that failed on this very branch: confirm, and the phone's merge is refused without a yes.
    o.run_merge_tests("w1", sh("echo broke; exit 2")).await.unwrap();
    let tests = o.thread_story("w1").await.unwrap().merge.unwrap().tests.unwrap();
    assert_eq!((tests.last.as_deref(), tests.stale, tests.confirm.as_deref()), (Some("failed"), false, Some("failed")));
    let token = token_of(&o).await;
    let refused = o.approve_merge_from_phone("w1", &token, false).await.unwrap_err();
    assert!(refused.contains("tests failed"), "{refused}");
    assert_eq!(o.thread_story("w1").await.unwrap().merge.unwrap().state, "open", "nothing was merged");
    // The branch moves on: the failure no longer describes it, and the Mac's button would not ask.
    commit_in_worktree(&o, "w1", "c.txt", "c\n");
    let tests = o.thread_story("w1").await.unwrap().merge.unwrap().tests.unwrap();
    assert_eq!((tests.stale, tests.confirm), (true, None));
}

#[tokio::test]
async fn the_phones_merge_over_failed_tests_goes_through_once_it_says_yes() {
    let (_host, o, repo, _w) = setup();
    proposed_worker(&o).await;
    o.run_merge_tests("w1", sh("exit 2")).await.unwrap();
    let token = token_of(&o).await;
    o.approve_merge_from_phone("w1", &token, true).await.unwrap();
    assert_eq!(o.thread_story("w1").await.unwrap().merge.unwrap().state, "merged");
    assert!(repo.path().join("b.txt").is_file());
}

#[tokio::test]
async fn the_phones_merge_is_refused_while_the_tests_run_unless_it_says_yes() {
    let (_host, o, _r, _w) = setup();
    proposed_worker(&o).await;
    let slow = tokio::spawn({
        let o = o.clone();
        async move { o.run_merge_tests("w1", sh("sleep 30")).await }
    });
    for _ in 0..200 {
        if o.merge_tests_info("w1").await.unwrap().running.is_some() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(25)).await;
    }
    let tests = o.thread_story("w1").await.unwrap().merge.unwrap().tests.unwrap();
    assert_eq!((tests.running, tests.confirm.as_deref()), (true, Some("running")));
    let token = token_of(&o).await;
    let refused = o.approve_merge_from_phone("w1", &token, false).await.unwrap_err();
    assert!(refused.contains("still running"), "{refused}");
    // Yes: merges, and the tests it was racing are stopped as the Mac's button stops them.
    o.approve_merge_from_phone("w1", &token, true).await.unwrap();
    assert!(slow.await.unwrap().unwrap().is_none());
}

#[tokio::test]
async fn the_phones_merge_names_the_proposal_it_showed_and_a_proposal_made_again_is_refused() {
    let (_host, o, _r, _w) = setup();
    proposed_worker(&o).await;
    let shown = token_of(&o).await;
    // The coordinator proposes again with the thread's newer work while the sheet is open.
    commit_in_worktree(&o, "w1", "c.txt", "c\n");
    call(&o, "propose_merge", json!({"id": "w1", "summary": "x and c"})).await.unwrap();
    let now = token_of(&o).await;
    assert_ne!(shown, now);
    let refused = o.approve_merge_from_phone("w1", &shown, true).await.unwrap_err();
    assert!(refused.contains("changed while you looked"), "{refused}");
    assert!(o.approve_merge_from_phone("w1", "", true).await.is_err());
    // Nothing was merged, and the proposal it shows now is approved by its own name.
    assert_eq!(o.thread_story("w1").await.unwrap().merge.unwrap().state, "open");
    o.approve_merge_from_phone("w1", &now, false).await.unwrap();
    assert_eq!(o.thread_story("w1").await.unwrap().merge.unwrap().state, "merged");
}

#[tokio::test]
async fn the_phones_merge_is_refused_for_a_thread_with_no_proposal_open_or_one_already_merged() {
    let (_host, o, _r, _w) = setup();
    spawn_idle(&o, "login").await;
    assert!(o.approve_merge_from_phone("w1", "00aa", true).await.is_err());
    assert!(o.approve_merge_from_phone("w9", "00aa", true).await.is_err());
    commit_in_worktree(&o, "w1", "b.txt", "b\n");
    call(&o, "propose_merge", json!({"id": "w1", "summary": "x"})).await.unwrap();
    let token = token_of(&o).await;
    o.approve_merge_from_phone("w1", &token, false).await.unwrap();
    let again = o.approve_merge_from_phone("w1", &token, true).await.unwrap_err();
    assert!(again.contains("no merge proposal"), "{again}");
}

#[tokio::test]
async fn tests_that_start_after_the_question_was_put_still_stop_an_unconfirmed_merge() {
    let (_host, o, _r, _w) = setup();
    proposed_worker(&o).await;
    let token = token_of(&o).await;
    // The question was put while nothing ran (so no yes was asked for); a run begins before the merge does.
    let slow = tokio::spawn({
        let o = o.clone();
        async move { o.run_merge_tests("w1", sh("sleep 30")).await }
    });
    for _ in 0..200 {
        if o.merge_tests_info("w1").await.unwrap().running.is_some() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(25)).await;
    }
    // The check at the start of the merge itself (not only the phone's earlier question) refuses, and changes nothing.
    let refused = o.begin_merge("w1", Some(&token), false).unwrap_err();
    assert!(refused.contains("still running"), "{refused}");
    assert_eq!(o.thread_story("w1").await.unwrap().merge.unwrap().token, token, "still proposed, same proposal");
    let refused = o.approve_merge_of("w1", Some(&token), false).await.unwrap_err();
    assert!(refused.contains("still running"), "{refused}");
    o.cancel_merge_tests("w1");
    assert!(slow.await.unwrap().unwrap().is_none());
}

#[tokio::test]
async fn a_phone_merge_that_cannot_tell_the_tests_state_is_refused_and_not_waved_through() {
    let (_host, o, _r, _w) = setup();
    assert!(o.approve_merge_from_phone("w9", "00aa", false).await.is_err());
    // A thread sharing the main folder has no branch to merge.
    spawn_idle(&o, "login").await;
    assert!(o.approve_merge_from_phone("w1", "00aa", false).await.is_err());
}

#[tokio::test]
async fn what_tidying_up_frees_is_counted_again_when_the_thread_is_merged_a_second_time() {
    let (_host, o, _r, _w) = setup();
    spawn_idle(&o, "login").await;
    commit_in_worktree(&o, "w1", "b.txt", "b\n");
    let (_, _, wt) = o.worktree_of("w1").unwrap();
    std::fs::create_dir_all(wt.folder.join("target")).unwrap();
    std::fs::write(wt.folder.join("target/big.bin"), vec![1u8; 50_000]).unwrap();
    call(&o, "propose_merge", json!({"id": "w1", "summary": "Adds b"})).await.unwrap();
    o.approve_merge("w1").await.unwrap();
    let first = o.thread_story("w1").await.unwrap().tidy_bytes.unwrap();
    // More work, proposed and merged again: not the first count, and none while it waits.
    std::fs::write(wt.folder.join("target/more.bin"), vec![1u8; 70_000]).unwrap();
    commit_in_worktree(&o, "w1", "c.txt", "c\n");
    call(&o, "propose_merge", json!({"id": "w1", "summary": "Adds c"})).await.unwrap();
    assert!(o.thread_story("w1").await.unwrap().tidy_bytes.is_none());
    o.approve_merge("w1").await.unwrap();
    let second = o.thread_story("w1").await.unwrap().tidy_bytes.unwrap();
    assert!(second >= first + 70_000, "{first} then {second}");
}

#[tokio::test]
async fn nothing_is_offered_to_free_once_the_threads_folder_is_gone() {
    let (_host, o, _r, _w) = setup();
    spawn_idle(&o, "login").await;
    commit_in_worktree(&o, "w1", "b.txt", "b\n");
    let (_, _, wt) = o.worktree_of("w1").unwrap();
    std::fs::create_dir_all(wt.folder.join("target")).unwrap();
    std::fs::write(wt.folder.join("target/big.bin"), vec![1u8; 50_000]).unwrap();
    call(&o, "propose_merge", json!({"id": "w1", "summary": "Adds b"})).await.unwrap();
    o.approve_merge("w1").await.unwrap();
    assert!(o.thread_story("w1").await.unwrap().tidy_bytes.is_some());
    std::fs::remove_dir_all(&wt.root).unwrap();
    assert!(o.thread_story("w1").await.unwrap().tidy_bytes.is_none());
}

#[tokio::test]
async fn the_merge_itself_stops_over_a_failed_run_that_the_question_before_it_did_not_see() {
    let (_host, o, _r, _w) = setup();
    proposed_worker(&o).await;
    let token = token_of(&o).await;
    // The run failed after the phone looked (or the check before it saw nothing): the merge's own start asks again.
    o.run_merge_tests("w1", sh("echo broke; exit 2")).await.unwrap();
    let refused = o.approve_merge_of("w1", Some(&token), false).await.unwrap_err();
    assert!(refused.contains("tests failed"), "{refused}");
    // Nothing was merged or left half way: it is still the same open proposal, and a yes merges it.
    assert_eq!(o.thread_story("w1").await.unwrap().merge.unwrap().state, "open");
    o.approve_merge_of("w1", Some(&token), true).await.unwrap();
}

#[tokio::test]
async fn a_card_drawn_again_with_a_new_verdict_has_another_token() {
    let (_host, o, _r, _w) = setup();
    proposed_worker(&o).await;
    let before = token_of(&o).await;
    call(&o, "propose_merge", json!({"id": "w1", "summary": "Adds b", "verdict": "Looks safe to merge"})).await.unwrap();
    let after = token_of(&o).await;
    assert_ne!(before, after);
    let refused = o.approve_merge_from_phone("w1", &before, true).await.unwrap_err();
    assert!(refused.contains("changed while you looked"), "{refused}");
    o.approve_merge_from_phone("w1", &after, true).await.unwrap();
}

#[tokio::test]
async fn the_files_of_a_story_are_the_threads_own_work_not_the_difference_from_a_branch_that_is_elsewhere() {
    let (_host, o, repo, _w) = setup();
    // The project's checkout sits on a detached commit well ahead of `main` (so the thread has no branch it started on)...
    git(repo.path(), &["checkout", "-q", "-b", "ahead"]);
    for n in 0..5 {
        std::fs::write(repo.path().join(format!("big{n}.txt")), "x\n".repeat(100)).unwrap();
        git(repo.path(), &["add", "-A"]);
        git(repo.path(), &["commit", "-q", "-m", &format!("big{n}")]);
    }
    git(repo.path(), &["checkout", "-q", "--detach"]);
    spawn_idle(&o, "login").await;
    commit_in_worktree(&o, "w1", "mine.txt", "one\ntwo\n");
    // ...and then the checkout goes back to a `main` that never had them: against that, the thread would own all of it.
    git(repo.path(), &["checkout", "-q", "main"]);
    let story = o.thread_story("w1").await.unwrap();
    assert_eq!((story.files_changed, story.added, story.removed), (Some(1), Some(2), Some(0)), "{story:?}");
}

#[tokio::test]
async fn a_test_run_that_counted_nothing_is_left_out_of_the_story_and_does_not_hide_an_earlier_count() {
    let (_host, o, _r, _w) = setup();
    spawn_idle(&o, "login").await;
    o.observe("w1", &test_run("swift", 0, 0));
    assert!(o.thread_story("w1").await.unwrap().tests.is_empty());
    o.observe("w1", &test_run("swift", 30, 0));
    o.observe("w1", &test_run("swift", 0, 0));
    let tests = o.thread_story("w1").await.unwrap().tests;
    assert_eq!(tests.iter().map(|t| (t.framework.as_str(), t.passed)).collect::<Vec<_>>(), [("swift", 30)]);
}

#[tokio::test]
async fn a_worktree_reset_onto_newer_work_counts_only_what_the_thread_did_after_it() {
    let (_host, o, repo, _w) = setup();
    spawn_idle(&o, "login").await;
    // The remote's main moved on well past where the thread started (and the project's own `main` did not follow)...
    git(repo.path(), &["checkout", "-q", "-b", "newer"]);
    for n in 0..5 {
        std::fs::write(repo.path().join(format!("big{n}.txt")), "x\n".repeat(100)).unwrap();
        git(repo.path(), &["add", "-A"]);
        git(repo.path(), &["commit", "-q", "-m", &format!("big{n}")]);
    }
    git(repo.path(), &["checkout", "-q", "main"]);
    git(repo.path(), &["update-ref", "refs/remotes/origin/main", "refs/heads/newer"]);
    git(repo.path(), &["symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main"]);
    git(repo.path(), &["remote", "add", "origin", "https://example.invalid/x.git"]);
    // ...and the thread's worktree was reset onto it, then did a little work.
    let (_, _, wt) = o.worktree_of("w1").unwrap();
    git(&wt.folder, &["reset", "-q", "--hard", "refs/remotes/origin/main"]);
    commit_in_worktree(&o, "w1", "mine.txt", "one\ntwo\n");
    let story = o.thread_story("w1").await.unwrap();
    assert_eq!((story.files_changed, story.added, story.removed), (Some(1), Some(2), Some(0)), "{story:?}");
}
