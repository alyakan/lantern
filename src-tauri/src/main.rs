// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // A heavy job's stand-in (see turns/). Looked for first and only as the first argument, so nothing in the tool's own
    // arguments after it can make this a permission helper; `args_os`, as they need not be text.
    if std::env::args_os().nth(1).is_some_and(|a| a == lantern_lib::turns::ARG) {
        std::process::exit(lantern_lib::turns::main(std::env::args_os().skip(2).collect()));
    }
    if std::env::args().any(|a| a == "--permission-helper") {
        let socket = std::env::var("LANTERN_SOCKET").ok();
        let offer = lantern_lib::permission::catalogue::Offer::from_env();
        let _ = lantern_lib::permission::helper::run_helper_as(std::io::BufReader::new(std::io::stdin()), std::io::stdout().lock(), socket.as_deref(), offer);
        return;
    }
    lantern_lib::run()
}
