import Foundation
import LanternLink
import Testing

/// mobile/src/protocol/push-vector.json's key: what the Mac and the notification extension are checked against.
private let vectorKey = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8="
private let counting: (Int) -> [UInt8] = { n in (0 ..< n).map { UInt8($0) } }

private final class MemoryPushKeys: PushKeyStore {
    var value: String?
    var writes = 0
    var broken = false
    init(_ value: String? = nil) { self.value = value }
    func read() throws -> String? {
        if broken { throw PairingCodeError(message: "no access group") }
        return value
    }

    func write(_ key: String) throws {
        value = key
        writes += 1
    }

    func forget() throws { value = nil }
}

@Suite("The key for the words of notifications")
struct PushKeyTests {
    @Test func isStandardBase64WithPadding() {
        #expect(toBase64(counting(PushKey.bytes)) == vectorKey)
        #expect(toBase64([251, 255, 191]) == "+/+/")
        #expect(toBase64([1]) == "AQ==")
    }

    @Test func isMadeOnceKeptAndTheSameOneComesBack() throws {
        let store = MemoryPushKeys()
        let first = try PushKey.ensure(store, random: counting)
        #expect(first == vectorKey)
        #expect(try PushKey.ensure(store, random: { [UInt8](repeating: 9, count: $0) }) == first)
        #expect(store.writes == 1)
    }

    @Test func isMadeAgainIfWhatWasKeptIsNotAKey() throws {
        let store = MemoryPushKeys("not a key")
        #expect(try PushKey.ensure(store, random: counting) == vectorKey)
        #expect(store.writes == 1)
    }

    @Test func isSentToAMacThatListsPushkey() async {
        var sent: [String] = []
        #expect(await PushKey.share(features: ["pushkey"], store: MemoryPushKeys(), random: counting) { sent.append($0) })
        #expect(sent == [vectorKey])
    }

    @Test func nothingIsSentToAMacThatDoesntOrFromAPhoneWithNoKeychainGroup() async {
        var sent: [String] = []
        #expect(await !PushKey.share(features: ["liveactivity"], store: MemoryPushKeys(), random: counting) { sent.append($0) })
        #expect(await !PushKey.share(features: ["pushkey"], store: nil, random: counting) { sent.append($0) })
        #expect(sent.isEmpty)
    }

    @Test func isNoTroubleWhenTheKeychainOrTheMacSaysNo() async {
        let broken = MemoryPushKeys()
        broken.broken = true
        #expect(await !PushKey.share(features: ["pushkey"], store: broken, random: counting) { _ in })
        #expect(await !PushKey.share(features: ["pushkey"], store: MemoryPushKeys(), random: counting) { _ in throw PairingCodeError(message: "The Mac said no") })
    }
}
