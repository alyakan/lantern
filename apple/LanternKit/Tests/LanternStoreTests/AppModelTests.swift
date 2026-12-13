import LanternLink
import LanternProtocol
import LanternStore
import LanternTestSupport
import Testing

@MainActor
private func model(_ mac: FakeMac, store: MemoryStore = MemoryStore(), secrets: MemorySecrets = MemorySecrets()) -> AppModel {
    let m = AppModel(transport: mac, store: store, secrets: secrets, deviceName: "Test phone", appVersion: "1.0", now: { 0 })
    let k = MacCase.pair.phone
    m.connection.newKey = { k.device }
    m.connection.fixedEphemeral = k.ephemeral
    m.connection.wait = { _ in await Task.yield() }
    return m
}

@MainActor
private func link() -> String {
    let k = MacCase.pair.phone
    return "lantern://pair?v=1&k=\(Base64URL.encode(k.macKey))&s=\(Base64URL.encode(k.secret!))&h=192.168.1.20&p=47123&n=Studio&e=99999999999999"
}

@MainActor
private func until(_ ok: () -> Bool) async {
    for _ in 0 ..< 400 where !ok() { await Task.yield() }
}

@MainActor
@Suite("The app's one object")
struct AppModelTests {
    @Test func saysWhatALinkWouldPairWithOrWhyItCant() throws {
        let m = model(FakeMac(.pair))
        guard case let .failure(why) = m.preview("nonsense") else { Issue.record("read nonsense")
            return
        }
        #expect(why.message == "That isn't a Lantern pairing code.")
        #expect(try m.preview(link()).get().macName == "Studio")
    }

    @Test func pairsComesInAndHandsTheConnectionToTheSync() async throws {
        let mac = FakeMac(.pair, .init(answer: { r in r == .listWaiting ? .array([]) : nil }))
        let m = model(mac)
        #expect(await m.pair(link()) == nil)
        await until { if case .connected = m.state { true } else { false } }
        guard case let .connected(welcome, _) = m.state else { Issue.record("not connected: \(m.state)")
            return
        }
        #expect(welcome.epoch == 7)
        mac.push(.chats(.init(chats: [RemoteChat(activeAt: 5, lastSeq: 1, slot: "a", status: .idle)])))
        await until { m.sync.state.chats.count == 1 }
        #expect(m.sync.state.epoch == 7)
        // The chats the Mac lists settle what this phone keeps of them: the first time, everything counts as seen.
        await until { m.seen.marks != nil }
        #expect(m.seen.marks == ["a": 5])
    }

    @Test func refusesALinkItCantReadWithoutDialling() async {
        let mac = FakeMac(.pair)
        let m = model(mac)
        #expect(await m.pair("lantern://pair?v=2") == "That code is from a newer Lantern. Update this app.")
        #expect(mac.opened.isEmpty)
    }

    @Test func forgetsTheMacAndWhatWasKeptOfItOnUnpair() async {
        let secrets = MemorySecrets()
        let mac = FakeMac(.pair, .init(answer: { _ in .array([]) }))
        let m = model(mac, secrets: secrets)
        _ = await m.pair(link())
        await until { if case .connected = m.state { true } else { false } }
        await m.pins.load()
        m.pins.set("a", pinned: true)
        await m.unpair()
        #expect(m.state == .unpaired)
        #expect(m.pins.slots.isEmpty)
        #expect(m.sync.state.chats.isEmpty && m.sync.state.epoch == nil)
        #expect(secrets.values["lantern.pinned-chats"] == nil)
    }
}
