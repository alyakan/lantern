import Foundation
import Network

/// The Wi-Fi and Tailscale transport: a WebSocket to the Mac (binary messages only, as the Mac's pump takes them), on
/// Network.framework, which App Transport Security doesn't govern (the Mac is a bare address on the LAN or the tailnet).
public struct WebSocketTransport: Transport {
    public init() {}

    public func open(host: String, port: Int, within: Duration) async throws -> any Link {
        try await open("ws://\(host):\(port)/", over: .tcp, host: host, within: within)
    }

    /// The Mac by its public name, over TLS with the system's own check that the certificate is that name's. What goes inside
    /// is the same Noise channel as on the Wi-Fi.
    public func openSecure(host: String, port: Int, within: Duration) async throws -> any Link {
        try await open("wss://\(host):\(port)/", over: NWParameters(tls: NWProtocolTLS.Options()), host: host, within: within)
    }

    private func open(_ address: String, over params: NWParameters, host: String, within: Duration) async throws -> any Link {
        guard let url = URL(string: address) else { throw TransportError.unreachable("Couldn't reach \(host).") }
        let ws = NWProtocolWebSocket.Options()
        ws.autoReplyPing = true
        // A frame is at most a Noise message; a little headroom.
        ws.maximumMessageSize = 1 << 17
        params.defaultProtocolStack.applicationProtocols.insert(ws, at: 0)
        let socket = Socket(NWConnection(to: .url(url), using: params))
        // The link is what the session holds, and it holds the socket: nothing else keeps it alive once it is open.
        let link = socket.makeLink()
        do {
            // One no longer wanted (another address got in) stops at once, rather than holding a place on the Mac.
            try await withTaskCancellationHandler {
                try await socket.open(within: within)
            } onCancel: {
                Task { @MainActor in socket.failOpening(CancellationError()) }
            }
        } catch {
            throw TransportError.unreachable(error is CancellationError ? "\(host) didn't answer." : "Couldn't reach \(host).")
        }
        return link
    }
}

/// One WebSocket: Network's callbacks come on its own queue and are handed to the main actor in order. Its link owns it (and
/// the socket points back weakly), so it lives as long as whoever holds the link, and a link let go of hangs up.
private final class Socket {
    private let connection: NWConnection
    private let queue = DispatchQueue(label: "lantern.websocket")
    private weak var link: QueueLink?
    private var opening: CheckedContinuation<Void, any Error>?
    private var timer: Task<Void, Never>?
    private var ready = false
    /// Frames handed to Network and not yet taken by it.
    private var unsent = 0

    init(_ connection: NWConnection) {
        self.connection = connection
    }

    deinit {
        timer?.cancel()
        connection.cancel()
    }

    /// The link to hand out; the caller keeps it, and with it this socket.
    func makeLink() -> QueueLink {
        let link = QueueLink(send: { [self] in try send($0) }, close: { [self] in connection.cancel() })
        self.link = link
        return link
    }

    func open(within: Duration) async throws {
        try await withCheckedThrowingContinuation { (c: CheckedContinuation<Void, any Error>) in
            opening = c
            connection.stateUpdateHandler = { [weak self] state in
                Task { @MainActor in self?.changed(state) }
            }
            connection.start(queue: queue)
            timer = Task { [weak self] in
                try? await Task.sleep(for: within)
                guard !Task.isCancelled else { return }
                self?.failOpening(CancellationError())
            }
        }
    }

    func failOpening(_ error: any Error) {
        guard let c = opening else { return }
        opening = nil
        connection.cancel()
        c.resume(throwing: error)
    }

    private func changed(_ state: NWConnection.State) {
        switch state {
        case .ready:
            guard let c = opening else { return }
            opening = nil
            timer?.cancel()
            timer = nil
            ready = true
            receive()
            c.resume()
        case let .failed(error):
            failOpening(error)
            link?.end()
        case .cancelled:
            failOpening(CancellationError())
            link?.end()
        default:
            // .waiting (no route yet) and .preparing: the open's own time decides.
            break
        }
    }

    private func send(_ frame: [UInt8]) throws {
        guard ready else { throw TransportError.closed("The connection to your Mac closed.") }
        let meta = NWProtocolWebSocket.Metadata(opcode: .binary)
        unsent += 1
        connection.send(content: Data(frame), contentContext: .init(identifier: "frame", metadata: [meta]), completion: .contentProcessed { [weak self] error in
            Task { @MainActor in
                guard let self else { return }
                self.unsent -= 1
                if error != nil {
                    self.link?.close()
                } else if self.unsent > 0 {
                    // Network takes the next only as the last ones leave, so a big upload is heard of frame by frame. One
                    // small frame it takes even on a dead link, which is why that says nothing.
                    self.link?.wentOut()
                }
            }
        })
    }

    private func receive() {
        connection.receiveMessage { [weak self] data, context, _, error in
            let binary = (context?.protocolMetadata(definition: NWProtocolWebSocket.definition) as? NWProtocolWebSocket.Metadata)?.opcode == .binary
            let frame = data.map { [UInt8]($0) }
            Task { @MainActor in
                guard let self, let link = self.link else { return }
                guard error == nil, let frame, binary else { return link.close() }
                link.push(frame)
                self.receive()
            }
        }
    }
}
