import Foundation

/// What carries frames to and from the Mac (the Mac's transport.rs): a WebSocket on the Wi-Fi or over Tailscale. A transport
/// only moves frames the secure channel sealed; it can't read them.
public protocol Link: AnyObject {
    /// Throws when the frame can't be written (a socket the system let go of while the app was away).
    func send(_ frame: [UInt8]) throws
    /// The next frame; nil when the link is closed, or nothing came within `within`.
    func next(within: Duration?) async -> [UInt8]?
    func close()
    /// Whether it is gone now (what tells a Mac that hung up from one that went quiet).
    var isClosed: Bool { get }
    /// Returns once the connection is gone, from either side.
    func untilClosed() async
    /// When part of something bigger last left this phone with more still to go (nil: never). A link carrying an upload moves
    /// it on; a dead one stops.
    var lastSent: ContinuousClock.Instant? { get }
}

public protocol Transport {
    func open(host: String, port: Int, within: Duration) async throws -> any Link
    /// The same over TLS: how a Mac is reached by its public name from anywhere.
    func openSecure(host: String, port: Int, within: Duration) async throws -> any Link
}

nonisolated public enum TransportError: Error, LocalizedError, Equatable {
    case unreachable(String)
    case closed(String)

    public var errorDescription: String? {
        switch self {
        case let .unreachable(m), let .closed(m): m
        }
    }
}

/// A Link fed by `push`, ended by `end`: what each transport, and the tests' fakes, build theirs from.
public final class QueueLink: Link {
    private let onSend: ([UInt8]) throws -> Void
    private let onClose: () -> Void
    private var queue: [[UInt8]] = []
    private var waiting: [(id: Int, resume: CheckedContinuation<[UInt8]?, Never>)] = []
    private var closing: [CheckedContinuation<Void, Never>] = []
    private var ids = 0
    public private(set) var isClosed = false
    public private(set) var lastSent: ContinuousClock.Instant?

    public init(send: @escaping ([UInt8]) throws -> Void, close: @escaping () -> Void) {
        onSend = send
        onClose = close
    }

    public func send(_ frame: [UInt8]) throws {
        if !isClosed { try onSend(frame) }
    }

    public func next(within: Duration?) async -> [UInt8]? {
        if !queue.isEmpty { return queue.removeFirst() }
        if isClosed { return nil }
        ids += 1
        let id = ids
        return await withCheckedContinuation { c in
            waiting.append((id, c))
            if let within {
                Task {
                    try? await Task.sleep(for: within)
                    self.expire(id)
                }
            }
        }
    }

    private func expire(_ id: Int) {
        guard let i = waiting.firstIndex(where: { $0.id == id }) else { return }
        waiting.remove(at: i).resume.resume(returning: nil)
    }

    /// A frame left this phone, with more waiting behind it.
    public func wentOut() {
        lastSent = .now
    }

    /// A frame from the Mac.
    public func push(_ frame: [UInt8]) {
        guard !isClosed else { return }
        if waiting.isEmpty { queue.append(frame) } else { waiting.removeFirst().resume.resume(returning: frame) }
    }

    /// The far side is gone.
    public func end() {
        guard !isClosed else { return }
        isClosed = true
        for w in waiting { w.resume.resume(returning: nil) }
        waiting = []
        for c in closing { c.resume() }
        closing = []
    }

    public func close() {
        onClose()
        end()
    }

    public func untilClosed() async {
        if isClosed { return }
        await withCheckedContinuation { closing.append($0) }
    }
}
