//! Lantern's one change to this crate (see LANTERN.md).

/// Sends a page its answer without holding up a tokio worker.
///
/// WebKit takes an answer on the main thread, and the thread that gives it waits until then. Tauri gives a command's answer on
/// the worker that ran the command, so while the main thread is stuck each open command holds one worker, and soon none is
/// left for anything else in the app. A blocking thread waits instead.
pub(crate) fn answer(send: impl FnOnce() + Send + 'static) {
  #[cfg(target_os = "macos")]
  if objc2::MainThreadMarker::new().is_none() {
    if let Ok(runtime) = tokio::runtime::Handle::try_current() {
      runtime.spawn_blocking(send);
      return;
    }
  }
  send()
}
