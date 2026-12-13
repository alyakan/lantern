import Foundation

/// Where the push key is kept: the Keychain group the app and its notification extension share (see PushKeychain); a test
/// stands in for it.
public protocol PushKeyStore: AnyObject {
    func read() throws -> String?
    func write(_ key: String) throws
    func forget() throws
}

/// The key this phone made for the words of its notifications. With "Show what Claude asks in notifications" on, the Mac
/// encrypts the command, the file or the question with it; the notification extension reads the key from the Keychain and
/// decrypts it, so Apple only carries bytes it can't read. The phone makes the key and tells the Mac over the paired channel.
public enum PushKey {
    /// ChaCha20-Poly1305's key size.
    public static let bytes = 32

    private static func isKey(_ s: String) -> Bool {
        s.count == 44 && s.hasSuffix("=") && Data(base64Encoded: s)?.count == bytes
    }

    /// The phone's push key: the one it already made, or a new one (kept before it is used). Throws if it can't make or keep one.
    public static func ensure(_ store: any PushKeyStore, random: (Int) -> [UInt8]) throws -> String {
        if let have = try store.read(), isKey(have) { return have }
        let made = toBase64(random(bytes))
        try store.write(made)
        return made
    }

    /// Gives the Mac the key, when it lists "pushkey" (an older Mac ends the connection at a request it doesn't know). Sent on
    /// every connection: the Mac keeps the last one it was given. Any trouble is no matter: the notifications just stay in their
    /// short words. Says whether it was sent.
    public static func share(features: [String], store: (any PushKeyStore)?, random: (Int) -> [UInt8], register: (String) async throws -> Void) async -> Bool {
        guard let store, features.contains("pushkey") else { return false }
        do {
            try await register(ensure(store, random: random))
            return true
        } catch {
            return false
        }
    }
}
