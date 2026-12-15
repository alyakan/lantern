import CryptoKit
import Foundation

/// What the chat keeps a drawing under: a SHA-256 of its kind, its theme and its source, so the caches never hold whole sources
/// and two views of one diagram agree on it cheaply.
public func diagramKey(_ kind: DiagramKind, source: String, dark: Bool) -> String {
    var hash = SHA256()
    hash.update(data: Data("\(kind.rawValue)\n\(dark ? "dark" : "light")\n".utf8))
    hash.update(data: Data(source.utf8))
    return hash.finalize().map { String(format: "%02x", $0) }.joined()
}

/// The longest source the chat tries to draw. Past it a block shows its code under the failure line: a drawing that size wouldn't
/// read in a column, and parsing it would hold up every diagram after it.
public let diagramMaxSource = 200_000

/// Whether a source is too long to draw (see diagramMaxSource).
public func diagramTooLarge(_ source: String) -> Bool {
    source.utf8.count > diagramMaxSource
}

/// How long one drawing may take before the renderer is thrown away and started again.
public let diagramDrawLimit: Duration = .seconds(20)

/// How long the renderer's page (mermaid is 3.5 MB of script) may take to load.
public let diagramLoadLimit: Duration = .seconds(60)

/// A job that took longer than it was given.
public struct TimedOut: Error, Equatable, Sendable {
    public init() {}
}

/// Jobs run one after another, each starting when the one before it has finished (or failed), so a time limit on one counts
/// only its own work, never the wait behind a slow one.
@MainActor
public final class SerialLine {
    private var tail: Task<Void, Never>?

    public init() {}

    public func run<T: Sendable>(_ work: @escaping @MainActor () async throws -> T) async throws -> T {
        let previous = tail
        let job = Task { @MainActor () async throws -> T in
            await previous?.value
            return try await work()
        }
        tail = Task { @MainActor in _ = try? await job.value }
        return try await job.value
    }
}

/// Starts some work that reports back once through `finish`, and gives up with TimedOut if it hasn't after `limit`. Later reports
/// are ignored, so the work may report after giving up (or twice) without harm.
@MainActor
public func timed<T: Sendable>(limit: Duration, _ start: (@escaping @MainActor (Result<T, Error>) -> Void) -> Void) async throws -> T {
    try await withCheckedThrowingContinuation { (done: CheckedContinuation<T, Error>) in
        let once = Once(done)
        let clock = Task { @MainActor in
            try? await Task.sleep(for: limit)
            if !Task.isCancelled { once.finish(.failure(TimedOut())) }
        }
        once.onFinish = { clock.cancel() }
        start { once.finish($0) }
    }
}

@MainActor
private final class Once<T: Sendable> {
    private var done: CheckedContinuation<T, Error>?
    var onFinish: (() -> Void)?

    init(_ done: CheckedContinuation<T, Error>) { self.done = done }

    func finish(_ result: Result<T, Error>) {
        guard let done else { return }
        self.done = nil
        onFinish?()
        onFinish = nil
        done.resume(with: result)
    }
}
