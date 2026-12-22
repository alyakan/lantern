import ActivityKit
import Foundation
import LanternLive
import LanternProtocol
import LanternStore

/// A release's card on the lock screen, as the app runs it. The phone starts it itself when a run begins (a run starts here or on the
/// Mac; either way the app sees it while its Ship screen is open), hands the Mac its push token, and the Mac keeps it fresh and ends it.
/// It follows one project at a time. Publish on it is a link into the app: nothing is started from the lock screen.
@MainActor
final class ShipActivityCenter {
    static let shared = ShipActivityCenter()
    private var activity: Activity<ShipActivityAttributes>?
    private var folder: String?
    private var watching: Task<Void, Never>?

    func follow(card: RemoteShip, folder: String, name: String, model: AppModel) {
        #if DEBUG
            if Fixture.requested != nil { return }
        #endif
        guard model.sync.has("ship"), ActivityAuthorizationInfo().areActivitiesEnabled else { return }
        let running = card.state == "running"
        // Put one up when a run is on and there is none for this project; otherwise the Mac's pushes do the updating.
        let alreadyUp = self.folder == folder && activity?.activityState == .active
        guard running, !alreadyUp else { return }
        guard let run = card.run else { return }
        let props = ShipProps(phase: "running", title: card.title, step: "", done: run.steps.filter { $0.state == "done" }.count,
                              total: run.steps.count, since: run.started, publish: false)
        do {
            let content = ActivityContent(state: props, staleDate: Date().addingTimeInterval(20 * 60))
            let made = try Activity.request(attributes: ShipActivityAttributes(folder: folder, project: name), content: content, pushType: .token)
            activity = made
            self.folder = folder
            watching?.cancel()
            watching = Task { @MainActor in
                for await token in made.pushTokenUpdates {
                    let hex = token.map { String(format: "%02x", $0) }.joined()
                    try? await model.sync.shipLive(folder, token: hex)
                }
            }
        } catch {
            // No card on the lock screen is not a reason to stop the release; the Ship screen still shows it.
        }
    }
}
