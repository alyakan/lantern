#if DEBUG
import Foundation
import Network
import Testing
@testable import LanternTweaks

/// A made-up Mac: one connection to the app, one line at a time.
final class LineClient: @unchecked Sendable {
    private let connection: NWConnection
    private var buffer = Data()

    init(port: UInt16) async throws {
        connection = NWConnection(host: "127.0.0.1", port: NWEndpoint.Port(rawValue: port)!, using: .tcp)
        try await withCheckedThrowingContinuation { (done: CheckedContinuation<Void, Error>) in
            let once = Once()
            connection.stateUpdateHandler = { state in
                switch state {
                case .ready: if once.take() { done.resume() }
                case .failed(let e), .waiting(let e): if once.take() { self.connection.cancel(); done.resume(throwing: e) }
                case .cancelled: if once.take() { done.resume(throwing: CancellationError()) }
                default: break
                }
            }
            connection.start(queue: .global())
        }
    }

    /// The next line, or nil when the app closed the connection first (or nothing came in 3 seconds).
    func line() async -> [String: Any]? {
        while true {
            if let end = buffer.firstIndex(of: 0x0A) {
                let line = buffer[..<end]
                buffer = Data(buffer[buffer.index(after: end)...])
                return (try? JSONSerialization.jsonObject(with: line)) as? [String: Any]
            }
            let more: Data? = await withCheckedContinuation { next in
                let once = Once()
                connection.receive(minimumIncompleteLength: 1, maximumLength: 65536) { data, _, _, error in
                    if once.take() { next.resume(returning: error == nil ? data : nil) }
                }
                DispatchQueue.global().asyncAfter(deadline: .now() + 3) { if once.take() { next.resume(returning: nil) } }
            }
            guard let more, !more.isEmpty else { return nil }
            buffer.append(more)
        }
    }

    func send(_ json: String) { connection.send(content: Data((json + "\n").utf8), completion: .contentProcessed { _ in }) }
    func close() { connection.cancel() }
}

@MainActor
@Suite("The tweak server", .serialized)
struct ServerTests {
    private func start(token: String = "pair-me", limits: Admission.Limits = .init(), authSeconds: Double = 8) async throws -> (TweakServer, TweakStore, UInt16) {
        let store = TweakStore()
        _ = store.declare("Card radius", kind: .number, default: 18, in: 4...32)
        let server = TweakServer(store: store, token: token, app: .init(id: "test.app", name: "Test"), loopbackOnly: true, advertise: false, writeDiscovery: false, limits: limits, authSeconds: authSeconds)
        let port = try await server.start()
        return (server, store, port)
    }

    private func signIn(_ client: LineClient, token: String = "pair-me") async -> Bool {
        guard let hello = await client.line(), let nonceHex = hello["nonce"] as? String, let nonce = TweakAuth.data(hex: nonceHex) else { return false }
        client.send(#"{"auth":"\#(TweakAuth.code(token: token, nonce: nonce))"}"#)
        return await client.line()?["ok"] as? Bool == true
    }

    @Test func sayingHelloGivesAFreshNonceAndNamesTheAppButNeverTheToken() async throws {
        let (server, _, port) = try await start()
        defer { server.stop() }
        let one = try await LineClient(port: port)
        let two = try await LineClient(port: port)
        let a = await one.line(), b = await two.line()
        #expect(a?["hello"] as? String == "lantern-tweaks" && a?["app"] as? String == "test.app")
        #expect(a?["nonce"] as? String != b?["nonce"] as? String)
        #expect(!String(describing: a ?? [:]).contains("pair-me"))
    }

    @Test func theRightProofLetsTheMacListAndSetKnobs() async throws {
        let (server, store, port) = try await start()
        defer { server.stop() }
        let client = try await LineClient(port: port)
        #expect(await signIn(client))
        client.send(#"{"op":"set","id":"Card radius","value":26}"#)
        let set = await client.line()
        #expect(set?["value"] as? Double == 26)
        #expect(store.value("Card radius") == 26)
        client.send(#"{"op":"list"}"#)
        #expect((await client.line()?["tweaks"] as? [[String: Any]])?.count == 1)
    }

    @Test func aWrongProofClosesTheConnectionAndAnythingBeforeProofIsNotAnswered() async throws {
        let (server, store, port) = try await start()
        defer { server.stop() }
        let wrong = try await LineClient(port: port)
        #expect(!(await signIn(wrong, token: "guess")))
        #expect(await wrong.line() == nil, "closed after a wrong proof")
        let eager = try await LineClient(port: port)
        _ = await eager.line()
        eager.send(#"{"op":"set","id":"Card radius","value":30}"#)
        #expect(await eager.line() == nil)
        #expect(store.value("Card radius") == 18)
    }

    @Test func aPictureOfTheScreenIsNeverGivenBeforeProofAndIsAnsweredAfterIt() async throws {
        let (server, _, port) = try await start()
        defer { server.stop() }
        for request in [#"{"op":"snapshot"}"#, #"{"op":"film","frames":3,"every_ms":50}"#] {
            let eager = try await LineClient(port: port)
            _ = await eager.line()
            eager.send(request)
            #expect(await eager.line() == nil, "closed with no picture, no answer at all")
        }
        let client = try await LineClient(port: port)
        #expect(await signIn(client))
        client.send(#"{"op":"snapshot"}"#)
        let still = await client.line()
        // Without a window to draw (a test run) the app says so, and the connection stays usable.
        #expect(still?["ok"] as? Bool == false && still?["error"] is String)
        client.send(#"{"op":"list"}"#)
        #expect((await client.line()?["tweaks"] as? [[String: Any]])?.count == 1)
    }

    @Test func afterManyWrongProofsThatAddressIsShutOutForAWhileAndThenLetBackIn() async throws {
        var limits = Admission.Limits()
        limits.window = 1.5
        let (server, _, port) = try await start(limits: limits)
        defer { server.stop() }
        for _ in 0..<limits.failuresMax {
            let c = try await LineClient(port: port)
            _ = await signIn(c, token: "guess")
        }
        let shut = try await LineClient(port: port)
        #expect(!(await signIn(shut)), "shut out, even with the right token")
        try await Task.sleep(for: .seconds(1.8))
        let back = try await LineClient(port: port)
        #expect(await signIn(back), "the shut-out wears off")
    }

    @Test func aConnectionThatSaysNothingIsClosedAfterTheTimeToSignIn() async throws {
        let (server, _, port) = try await start(authSeconds: 0.4)
        defer { server.stop() }
        let silent = try await LineClient(port: port)
        #expect(await silent.line() != nil, "it says hello")
        let started = Date()
        #expect(await silent.line() == nil, "then it is closed when no proof comes")
        #expect(Date().timeIntervalSince(started) < 2)
    }

    @Test func aSignedInConnectionIsNotClosedByTheTimeToSignIn() async throws {
        let (server, _, port) = try await start(authSeconds: 0.4)
        defer { server.stop() }
        let client = try await LineClient(port: port)
        #expect(await signIn(client))
        try await Task.sleep(for: .seconds(0.8))
        client.send(#"{"op":"list"}"#)
        #expect((await client.line()?["tweaks"] as? [[String: Any]])?.count == 1)
    }

    @Test func silentConnectionsDoNotKeepTheMacOut() async throws {
        let (server, _, port) = try await start()
        defer { server.stop() }
        var hogs: [LineClient] = []
        for _ in 0..<(TweakServer.connectionsMax + 2) { hogs.append(try await LineClient(port: port)) }
        let right = try await LineClient(port: port)
        #expect(await signIn(right), "a silent connection is dropped to make room")
        _ = hogs
    }

    /// Lantern keeps one connection for the knobs and makes one more for each picture, and closes it after.
    @Test func manyPicturesOneAfterAnotherAreAllLetInBesideTheHeldConnection() async throws {
        let (server, store, port) = try await start()
        defer { server.stop() }
        let held = try await LineClient(port: port)
        #expect(await signIn(held))
        for n in 0..<(TweakServer.connectionsMax * 3) {
            let camera = try await LineClient(port: port)
            #expect(await signIn(camera), "picture \(n) let in")
            camera.send(#"{"op":"snapshot"}"#)
            #expect(await camera.line() != nil)
            camera.close()
            try await Task.sleep(for: .milliseconds(100))
        }
        held.send(#"{"op":"set","id":"Card radius","value":26}"#)
        #expect(await held.line()?["value"] as? Double == 26)
        #expect(store.value("Card radius") == 26)
    }

    @Test func aLineThatIsTooLongClosesTheConnection() async throws {
        let (server, _, port) = try await start()
        defer { server.stop() }
        let client = try await LineClient(port: port)
        #expect(await signIn(client))
        client.send(String(repeating: "a", count: TweakServer.lineMax + 10))
        #expect(await client.line() == nil)
    }

    @Test func stoppingItClosesThePort() async throws {
        let (server, _, port) = try await start()
        server.stop()
        try await Task.sleep(for: .milliseconds(200))
        await #expect(throws: (any Error).self) { _ = try await LineClient(port: port) }
    }
}
#endif
