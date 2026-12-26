import Foundation
import LanternLink
import LanternProtocol
import Observation

/// The app's one object: the connection to the Mac and the sync of what it says, where the connection stands, and what this
/// phone keeps for itself (which chats were seen, the pins, how Home groups). The screens read it from the environment.
@Observable
public final class AppModel {
    public let sync: Sync
    public let seen: SeenMarks
    public let pins: Pins
    /// `highlightChats.open(slot)` when a chat's highlights page opens.
    public let highlightChats: HighlightChats
    public let home: HomePrefs
    public let newChat: NewChatPrefs
    /// Words typed and not sent (and photos attached), by chat slot or a start's id: kept when a chat is left or the app closes,
    /// and carried from a start's page to the chat it becomes.
    @ObservationIgnored public let drafts: Drafts
    @ObservationIgnored public let connection: Connection
    /// Called each time a session with the Mac is ready (its Welcome read): what the phone tells every new connection goes here.
    @ObservationIgnored public var onSessionReady: (() -> Void)?
    /// Where the connection stands.
    public private(set) var state: ConnectionState = .connecting

    /// Where the connection is said to stand: a link that dropped is not said to be gone while it may be back in a moment (see
    /// `take`). What the app does goes by `state`.
    public private(set) var shown: ConnectionState = .connecting
    @ObservationIgnored public var shownGrace: Duration = .seconds(4)
    @ObservationIgnored private var holding: Task<Void, Never>?

    @ObservationIgnored private let now: () -> Double
    @ObservationIgnored private let outbox: any OutboxStore
    /// The chats the marks were last settled for, so a change in anything else is no reason to settle again.
    @ObservationIgnored private var settledFor: [String] = []

    public init(
        transport: any Transport, store: any MacStore, secrets: any SecretStore = ExpoKeychain.app, discovery: (any Discovery)? = nil,
        network: (any NetworkWatching)? = nil, deviceName: String, appVersion: String, now: @escaping () -> Double = { Date().timeIntervalSince1970 * 1000 },
        outboxFile: URL? = nil, outboxLocked: @escaping @MainActor @Sendable () -> Bool = { false }, photoFolder: URL? = nil
    ) {
        self.now = now
        // What waits for the Mac, in a file of the app's (nil: kept while the app runs only, as previews and tests do).
        // `outboxLocked`: whether the phone hasn't been unlocked since it started, when the file can't be read yet.
        outbox = outboxFile.map { FileOutbox(url: $0, legacy: KeychainOutbox(store: secrets), locked: outboxLocked) } ?? NoOutbox()
        // Copies of the pictures sent from here, to put back on their messages (nil: none are kept).
        sync = Sync(outbox: outbox, pictures: photoFolder.map { FilePhotoStore(folder: $0) } ?? NoPhotos())
        seen = SeenMarks(store: secrets)
        pins = Pins(store: secrets)
        highlightChats = HighlightChats(store: secrets)
        home = HomePrefs(store: secrets)
        drafts = Drafts(store: secrets)
        newChat = NewChatPrefs(store: secrets)
        connection = Connection(transport: transport, store: store, deviceName: deviceName, appVersion: appVersion)
        connection.discovery = discovery
        connection.network = network
        connection.onPushed = { [weak self] in self?.sync.onPushed($0) }
        connection.onSession = { [weak self] in
            self?.sync.onSession($0)
            self?.onSessionReady?()
        }
        connection.onStillUp = { [weak self] in self?.sync.onStillUp($0) }
        connection.onHeartbeat = { [weak self] in self?.sync.onHeartbeat($0) }
        connection.onState = { [weak self] in self?.take($0) }
        sync.onChange = { [weak self] in self?.settleMarks() }
        sync.highlighted = highlightChats.all
        highlightChats.changed = { [weak self] in
            guard let self else { return }
            self.sync.highlighted = self.highlightChats.all
        }
        // What was written offline and hadn't gone when the app last closed waits again: first, since nothing is sent or kept until then.
        Task { await self.sync.restoreHeld() }
        Task {
            await self.seen.load()
            await self.pins.load()
            self.settledFor = []
            self.settleMarks()
        }
    }

    /// The chats the Mac lists settle what this phone keeps of them: the first time, everything counts as seen; a chat no longer
    /// listed loses its mark and its pin.
    private func settleMarks() {
        let chats = sync.state.chats
        let key = chats.map { "\($0.slot):\($0.activeAt)" }
        guard key != settledFor else { return }
        settledFor = key
        seen.settle(chats.map { ($0.slot, $0.activeAt) })
        pins.settle(chats.map(\.slot))
        highlightChats.settle(chats.map(\.slot))
    }

    /// What was connected stays shown so for `shownGrace` after the link goes: most are back within it, and a banner that
    /// comes and goes says nothing.
    private func take(_ new: ConnectionState) {
        state = new
        switch new {
        case .connected, .unpaired:
            holding?.cancel()
            holding = nil
            shown = new
        case .connecting, .offline:
            guard case .connected = shown else { return shown = new }
            guard holding == nil else { return }
            holding = Task { [weak self, shownGrace] in
                try? await Task.sleep(for: shownGrace)
                guard !Task.isCancelled, let self else { return }
                holding = nil
                shown = state
            }
        }
    }

    /// Connects to the paired Mac (or says there is none).
    public func start() async {
        await connection.start()
    }

    /// The app came to the front (true) or went to the back: the open chats are let go of while away, and the link is checked
    /// now and then only while in front.
    public func setForeground(_ active: Bool) {
        sync.setAway(!active)
        connection.watch(inFront: active)
        if active { connection.resume() }
    }

    /// Dials an address typed in for the Mac, and keeps it: why it was refused, or nil.
    public func useAddress(_ text: String) async -> String? {
        await connection.useAddress(text)
    }

    /// What a scanned or pasted link would pair with, to confirm first; or why it can't.
    public func preview(_ text: String) -> Result<PairingOffer, PairingCodeError> {
        readPairingLink(text, now: now())
    }

    /// Pairs with the Mac a link names: why it didn't work, or nil once it has.
    public func pair(_ text: String) async -> String? {
        switch preview(text) {
        case let .failure(why): return why.message
        case let .success(offer):
            do {
                try await connection.pair(offer)
                return nil
            } catch {
                return (error as? LocalizedError)?.errorDescription ?? "\(error)"
            }
        }
    }

    /// Shows the screens a state without a Mac behind it (screenshots and previews only).
    public func pretend(_ state: ConnectionState) {
        self.state = state
        shown = state
    }

    /// Forgets the Mac: this phone is unpaired (the Mac still lists it until it is removed there), and what it kept of that Mac
    /// goes with it.
    public func unpair() async {
        await connection.forget()
        await sync.forgetKept()
        pins.forget()
        highlightChats.forget()
        drafts.forget()
        seen.forget()
        state = .unpaired
    }
}
