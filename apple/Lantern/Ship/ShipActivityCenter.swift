import ActivityKit
import Foundation
import LanternLive
import LanternProtocol
import LanternStore

/// A release's card on the lock screen, as the app runs it. The phone starts it itself when a run begins (a run starts here or on the
/// Mac; either way the app sees it while its Ship screen is open), hands the Mac its push token, and the Mac keeps it fresh and ends it.
/// A card already up (the app was closed and opened again mid-run) is taken up again, not doubled. Publish on it is a link into the
/// app: nothing is started from the lock screen.
@MainActor
final class ShipActivityCenter {
    static let shared = ShipActivityCenter()
    private var watching: [String: Task<Void, Never>] = [:]

    /// A Mac session is ready (again): every card up tells the Mac its token afresh, so a link that dropped doesn't leave it silent.
    func connected(_ model: AppModel) {
        for activity in Activity<ShipActivityAttributes>.activities where activity.activityState == .active {
            watch(activity, model: model)
        }
    }

    func follow(card: RemoteShip, folder: String, name: String, model: AppModel) {
        #if DEBUG
            if Fixture.requested != nil { return }
        #endif
        guard model.sync.has("ship"), ActivityAuthorizationInfo().areActivitiesEnabled else { return }
        // One up for this project already (made this launch or before): follow it, and tell the Mac its token again.
        if let up = Activity<ShipActivityAttributes>.activities.first(where: { $0.attributes.folder == folder && $0.activityState == .active }) {
            watch(up, model: model)
            return
        }
        guard card.state == "running", let run = card.run else { return }
        let props = ShipProps(phase: "running", title: card.title, step: "", done: run.steps.filter { $0.state == "done" }.count,
                              total: run.steps.count, since: run.started, publish: false)
        do {
            // The Mac's pushes carry their own stale date (25 minutes on); this one only covers the time before the first.
            let content = ActivityContent(state: props, staleDate: Date().addingTimeInterval(25 * 60))
            let made = try Activity.request(attributes: ShipActivityAttributes(folder: folder, project: name), content: content, pushType: .token)
            watch(made, model: model)
        } catch {
            // No card on the lock screen is not a reason to stop the release; the Ship screen still shows it.
        }
    }

    /// Hands the Mac the card's push token now and whenever Apple makes a new one.
    private func watch(_ activity: Activity<ShipActivityAttributes>, model: AppModel) {
        let folder = activity.attributes.folder
        watching[folder]?.cancel()
        watching[folder] = Task { @MainActor in
            if let token = activity.pushToken { try? await model.sync.shipLive(folder, token: Self.hex(token)) }
            for await token in activity.pushTokenUpdates {
                try? await model.sync.shipLive(folder, token: Self.hex(token))
            }
        }
    }

    private static func hex(_ data: Data) -> String { data.map { String(format: "%02x", $0) }.joined() }
}
