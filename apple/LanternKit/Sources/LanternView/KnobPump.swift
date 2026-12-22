import Foundation

/// Sends a dragged knob's values to the app one at a time, the latest first-class: while one is on its way, newer values of the
/// same knob replace each other, so a fast drag sends the ends and a few between, never every step. `landed()` waits until all
/// that was turned has reached the app (Keep goes after it, so it keeps what is on screen).
@MainActor
public final class KnobPump {
    public typealias Deliver = @MainActor (_ id: String, _ value: Double) async throws -> Double

    private var pending: [(id: String, value: Double)] = []
    private var running: Task<Void, Never>?
    private let gap: Duration
    private let deliver: Deliver
    private let applied: @MainActor (_ id: String, _ value: Double) -> Void
    private let failedWith: @MainActor (_ why: String?) -> Void
    /// Whether the last value sent didn't get there.
    public private(set) var failed = false

    public init(gap: Duration = .milliseconds(40), deliver: @escaping Deliver, applied: @escaping @MainActor (String, Double) -> Void, failed: @escaping @MainActor (String?) -> Void) {
        self.gap = gap
        self.deliver = deliver
        self.applied = applied
        failedWith = failed
    }

    public func turn(_ id: String, to value: Double) {
        pending.removeAll { $0.id == id }
        pending.append((id, value))
        if running == nil {
            running = Task { await drain() }
        }
    }

    /// Resolves once everything turned so far has been sent (or failed to be).
    public func landed() async {
        await running?.value
    }

    private func drain() async {
        while !pending.isEmpty {
            let next = pending.removeFirst()
            do {
                let now = try await deliver(next.id, next.value)
                failed = false
                failedWith(nil)
                // A newer turn of the same knob is on its way: its value is the one to show.
                if !pending.contains(where: { $0.id == next.id }) { applied(next.id, now) }
            } catch {
                failed = true
                failedWith(error.localizedDescription)
            }
            if !pending.isEmpty { try? await Task.sleep(for: gap) }
        }
        running = nil
    }
}
