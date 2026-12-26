import Foundation
import LanternLink
import LanternNoise
import LanternProtocol

/// A Mac for the phone's tests: it answers the phone's handshake with the message the real Mac's Noise recorded for the same
/// keys, then speaks the protocol through a real Channel. The phone under test must use the case's keys and ephemeral
/// (Connection's `fixedEphemeral` and `newKey`).
public final class FakeMac: Transport {
    public struct Options {
        /// Which addresses answer (others are unreachable); nil: all of them.
        public var reachable: [String]?
        public var protocolVersion = 1
        public var epoch = 7
        public var macName = "Test Mac"
        /// The addresses its Welcome gives (an older Mac gives none).
        public var hosts: [String] = []
        /// The public `name:port` its Welcome gives, as a Mac with "Reach this Mac from anywhere" on does.
        public var anywhere: String?
        public var features: [String] = []
        /// The Mac's answer to a request; a thrown error goes back as the request's error.
        public var answer: ((Request) throws -> JSONValue?)?
        /// Drops each connection right after letting the phone in (a Mac that takes the phone and then shuts it out).
        public var dropAfterWelcome = false
        /// A whole message to answer a request with, as JSON, given the request's id (a newer Mac's answer in a shape this
        /// phone can't read); nil: answer as usual.
        public var rawAnswer: ((Request, Int) -> String?)?
        /// What it pushes in the same breath as its Welcome, before the phone has asked anything (as the real Mac sends the chats,
        /// the plan and the usage the moment it lets a phone in).
        public var afterWelcome: [ServerMessage] = []
        /// How long an address takes to open. One that takes longer than the phone gives it is unreachable, as a real one is.
        public var openDelay: [String: Duration] = [:]
        /// How long the Mac takes over everything it sends: a busy one.
        public var answerDelay: Duration = .zero

        public init(reachable: [String]? = nil, protocolVersion: Int = 1, hosts: [String] = [], features: [String] = [], dropAfterWelcome: Bool = false, answer: ((Request) throws -> JSONValue?)? = nil) {
            self.reachable = reachable
            self.protocolVersion = protocolVersion
            self.hosts = hosts
            self.features = features
            self.dropAfterWelcome = dropAfterWelcome
            self.answer = answer
        }
    }

    private final class Live {
        let link: QueueLink
        var channel: Channel?
        var step = 0
        var outbox: [[UInt8]] = []
        var draining = false
        var broken = false
        var deaf = false
        var saidHello = false
        var holding = false
        var held: [[UInt8]] = []

        init(link: QueueLink) {
            self.link = link
        }
    }

    private let c: MacCase
    public var o: Options
    /// Every request the phone made, in order.
    public private(set) var requests: [Request] = []
    public private(set) var hellos: [ClientMessage.Hello] = []
    public private(set) var opened: [String] = []
    /// How long the phone said each address (in `opened`'s order) had to answer.
    public private(set) var openWaits: [Duration] = []
    private var live: [Live] = []
    /// The most sockets that stood open at once without having said hello (the real Mac has a slot for only a few).
    public private(set) var mostUnfinished = 0
    /// The links neither side has closed.
    public var openLinks: Int { live.filter { !$0.link.isClosed }.count }
    /// The links open now stop answering, without closing; links opened after are fine.
    public func deafen() {
        for c in live { c.deaf = true }
    }

    /// The links open now are busy: what the Mac says on them is kept back until `release`. Links opened after are fine.
    public func hold() {
        for c in live { c.holding = true }
    }

    public func release() {
        for c in live where c.holding {
            c.holding = false
            let held = c.held
            c.held = []
            deliver(held, on: c)
        }
    }

    /// Something left the phone on a busy link, as an upload still on its way does.
    public func progress() {
        for c in live where c.holding { c.link.wentOut() }
    }

    /// The Mac closes one link (the first opened is 0).
    public func drop(_ i: Int) {
        if live.indices.contains(i) { live[i].link.end() }
    }

    /// Stops answering without closing anything, as a link does that died while the phone was away.
    public var silent = false
    /// Writing to the links open now fails on the phone (sockets the system let go of while the app was away); links opened
    /// after are fine.
    public var broken = false {
        didSet { for c in live { c.broken = broken } }
    }

    public init(_ c: MacCase, _ o: Options = Options()) {
        self.c = c
        self.o = o
    }

    public func open(host: String, port: Int, within: Duration) async throws -> any Link {
        try await open(host: host, port: port, as: "\(host):\(port)", within: within)
    }

    /// The way from anywhere, over TLS: told apart in `opened` by its "wss://".
    public func openSecure(host: String, port: Int, within: Duration) async throws -> any Link {
        try await open(host: host, port: port, as: "wss://\(host):\(port)", within: within)
    }

    private func open(host: String, port: Int, as address: String, within: Duration) async throws -> any Link {
        opened.append(address)
        openWaits.append(within)
        if let reachable = o.reachable, !reachable.contains(host) { throw TransportError.unreachable("Couldn't reach \(host).") }
        if let delay = o.openDelay[host] {
            try await Task.sleep(for: min(delay, within))
            if delay > within { throw TransportError.unreachable("\(host) didn't answer.") }
        }
        var me: Live!
        let link = QueueLink(send: { [weak self] frame in try self?.received(frame, on: me) }, close: {})
        me = Live(link: link)
        live.append(me)
        mostUnfinished = max(mostUnfinished, live.filter { !$0.link.isClosed && !$0.saidHello }.count)
        return link
    }

    private func received(_ frame: [UInt8], on conn: Live) throws {
        conn.step += 1
        switch conn.step {
        case 1: return // the mode byte
        case 2:
            guard hex(frame) == c.messages[0] else { return conn.link.end() }
            deliver([bytes(c.messages[1])], on: conn)
        case 3:
            guard hex(frame) == c.messages[2] else { return conn.link.end() }
            conn.channel = macChannel()
        default:
            if conn.broken { throw TransportError.closed("Socket is not connected") }
            guard let channel = conn.channel, let plain = try channel.open(frame) else { return }
            let msg = try JSONDecoder().decode(ClientMessage.self, from: Data(plain))
            switch msg {
            case let .hello(hello):
                conn.saidHello = true
                hellos.append(hello)
                send(.welcome(.init(anywhere: o.anywhere, appVersion: "test", epoch: o.epoch, features: o.features, hosts: o.hosts, macName: o.macName, protocol: o.protocolVersion)), on: conn)
                for msg in o.afterWelcome { send(msg, on: conn) }
                if o.dropAfterWelcome { Task { conn.link.end() } }
            case let .request(r):
                requests.append(r.request)
                if silent || conn.deaf { return }
                if let raw = o.rawAnswer?(r.request, r.id) { return sendRaw(raw, on: conn) }
                var ok: JSONValue?
                var error: String?
                do { ok = try o.answer?(r.request) ?? nil } catch let e as FakeMacError { error = e.message } catch { }
                send(.response(.init(error: error, id: r.id, ok: ok)), on: conn)
            case .unknown:
                return
            }
        }
    }

    /// The Mac's side of the channel the case opens: the phone's two ciphers, swapped.
    private func macChannel() -> Channel {
        let k = c.phone
        // swiftlint:disable force_try
        let hs = k.secret.map { try! Handshake.pair(phone: k.device, macKey: k.macKey, secret: $0, fixedEphemeral: k.ephemeral) }
            ?? (try! Handshake.connect(phone: k.device, macKey: k.macKey, fixedEphemeral: k.ephemeral))
        _ = try! hs.write()
        _ = try! hs.read(bytes(c.messages[1]))
        _ = try! hs.write()
        let ciphers = try! hs.finish()
        // swiftlint:enable force_try
        return Channel(send: ciphers.receive, receive: ciphers.send)
    }

    private func send(_ msg: ServerMessage, on conn: Live) {
        // swiftlint:disable:next force_try
        deliver(try! conn.channel!.seal(Array(JSONEncoder().encode(msg))), on: conn)
    }

    /// Hands frames to the phone soon, in order (never inside the phone's own send).
    private func deliver(_ frames: [[UInt8]], on conn: Live) {
        if conn.holding { return conn.held += frames }
        conn.outbox += frames
        guard !conn.draining else { return }
        conn.draining = true
        Task {
            await Task.yield()
            if o.answerDelay > .zero { try? await Task.sleep(for: o.answerDelay) }
            let out = conn.outbox
            conn.outbox = []
            conn.draining = false
            for f in out { conn.link.push(f) }
        }
    }

    private func sendRaw(_ json: String, on conn: Live) {
        // swiftlint:disable:next force_try
        deliver(try! conn.channel!.seal(Array(json.utf8)), on: conn)
    }

    /// Sends any JSON, sealed, to the phone on the newest connection (what a newer Mac might say).
    public func pushRaw(_ json: String) {
        if let conn = live.last, conn.channel != nil { sendRaw(json, on: conn) }
    }

    /// Sends a message to the phone on the newest connection.
    public func push(_ msg: ServerMessage) {
        if let conn = live.last, conn.channel != nil { send(msg, on: conn) }
    }

    /// Drops every connection, as a Mac going to sleep would.
    public func dropAll() {
        for c in live { c.link.end() }
        live = []
    }
}

/// What a fake Mac's `answer` throws to answer with an error.
public struct FakeMacError: Error {
    public let message: String
    public init(_ message: String) { self.message = message }
}

/// A transport that sends each address to its own fake Mac (an address with none is unreachable).
public struct RouteTransport: Transport {
    public let byHost: [String: FakeMac]
    public init(_ byHost: [String: FakeMac]) { self.byHost = byHost }

    public func open(host: String, port: Int, within: Duration) async throws -> any Link {
        guard let mac = byHost[host] else { throw TransportError.unreachable("Couldn't reach \(host).") }
        return try await mac.open(host: host, port: port, within: within)
    }

    public func openSecure(host: String, port: Int, within: Duration) async throws -> any Link {
        guard let mac = byHost[host] else { throw TransportError.unreachable("Couldn't reach \(host).") }
        return try await mac.openSecure(host: host, port: port, within: within)
    }
}

/// The Mac kept in memory, with a switch for a Keychain that refuses (a locked phone).
public final class MemoryStore: MacStore {
    public var mac: PairedMac?
    public var locked = false
    public init(_ mac: PairedMac? = nil) { self.mac = mac }
    public func load() async throws -> PairedMac? {
        if locked { throw FakeMacError("User interaction is not allowed.") }
        return mac
    }

    public func save(_ mac: PairedMac) async throws { self.mac = mac }
    public func forget() async throws { mac = nil }
}
