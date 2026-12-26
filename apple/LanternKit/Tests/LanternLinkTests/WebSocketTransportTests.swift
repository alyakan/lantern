import Foundation
import LanternLink
import Network
import Testing

/// A WebSocket server on the loopback address, standing in for the Mac's: it sends each binary message back reversed, and
/// closes the connection when it gets "bye".
nonisolated private final class EchoServer: @unchecked Sendable {
    let listener: NWListener
    let queue = DispatchQueue(label: "echo")
    var textOnOpen = false

    init() throws {
        let params = NWParameters.tcp
        let ws = NWProtocolWebSocket.Options()
        ws.autoReplyPing = true
        params.defaultProtocolStack.applicationProtocols.insert(ws, at: 0)
        params.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: .any)
        listener = try NWListener(using: params)
    }

    func start() async throws -> Int {
        listener.newConnectionHandler = { [self] c in
            c.start(queue: queue)
            if textOnOpen {
                let meta = NWProtocolWebSocket.Metadata(opcode: .text)
                c.send(content: Data("hi".utf8), contentContext: .init(identifier: "t", metadata: [meta]), completion: .idempotent)
            }
            receive(c)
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

    private func receive(_ c: NWConnection) {
        c.receiveMessage { [self] data, _, _, error in
            guard error == nil, let data else { return c.cancel() }
            if data == Data("bye".utf8) { return c.cancel() }
            let meta = NWProtocolWebSocket.Metadata(opcode: .binary)
            c.send(content: Data(data.reversed()), contentContext: .init(identifier: "b", metadata: [meta]), completion: .idempotent)
            receive(c)
        }
    }

    func stop() { listener.cancel() }
}

nonisolated private final class SilentServer: @unchecked Sendable {
    let listener: NWListener
    let queue = DispatchQueue(label: "silent")
    private var held: [NWConnection] = []

    init() throws {
        let params = NWParameters.tcp
        params.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: .any)
        listener = try NWListener(using: params)
    }

    func start() async throws -> Int {
        listener.newConnectionHandler = { [self] c in
            held.append(c)
            c.start(queue: queue)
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
        queue.async { self.held.forEach { $0.cancel() } }
    }
}

nonisolated final class OnceBox: @unchecked Sendable {
    private var done = false
    private let lock = NSLock()
    func run(_ f: () -> Void) {
        lock.lock()
        defer { lock.unlock() }
        guard !done else { return }
        done = true
        f()
    }
}

@Suite("The WebSocket to the Mac")
struct WebSocketTransportTests {
    @Test func carriesBinaryFramesBothWays() async throws {
        let server = try EchoServer()
        let port = try await server.start()
        defer { server.stop() }
        let link = try await WebSocketTransport().open(host: "127.0.0.1", port: port, within: .seconds(2))
        try link.send([1, 2, 3])
        try link.send([4, 5])
        #expect(await link.next(within: .seconds(2)) == [3, 2, 1])
        #expect(await link.next(within: .seconds(2)) == [5, 4])
        link.close()
        #expect(link.isClosed)
    }

    /// The review found the socket was only kept alive by the open's timer: once that ran out, sends went nowhere and frames
    /// were dropped, so a real Mac went silent 1.5 s after connecting.
    @Test func keepsCarryingFramesLongAfterItOpened() async throws {
        let server = try EchoServer()
        let port = try await server.start()
        defer { server.stop() }
        let link = try await WebSocketTransport().open(host: "127.0.0.1", port: port, within: .milliseconds(300))
        try link.send([1, 2, 3])
        #expect(await link.next(within: .seconds(2)) == [3, 2, 1])
        try await Task.sleep(for: .seconds(1))
        try link.send([4, 5])
        #expect(await link.next(within: .seconds(2)) == [5, 4])
        #expect(!link.isClosed)
        link.close()
    }

    @Test func saysWhileSomethingBiggerIsStillGoingOut() async throws {
        let server = try EchoServer()
        let port = try await server.start()
        defer { server.stop() }
        let link = try await WebSocketTransport().open(host: "127.0.0.1", port: port, within: .seconds(2))
        #expect(link.lastSent == nil)
        for _ in 1 ... 8 { try link.send([UInt8](repeating: 7, count: 60000)) }
        #expect(await until { link.lastSent != nil })
        link.close()
    }

    /// A link that died can still take a small frame off the phone, so one leaving alone says nothing about the link.
    @Test func oneSmallFrameLeavingIsNoSignOfProgress() async throws {
        let server = try EchoServer()
        let port = try await server.start()
        defer { server.stop() }
        let link = try await WebSocketTransport().open(host: "127.0.0.1", port: port, within: .seconds(2))
        try link.send([1, 2, 3])
        #expect(await link.next(within: .seconds(2)) == [3, 2, 1])
        try await Task.sleep(for: .milliseconds(200))
        #expect(link.lastSent == nil)
        link.close()
    }

    /// The Mac's public listener turns away anything with an Origin, which is what a web page sends: the phone must send none.
    @Test func asksToConnectWithNoOrigin() async throws {
        let server = try RequestCatcher()
        let port = try await server.start()
        defer { server.stop() }
        _ = await thrown { _ = try await WebSocketTransport().open(host: "127.0.0.1", port: port, within: .milliseconds(500)) }
        #expect(await until { server.request.contains("\r\n\r\n") })
        #expect(server.request.lowercased().contains("upgrade: websocket"))
        #expect(!server.request.lowercased().contains("\r\norigin:"))
    }

    @Test func endsWhenTheMacHangsUp() async throws {
        let server = try EchoServer()
        let port = try await server.start()
        defer { server.stop() }
        let link = try await WebSocketTransport().open(host: "127.0.0.1", port: port, within: .seconds(2))
        try link.send(Array("bye".utf8))
        #expect(await link.next(within: .seconds(2)) == nil)
        await link.untilClosed()
        #expect(link.isClosed)
    }

    @Test func aTextMessageIsNotTheMacsAndClosesTheLink() async throws {
        let server = try EchoServer()
        server.textOnOpen = true
        let port = try await server.start()
        defer { server.stop() }
        let link = try await WebSocketTransport().open(host: "127.0.0.1", port: port, within: .seconds(2))
        #expect(await link.next(within: .seconds(2)) == nil)
        #expect(link.isClosed)
    }

    @Test func nothingListeningIsUnreachableWithinItsTime() async throws {
        // A port nothing listens on: the server is started to find a free one, then stopped.
        let server = try EchoServer()
        let port = try await server.start()
        server.stop()
        try await Task.sleep(for: .milliseconds(50))
        let started = ContinuousClock.now
        await #expect(throws: TransportError.self) {
            _ = try await WebSocketTransport().open(host: "127.0.0.1", port: port, within: .milliseconds(800))
        }
        #expect(ContinuousClock.now - started < .seconds(2))
    }

    /// A racer that lost is let go at once, not when its own time runs out.
    @Test func anOpenThatIsNoLongerWantedStopsAtOnce() async throws {
        // A server that takes the connection and never makes a WebSocket of it.
        let server = try SilentServer()
        let port = try await server.start()
        defer { server.stop() }
        let opening = Task { _ = try? await WebSocketTransport().open(host: "127.0.0.1", port: port, within: .seconds(5)) }
        try await Task.sleep(for: .milliseconds(200))
        let started = ContinuousClock.now
        opening.cancel()
        await opening.value
        #expect(ContinuousClock.now - started < .seconds(1))
    }
}

/// A server that only keeps what it is asked.
nonisolated private final class RequestCatcher: @unchecked Sendable {
    private let listener: NWListener
    private let queue = DispatchQueue(label: "request-catcher")
    private let lock = NSLock()
    private var held: [NWConnection] = []
    private var asked = Data()
    var request: String { lock.withLock { String(decoding: asked, as: UTF8.self) } }

    init() throws {
        let params = NWParameters.tcp
        params.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: .any)
        listener = try NWListener(using: params)
    }

    func start() async throws -> Int {
        listener.newConnectionHandler = { [self] c in
            lock.withLock { held.append(c) }
            c.start(queue: queue)
            read(c)
        }
        return try await withCheckedThrowingContinuation { done in
            listener.stateUpdateHandler = { [self] state in
                switch state {
                case .ready:
                    listener.stateUpdateHandler = nil
                    done.resume(returning: Int(listener.port?.rawValue ?? 0))
                case let .failed(error):
                    listener.stateUpdateHandler = nil
                    done.resume(throwing: error)
                default:
                    break
                }
            }
            listener.start(queue: queue)
        }
    }

    private func read(_ c: NWConnection) {
        c.receive(minimumIncompleteLength: 1, maximumLength: 8192) { [self] data, _, ended, error in
            if let data { lock.withLock { asked.append(data) } }
            if !ended, error == nil { read(c) }
        }
    }

    func stop() {
        listener.cancel()
        lock.withLock { held.forEach { $0.cancel() } }
    }
}
