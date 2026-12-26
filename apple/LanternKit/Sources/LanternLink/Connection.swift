import Foundation
import LanternNoise
import LanternProtocol

/// The Mac this phone is paired with, as kept (its own key in the Keychain, see MacKeychain). The field names are the React
/// Native app's, so the native app reads the pairing it left.
nonisolated public struct PairedMac: Codable, Equatable, Sendable {
    public var macKey: String
    public var deviceKey: String
    public var hosts: [String]
    public var port: Int
    public var macName: String
    /// The public `name:port` the Mac last said it can be reached at from anywhere (nil: it doesn't). Dialled over TLS only.
    public var anywhere: String?

    public init(macKey: String, deviceKey: String, hosts: [String], port: Int, macName: String, anywhere: String? = nil) {
        self.macKey = macKey
        self.deviceKey = deviceKey
        self.hosts = hosts
        self.port = port
        self.macName = macName
        self.anywhere = anywhere
    }
}

public protocol MacStore: AnyObject {
    func load() async throws -> PairedMac?
    func save(_ mac: PairedMac) async throws
    func forget() async throws
}

/// A Mac Bonjour found: where, and the id it says (the start of its key, which tells this phone's Mac from another).
nonisolated public struct Found: Equatable, Sendable {
    public var host: String
    public var port: Int
    public var id: String
    public init(host: String, port: Int, id: String) {
        self.host = host
        self.port = port
        self.id = id
    }
}

public protocol Discovery {
    func find(within: Duration) async -> [Found]
    /// The same search, telling each Mac as it is found rather than all of them at the end.
    func find(within: Duration, saw: @escaping (Found) -> Void) async
}

extension Discovery {
    public func find(within: Duration, saw: @escaping (Found) -> Void) async {
        for found in await find(within: within) { saw(found) }
    }
}

/// The id a Mac's Bonjour record carries (the Mac's start_remote: the first 10 characters of its key).
nonisolated public func macId(_ macKey: String) -> String {
    String(macKey.prefix(10))
}

public enum ConnectionState: Equatable {
    case unpaired
    case connecting
    case connected(welcome: Welcome, host: String)
    case offline(reason: String, retryIn: Duration?)
}

/// Tailscale's addresses (100.64.0.0/10): the ones that reach the Mac from anywhere, not only on its own network.
nonisolated public func isTailnetHost(_ host: String) -> Bool {
    let parts = host.split(separator: ".", omittingEmptySubsequences: false)
    guard parts.count == 4, parts[0] == "100",
          parts.allSatisfy({ (1 ... 3).contains($0.count) && $0.allSatisfy { $0.isASCII && $0.isNumber } }),
          let second = Int(parts[1])
    else { return false }
    return (64 ... 127).contains(second)
}

/// The most addresses kept for the Mac: a longer list would only be longer to walk through on every try.
nonisolated private let maxHosts = 8

/// A host the Mac told the phone to keep: an address or a name, nothing a URL could be made odd by.
nonisolated private func plainHost(_ h: String) -> Bool {
    (1 ... 253).contains(h.count) && h.allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "." || $0 == "-") }
}

/// The place a Mac's public `name:port` says, or nil for anything else.
nonisolated private func publicPlace(_ said: String?) -> Place? {
    guard let said, let colon = said.lastIndex(of: ":") else { return nil }
    let host = String(said[..<colon])
    guard plainHost(host), host.contains("."), let port = Int(said[said.index(after: colon)...]), (1 ... 65535).contains(port) else { return nil }
    return Place(host: host, port: port, secure: true)
}

/// The public name as kept: what the Welcome says when it is one (nil: the Mac doesn't say, so none is kept).
nonisolated private func keptName(_ said: String?) -> String? {
    publicPlace(said) == nil ? nil : said
}

/// The addresses to keep for the Mac: the one that just worked first (it may be one the Mac doesn't list), then the Mac's own
/// list when it gave one (an older Mac doesn't), else those kept already. The first is what the next cold start dials first,
/// so away from home it goes straight to Tailscale.
nonisolated public func savedHosts(worked: String?, told: [String], before: [String]) -> [String] {
    let list = told.filter(plainHost)
    let rest = list.isEmpty ? before : list
    // None worked first when the way in was the public name, which isn't one of these.
    guard let worked else { return Array(rest.prefix(maxHosts)) }
    return Array(([worked] + rest.filter { $0 != worked }).prefix(maxHosts))
}

/// Keeping the phone connected to its Mac: pairing from a scanned code, finding the Mac again (Bonjour first, then the
/// addresses it gave when pairing), coming back after the link drops (with a growing pause, up to 30 seconds), and saying
/// where it stands for the UI.
public final class Connection {
    /// The pauses between tries after the link drops.
    public static let backoff: [Duration] = [.seconds(1), .seconds(2), .seconds(4), .seconds(8), .seconds(16), .seconds(30)]
    /// Pairing tries one address after another, so each gets only so long. How long a local address gets to answer: on its own
    /// network it takes milliseconds, and from anywhere else it never does.
    static let openWait: Duration = .milliseconds(1500)
    /// A Tailscale address gets longer: from cold its tunnel may take a few seconds to find a way through to the Mac.
    static let tailnetWait: Duration = .milliseconds(6000)
    static let findWait: Duration = .milliseconds(1500)
    /// Connecting again dials every address at once, so none waits for another and each can be patient: a busy Mac may take
    /// seconds to answer.
    static let patience: Duration = .seconds(10)
    /// How long Bonjour looks beside the addresses kept.
    static let searchWait: Duration = .seconds(3)
    /// How soon a Keychain that wouldn't give the Mac's details is asked again.
    static let keychainRetry: Duration = .seconds(2)
    /// A connection that lasted less than this before it dropped counts as a failed try: the next one waits its turn.
    static let steady: Duration = .seconds(10)

    private let transport: any Transport
    private let store: any MacStore
    private let deviceName: String
    private let appVersion: String

    public var discovery: (any Discovery)?
    public var onPushed: (ServerMessage) -> Void = { _ in }
    public var onState: (ConnectionState) -> Void = { _ in }
    /// A connection came up (the sync store subscribes again from where it was).
    public var onSession: ((Session) -> Void)?
    /// The app came back to the foreground and the connection it had still works (see `resume`).
    public var onStillUp: ((Session) -> Void)?
    /// Told each time the Mac answers the check made now and then while in front (see `watch`).
    public var onHeartbeat: ((Session) -> Void)?
    public var wait: (Duration) async -> Void = { try? await Task.sleep(for: $0) }
    public var newKey: () -> Keypair = Keypair.generate
    /// Tests only: replays a recorded handshake.
    public var fixedEphemeral: [UInt8]?
    /// How long the Mac gets to answer when the app comes back to the foreground on a connection that looks up. A Mac on the
    /// same network answers in milliseconds, one over Tailscale in well under a second.
    public var probeWait: Duration = .seconds(3)
    /// How often an app in front checks that the Mac still answers (see `watch`): a dead link is found within about half a minute.
    public var heartbeat: Duration = .seconds(15)
    /// The wait when the app comes to the front, before another link is dialled beside one that hasn't answered.
    public var resumeWait: Duration = .seconds(1)
    /// How long a late link, and the ones dialled beside it, have before the Mac is said to be out of reach.
    public var giveUpWait: Duration = .seconds(20)
    /// How long after one address the next is dialled, and how long one handshake has alone (see Race).
    public var stagger: Duration = .milliseconds(250)
    public var headStart: Duration = .milliseconds(1500)
    public var anywhereAfter: Duration = .seconds(1)
    /// How long the Mac has for each step of the handshake.
    public var stepWait: Duration = Session.stepWait
    public var now: () -> ContinuousClock.Instant = { .now }

    private var session: Session?
    /// Bumped by every start, pair, stop and forget: a try that finds it changed leaves nothing behind.
    private var gen = 0
    /// The run (see `gen`) the try-again loop belongs to, while one is going.
    private var loopGen: Int?
    private var tries = 0
    /// The address the last connection came up on (see `candidates`).
    private var lastHost: String?
    private var wakeUp: (() -> Void)?
    private var watchGen = 0
    /// The try going on now, and when it started.
    private var race: (dial: Race, since: ContinuousClock.Instant)?
    /// The link that didn't answer in time: still the one in use while another is dialled beside it.
    private var late: Session?
    /// The link that got in beside `late` and waits for it to be heard out. Nothing reads it yet, so nothing else would notice it died.
    private var beside: (any Link)?
    /// Since when `late` has been waited for with a link in beside it, or since its upload last moved.
    private var heldSince: ContinuousClock.Instant?
    /// Goes up with each doubt's timer armed, and when one is called off: only the latest may give up.
    private var doubts = 0
    private var pairing = false

    public var network: (any NetworkWatching)? {
        didSet { network?.watch { [weak self] in self?.networkChanged() } }
    }

    public init(transport: any Transport, store: any MacStore, deviceName: String, appVersion: String) {
        self.transport = transport
        self.store = store
        self.deviceName = deviceName
        self.appVersion = appVersion
    }

    public func current() -> Session? {
        session
    }

    /// Opens a link to one address and comes in over it; the link is closed when that fails.
    private func open(_ host: String, _ port: Int, device: Keypair, macKey: [UInt8], secret: [UInt8]? = nil) async throws -> Session {
        let link: any Link
        do {
            link = try await transport.open(host: host, port: port, within: isTailnetHost(host) ? Self.tailnetWait : Self.openWait)
        } catch {
            throw LinkError.unreachable(error.localizedDescription)
        }
        do {
            let (channel, welcome) = try await comeIn(link, device: device, macKey: macKey, HandshakeOptions(secret: secret, deviceName: deviceName, appVersion: appVersion, fixedEphemeral: fixedEphemeral, stepWait: stepWait))
            return Session(link: link, channel: channel, welcome: welcome) { [weak self] in self?.onPushed($0) }
        } catch {
            link.close()
            throw error
        }
    }

    /// Whether the next address may be tried after this failure: this address wasn't the Mac, or didn't answer.
    private func tryNext(_ e: any Error) -> Bool {
        switch e {
        case LinkError.unreachable, LinkError.noAnswer, NoiseError.macKeyMismatch: true
        default: false
        }
    }

    /// Pairs with the Mac a scanned code names, and stays connected. Throws with why it couldn't, and a phone that was paired
    /// before goes back to its Mac (a code that fails, from a link anyone can send, mustn't take the real Mac away).
    public func pair(_ offer: PairingOffer) async throws {
        gen += 1
        let my = gen
        abandon()
        pairing = true
        defer { pairing = false }
        do {
            try await pairWith(offer, my)
        } catch {
            if my == gen { Task { await self.start() } }
            throw error
        }
    }

    private func pairWith(_ offer: PairingOffer, _ my: Int) async throws {
        let key = newKey()
        let places = await candidates(Base64URL.encode(offer.macKey), offer.hosts, offer.port)
        if places.isEmpty { throw LinkError.failed("The code has no address for your Mac. Show a new one on your Mac, and check that Remote control is on.") }
        // No "connecting" state here: the pairing screen says "Pairing…" itself, and holds the error when this fails.
        var lastError: any Error = LinkError.failed("Couldn't reach your Mac.")
        for (host, port) in places {
            do {
                let session = try await open(host, port, device: key, macKey: offer.macKey, secret: offer.secret)
                guard my == gen else {
                    session.close()
                    throw LinkError.failed("Pairing was cancelled.")
                }
                let hosts = savedHosts(worked: host, told: session.welcome.hosts, before: offer.hosts)
                try await store.save(PairedMac(macKey: Base64URL.encode(offer.macKey), deviceKey: Base64URL.encode(key.privateKey), hosts: hosts, port: offer.port, macName: session.welcome.macName.isEmpty ? offer.macName : session.welcome.macName, anywhere: keptName(session.welcome.anywhere)))
                up(session, host: host)
                return
            } catch {
                lastError = error
                // Only a failure that says this address wasn't the Mac goes on to the next: anything else (the code was taken
                // and failed, the Mac speaks another protocol) would use up the code or won't change.
                if !tryNext(error) { break }
            }
        }
        throw lastError
    }

    /// Whether a try-again loop is running for the current run of things (an older one winding down doesn't count).
    private var looping: Bool {
        loopGen != nil && loopGen == gen
    }

    /// Connects to the paired Mac, and keeps at it until `stop`. Starting again while it is at it does nothing.
    public func start() async {
        if looping || session != nil { return }
        gen += 1
        await dialOut(gen)
    }

    /// Reads the Mac this phone keeps and dials it until it is in (see `loop`). `gen` is this run's.
    private func dialOut(_ my: Int) async {
        // Claimed before the Keychain is read, so a second start meanwhile does nothing.
        loopGen = my
        let paired: PairedMac?
        do {
            paired = try await store.load()
        } catch {
            // Beside a link that is still in use there is nothing to say: that link is given up in its own time.
            guard my == gen, session == nil else { return release(my) }
            // The Keychain can refuse while the phone is locked: it is asked again shortly, rather than given up on.
            onState(.offline(reason: "Couldn't read your Mac's details on this phone yet.", retryIn: Self.keychainRetry))
            await pause(Self.keychainRetry)
            release(my)
            // Back in front (`resume`) cuts the pause short.
            if my == gen, session == nil { Task { await self.start() } }
            return
        }
        guard my == gen else { return release(my) }
        guard let paired else {
            release(my)
            if session == nil { onState(.unpaired) }
            return
        }
        Task { await self.loop(paired, my) }
    }

    private func release(_ my: Int) {
        if loopGen == my {
            loopGen = nil
            wakeUp = nil
        }
    }

    /// The app came back to the foreground: a phone's connections don't survive being away, so try again now. One that still
    /// looks up may have died meanwhile without either side hearing: it is asked something small, and another is dialled beside
    /// it if nothing comes from the Mac soon, rather than letting every action wait and fail.
    public func resume() {
        guard !pairing else { return }
        if let session {
            if late === session { return redial(olderThan: .seconds(1)) }
            Task { await self.check(session, within: min(self.resumeWait, self.probeWait)) { [weak self] in self?.onStillUp?(session) } }
            return
        }
        if looping { redial(olderThan: .seconds(1)) } else { Task { await self.start() } }
    }

    /// The phone's network became a different one: whatever was being dialled is dialled afresh, and a link that is up is
    /// checked with another dialled beside it at once.
    public func networkChanged() {
        guard !pairing else { return }
        if let session {
            if late === session { return redial(olderThan: .zero) }
            return doubt(session) { [weak self] in self?.onStillUp?(session) }
        }
        if looping { redial(olderThan: .zero) } else { Task { await self.start() } }
    }

    /// Tries again now, from the shortest pause. A try going on for longer than `olderThan` is started over.
    private func redial(olderThan: Duration) {
        tries = 0
        // One waiting beside the link in use may have died with what brought us here: closed, so that another is dialled.
        beside?.close()
        if let race, now() - race.since >= olderThan { race.dial.cancel() }
        wakeUp?()
    }

    /// Asks `session` something small; one the Mac doesn't answer in `wait` is doubted. `stillUp` is told if it answers.
    private func check(_ session: Session, within wait: Duration, stillUp: @escaping () -> Void) async {
        guard self.session === session, late !== session else { return }
        let up = await session.alive(within: wait)
        guard self.session === session else { return }
        if !up { return doubt(session, stillUp: stillUp) }
        if session.isOpen { stillUp() }
    }

    /// `session` may be dead, or only late: it stays in use while another link is dialled beside it. If it answers first, the
    /// other is dropped; if the other gets in first, the phone moves over to it (see `letFinish`); if neither does for
    /// `giveUpWait`, the Mac is out of reach.
    private func doubt(_ session: Session, stillUp: @escaping () -> Void) {
        guard self.session === session, late !== session else { return }
        late = session
        heldSince = nil
        tries = 0
        let my = gen
        Task {
            // Asked again. Only an answer settles it: a link that can't even carry the question is left to the one beside it.
            // One that was busy with an upload couldn't say in time, so it is asked once more while that moves.
            while !(await session.alive(within: self.giveUpWait, most: self.giveUpWait)) {
                try? await Task.sleep(for: .milliseconds(100))
                guard my == self.gen, self.late === session, session.isOpen, let moved = session.uploadMoved, ContinuousClock.now - moved < self.giveUpWait else { return }
            }
            guard my == self.gen, self.late === session, self.session === session, session.isOpen else { return }
            self.late = nil
            self.race?.dial.cancel()
            self.wakeUp?()
            stillUp()
        }
        armGiveUp(session)
        ensureDialling(my)
    }

    /// After `giveUpWait` with `session` still late and nothing in its place, the Mac is out of reach; an upload still on its way
    /// out puts that off. Each arming puts the ones before it out of use, so an answered doubt's can't cut the next one short.
    private func armGiveUp(_ session: Session) {
        doubts += 1
        let mine = doubts
        let my = gen
        var from = ContinuousClock.now
        Task {
            while true {
                try? await Task.sleep(until: from + self.giveUpWait, clock: .continuous)
                guard my == self.gen, mine == self.doubts, self.late === session, self.session === session else { return }
                guard let moved = session.uploadMoved, moved > from else { break }
                from = moved
            }
            self.late = nil
            self.hangUp()
            self.onState(.offline(reason: "Your Mac didn't answer.", retryIn: Self.backoff[0]))
            // None may be dialling: the one started beside this link stops if the Keychain refused it.
            self.ensureDialling(my)
        }
    }

    /// Another link is in, and `old` still has something on its way that changes the Mac: it gets `giveUpWait` to be answered,
    /// longer while an upload keeps moving. New asks go on over `old` meanwhile: over two links they could arrive out of order.
    private func letFinish(_ old: Session, beside link: any Link) async {
        // From the first link that got in: one closed by a change of network mustn't put the switch off again and again.
        var from = heldSince ?? ContinuousClock.now
        while session === old, late === old, old.isOpen, old.isChanging, !link.isClosed {
            if let moved = old.uploadMoved, moved > from { from = moved }
            heldSince = from
            if ContinuousClock.now - from >= giveUpWait { return }
            try? await Task.sleep(for: .milliseconds(50))
        }
    }

    private func ensureDialling(_ my: Int) {
        if looping { wakeUp?() } else { Task { await self.dialOut(my) } }
    }

    /// While the app is in front, checks every so often that the Mac still answers. A link can die without either side hearing
    /// (the Mac slept, or this phone changed network): a silent link has another dialled beside it (see `doubt`).
    public func watch(inFront: Bool) {
        watchGen += 1
        let my = watchGen
        guard inFront else { return }
        Task {
            while true {
                await self.wait(self.heartbeat)
                guard my == self.watchGen else { return }
                guard let session = self.session, session.isOpen else { continue }
                await self.check(session, within: self.probeWait) { [weak self] in
                    if let self, my == self.watchGen { self.onHeartbeat?(session) }
                }
                guard my == self.watchGen else { return }
            }
        }
    }

    /// An address typed in for the Mac (its Tailscale one, say, when this phone never learned it): kept first and dialled at
    /// once. Safe whatever is typed: only the paired Mac's key gets through the handshake. Returns why it was refused, or nil.
    public func useAddress(_ text: String) async -> String? {
        let host = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard plainHost(host) else { return "That isn't an address. Type it like 100.90.157.106, without the port." }
        guard let paired = try? await store.load() else { return "Pair with your Mac first, then you can add an address." }
        var kept = paired
        kept.hosts = Array(([host] + paired.hosts.filter { $0 != host }).prefix(maxHosts))
        try? await store.save(kept)
        if session != nil, late == nil { return nil }
        // A fresh run: the one going holds the addresses it loaded when it started.
        stop()
        Task { await self.start() }
        return nil
    }

    public func stop() {
        gen += 1
        abandon()
    }

    /// Lets go of the link in use and of whatever was being dialled.
    private func abandon() {
        late = nil
        race?.dial.cancel()
        wakeUp?()
        hangUp()
    }

    /// Forgets the Mac (the user unpaired, or the Mac removed this phone).
    public func forget() async {
        stop()
        try? await store.forget()
        onState(.unpaired)
    }

    private func hangUp() {
        session?.close()
        session = nil
    }

    private func up(_ session: Session, host: String, secure: Bool = false) {
        hangUp()
        late = nil
        // The public name isn't an address to dial without TLS another time.
        if !secure { lastHost = host }
        self.session = session
        onState(.connected(welcome: session.welcome, host: host))
        onSession?(session)
        let my = gen
        let since = now()
        Task {
            await session.done()
            guard self.session === session else { return }
            self.session = nil
            guard my == self.gen else { return }
            // One already being replaced: the link dialled beside it takes over.
            if self.late === session {
                self.late = nil
                self.onState(.connecting)
                // Or starts it, had the Keychain refused the one beside this link.
                self.ensureDialling(my)
                return
            }
            // A Mac that lets the phone in and shuts it out again at once mustn't be dialled in a tight loop, each round asking
            // for everything again: a drop that soon waits like a failed try.
            if self.now() - since < Self.steady {
                let wait = Self.backoff[min(self.tries, Self.backoff.count - 1)]
                self.tries += 1
                self.onState(.offline(reason: "Your Mac closed the connection.", retryIn: wait))
                await self.pause(wait)
                guard my == self.gen else { return }
            } else {
                self.tries = 0
            }
            await self.start()
        }
    }

    private func candidates(_ macKey: String, _ hosts: [String], _ port: Int) async -> [(String, Int)] {
        let found = await discovery?.find(within: Self.findWait) ?? []
        let mine = found.filter { $0.id == macId(macKey) }.map { ($0.host, $0.port) }
        var unique: [(String, Int)] = []
        for place in mine + hosts.map({ ($0, port) }) where !unique.contains(where: { $0 == place }) {
            unique.append(place)
        }
        // The address that worked last time goes first: away from home that is Tailscale's, and the local ones that can't
        // answer there don't each take their wait before it.
        if let last = unique.firstIndex(where: { $0.0 == lastHost }), last > 0 {
            unique.insert(unique.remove(at: last), at: 0)
        }
        return unique
    }

    /// Waits, or less when the app comes back to the foreground.
    private func pause(_ d: Duration) async {
        await withCheckedContinuation { (c: CheckedContinuation<Void, Never>) in
            let once = Once(c)
            wakeUp = { once.fire() }
            Task {
                await self.wait(d)
                once.fire()
            }
        }
    }

    /// Dials until in, while there is no link, or while the one there is is late.
    private func loop(_ paired: PairedMac, _ my: Int) async {
        loopGen = my
        defer { release(my) }
        while my == gen, session == nil || late != nil {
            if session == nil { onState(.connecting) }
            let tried = await attempt(paired)
            guard my == gen else {
                if case let .success(arrived) = tried { arrived.link.close() }
                return
            }
            switch tried {
            case let .success(arrived):
                defer { beside = nil }
                if let old = session {
                    // It answered just as the other got in: it stays.
                    guard late === old else { return arrived.link.close() }
                    // A link is in, so there is no giving up on the Mac while `old` is heard out.
                    doubts += 1
                    beside = arrived.link
                    await letFinish(old, beside: arrived.link)
                    guard my == gen else { return arrived.link.close() }
                    if session === old {
                        guard late === old else { return arrived.link.close() }
                        // The one beside it went while it waited: another is dialled.
                        if arrived.link.isClosed {
                            armGiveUp(old)
                            continue
                        }
                        session = nil
                        late = nil
                    }
                    // Closed and heard out before the new one is handed over, so that what still waited on it (a message on
                    // its way) is told it was lost, and goes again on the new one.
                    await old.end()
                    guard my == gen else { return arrived.link.close() }
                    // Closed while the old one was heard out.
                    if arrived.link.isClosed { continue }
                }
                let session = Session(link: arrived.link, channel: arrived.channel, welcome: arrived.welcome) { [weak self] in self?.onPushed($0) }
                up(session, host: arrived.host, secure: arrived.secure)
                // After `up`, which is where a run that was stopped or forgotten meanwhile has been ruled out above.
                Task { await self.keepHosts(paired, worked: arrived.secure ? nil : arrived.host, welcome: arrived.welcome) }
                return
            case let .failure(error):
                // Called off (to start over, or because the late link answered): the loop's condition says which.
                if error is CancellationError { continue }
                if case LinkError.protocolMismatch = error {
                    late = nil
                    hangUp()
                    return onState(.offline(reason: error.localizedDescription, retryIn: nil))
                }
                let wait = Self.backoff[min(tries, Self.backoff.count - 1)]
                tries += 1
                if session == nil { onState(.offline(reason: error.localizedDescription, retryIn: wait)) }
                await pause(wait)
            }
        }
    }

    /// Keeps the address that worked first and the addresses the Mac says it has now after it, so a Mac whose address changed,
    /// or that joined Tailscale after this phone paired, is still found; and the public name it says, or none once it says
    /// none. A save that fails costs only the update.
    private func keepHosts(_ paired: PairedMac, worked: String?, welcome: Welcome) async {
        // Only if this is still the Mac that is kept: one forgotten or paired again meanwhile must not come back.
        guard let kept = try? await store.load(), kept.macKey == paired.macKey else { return }
        var updated = kept
        updated.hosts = savedHosts(worked: worked, told: welcome.hosts, before: kept.hosts)
        updated.anywhere = keptName(welcome.anywhere)
        guard updated != kept else { return }
        try? await store.save(updated)
    }

    /// One try at every place the Mac may be, all at once (see Race): the link it let in, else why not.
    private func attempt(_ paired: PairedMac) async -> Result<Arrived, any Error> {
        guard let deviceKey = try? Base64URL.decode(paired.deviceKey), let device = try? Keypair(privateKey: deviceKey), let macKey = try? Base64URL.decode(paired.macKey) else {
            return .failure(LinkError.failed("This phone's pairing is damaged. Pair it again."))
        }
        // The address that worked last time is dialled first.
        let places = ((lastHost.map { [$0] } ?? []) + paired.hosts).map { Place(host: $0, port: paired.port) }
        let timing = Race.Timing(patience: Self.patience, stagger: stagger, headStart: headStart, search: Self.searchWait, anywhereAfter: anywhereAfter)
        let options = HandshakeOptions(deviceName: deviceName, appVersion: appVersion, fixedEphemeral: fixedEphemeral, stepWait: stepWait)
        let dial = Race(places: places, anywhere: publicPlace(paired.anywhere), macName: paired.macName, macId: macId(paired.macKey), transport: transport, discovery: discovery, timing: timing) {
            try await comeIn($0, device: device, macKey: macKey, options)
        }
        race = (dial, now())
        let outcome = await dial.run()
        if race?.dial === dial { race = nil }
        return outcome
    }
}

/// Resumes a continuation the first time it is fired.
private final class Once {
    private var c: CheckedContinuation<Void, Never>?
    init(_ c: CheckedContinuation<Void, Never>) { self.c = c }
    func fire() {
        c?.resume()
        c = nil
    }
}
