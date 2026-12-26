import Foundation
import Network

/// Which reports of the network are a change: the system reports it often, and its first report is only where things stand.
nonisolated public struct PathFilter: Sendable {
    private var last: String?
    public init() {}

    public mutating func isChange(_ path: String) -> Bool {
        defer { last = path }
        return last != nil && last != path
    }
}

/// Says when the phone's network becomes a different one.
public protocol NetworkWatching {
    func watch(_ changed: @escaping @MainActor @Sendable () -> Void)
}

/// The system's own watch: Wi-Fi to mobile, another Wi-Fi, a VPN (Tailscale's) on or off.
public final class NetworkPathWatcher: NetworkWatching {
    private let monitor = NWPathMonitor()
    private var filter = PathFilter()
    private var settling: Task<Void, Never>?

    public init() {}

    public func watch(_ changed: @escaping @MainActor @Sendable () -> Void) {
        monitor.pathUpdateHandler = { [weak self] path in
            let said = "\(path.status) \(path.availableInterfaces.map(\.name)) \(path.gateways)"
            Task { @MainActor in self?.saw(said, changed) }
        }
        monitor.start(queue: DispatchQueue(label: "lantern.network"))
    }

    private func saw(_ path: String, _ changed: @escaping @MainActor @Sendable () -> Void) {
        guard filter.isChange(path) else { return }
        // A change comes as a burst of reports: acted on once they stop.
        settling?.cancel()
        settling = Task {
            try? await Task.sleep(for: .milliseconds(300))
            if !Task.isCancelled { changed() }
        }
    }
}
