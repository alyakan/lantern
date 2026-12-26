# Why this copy is here

This is tauri-runtime-wry 2.12.0 from crates.io with one change: `src/lantern.rs`, called where a page's request is answered in
`src/lib.rs` (and `tokio` in `Cargo.toml` for it). `[patch.crates-io]` in Lantern's `Cargo.toml` puts it in place.

Without it, anything that holds up the main thread takes the phone and the chats down with it: Tauri answers the window from
its tokio workers, and WebKit makes each of them wait for the main thread. On 26 December 2026 macOS never came back from
redrawing the menu bar item, and nothing in Lantern answered until it was killed.

When Tauri is updated, copy the new version of the crate here and make the same change (a test in `src/quit.rs` fails if the
copy is no longer the one in use), or delete this folder if Tauri no longer answers from its workers.
