import Foundation
import Network

/// The Wi-Fi and Tailscale transport: a WebSocket to the Mac (binary messages only, as the Mac's pump takes them), on
/// Network.framework, which App Transport Security doesn't govern (the Mac is a bare address on the LAN or the tailnet).
public struct WebSocketTransport: Transport {
    public init() {}

    public func open(host: String, port: Int, within: Duration) async throws -> any Link {
        guard let url = URL(string: "ws://\(host):\(port)/") else { throw TransportError.unreachable("Couldn't reach \(host).") }
        let params = NWParameters.tcp
        let ws = NWProtocolWebSocket.Options()
        ws.autoReplyPing = true
        // A frame is at most a Noise message; a little headroom.
        ws.maximumMessageSize = 1 << 17
        params.defaultProtocolStack.applicationProtocols.insert(ws, at: 0)
        let socket = Socket(NWConnection(to: .url(url), using: params))
        do {
            try await socket.open(within: within)
        } catch {
            throw TransportError.unreachable(error is CancellationError ? "\(host) didn't answer." : "Couldn't reach \(host).")
        }
        return socket.link
    }
}

/// One WebSocket: Network's callbacks come on its own queue and are handed to the main actor in order.
private final class Socket {
    private let connection: NWConnection
    private let queue = DispatchQueue(label: "lantern.websocket")
    private(set) var link: QueueLink!
    private var opening: CheckedContinuation<Void, any Error>?
    private var ready = false

    init(_ connection: NWConnection) {
        self.connection = connection
        link = QueueLink(send: { [weak self] in try self?.send($0) }, close: { [connection] in connection.cancel() })
    }

    func open(within: Duration) async throws {
        try await withCheckedThrowingContinuation { (c: CheckedContinuation<Void, any Error>) in
            opening = c
            connection.stateUpdateHandler = { [weak self] state in
                Task { @MainActor in self?.changed(state) }
            }
            connection.start(queue: queue)
            Task {
                try? await Task.sleep(for: within)
                self.failOpening(CancellationError())
            }
        }
    }

    private func failOpening(_ error: any Error) {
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
            ready = true
            receive()
            c.resume()
        case let .failed(error):
            failOpening(error)
            link.end()
        case .cancelled:
            failOpening(CancellationError())
            link.end()
        default:
            // .waiting (no route yet) and .preparing: the open's own time decides.
            break
        }
    }

    private func send(_ frame: [UInt8]) throws {
        guard ready else { throw TransportError.closed("The connection to your Mac closed.") }
        let meta = NWProtocolWebSocket.Metadata(opcode: .binary)
        connection.send(content: Data(frame), contentContext: .init(identifier: "frame", metadata: [meta]), completion: .contentProcessed { [weak self] error in
            if error != nil { Task { @MainActor in self?.link.close() } }
        })
    }

    private func receive() {
        connection.receiveMessage { [weak self] data, context, _, error in
            let binary = (context?.protocolMetadata(definition: NWProtocolWebSocket.definition) as? NWProtocolWebSocket.Metadata)?.opcode == .binary
            let frame = data.map { [UInt8]($0) }
            Task { @MainActor in
                guard let self else { return }
                guard error == nil, let frame, binary else { return self.link.close() }
                self.link.push(frame)
                self.receive()
            }
        }
    }
}
