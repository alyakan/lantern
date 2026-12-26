//! Waiting for the chats to stop while Lantern quits, without freezing it.
//!
//! macOS asks the app to go on the main thread, and the chats are stopped on tokio's workers. A worker answering the window
//! waits for the main thread (WebKit's `didReceiveData` runs its check there), so a main thread that only waits for the
//! workers can wait forever: with every worker held that way, nothing is left to stop the chats, and Lantern stays frozen
//! half way through quitting. So the main thread keeps turning its run loop while it waits, and never waits without an end.

use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender, TryRecvError};
use std::time::{Duration, Instant};

/// How long stopping the chats may take. One claude that won't go is killed after about 7 seconds (see
/// `ClaudeSession::stop`), and they stop together.
pub const STOP_WAIT: Duration = Duration::from_secs(15);
/// When Lantern goes whatever the main thread is stuck in: later than STOP_WAIT, so it only counts if that didn't end.
pub const GIVE_UP: Duration = Duration::from_secs(25);

/// Waits until `done` is told (or its sender is gone), calling `turn` over and over, for `limit` at most. Whether it was done.
pub fn wait_turning(done: &Receiver<()>, limit: Duration, mut turn: impl FnMut()) -> bool {
    let started = Instant::now();
    loop {
        match done.try_recv() {
            Ok(()) | Err(TryRecvError::Disconnected) => return true,
            Err(TryRecvError::Empty) if started.elapsed() >= limit => return false,
            Err(TryRecvError::Empty) => turn(),
        }
    }
}

/// Lets this thread's run loop do what is waiting on it, for a moment.
#[cfg(target_os = "macos")]
pub fn turn_run_loop() {
    use std::ffi::c_void;
    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        static kCFRunLoopDefaultMode: *const c_void;
        fn CFRunLoopRunInMode(mode: *const c_void, seconds: f64, return_after_source_handled: u8) -> i32;
    }
    /// kCFRunLoopRunFinished: nothing to wait on, so it came straight back.
    const FINISHED: i32 = 1;
    // SAFETY: runs the calling thread's own run loop, in a mode that always exists.
    if unsafe { CFRunLoopRunInMode(kCFRunLoopDefaultMode, 0.02, 1) } == FINISHED {
        std::thread::sleep(Duration::from_millis(10));
    }
}

#[cfg(not(target_os = "macos"))]
pub fn turn_run_loop() {
    std::thread::sleep(Duration::from_millis(10));
}

/// Calls `give_up` after `limit`, on a thread of its own, unless what it returns is dropped first.
#[must_use]
pub fn watchdog(limit: Duration, give_up: impl FnOnce() + Send + 'static) -> Sender<()> {
    let (alive, gone) = std::sync::mpsc::channel::<()>();
    std::thread::spawn(move || {
        if gone.recv_timeout(limit) == Err(RecvTimeoutError::Timeout) {
            give_up();
        }
    });
    alive
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;

    /// What WebKit's `callOnMainRunLoopAndWait` does: runs something on another thread's run loop, and blocks until it ran.
    #[cfg(target_os = "macos")]
    mod run_loop {
        use std::ffi::c_void;
        use std::sync::mpsc::{channel, Sender};
        type Ref = *const c_void;

        #[repr(C)]
        struct Context {
            version: isize,
            info: *mut c_void,
            others: [Ref; 7],
            perform: extern "C" fn(*mut c_void),
        }
        #[link(name = "CoreFoundation", kind = "framework")]
        extern "C" {
            static kCFRunLoopCommonModes: Ref;
            fn CFRunLoopGetCurrent() -> Ref;
            fn CFRunLoopSourceCreate(allocator: Ref, order: isize, context: *mut Context) -> Ref;
            fn CFRunLoopAddSource(run_loop: Ref, source: Ref, mode: Ref);
            fn CFRunLoopSourceSignal(source: Ref);
            fn CFRunLoopSourceInvalidate(source: Ref);
            fn CFRunLoopWakeUp(run_loop: Ref);
            fn CFRetain(object: Ref) -> Ref;
            fn CFRelease(object: Ref);
        }

        #[derive(Clone, Copy)]
        pub struct Loop(Ref);
        // A run loop may be given sources and woken from any thread.
        unsafe impl Send for Loop {}

        /// This thread's, kept for the rest of the test run.
        pub fn current() -> Loop {
            Loop(unsafe { CFRetain(CFRunLoopGetCurrent()) })
        }

        extern "C" fn ran(info: *mut c_void) {
            let _ = unsafe { &*(info as *const Sender<()>) }.send(());
        }

        impl Loop {
            pub fn call_and_wait(self) {
                let (tx, rx) = channel::<()>();
                let info = Box::into_raw(Box::new(tx));
                let mut context = Context { version: 0, info: info.cast(), others: [std::ptr::null(); 7], perform: ran };
                unsafe {
                    let source = CFRunLoopSourceCreate(std::ptr::null(), 0, &mut context);
                    CFRunLoopAddSource(self.0, source, kCFRunLoopCommonModes);
                    CFRunLoopSourceSignal(source);
                    CFRunLoopWakeUp(self.0);
                    // Bounded only so the test that shows the freeze can end.
                    let _ = rx.recv_timeout(std::time::Duration::from_secs(20));
                    CFRunLoopSourceInvalidate(source);
                    CFRelease(source);
                    // `info` is left: the source may be in its callback on the other thread.
                }
            }
        }
    }

    /// Quits as Lantern does while every worker is answering the window: whether the chats' stopping ended.
    #[cfg(target_os = "macos")]
    fn quit_with_busy_workers(limit: Duration, turn: impl FnMut()) -> bool {
        let runtime = tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build().unwrap();
        let main = run_loop::current();
        let (busy, all_busy) = mpsc::channel();
        for _ in 0..2 {
            let busy = busy.clone();
            runtime.spawn(async move {
                busy.send(()).unwrap();
                main.call_and_wait();
            });
        }
        for _ in 0..2 {
            all_busy.recv().unwrap();
        }
        let (tx, done) = mpsc::channel();
        runtime.spawn(async move {
            tokio::time::sleep(Duration::from_millis(5)).await;
            let _ = tx.send(());
        });
        let ended = wait_turning(&done, limit, turn);
        runtime.shutdown_background();
        ended
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn quitting_ends_while_every_worker_waits_for_the_main_thread() {
        assert!(quit_with_busy_workers(Duration::from_secs(10), turn_run_loop));
    }

    /// The freeze of 2026-12-26: a main thread that only waits never lets the workers go.
    #[cfg(target_os = "macos")]
    #[test]
    fn only_waiting_for_the_workers_never_ends() {
        assert!(!quit_with_busy_workers(Duration::from_millis(500), || std::thread::sleep(Duration::from_millis(5))));
    }

    #[test]
    fn a_stop_that_never_ends_is_left_after_its_limit() {
        let (_kept, done) = mpsc::channel();
        let started = Instant::now();
        assert!(!wait_turning(&done, Duration::from_millis(100), turn_run_loop));
        assert!(started.elapsed() < Duration::from_secs(5));
    }

    #[test]
    fn a_stop_that_panicked_counts_as_over() {
        let (tx, done) = mpsc::channel::<()>();
        drop(tx);
        assert!(wait_turning(&done, Duration::from_secs(5), turn_run_loop));
    }

    #[test]
    fn the_watchdog_gives_up_only_when_quitting_did_not_end() {
        let (tx, gave_up) = mpsc::channel();
        let stuck = watchdog(Duration::from_millis(50), move || tx.send(()).unwrap());
        assert!(gave_up.recv_timeout(Duration::from_secs(5)).is_ok());
        drop(stuck);

        let (tx, gave_up) = mpsc::channel::<()>();
        let ended = watchdog(Duration::from_millis(300), move || tx.send(()).unwrap());
        drop(ended);
        // Its sender goes without a word once the watchdog is called off.
        assert_eq!(gave_up.recv_timeout(Duration::from_secs(5)), Err(RecvTimeoutError::Disconnected));
    }

    /// Cargo only warns when a patch stops applying (after a Tauri update), and the freeze would be back.
    #[test]
    fn the_copy_of_tauri_runtime_wry_that_answers_off_the_workers_is_the_one_in_use() {
        let lock = include_str!("../Cargo.lock");
        let entries: Vec<_> = lock.split("[[package]]").filter(|p| p.contains("name = \"tauri-runtime-wry\"")).collect();
        assert_eq!(entries.len(), 1);
        assert!(!entries[0].contains("source ="), "it comes from crates.io: see vendor/tauri-runtime-wry/LANTERN.md");
    }
}
