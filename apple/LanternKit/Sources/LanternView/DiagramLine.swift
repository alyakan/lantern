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

/// Why a diagram wasn't drawn, as far as the phone can tell.
public enum DiagramFault: Sendable, Equatable {
    /// Mermaid said the source is wrong, or it is over diagramMaxSource: no number of tries draws it.
    case source
    /// It ran past diagramDrawLimit. `away`: the app left the foreground meanwhile, so the clock ran on while nothing drew.
    case timedOut(away: Bool)
    /// The page's process died while it was drawing this one.
    case crashed
    /// The page couldn't draw anything (it didn't load, or mermaid isn't in it): nothing to do with this diagram.
    case renderer
}

/// What a block does after a failure.
public enum DiagramRetry: Sendable, Equatable {
    /// Nothing: it shows its code under the failure line.
    case never
    /// It is tried again at once, on a fresh page.
    case now
    /// It shows Try again.
    case onTap
}

public struct DiagramFailure: Sendable, Equatable {
    public let retry: DiagramRetry
    /// Kept for the session, so a block scrolled back to shows it at once instead of drawing (and failing) again.
    public let kept: Bool

    public init(retry: DiagramRetry, kept: Bool) {
        self.retry = retry
        self.kept = kept
    }
}

/// How a failure is handled. `retried`: this was already a second try (the block's own, or Try again). Only the source itself
/// fails for good; a diagram that is too heavy, or that crashes the page twice, is kept with Try again, so it doesn't stall or
/// crash the page again each time it scrolls into view; the rest are tried again once by themselves, and then offer Try again.
public func diagramFailure(_ fault: DiagramFault, retried: Bool) -> DiagramFailure {
    switch fault {
    case .source: DiagramFailure(retry: .never, kept: true)
    case .timedOut(away: false): DiagramFailure(retry: .onTap, kept: true)
    case .crashed: retried ? DiagramFailure(retry: .onTap, kept: true) : DiagramFailure(retry: .now, kept: false)
    case .timedOut(away: true), .renderer: DiagramFailure(retry: retried ? .onTap : .now, kept: false)
    }
}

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
