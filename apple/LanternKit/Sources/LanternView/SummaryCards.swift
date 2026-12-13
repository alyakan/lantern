import Foundation
import LanternLive
import LanternProtocol

/// One card on the lock screen, as ActivityKit gives it (a test stands in for it).
@MainActor
public protocol LiveCardHandle: AnyObject {
    var id: String { get }
    /// Its push token (hex) once Apple has made it.
    func pushToken() async -> String?
    /// Each new token after that.
    func onToken(_ take: @escaping (String) -> Void)
    /// Ends it at once.
    func end() async
}

/// Starts Lantern's card, and finds those already on the lock screen.
@MainActor
public protocol LiveCardMaker: AnyObject {
    func start(_ props: CardProps, staleAt: Date) throws -> any LiveCardHandle
    func onLockScreen() -> [any LiveCardHandle]
}

/// What decides whether the summary card should be up, as the phone sees it now.
public struct LiveWorld: Equatable, Sendable {
    /// The Mac keeps summary cards (it lists "livesummary").
    public var summary: Bool
    public var connected: Bool
    /// The app is in front: iOS lets it start a card only then.
    public var foreground: Bool
    /// A chat is working or needs you.
    public var busy: Bool

    public init(summary: Bool, connected: Bool, foreground: Bool, busy: Bool) {
        self.summary = summary
        self.connected = connected
        self.foreground = foreground
        self.busy = busy
    }
}

/// A summary card older than this is started afresh when it can be: iOS ends every card after about 8 hours.
public let summaryRenewMs = 27_000_000
/// How long a card may go without an update before it says it is stale (the Mac pushes again well before this).
public let cardStaleMs = 25 * 60 * 1000

/// The one card on the lock screen about every chat, with a Mac that keeps it (it lists "livesummary"). It is started while
/// the app is in front, connected, and some chat works or needs you, when there is none (or the last is over, or nearly as old
/// as iOS lets one get); from then on the Mac keeps it right with pushes straight to Apple, and ends it when nothing works or
/// waits. The phone never ends it itself except to start the next. Once its own has started, every other card on the lock
/// screen goes (the last run's, or one the Mac started while the app was closed); not before, since an app woken in the
/// background can't start one and the Mac's card is the one on screen then. The phone's token for starting a card by push goes
/// to the Mac with everything it is told, so the Mac can put one up while the app is closed. Calls run one after another.
@MainActor
public final class SummaryCards {
    private struct Card {
        let handle: any LiveCardHandle
        var token: String?
        let since: Int
        /// Nothing worked or waited the last time the phone looked: the Mac has ended it, or will.
        var over = false
        var reported = false
    }

    private let maker: (any LiveCardMaker)?
    /// Tells the Mac what the phone shows, with the start token; says whether the Mac had ended the card.
    private let tell: @MainActor (RemoteLiveCard?, String?) async throws -> Bool
    private let now: @MainActor () -> Int
    private var card: Card?
    private var world: LiveWorld?
    private var startToken: String?
    private var told: RemoteLiveCard?
    private var toldSinceConnect = false
    private var queue: Task<Void, Never>?

    public init(maker: (any LiveCardMaker)?, tell: @escaping @MainActor (RemoteLiveCard?, String?) async throws -> Bool, now: @escaping @MainActor () -> Int) {
        self.maker = maker
        self.tell = tell
        self.now = now
    }

    private func chain(_ f: @escaping @MainActor () async -> Void) async {
        let before = queue
        let run = Task { @MainActor in
            await before?.value
            await f()
        }
        queue = run
        await run.value
    }

    @discardableResult
    private func say(_ card: RemoteLiveCard?) async -> Bool {
        told = card
        toldSinceConnect = true
        return (try? await tell(card, startToken)) ?? false
    }

    /// iOS gave the token for starting Lantern's card by push.
    public func takeStartToken(_ token: String) async {
        await chain { [self] in
            guard token.range(of: "^[0-9a-fA-F]{32,200}$", options: .regularExpression) != nil, token != startToken else { return }
            startToken = token
            await say(told)
        }
    }

    /// A connection to the Mac came up: it hears of the card again (it knows only what it was told while connected), or, with
    /// no card, still gets the start token.
    public func connected() async {
        await chain { [self] in
            toldSinceConnect = false
            await reportSummary()
            if !toldSinceConnect, startToken != nil { await say(nil) }
        }
    }

    public func look(_ world: LiveWorld) async {
        await chain { [self] in await lookNow(world) }
    }

    private func lookNow(_ world: LiveWorld) async {
        self.world = world
        guard world.summary, let maker else { return }
        if card != nil, !world.busy {
            card?.over = true
            return
        }
        guard world.busy, world.foreground, world.connected else { return }
        if let card, !card.over, now() - card.since < summaryRenewMs { return }
        let before = card
        let since = now()
        let props = CardProps(project: "Lantern", status: .working, since: since, chats: [], counts: CardCounts(needsYou: 0, working: 0, done: 0, failed: 0))
        guard let fresh = try? maker.start(props, staleAt: Date(timeIntervalSince1970: Double(since + cardStaleMs) / 1000)) else { return }
        card = Card(handle: fresh, since: since)
        fresh.onToken { [weak self] token in
            Task { @MainActor in await self?.chain { await self?.take(token, for: fresh) } }
        }
        await before?.handle.end()
        for other in maker.onLockScreen() where other !== fresh && other.id != fresh.id && other !== before?.handle {
            await other.end()
        }
        if let token = await fresh.pushToken() { await take(token, for: fresh) }
    }

    private func take(_ token: String, for handle: any LiveCardHandle) async {
        guard card?.handle === handle, card?.token != token else { return }
        card?.token = token
        await reportSummary()
    }

    private func reportSummary() async {
        guard let c = card, let token = c.token else { return }
        let again = c.reported
        card?.reported = true
        let ended = await say(RemoteLiveCard(project: "Lantern", since: c.since, slot: "", summary: true, token: token))
        // The Mac ended it while the phone was away (its chats went quiet): the next one starts now if it should. Only a card
        // the Mac had heard of before can have been ended, so a new one is never started over again.
        if again, ended, card?.handle === c.handle, card?.over == false {
            card?.over = true
            if let world { await lookNow(world) }
        }
    }
}
