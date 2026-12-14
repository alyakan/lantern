//! What Lantern forgets of the environment it was opened with.
//!
//! Lantern is often opened by a Claude Code chat (an install script it ran, `open` in a terminal chat), and macOS hands the
//! new app that chat's whole environment. Every claude Lantern starts would then inherit it: the chat's
//! `CLAUDE_CONFIG_DIR` puts each chat on the default login onto that chat's account instead, and its session id, pid and
//! messaging socket make claude think it runs inside that chat. So when Lantern was opened from a Claude Code session
//! (`CLAUDECODE` is set) it drops every `CLAUDE*` variable at launch, before anything is started. Opened from the Dock or
//! Finder none of them are there; one the user set on purpose (a `CLAUDE_CONFIG_DIR` in a plain terminal) is kept.

/// The variables to drop from `vars` (name, value): every `CLAUDE*` one when `CLAUDECODE` says they came from a chat, else none.
pub fn inherited_from_a_chat<'a>(vars: impl IntoIterator<Item = (&'a str, &'a str)>) -> Vec<String> {
    let claude: Vec<&str> = vars.into_iter().map(|(k, _)| k).filter(|k| k.starts_with("CLAUDE")).collect();
    if !claude.contains(&"CLAUDECODE") {
        return Vec::new();
    }
    claude.into_iter().map(str::to_string).collect()
}

/// Drops from Lantern's own environment what a Claude Code chat that opened it left there. Call it first thing, before any
/// thread starts (setting the environment while another thread reads it is unsound).
pub fn forget_the_chat_that_opened_lantern() {
    let vars: Vec<(String, String)> = std::env::vars_os().filter_map(|(k, v)| Some((k.into_string().ok()?, v.into_string().unwrap_or_default()))).collect();
    for k in inherited_from_a_chat(vars.iter().map(|(k, v)| (k.as_str(), v.as_str()))) {
        std::env::remove_var(k);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn opened_from_a_chat_every_claude_variable_goes() {
        let vars = [
            ("CLAUDECODE", "1"),
            ("CLAUDE_CONFIG_DIR", "/accounts/personal"),
            ("CLAUDE_CODE_SESSION_ID", "abc"),
            ("CLAUDE_PID", "42"),
            ("CLAUDE_CODE_ENTRYPOINT", "sdk-cli"),
            ("PATH", "/usr/bin"),
            ("HOME", "/Users/me"),
            ("ANTHROPIC_BASE_URL", "http://x"),
        ];
        let mut gone = inherited_from_a_chat(vars);
        gone.sort();
        assert_eq!(gone, ["CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT", "CLAUDE_CODE_SESSION_ID", "CLAUDE_CONFIG_DIR", "CLAUDE_PID"]);
    }

    #[test]
    fn opened_by_the_user_a_chosen_claude_folder_stays() {
        assert!(inherited_from_a_chat([("CLAUDE_CONFIG_DIR", "/my/claude"), ("PATH", "/usr/bin")]).is_empty());
        assert!(inherited_from_a_chat([("PATH", "/usr/bin")]).is_empty());
    }
}
