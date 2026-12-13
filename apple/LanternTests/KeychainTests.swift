import Foundation
import LanternLink
import Testing

/// The real Keychain, inside the app: what the package's tests can only check by the names it uses.
@Suite("The app's Keychain")
struct AppKeychainTests {
    @Test func keepsReadsAndForgetsAString() throws {
        let keychain = ExpoKeychain.app
        let name = "lantern.test.\(UUID().uuidString)"
        defer { try? keychain.delete(name) }
        #expect(try keychain.get(name) == nil)
        try keychain.set("first", for: name)
        #expect(try keychain.get(name) == "first")
        try keychain.set("second", for: name)
        #expect(try keychain.get(name) == "second")
        try keychain.delete(name)
        #expect(try keychain.get(name) == nil)
    }

    @Test func findsWhatExpoSecureStoreKeptUnderItsOlderPlainService() throws {
        let keychain = ExpoKeychain.app
        let name = "lantern.test.\(UUID().uuidString)"
        defer { try? keychain.delete(name) }
        var legacy = keychain.query(name, service: "app")
        legacy[kSecValueData as String] = Data("old".utf8)
        #expect(SecItemAdd(legacy as CFDictionary, nil) == errSecSuccess)
        #expect(try keychain.get(name) == "old")
        // Writing it again moves it under ":no-auth", and the old copy goes.
        try keychain.set("new", for: name)
        var plain = keychain.query(name, service: "app")
        plain[kSecMatchLimit as String] = kSecMatchLimitOne
        #expect(SecItemCopyMatching(plain as CFDictionary, nil) == errSecItemNotFound)
        #expect(try keychain.get(name) == "new")
    }
}
