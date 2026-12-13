import Foundation
import LanternLink
import Security
import Testing

private final class MemorySecrets: SecretStore {
    var items: [String: String] = [:]
    func get(_ key: String) throws -> String? { items[key] }
    func set(_ value: String, for key: String) throws { items[key] = value }
    func delete(_ key: String) throws { items[key] = nil }
}

/// The React Native app kept everything with expo-secure-store: the native app reads and writes the very same Keychain items,
/// so an update keeps the paired Mac (no pairing again) and the notification extension keeps finding the push key.
@Suite("The Keychain, as the React Native app left it")
struct KeychainTests {
    @Test func namesAnItemTheWayExpoSecureStoreDid() {
        let q = ExpoKeychain.app.query("lantern.paired-mac", service: "app:no-auth")
        #expect(q[kSecClass as String] as? String == kSecClassGenericPassword as String)
        #expect(q[kSecAttrService as String] as? String == "app:no-auth")
        #expect(q[kSecAttrAccount as String] as? Data == Data("lantern.paired-mac".utf8))
        #expect(q[kSecAttrGeneric as String] as? Data == Data("lantern.paired-mac".utf8))
        #expect(q[kSecAttrAccessGroup as String] == nil)
    }

    @Test func readsUnderNoAuthThenAuthThenThePlainServiceAndWritesUnderNoAuth() {
        #expect(ExpoKeychain.app.readServices == ["app:no-auth", "app:auth", "app"])
        #expect(ExpoKeychain.app.writeService == "app:no-auth")
        #expect(ExpoKeychain.app.accessible as String == kSecAttrAccessibleWhenUnlockedThisDeviceOnly as String)
    }

    @Test func keepsThePushKeyWhereTheNotificationExtensionLooks() {
        let push = ExpoKeychain.push
        #expect(push.writeService == "lantern.push:no-auth")
        #expect(push.accessGroup == "2NT5QR24SX.com.alyakan.lantern.push")
        #expect(push.accessible as String == kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly as String)
        let q = push.query(PushKeychain.name, service: push.writeService)
        #expect(q[kSecAttrAccount as String] as? Data == Data("push-key".utf8))
        #expect(q[kSecAttrAccessGroup as String] as? String == "2NT5QR24SX.com.alyakan.lantern.push")
    }

    @Test func theMacIsKeptUnderTheReactNativeAppsNameAndShape() async throws {
        let secrets = MemorySecrets()
        // What the React Native app wrote (storage.ts: JSON.stringify of its PairedMac).
        secrets.items["lantern.paired-mac"] = #"{"macKey":"bWFj","deviceKey":"ZGV2","hosts":["192.168.1.20","100.90.157.106"],"port":47123,"macName":"Aly's Mac"}"#
        let store = KeychainMacStore(secrets)
        let mac = try #require(try await store.load())
        #expect(mac == PairedMac(macKey: "bWFj", deviceKey: "ZGV2", hosts: ["192.168.1.20", "100.90.157.106"], port: 47123, macName: "Aly's Mac"))
        try await store.save(PairedMac(macKey: "a", deviceKey: "b", hosts: [], port: 1, macName: "M"))
        let saved = try #require(secrets.items["lantern.paired-mac"])
        #expect(try JSONDecoder().decode(PairedMac.self, from: Data(saved.utf8)) == PairedMac(macKey: "a", deviceKey: "b", hosts: [], port: 1, macName: "M"))
        try await store.forget()
        #expect(secrets.items["lantern.paired-mac"] == nil)
    }

    @Test func somethingElseUnderTheMacsNameIsNoMac() async throws {
        let secrets = MemorySecrets()
        secrets.items["lantern.paired-mac"] = #"{"macKey":"a"}"#
        #expect(try await KeychainMacStore(secrets).load() == nil)
        secrets.items["lantern.paired-mac"] = "not json"
        #expect(try await KeychainMacStore(secrets).load() == nil)
    }

    @Test func thePushKeyGoesUnderItsOwnName() throws {
        let secrets = MemorySecrets()
        let keys = PushKeychain(secrets)
        try keys.write("k")
        #expect(secrets.items == ["push-key": "k"])
        #expect(try keys.read() == "k")
        try keys.forget()
        #expect(try keys.read() == nil)
    }
}
