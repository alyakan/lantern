import Foundation
import LanternLink
import Network
import Testing

/// Advertises `_lantern._tcp` as the Mac does (start_remote: its TXT record carries `id`, the start of its key).
nonisolated private final class FakeAdvert: @unchecked Sendable {
    let listener: NWListener
    init(id: String) throws {
        listener = try NWListener(using: .tcp)
        var txt = NWTXTRecord()
        txt["id"] = id
        listener.service = NWListener.Service(name: "Lantern test \(id)", type: "_lantern._tcp", domain: "local.", txtRecord: txt)
        listener.newConnectionHandler = { $0.cancel() }
    }

    func start() async throws -> Int {
        try await withCheckedThrowingContinuation { cont in
            let once = OnceBox()
            listener.stateUpdateHandler = { [listener] state in
                if case .ready = state { once.run { cont.resume(returning: Int(listener.port!.rawValue)) } }
                if case let .failed(e) = state { once.run { cont.resume(throwing: e) } }
            }
            listener.start(queue: .global())
        }
    }

    func stop() { listener.cancel() }
}

@Suite("Finding the Mac by Bonjour")
struct BonjourTests {
    @Test func findsAMacAdvertisingOnThisNetworkWithItsIdAndAnAddressToDial() async throws {
        let id = String(UUID().uuidString.prefix(10))
        let advert = try FakeAdvert(id: id)
        let port = try await advert.start()
        defer { advert.stop() }
        let found = await BonjourDiscovery().find(within: .seconds(3))
        let mine = try #require(found.first { $0.id == id })
        #expect(mine.port == port)
        #expect(!mine.host.isEmpty)
        #expect(!mine.host.contains("%"))
    }

    @Test func tellsAMacAsItFindsItNotWhenItsLookIsOver() async throws {
        let id = String(UUID().uuidString.prefix(10))
        let advert = try FakeAdvert(id: id)
        _ = try await advert.start()
        defer { advert.stop() }
        let started = ContinuousClock.now
        var told: Duration?
        await BonjourDiscovery().find(within: .seconds(4)) { found in
            if found.id == id { told = ContinuousClock.now - started }
        }
        #expect(try #require(told) < .seconds(3))
    }

    @Test func findsNothingQuietlyWhenNothingAdvertises() async {
        let found = await BonjourDiscovery(type: "_lantern-nothing._tcp").find(within: .milliseconds(300))
        #expect(found.isEmpty)
    }
}
