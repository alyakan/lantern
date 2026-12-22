import Foundation
import LanternLive
import LanternProtocol
import LanternStore
import LanternView
import Observation

/// Where a Ship screen is asked to open: from a project's row, or from a link on the lock screen. Whatever opens it, the screen
/// shows the Mac's card and asks again before anything starts.
struct ShipTarget: Identifiable, Hashable {
    /// The project's folder, as the Mac named it.
    let folder: String
    let name: String
    /// A link from the lock screen's Publish: the screen opens on the confirm for the publish, if the Mac offers one.
    let publish: Bool
    var id: String { folder }
}

@MainActor @Observable
final class ShipCenter {
    static let shared = ShipCenter()
    var target: ShipTarget?
    /// Why a project's Ship screen didn't open, to say in an alert.
    var problem: String?

    func open(folder: String, name: String? = nil, publish: Bool = false) {
        target = ShipTarget(folder: folder, name: name ?? URL(fileURLWithPath: folder).lastPathComponent, publish: publish)
    }

    /// Opens a project's Ship screen. The phone knows a project by its name and the Mac by its folder: the folder is the one of
    /// the Mac's projects with this name.
    func open(project name: String, model: AppModel) {
        #if DEBUG
            if Fixture.requested != nil {
                open(folder: Fixture.projects.first { $0.name == name }?.id ?? "/Users/aly/dev/\(name)", name: name)
                return
            }
        #endif
        Task {
            do {
                guard let folder = try await model.sync.projects().first(where: { $0.name == name })?.id else {
                    throw SyncError("That project isn't on your Mac any more.")
                }
                open(folder: folder, name: name)
            } catch {
                problem = error.localizedDescription
            }
        }
    }

    /// A link from the lock screen: opens the project's screen (it only ever opens a screen that asks; nothing starts from it).
    func open(url: URL) {
        guard let link = shipLinkTarget(url) else { return }
        open(folder: link.folder, publish: link.publish)
    }
}

extension RemoteShipOffer: @retroactive Identifiable {
    public var id: String { token }
}

/// One project's release card, kept fresh while its screen is open, and the lock-screen card that follows a run.
@MainActor @Observable
final class ShipModel {
    private(set) var card: RemoteShip?
    private(set) var problem: String?
    private(set) var starting = false
    let folder: String
    let name: String
    private let model: AppModel

    init(folder: String, name: String, model: AppModel) {
        self.folder = folder
        self.name = name
        self.model = model
        #if DEBUG
            if Fixture.requested == .ship { card = Fixture.shipCard(Fixture.at) }
        #endif
    }

    /// Asks the Mac for the card, and puts the lock-screen card up or updates it as the run goes.
    func refresh() async {
        #if DEBUG
            if Fixture.requested != nil { return }
        #endif
        // A link from the lock screen can open this before the session with the Mac is up: wait for it, rather than say the Mac is old.
        guard case .connected = model.state else { return }
        do {
            let next = try await model.sync.ship(folder)
            card = next
            problem = nil
            ShipActivityCenter.shared.follow(card: next, folder: folder, name: name, model: model)
        } catch {
            problem = error.localizedDescription
        }
    }

    /// Follows the card while the screen is open: every few seconds during a run, more slowly otherwise.
    func follow() async {
        while !Task.isCancelled {
            await refresh()
            let running = card?.state == "running"
            // Until there is a card, look again soon (the session may not be up yet).
            try? await Task.sleep(for: .seconds(card == nil ? 2 : running ? 3 : 15))
        }
    }

    /// Starts what the Mac offered, after the person said yes (and Face ID said it is them).
    func start(_ offer: RemoteShipOffer) async -> Bool {
        guard !starting, shipPhoneMay(offer) else { return false }
        starting = true
        defer { starting = false }
        #if DEBUG
            if Fixture.requested != nil {
                try? await Task.sleep(for: .milliseconds(400))
                card = Fixture.shipCard("running")
                return true
            }
        #endif
        let check = await checkOwner(offer.action == "publish" ? "Publish this release" : "Ship this release")
        if let words = ownerCheckProblem(check) { problem = words }
        guard check == .ok else { return false }
        do {
            try await model.sync.shipStart(folder, offer)
            problem = nil
            await refresh()
            return true
        } catch {
            problem = error.localizedDescription
            return false
        }
    }

    func stop() async {
        #if DEBUG
            if Fixture.requested != nil { return }
        #endif
        do {
            try await model.sync.shipStop(folder)
            await refresh()
        } catch {
            problem = error.localizedDescription
        }
    }
}
