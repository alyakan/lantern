import Foundation
import Security

/// Strings kept by name, behind which the Keychain sits (a test stands in for it).
public protocol SecretStore: AnyObject {
    func get(_ key: String) throws -> String?
    func set(_ value: String, for key: String) throws
    func delete(_ key: String) throws
}

nonisolated public struct KeychainError: Error, LocalizedError {
    public let status: OSStatus
    public var errorDescription: String? {
        (SecCopyErrorMessageString(status, nil) as String?) ?? "The Keychain said \(status)."
    }
}

/// The Keychain, read and written exactly as the React Native app's expo-secure-store did (its SecureStoreModule.swift
/// `query`): a generic password whose service is ours with ":no-auth" appended, and whose account and generic attributes are
/// the name's UTF-8 bytes. Reading tries ":no-auth", then ":auth", then the plain service (expo's older way), as expo does. So
/// the native app finds what the old one kept, and the old notification extension the push key the new one writes.
public final class ExpoKeychain: SecretStore {
    /// Everything the app keeps for itself: its own group, readable while the phone is unlocked, never backed up.
    public static let app = ExpoKeychain(service: "app", accessGroup: nil, accessible: kSecAttrAccessibleWhenUnlockedThisDeviceOnly)
    /// The push key: in the group the notification extension shares, readable after first unlock (the extension runs while
    /// the phone is locked).
    public static let push = ExpoKeychain(service: "lantern.push", accessGroup: "2NT5QR24SX.com.alyakan.lantern.push", accessible: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly)

    public let service: String
    public let accessGroup: String?
    public let accessible: CFString

    public init(service: String, accessGroup: String?, accessible: CFString) {
        self.service = service
        self.accessGroup = accessGroup
        self.accessible = accessible
    }

    public var readServices: [String] { ["\(service):no-auth", "\(service):auth", service] }
    public var writeService: String { "\(service):no-auth" }

    public func query(_ key: String, service: String) -> [String: Any] {
        let encoded = Data(key.utf8)
        var q: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrGeneric as String: encoded,
            kSecAttrAccount as String: encoded,
        ]
        if let accessGroup { q[kSecAttrAccessGroup as String] = accessGroup }
        return q
    }

    public func get(_ key: String) throws -> String? {
        for service in readServices {
            var q = query(key, service: service)
            q[kSecMatchLimit as String] = kSecMatchLimitOne
            q[kSecReturnData as String] = kCFBooleanTrue
            var item: CFTypeRef?
            let status = SecItemCopyMatching(q as CFDictionary, &item)
            switch status {
            case errSecSuccess:
                if let data = item as? Data { return String(data: data, encoding: .utf8) }
            case errSecItemNotFound:
                continue
            default:
                throw KeychainError(status: status)
            }
        }
        return nil
    }

    public func set(_ value: String, for key: String) throws {
        var add = query(key, service: writeService)
        add[kSecValueData as String] = Data(value.utf8)
        add[kSecAttrAccessible as String] = accessible
        let status = SecItemAdd(add as CFDictionary, nil)
        switch status {
        case errSecSuccess:
            // As expo does: the other names for it go, so a read never finds an older copy first.
            SecItemDelete(query(key, service: service) as CFDictionary)
            SecItemDelete(query(key, service: "\(service):auth") as CFDictionary)
        case errSecDuplicateItem:
            let update: [String: Any] = [kSecValueData as String: Data(value.utf8), kSecAttrAccessible as String: accessible]
            let status = SecItemUpdate(query(key, service: writeService) as CFDictionary, update as CFDictionary)
            guard status == errSecSuccess else { throw KeychainError(status: status) }
        default:
            throw KeychainError(status: status)
        }
    }

    public func delete(_ key: String) throws {
        let statuses = readServices.map { SecItemDelete(query(key, service: $0) as CFDictionary) }
        if let failure = statuses.first(where: { $0 != errSecSuccess && $0 != errSecItemNotFound }) {
            throw KeychainError(status: failure)
        }
    }
}

/// The paired Mac, kept as the React Native app kept it: JSON under "lantern.paired-mac".
public final class KeychainMacStore: MacStore {
    static let name = "lantern.paired-mac"
    private let secrets: any SecretStore

    public init(_ secrets: any SecretStore = ExpoKeychain.app) {
        self.secrets = secrets
    }

    public func load() async throws -> PairedMac? {
        guard let raw = try secrets.get(Self.name) else { return nil }
        return try? JSONDecoder().decode(PairedMac.self, from: Data(raw.utf8))
    }

    public func save(_ mac: PairedMac) async throws {
        try secrets.set(String(decoding: JSONEncoder().encode(mac), as: UTF8.self), for: Self.name)
    }

    public func forget() async throws {
        try secrets.delete(Self.name)
    }
}

/// The push key, under the name the notification extension reads ("push-key").
public final class PushKeychain: PushKeyStore {
    public static let name = "push-key"
    private let secrets: any SecretStore

    public init(_ secrets: any SecretStore = ExpoKeychain.push) {
        self.secrets = secrets
    }

    public func read() throws -> String? { try secrets.get(Self.name) }
    public func write(_ key: String) throws { try secrets.set(key, for: Self.name) }
    public func forget() throws { try secrets.delete(Self.name) }
}
