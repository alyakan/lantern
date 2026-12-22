import ActivityKit
import LanternLive

/// A release's card on the lock screen, which the Mac's pusher updates (src-tauri/src/remote/ship_live.rs). Its own type, apart from a
/// chat's card (LiveActivityAttributes): the two never mix. The state is `ShipProps`, whose keys are what the Mac writes. Compiled
/// into the app and its widget extension alike.
nonisolated struct ShipActivityAttributes: ActivityAttributes {
    typealias ContentState = ShipProps

    /// The project, as the Mac names it: where Publish's link goes.
    var folder: String
    /// Its name, for the card's corner.
    var project: String
}
