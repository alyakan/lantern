import Foundation
import LanternLink
import LanternNoise
import LanternProtocol
import LanternTestSupport
import Network
import Testing

private let a = "192.168.1.20"
private let name = "mac.tail0.ts.net"
private let kept = "mac.tail0.ts.net:10000"
private let wss = "wss://mac.tail0.ts.net:10000"
private let never: Duration = .seconds(3600)

/// A Rig paired with a Mac kept at `hosts`, which the phone was told it can reach at `anywhere` from anywhere.
private func rig(_ hosts: [String] = [a], anywhere: String? = kept, _ change: (inout FakeMac.Options) -> Void = { _ in }, transport: (any Transport)? = nil) -> Rig {
    var o = FakeMac.Options()
    o.anywhere = kept
    change(&o)
    let r = Rig(.connect, o, transport: transport)
    var mac = paired(r.k, hosts: hosts)
    mac.anywhere = anywhere
    r.store.mac = mac
    return r
}

/// Every address on the Wi-Fi opens and then says nothing; the way from anywhere is the fake Mac's.
private struct SilentAtHome: Transport {
    let mac: FakeMac
    func open(host: String, port: Int, within: Duration) async throws -> any Link {
        QueueLink(send: { _ in }, close: {})
    }

    func openSecure(host: String, port: Int, within: Duration) async throws -> any Link {
        try await mac.openSecure(host: host, port: port, within: within)
    }
}

@Suite("Reaching the Mac from anywhere", .serialized)
struct AnywhereTests {
    @Test func theNameIsKeptFromTheWelcomeAndForgottenWhenTheMacStopsSayingIt() async {
        let r = rig(anywhere: nil)
        await r.conn.start()
        #expect(await until({ r.store.mac?.anywhere == kept }))
        #expect(r.store.mac?.hosts == [a])
        r.mac.o.anywhere = nil
        r.mac.drop(0)
        #expect(await until({ r.mac.hellos.count == 2 && r.store.mac?.anywhere == nil }, tries: 1200))
        r.conn.stop()
    }

    @Test func pairingKeepsTheNameAndNeverDialsIt() async throws {
        var o = FakeMac.Options()
        o.anywhere = kept
        let r = Rig(.pair, o)
        try await r.conn.pair(offer(r.k))
        #expect(r.store.mac?.anywhere == kept)
        #expect(!r.mac.opened.contains { $0.hasPrefix("wss") })
        r.conn.stop()
    }

    @Test func whenNothingDirectAnswersItComesInFromAnywhere() async {
        let hosts = [a, "10.0.0.5", "100.64.0.7"]
        let r = rig(hosts) { $0.openDelay = Dictionary(uniqueKeysWithValues: hosts.map { ($0, never) }) }
        let started = ContinuousClock.now
        await r.conn.start()
        #expect(await until({ r.last?.host == name }, tries: 800))
        #expect(ContinuousClock.now - started < .seconds(3))
        #expect(r.mac.opened.contains(wss))
        // It is not an address to dial without TLS another time.
        await sleep(100)
        #expect(r.store.mac?.hosts == hosts)
        #expect(r.store.mac?.anywhere == kept)
        // The next try still dials it as what it is.
        r.mac.drop(r.mac.openLinks - 1)
        r.conn.stop()
        await r.conn.start()
        #expect(await until({ r.mac.hellos.count == 2 }, tries: 800))
        #expect(!r.mac.opened.contains("\(name):47123"))
        r.conn.stop()
    }

    @Test func theDirectWayWinsWhenBothAnswer() async {
        let r = rig()
        await r.conn.start()
        #expect(await until({ r.last?.kind == "connected" }))
        await sleep(1300)
        #expect(r.last?.host == a)
        #expect(r.mac.opened == ["\(a):47123"])
        r.conn.stop()
    }

    /// Both stand open together, and both handshakes run: the one on the Wi-Fi started first and wins, the other is closed.
    @Test func theDirectOneWinsWhenBothSocketsAreOpen() async {
        let r = rig { $0.answerDelay = .milliseconds(100) }
        // Behind by enough that a loaded machine can't swap them, and still dialled before the first is in.
        r.conn.anywhereAfter = .milliseconds(50)
        r.conn.headStart = .seconds(2)
        await r.conn.start()
        #expect(await until({ r.last?.kind == "connected" }, tries: 800))
        #expect(r.last?.host == a)
        #expect(r.mac.opened.contains(wss))
        await sleep(300)
        #expect(r.mac.openLinks == 1)
        r.conn.stop()
    }

    @Test func everyDirectAddressFailingAtOnceDoesntWaitToDialFromAnywhere() async {
        let r = rig { $0.reachable = [name] }
        r.conn.anywhereAfter = .seconds(30)
        await r.conn.start()
        #expect(await until({ r.last?.host == name }, tries: 200))
        r.conn.stop()
    }

    @Test func threeSilentSocketsAtHomeDontKeepTheWayFromAnywhereOut() async {
        let mac = FakeMac(.connect)
        mac.o.anywhere = kept
        let r = rig(["10.0.0.1", "10.0.0.2", "10.0.0.3", "10.0.0.4"], transport: SilentAtHome(mac: mac))
        r.conn.stagger = .milliseconds(10)
        r.conn.headStart = .milliseconds(100)
        r.conn.anywhereAfter = .milliseconds(200)
        await r.conn.start()
        #expect(await until({ r.last?.host == name }, tries: 600))
        r.conn.stop()
    }

    @Test(arguments: ["mac.tail0.ts.net", "mac.tail0.ts.net:0", "mac.tail0.ts.net:99999", "a/b.ts.net:10000", ":10000", "user@host.ts.net:10000", ""])
    func somethingThatIsntANameAndPortIsNotKept(_ said: String) async {
        let r = rig(anywhere: nil) { $0.anywhere = said }
        await r.conn.start()
        #expect(await until({ r.last?.kind == "connected" }))
        await sleep(100)
        #expect(r.store.mac?.anywhere == nil)
        r.conn.stop()
    }

    @Test func theWayFromAnywhereSpeaksTLS() async throws {
        let server = try FirstByte()
        let port = try await server.start()
        _ = await thrown { _ = try await WebSocketTransport().openSecure(host: "127.0.0.1", port: port, within: .milliseconds(500)) }
        #expect(await until({ server.first != nil }))
        // A TLS handshake record, not a plain "GET".
        #expect(server.first == 0x16)
        server.stop()
    }
}

/// Keeps the first byte anyone sends it.
nonisolated private final class FirstByte: @unchecked Sendable {
    private let listener: NWListener
    private let queue = DispatchQueue(label: "first-byte")
    private let lock = NSLock()
    private var held: [NWConnection] = []
    private var byte: UInt8?
    var first: UInt8? { lock.withLock { byte } }

    init() throws {
        let params = NWParameters.tcp
        params.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: .any)
        listener = try NWListener(using: params)
    }

    func start() async throws -> Int {
        listener.newConnectionHandler = { [self] c in
            lock.withLock { held.append(c) }
            c.start(queue: queue)
            c.receive(minimumIncompleteLength: 1, maximumLength: 1) { [self] data, _, _, _ in
                lock.withLock { byte = data?.first }
            }
        }
        return try await withCheckedThrowingContinuation { cont in
            let once = OnceBox()
            listener.stateUpdateHandler = { [listener] state in
                switch state {
                case .ready: once.run { cont.resume(returning: Int(listener.port!.rawValue)) }
                case let .failed(e): once.run { cont.resume(throwing: e) }
                default: break
                }
            }
            listener.start(queue: queue)
        }
    }

    func stop() {
        listener.cancel()
        queue.async { self.lock.withLock { self.held }.forEach { $0.cancel() } }
    }
}
