//! When a thread's turn ending tells its coordinator, and when it only updates the thread's own line (see `Orchestra::observe`).

use super::*;

fn job(id: &str, kind: &str) -> crate::ui_event::BackgroundTask {
    crate::ui_event::BackgroundTask { id: id.into(), task_type: kind.into(), description: format!("{kind} {id}") }
}

fn jobs(list: &[(&str, &str)]) -> UiEvent {
    UiEvent::BackgroundTasks { tasks: list.iter().map(|(id, kind)| job(id, kind)).collect() }
}

fn said(text: &str) -> UiEvent {
    UiEvent::AssistantText { parent: None, block_id: "b".into(), text: text.into() }
}

fn tool() -> UiEvent {
    UiEvent::ToolStarted { parent: None, tool_use_id: "t".into(), name: "Bash".into(), summary: "cargo build".into() }
}

fn hook_says(text: &str) -> UiEvent {
    UiEvent::UserText { text: format!("{}{text}\n", crate::hooks::STOP_PREFIX), at: None, sent_by: None, images: 0 }
}

#[tokio::test]
async fn a_turn_parked_on_a_background_command_tells_the_coordinator_nothing_but_still_looks_parked() {
    let (host, o, _r, _w) = setup_with(|host| Orchestra::with_held_grace(host, Duration::from_millis(500)));
    spawn(&o, "a").await;
    o.observe("w1", &jobs(&[("b1", "local_bash")]));
    o.observe("w1", &done("Waiting for the build."));
    assert!(host.wakes().is_empty(), "{:?}", host.wakes());
    assert!(o.is_parked("w1"));
    let list = call(&o, "list_threads", json!({})).await.unwrap();
    assert!(list.contains("parked"), "{list}");
    // The job reports and claude goes on by itself: that turn's end is the one told, once.
    o.observe("w1", &jobs(&[]));
    o.observe("w1", &said("The build passed."));
    assert!(!o.is_parked("w1"));
    o.observe("w1", &done("Built and tested."));
    let wakes = host.wakes();
    assert_eq!(wakes.len(), 1, "{wakes:?}");
    assert!(wakes[0].ends_with("\"Built and tested.\"]"), "{wakes:?}");
}

#[tokio::test]
async fn a_real_ending_with_no_job_pending_tells_the_coordinator_once() {
    let (host, o, _r, _w) = setup();
    spawn(&o, "a").await;
    o.observe("w1", &done("Added the form. All green."));
    assert_eq!(host.wakes().len(), 1, "{:?}", host.wakes());
}

#[tokio::test]
async fn a_parked_turn_whose_job_ends_with_nothing_after_it_is_told_once_when_the_job_ends() {
    let (host, o, _r, _w) = setup();
    spawn(&o, "a").await;
    o.observe("w1", &jobs(&[("b1", "local_bash")]));
    o.observe("w1", &done("Waiting for the build."));
    o.observe("w1", &jobs(&[]));
    o.observe("w1", &jobs(&[]));
    let wakes = host.wakes();
    assert_eq!(wakes.len(), 1, "{wakes:?}");
    assert!(wakes[0].ends_with("\"Waiting for the build.\"]"), "{wakes:?}");
}

#[tokio::test]
async fn a_turn_that_only_answers_a_stop_hook_tells_nobody_and_keeps_the_real_closing_message() {
    let (host, o, _r, _w) = setup();
    spawn(&o, "a").await;
    o.observe("w1", &said("Added the form."));
    o.observe("w1", &done("Added the form."));
    assert_eq!(host.wakes().len(), 1, "{:?}", host.wakes());
    // The hook's reminder starts a turn of its own, which says it has nothing to save.
    o.observe("w1", &hook_says("Before you finish: save what you learned."));
    o.observe("w1", &said("Nothing to save."));
    o.observe("w1", &done("Nothing to save."));
    assert_eq!(host.wakes().len(), 1, "{:?}", host.wakes());
    let list = call(&o, "list_threads", json!({})).await.unwrap();
    assert!(list.contains("latest: Added the form") && !list.contains("Nothing to save"), "{list}");
    // The turn after that is an ordinary one.
    o.observe("w1", &said("One more thing."));
    o.observe("w1", &done("One more thing, done."));
    assert_eq!(host.wakes().len(), 2, "{:?}", host.wakes());
}

#[tokio::test]
async fn a_stop_hook_inside_the_turn_that_did_the_work_tells_the_work_not_the_reply() {
    let (host, o, _r, _w) = setup();
    spawn(&o, "a").await;
    o.observe("w1", &tool());
    o.observe("w1", &said("Added the form and its tests."));
    o.observe("w1", &hook_says("Before you finish: save what you learned."));
    o.observe("w1", &said("Nothing to save."));
    o.observe("w1", &done("Nothing to save."));
    let wakes = host.wakes();
    assert_eq!(wakes.len(), 1, "{wakes:?}");
    assert!(wakes[0].ends_with("\"Added the form and its tests.\"]"), "{wakes:?}");
}

#[tokio::test]
async fn a_hook_reply_parked_on_a_job_is_still_parked_and_tells_nobody() {
    let (host, o, _r, _w) = setup();
    spawn(&o, "a").await;
    o.observe("w1", &jobs(&[("b1", "local_bash")]));
    o.observe("w1", &said("Waiting for the build."));
    o.observe("w1", &done("Waiting for the build."));
    o.observe("w1", &hook_says("Save what you learned."));
    o.observe("w1", &said("Nothing to save."));
    o.observe("w1", &done("Nothing to save."));
    assert!(host.wakes().is_empty(), "{:?}", host.wakes());
    assert!(o.is_parked("w1"));
}

#[tokio::test]
async fn a_parked_thread_that_crashes_or_is_stopped_still_tells_the_coordinator() {
    let (host, o, _r, _w) = setup();
    spawn(&o, "a").await;
    spawn(&o, "b").await;
    for id in ["w1", "w2"] {
        o.observe(id, &jobs(&[("b1", "local_bash")]));
        o.observe(id, &done("Waiting for the build."));
    }
    assert!(host.wakes().is_empty());
    o.observe("w1", &UiEvent::SessionEnded { code: Some(1), stderr_tail: String::new() });
    assert_eq!(host.wakes_with("stopped unexpectedly").len(), 1, "{:?}", host.wakes());
    // The user's Stop on a parked thread that then ends its claude.
    o.note_user_stop("w2");
    o.observe("w2", &UiEvent::SessionEnded { code: Some(0), stderr_tail: String::new() });
    assert_eq!(host.wakes_with("the user stopped thread \"b\"").len(), 1, "{:?}", host.wakes());
}

#[tokio::test]
async fn an_error_turn_tells_the_coordinator_even_with_a_job_running() {
    let (host, o, _r, _w) = setup();
    spawn(&o, "a").await;
    o.observe("w1", &jobs(&[("b1", "local_bash")]));
    o.observe("w1", &failed(Some("Build failed.")));
    assert_eq!(host.wakes_with("finished its turn with an error").len(), 1, "{:?}", host.wakes());
}

#[tokio::test]
async fn a_job_left_running_past_a_told_ending_does_not_park_the_turns_after_it() {
    let (host, o, _r, _w) = setup_with(|host| Orchestra::with_park_cap(host, Duration::from_millis(40)));
    spawn(&o, "a").await;
    // A dev server runs for good. The turn that outlived it is told after the cap, and from then on it holds nothing.
    o.observe("w1", &jobs(&[("dev", "local_bash")]));
    o.observe("w1", &done("Started the dev server."));
    assert!(host.wakes().is_empty(), "{:?}", host.wakes());
    until("the cap's note", || host.wakes().len() == 1).await;
    assert!(host.wakes()[0].contains("Started the dev server.") && host.wakes()[0].contains("still running"), "{:?}", host.wakes());
    assert!(!o.is_parked("w1"));
    o.observe("w1", &said("Back at it."));
    o.observe("w1", &done("Fixed the bug."));
    assert_eq!(host.wakes().len(), 2, "{:?}", host.wakes());
    // A new job is a new reason to park.
    o.observe("w1", &jobs(&[("dev", "local_bash"), ("build", "local_bash")]));
    o.observe("w1", &said("Building."));
    o.observe("w1", &done("Waiting for the build."));
    assert_eq!(host.wakes().len(), 2, "{:?}", host.wakes());
}
