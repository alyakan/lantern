import ActivityKit

/// Lantern's card on the lock screen, as the Mac's pushes name it: "attributes-type": "LiveActivityAttributes" with no
/// attributes, and a state of `{name, props}` where `props` is the card's data as a JSON string (see ATTRIBUTES_TYPE,
/// ACTIVITY_NAME and payload_of in src-tauri/src/remote/live_activity.rs). The React Native app's card had this very shape, so
/// a Mac that pushes to it needs no change. Compiled into the app and its widget extension alike.
nonisolated struct LiveActivityAttributes: ActivityAttributes {
    struct ContentState: Codable, Hashable {
        /// The layout the push is for: always "LanternChat".
        var name: String
        var props: String
    }
}

/// The name the Mac's pushes say they update.
nonisolated let liveActivityName = "LanternChat"
