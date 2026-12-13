//! The native phone app's protocol types (apple/LanternKit/Sources/LanternProtocol/Generated/), written in Swift from the
//! same Rust types ts-rs writes the React Native app's from. Each type describes itself as JSON Schema (schemars); the
//! emitter turns that into Swift. `cargo test` rewrites the files, and CI fails when what is committed is not what it writes.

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
        root::<RemoteCommand>(),
        root::<RemoteTodo>(),
        root::<RemoteEvent>(),
        root::<ChatStatus>(),
        root::<EarlierPage>(),
        root::<RemoteAgentLoss>(),
        root::<RemoteCloseCheck>(),
        root::<RemoteAgreed>(),
        root::<RemoteChat>(),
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
        root::<RemotePulls>(),
        root::<RemotePullSection>(),
        root::<RemotePullRow>(),
        root::<RemotePullHeadline>(),
        root::<RemotePullStep>(),
        root::<RemotePullRung>(),
        root::<RemoteDashboard>(),
        root::<RemoteDashboardCommand>(),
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
        let ts = Path::new(env!("CARGO_MANIFEST_DIR")).join("../mobile/src/protocol/generated");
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
}
