import LanternView
import SwiftUI
import UIKit

/// What a viewer shows for one picture: its name and what is different about it (a card's version; a thread's picture has neither),
/// and the size the Mac gave it, so a placeholder has its shape before it arrives.
struct PictureItem: Identifiable, Equatable {
    let id: Int
    var label: String
    var note: String = ""
    var size: CGSize = .zero
}

/// Fetches a card's pictures, each on its own: one that fails says so for itself and can be asked for again (by Retry, or by itself
/// when the connection comes back), and the others carry on.
@Observable @MainActor
final class PictureLoader {
    private(set) var loads: PictureLoads
    private(set) var images: [Int: UIImage] = [:]
    /// Set before the first ask (the loader is made where the model isn't to hand yet).
    var fetch: ((Int) async throws -> UIImage)?
    private var inFlight: Set<Int> = []

    init(count: Int) {
        loads = PictureLoads(count: count)
    }

    /// Asks for every picture that hasn't come, all at once: one that is slow or stuck holds none of the others up.
    func loadAll() async {
        let asks = (0 ..< loads.states.count).filter { images[$0] == nil }.map { index in Task { await self.load(index) } }
        for ask in asks { await ask.value }
    }

    func load(_ index: Int) async {
        guard let fetch, images[index] == nil, !inFlight.contains(index), loads[index] == .loading else { return }
        inFlight.insert(index)
        defer { inFlight.remove(index) }
        do {
            let picture = try await fetch(index)
            images[index] = picture
            loads.loaded(index)
        } catch is CancellationError {
            // The card went away; nothing failed.
        } catch {
            loads.failed(index, pictureFailureWords(error.localizedDescription))
        }
    }

    /// Retry, from the button: asks again for this picture only.
    func retry(_ index: Int) {
        guard loads.retry(index) else { return }
        Task { await load(index) }
    }

    /// The connection is back: every failed picture is asked for again.
    func retryFailed() {
        for index in loads.failedIndices { retry(index) }
    }
}
