#if DEBUG
import CryptoKit
import Foundation

/// Lets one thing happen once (a continuation resumed from several callbacks).
final class Once: @unchecked Sendable {
    private let lock = NSLock()
    private var taken = false
    func take() -> Bool { lock.lock(); defer { lock.unlock() }; if taken { return false }; taken = true; return true }
    /// Whether it has been taken, without taking it.
    func peek() -> Bool { lock.lock(); defer { lock.unlock() }; return taken }
}

/// How a Mac proves it was given the token, without the token ever crossing the wire: it sends HMAC-SHA256 of a fresh nonce.
enum TweakAuth {
    static func newToken() -> String { hex(randomBytes(24)) }
    static func newNonce() -> Data { randomBytes(16) }

    /// A token someone chose (LANTERN_TWEAKS_TOKEN) if it is strong enough to hold the door: at least 32 characters, all hex or base64
    /// (128 bits when hex), else nil and a fresh one is made. A short or wordy one could be guessed.
    static func chosenToken(_ given: String) -> String? {
        let allowed = CharacterSet(charactersIn: "0123456789abcdefABCDEF").union(CharacterSet(charactersIn: "ghijklmnopqrstuvwxyzGHIJKLMNOPQRSTUVWXYZ+/=_-"))
        guard given.unicodeScalars.count >= 32, given.unicodeScalars.count <= 256, given.unicodeScalars.allSatisfy(allowed.contains) else { return nil }
        return given
    }

    static func code(token: String, nonce: Data) -> String {
        hex(Data(HMAC<SHA256>.authenticationCode(for: nonce, using: SymmetricKey(data: Data(token.utf8)))))
    }

    /// Whether `code` is the right proof for this token and nonce (compared in constant time).
    static func verify(code: String, token: String, nonce: Data) -> Bool {
        guard let given = data(hex: code), given.count == SHA256.byteCount else { return false }
        return HMAC<SHA256>.isValidAuthenticationCode(given, authenticating: nonce, using: SymmetricKey(data: Data(token.utf8)))
    }

    static func hex(_ bytes: Data) -> String { bytes.map { String(format: "%02x", $0) }.joined() }

    static func data(hex text: String) -> Data? {
        guard text.count % 2 == 0, !text.isEmpty else { return nil }
        var out = Data()
        var index = text.startIndex
        while index < text.endIndex {
            let next = text.index(index, offsetBy: 2)
            guard let byte = UInt8(text[index..<next], radix: 16) else { return nil }
            out.append(byte)
            index = next
        }
        return out
    }

    private static func randomBytes(_ count: Int) -> Data {
        var generator = SystemRandomNumberGenerator()
        return Data((0..<count).map { _ in UInt8.random(in: .min ... .max, using: &generator) })
    }
}

/// What the Mac may ask once it has proved itself: list the knobs, set one to a number, replay, and name the tagged view at a spot. Nothing else is understood, and
/// nothing here reads a path, runs code or touches anything but the store.
@MainActor
enum TweakWire {
    private struct Request: Decodable {
        let op: String
        let id: String?
        let value: Double?
        let x: Double?
        let y: Double?
    }

    static func reply(to line: Data, store: TweakStore, tags: TagRegistry = .shared) -> Data {
        guard let request = try? JSONDecoder().decode(Request.self, from: line) else { return failure("That isn't a request this app understands.") }
        switch request.op {
        case "list":
            let tweaks: [[String: Any]] = store.entries.map {
                ["id": $0.id, "kind": $0.kind.rawValue, "min": $0.min, "max": $0.max, "default": $0.defaultValue, "value": $0.value]
            }
            return encode(["ok": true, "tweaks": tweaks, "replays": store.replays])
        case "set":
            guard let id = request.id, let wanted = request.value else { return failure("A set needs an id and a number.") }
            do {
                return encode(["ok": true, "id": id, "value": try store.set(id, to: wanted)])
            } catch {
                return failure(String(describing: error))
            }
        case "replay":
            store.replay()
            return encode(["ok": true])
        case "hit":
            guard let x = request.x, let y = request.y, (0...1).contains(x), (0...1).contains(y) else {
                return failure("A hit needs x and y, each from 0 to 1.")
            }
            guard let hit = tags.hit(x: x, y: y) else { return encode(["ok": true, "hit": NSNull()]) }
            return encode(["ok": true, "hit": ["name": hit.name, "file": hit.file, "line": hit.line]])
        default:
            return failure("That isn't a request this app understands.")
        }
    }

    nonisolated static func failure(_ words: String) -> Data { encode(["ok": false, "error": words]) }

    nonisolated static func encode(_ object: [String: Any]) -> Data {
        (try? JSONSerialization.data(withJSONObject: object, options: [.sortedKeys])) ?? Data(#"{"ok":false}"#.utf8)
    }
}
#endif
