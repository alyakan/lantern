//! When a thread's turn ending tells its coordinator, and when it only updates the thread's own line (see `Orchestra::observe`).

use super::*;

fn job(id: &str, kind: &str) -> crate::ui_event::BackgroundTask {
    crate::ui_event::BackgroundTask { id: id.into(), task_type: kind.into(), description: format!("{kind} {id}") }
}

fn jobs(list: &[(&str, &str)]) -> UiEvent {
    UiEvent::BackgroundTasks { tasks: list.iter().map(|(id, kind)| job(id, kind)).collect() }
}

fn said(text: &str) -> UiEvent {
    UiEvent::AssistantText { parent: None, block_id: "b".into(), text: text.into(), at: None }
}

fn tool() -> UiEvent {
    UiEvent::ToolStarted { parent: None, tool_use_id: "t".into(), name: "Bash".into(), summary: "cargo build".into() }
}

fn hook_says(text: &str) -> UiEvent {
    UiEvent::UserText { text: format!("{}{text}\n", crate::hooks::STOP_PREFIX), at: None, sent_by: None, images: 0, record: None }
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

#[tokio::test]
async fn a_turn_that_does_real_work_after_a_stop_hook_is_a_real_ending_and_tells_its_own_result() {
    let (host, o, _r, _w) = setup();
    spawn(&o, "a").await;
    o.observe("w1", &said("Added the form."));
    o.observe("w1", &done("Added the form."));
    assert_eq!(host.wakes().len(), 1, "{:?}", host.wakes());
    // The hook's reminder sends it off to run the tests, and they fail: that is news.
    o.observe("w1", &hook_says("Before you finish: run the tests."));
    o.observe("w1", &tool());
    o.observe("w1", &said("3 tests fail."));
    o.observe("w1", &done("3 tests fail."));
    let wakes = host.wakes();
    assert_eq!(wakes.len(), 2, "{wakes:?}");
    assert!(wakes[1].ends_with("\"3 tests fail.\"]"), "{wakes:?}");
}

#[tokio::test]
async fn work_after_a_stop_hook_tells_the_final_result_and_not_what_it_said_before_the_hook() {
    let (host, o, _r, _w) = setup();
    spawn(&o, "a").await;
    o.observe("w1", &tool());
    o.observe("w1", &said("Added the form."));
    o.observe("w1", &hook_says("Before you finish: run the tests."));
    o.observe("w1", &tool());
    o.observe("w1", &said("Ran them: 3 tests fail."));
    o.observe("w1", &done("Ran them: 3 tests fail."));
    let wakes = host.wakes();
    assert_eq!(wakes.len(), 1, "{wakes:?}");
    assert!(wakes[0].ends_with("\"Ran them: 3 tests fail.\"]"), "{wakes:?}");
    let list = call(&o, "list_threads", json!({})).await.unwrap();
    assert!(list.contains("latest: Ran them: 3 tests fail"), "{list}");
}

#[test]
fn the_park_cap_fires_even_when_the_ending_is_seen_from_outside_a_tokio_runtime() {
    let (host, o, _r, _w) = setup_with(|host| Orchestra::with_park_cap(host, Duration::from_millis(40)));
    let rt = tokio::runtime::Runtime::new().unwrap();
    rt.block_on(spawn(&o, "a"));
    // Events reach the orchestra from threads that are not in a tokio runtime: the cap's timer must still run.
    o.observe("w1", &jobs(&[("dev", "local_bash")]));
    o.observe("w1", &done("Started the dev server."));
    assert!(host.wakes().is_empty(), "{:?}", host.wakes());
    let start = std::time::Instant::now();
    while host.wakes().is_empty() && start.elapsed() < Duration::from_secs(5) {
        std::thread::sleep(Duration::from_millis(20));
    }
    assert_eq!(host.wakes().len(), 1, "{:?}", host.wakes());
    assert!(host.wakes()[0].contains("still running"), "{:?}", host.wakes());
}

#[tokio::test]
async fn stopping_a_parked_thread_tells_the_coordinator_once_and_leaves_nothing_behind_for_its_next_ending() {
    let (host, o, _r, _w) = setup();
    spawn(&o, "a").await;
    o.observe("w1", &jobs(&[("dev", "local_bash")]));
    o.observe("w1", &done("Started the dev server."));
    assert!(o.is_parked("w1"));
    // It is Idle and no turn is going, so no TurnDone will ever come to carry the stop.
    o.note_user_stop("w1");
    assert!(!o.is_parked("w1"));
    assert_eq!(host.wakes_with("the user stopped thread").len(), 1, "{:?}", host.wakes());
    // Its claude ending after that is no second note.
    o.observe("w1", &jobs(&[]));
    assert_eq!(host.wakes().len(), 1, "{:?}", host.wakes());
    // The next real ending is an ordinary one: nothing says the user stopped it.
    o.observe("w1", &said("Restarted by the user."));
    o.observe("w1", &done("Restarted by the user, and the build passes."));
    let wakes = host.wakes();
    assert_eq!(wakes.len(), 2, "{wakes:?}");
    assert!(wakes[1].contains("finished its turn") && !wakes[1].contains("user stopped"), "{wakes:?}");
}

#[tokio::test]
async fn a_stop_with_a_turn_going_is_still_the_turns_own_stop() {
    let (host, o, _r, _w) = setup();
    spawn(&o, "a").await;
    o.observe("w1", &said("Working on it."));
    set_status(&o, "w1", Status::Working);
    o.note_user_stop("w1");
    o.observe("w1", &done("Stopped."));
    assert_eq!(host.wakes_with("the user stopped thread").len(), 1, "{:?}", host.wakes());
}

fn parked_says(host: &Arc<FakeHost>) -> Vec<bool> {
    host.events_for("w1").into_iter().filter_map(|e| if let UiEvent::ThreadParked { parked } = e { Some(parked) } else { None }).collect()
}

#[tokio::test]
async fn the_window_is_told_when_a_thread_is_parked_and_when_it_is_not_any_more() {
    let (host, o, _r, _w) = setup_with(|host| Orchestra::with_park_cap(host, Duration::from_millis(40)));
    spawn(&o, "a").await;
    o.observe("w1", &jobs(&[("dev", "local_bash")]));
    assert!(parked_says(&host).is_empty(), "a running job alone is not a park");
    o.observe("w1", &done("Started the dev server."));
    assert_eq!(parked_says(&host), [true]);
    // The cap runs out: the coordinator is told and it no longer shows as parked, though the server still runs.
    until("the cap", || host.wakes().len() == 1).await;
    until("the window told", || parked_says(&host) == [true, false]).await;
    // Said once per change, not once per event.
    o.observe("w1", &jobs(&[("dev", "local_bash")]));
    o.observe("w1", &jobs(&[("dev", "local_bash")]));
    assert_eq!(parked_says(&host), [true, false]);
}

#[tokio::test]
async fn a_thread_that_goes_on_working_or_is_stopped_is_not_parked_any_more() {
    let (host, o, _r, _w) = setup();
    spawn(&o, "a").await;
    spawn(&o, "b").await;
    for id in ["w1", "w2"] {
        o.observe(id, &jobs(&[("b1", "local_bash")]));
        o.observe(id, &done("Waiting for the build."));
    }
    o.observe("w1", &said("The build passed."));
    assert_eq!(parked_says(&host), [true, false]);
    o.note_user_stop("w2");
    let w2: Vec<bool> = host.events_for("w2").into_iter().filter_map(|e| if let UiEvent::ThreadParked { parked } = e { Some(parked) } else { None }).collect();
    assert_eq!(w2, [true, false]);
}

#[tokio::test]
async fn a_turn_that_used_tools_after_a_stop_hook_and_wrote_nothing_does_not_pass_off_the_old_text_as_its_ending() {
    let (host, o, _r, _w) = setup();
    spawn(&o, "a").await;
    o.observe("w1", &tool());
    o.observe("w1", &said("Added the form."));
    o.observe("w1", &hook_says("Before you finish: run the tests."));
    o.observe("w1", &tool());
    o.observe("w1", &UiEvent::TurnDone { at: None, is_error: false, result: None, cost_usd: None, tokens: None, session_cost_usd: None, session_tokens: 0, duration_ms: None, auth_hint: false, denied: 0, context_window: None });
    let wakes = host.wakes();
    assert_eq!(wakes.len(), 1, "{wakes:?}");
    assert!(wakes[0].contains("(no message)") && !wakes[0].contains("Added the form."), "{wakes:?}");
}

#[tokio::test]
async fn stopping_a_thread_whose_park_the_cap_released_tells_the_coordinator_once_and_its_end_is_quiet() {
    let (host, o, _r, _w) = setup_with(|host| Orchestra::with_park_cap(host, Duration::from_millis(40)));
    spawn(&o, "a").await;
    o.observe("w1", &jobs(&[("dev", "local_bash")]));
    o.observe("w1", &done("Started the dev server."));
    let start = std::time::Instant::now();
    while host.wakes().is_empty() && start.elapsed() < Duration::from_secs(5) {
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    assert_eq!(host.wakes().len(), 1, "{:?}", host.wakes());
    // Told at the cap; now the user stops the dev server's thread: told that once, and its claude ending adds nothing.
    o.note_user_stop("w1");
    assert_eq!(host.wakes_with("the user stopped thread").len(), 1, "{:?}", host.wakes());
    o.observe("w1", &UiEvent::SessionEnded { code: Some(0), stderr_tail: String::new() });
    assert_eq!(host.wakes().len(), 2, "{:?}", host.wakes());
    assert!(host.wakes_with("stopped unexpectedly").is_empty(), "{:?}", host.wakes());
}
