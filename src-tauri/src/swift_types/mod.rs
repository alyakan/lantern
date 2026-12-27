//! The native phone app's protocol types (apple/LanternKit/Sources/LanternProtocol/Generated/), written in Swift from the
//! same Rust types ts-rs writes the React Native app's from. Each type describes itself as JSON Schema (schemars); the
//! emitter turns that into Swift. `cargo test` rewrites the files, and CI fails when what is committed is not what it writes.

mod emit;

use schemars::{JsonSchema, Schema};

use crate::conversations::ConversationConfiguration;
use crate::insights::{Insights, InsightsBar, InsightsChat, InsightsCompare, InsightsCount, InsightsDone, InsightsHabits, InsightsRange, InsightsSavings, InsightsShare, InsightsUsage};
use crate::provider::Capabilities;
use crate::remote::protocol::*;
use crate::ui_event::{ProviderUsage, UsageWindow};

fn root<T: JsonSchema>() -> (String, Schema) {
    (T::schema_name().into_owned(), schemars::schema_for!(T))
}

/// Every type the phone is sent or sends, each with the types it uses in its `$defs`. The list is the TypeScript side's
/// (every type with `#[ts(export)]`); the test below keeps the two the same.
pub(crate) fn protocol_schemas() -> Vec<(String, Schema)> {
    vec![
        root::<ClientMessage>(),
        root::<ServerMessage>(),
        root::<Request>(),
        root::<PairOffer>(),
        root::<Controls>(),
        root::<RemoteImage>(),
        root::<RemoteKnobValue>(),
        root::<RemoteTweakPreview>(),
        root::<RemoteCommand>(),
        root::<RemoteTodo>(),
        root::<RemoteEvent>(),
        root::<ChatStatus>(),
        root::<EarlierPage>(),
        root::<RemoteAgentLoss>(),
        root::<RemoteCloseCheck>(),
        root::<RemoteAgreed>(),
        root::<RemoteChat>(),
        root::<RemoteThreadProgress>(),
        root::<RemoteThreadStory>(),
        root::<RemoteThreadTests>(),
        root::<RemoteThreadImage>(),
        root::<RemoteThreadMerge>(),
        root::<RemoteThreadFile>(),
        root::<RemoteWhen>(),
        root::<RemotePending>(),
        root::<RemoteWorkflow>(),
        root::<RemotePermissions>(),
        root::<RemotePreset>(),
        root::<RemoteProvider>(),
        root::<RemoteAccount>(),
        root::<RemoteAccountPlan>(),
        root::<RemoteModel>(),
        root::<RemoteModels>(),
        root::<RemoteProjectRun>(),
        root::<RemoteArtifact>(),
        root::<RemoteArtifactPiece>(),
        root::<RemoteArtifactPicture>(),
        root::<RemotePulls>(),
        root::<RemotePullSection>(),
        root::<RemotePullRow>(),
        root::<RemotePullHeadline>(),
        root::<RemotePullStep>(),
        root::<RemotePullRung>(),
        root::<RemoteDashboard>(),
        root::<RemoteDashboardCommand>(),
        root::<RemoteShip>(),
        root::<RemoteShipConfirm>(),
        root::<RemoteChangeScope>(),
        root::<RemoteChangedFile>(),
        root::<RemoteChanges>(),
        root::<RemoteStorageItem>(),
        root::<RemoteStorageReport>(),
        root::<RemoteStorage>(),
        root::<RemoteSingle>(),
        root::<RemoteProject>(),
        root::<SuggestionTarget>(),
        root::<Suggestion>(),
        root::<Suggestions>(),
        root::<StartedChat>(),
        root::<Waiting>(),
        root::<RemoteWork>(),
        root::<RemoteWorkItem>(),
        root::<RemoteWorkChat>(),
        root::<RemoteWorkStack>(),
        root::<RemoteWorkNext>(),
        root::<RemoteWebCard>(),
        root::<RemoteWorkStep>(),
        root::<RemoteDesk>(),
        root::<RemoteDeskInfo>(),
        root::<RemoteDeskCard>(),
        root::<RemoteDeskRoute>(),
        root::<RemoteDeskExchange>(),
        root::<RemoteDeskTalk>(),
        root::<RemoteDeskReply>(),
        root::<RemoteDeskHit>(),
        root::<RemoteUserTodos>(),
        root::<RemoteUserTodo>(),
        root::<RemoteTodoEdit>(),
        root::<RemoteLiveCard>(),
        root::<Capabilities>(),
        root::<UsageWindow>(),
        root::<ProviderUsage>(),
        root::<ConversationConfiguration>(),
        root::<InsightsRange>(),
        root::<InsightsBar>(),
        root::<InsightsShare>(),
        root::<InsightsChat>(),
        root::<InsightsUsage>(),
        root::<InsightsCompare>(),
        root::<InsightsSavings>(),
        root::<InsightsDone>(),
        root::<InsightsCount>(),
        root::<InsightsHabits>(),
        root::<Insights>(),
    ]
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeSet;
    use std::path::Path;

    /// Every name protocol_schemas() can write a Swift type for: the roots and every type in their `$defs`.
    fn schema_names() -> BTreeSet<String> {
        let mut names = BTreeSet::new();
        for (name, schema) in protocol_schemas() {
            names.insert(name);
            if let Some(defs) = schema.as_value().get("$defs").and_then(|d| d.as_object()) {
                names.extend(defs.keys().cloned());
            }
        }
        names
    }

    #[test]
    fn every_ts_type_has_a_schema() {
        let ts = Path::new(env!("CARGO_MANIFEST_DIR")).join("../shared/protocol/generated");
        let names = schema_names();
        let mut missing = Vec::new();
        for entry in std::fs::read_dir(&ts).expect("the TypeScript types are generated") {
            let path = entry.unwrap().path();
            if path.extension().and_then(|e| e.to_str()) != Some("ts") {
                continue;
            }
            let stem = path.file_stem().unwrap().to_string_lossy().into_owned();
            if !names.contains(&stem) {
                missing.push(stem);
            }
        }
        missing.sort();
        assert!(missing.is_empty(), "these TypeScript types have no schema for Swift: {missing:?}");
    }

    /// Every type, with the schema it gets a Swift file from (the root's own, or the same type in another root's `$defs`).
    fn every_type() -> std::collections::BTreeMap<String, serde_json::Value> {
        let mut all = std::collections::BTreeMap::new();
        for (name, schema) in protocol_schemas() {
            let mut value = schema.to_value();
            if let Some(obj) = value.as_object_mut() {
                if let Some(serde_json::Value::Object(defs)) = obj.remove("$defs") {
                    for (k, v) in defs {
                        all.entry(k).or_insert(v);
                    }
                }
                obj.remove("$schema");
            }
            all.insert(name, value);
        }
        all
    }

    /// Writes the Swift types where the native app builds them from, and removes the files of types that are gone. The
    /// files are committed, and CI fails when this changes them.
    #[test]
    fn export_swift_types() {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../apple/LanternKit/Sources/LanternProtocol/Generated");
        std::fs::create_dir_all(&dir).unwrap();
        let all = every_type();
        let names: BTreeSet<String> = all.keys().cloned().collect();
        let mut errors = Vec::new();
        for (name, schema) in &all {
            match emit::emit(name, schema, &names) {
                Ok(swift) => {
                    let path = dir.join(format!("{name}.swift"));
                    if std::fs::read_to_string(&path).ok().as_deref() != Some(swift.as_str()) {
                        std::fs::write(&path, swift).unwrap();
                    }
                }
                Err(e) => errors.push(e),
            }
        }
        for entry in std::fs::read_dir(&dir).unwrap() {
            let path = entry.unwrap().path();
            let stem = path.file_stem().unwrap().to_string_lossy().into_owned();
            if path.extension().and_then(|e| e.to_str()) == Some("swift") && !names.contains(&stem) {
                std::fs::remove_file(&path).unwrap();
            }
        }
        assert!(errors.is_empty(), "these types couldn't be written in Swift:\n{}", errors.join("\n"));
    }

    /// Messages as the Mac writes them, for the Swift types' tests (apple/LanternKit/Tests/LanternProtocolTests/Fixtures):
    /// each is read into the Rust type and written back by the same serde the gateway uses, so a fixture is what a phone
    /// is really sent (nulls included), never a hand-written guess at it.
    #[test]
    fn export_swift_fixtures() {
        use serde_json::json;
        let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../apple/LanternKit/Tests/LanternProtocolTests/Fixtures");
        std::fs::create_dir_all(&dir).unwrap();
        let chat = json!({"slot": "a", "title": "Release 0.1.53", "project": "lantern", "status": "needs_you", "last_seq": 41, "active_at": 1733000000000u64, "permissions": "auto", "preset": null, "project_color": "#f2b705", "workflow": "chat", "provider": null, "account": "work", "preview": "Running the tests", "pending": null, "lead": null, "role": null});
        let fixtures = [
            ("welcome", json!({"type": "welcome", "protocol": 1, "app_version": "0.1.169", "mac_name": "Aly's MacBook Pro", "epoch": 1733000000123u64, "hosts": ["192.168.1.20", "100.64.0.7"], "features": ["controls", "close", "workflow", "extras"]})),
            ("chats", json!({"type": "chats", "chats": [chat]})),
            ("event", json!({"type": "event", "slot": "a", "seq": 42, "event": {"kind": "permission_requested", "request_id": "p1", "tool_name": "Bash", "input": {"command": "git push origin release/0.1.53", "description": "Push the release branch"}}})),
            ("reset", json!({"type": "reset", "slot": "a", "seq": 40, "page": 0, "done": true, "hidden": 2, "events": [
                {"kind": "user_text", "text": "Release 0.1.53", "at": 1733000000000u64, "sent_by": "phone"},
                {"kind": "thinking"},
                {"kind": "text_delta", "block_id": "b1", "text": "On it."},
                {"kind": "turn_done", "is_error": false, "duration_ms": 5200, "result": "Done.", "context_window": 200000},
            ]})),
            ("response", json!({"type": "response", "id": 3, "ok": [{"slot": "a", "chat_title": "Release 0.1.53", "request_id": "p1", "tool_name": "Bash", "input": {"command": "ls"}, "at": 1733000000000u64}], "error": null})),
            ("plan", json!({"type": "plan", "used": 0.42, "resets_at": 1733010000, "status": "allowed", "week_used": 0.18, "week_resets_at": 1733500000, "updated_at": 1733000000})),
        ];
        for (name, value) in fixtures {
            let message: ServerMessage = serde_json::from_value(value).unwrap_or_else(|e| panic!("fixture {name} isn't a ServerMessage: {e}"));
            let text = serde_json::to_string_pretty(&message).unwrap() + "\n";
            let path = dir.join(format!("{name}.json"));
            if std::fs::read_to_string(&path).ok().as_deref() != Some(text.as_str()) {
                std::fs::write(&path, text).unwrap();
            }
        }
    }
}
