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

    /// A token someone chose (LANTERN_TWEAKS_TOKEN) if it is strong enough to hold the door, else nil and a fresh one is made: real hex
    /// of 32 or more digits (16 bytes), or real base64 that decodes to 16 or more bytes, and not made of a handful of characters
    /// repeated (fewer than 8 different ones). A short or wordy one could be guessed.
    static func chosenToken(_ given: String) -> String? {
        guard given.utf8.count <= 256, Set(given).count >= 8 else { return nil }
        let hexDigits = Set("0123456789abcdefABCDEF")
        if given.allSatisfy({ hexDigits.contains($0) }) {
            return (data(hex: given)?.count ?? 0) >= 16 ? given : nil
        }
        // Base64, or its URL-safe form, with or without the `=` at the end.
        var body = given.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        while body.hasSuffix("=") { body.removeLast() }
        let alphabet = Set("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/")
        guard !body.isEmpty, body.allSatisfy({ alphabet.contains($0) }), body.count % 4 != 1 else { return nil }
        body += String(repeating: "=", count: (4 - body.count % 4) % 4)
        return (Data(base64Encoded: body)?.count ?? 0) >= 16 ? given : nil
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

/// What the Mac may ask once it has proved itself: list the knobs, set one to a number, replay, name the tagged view at a spot, and
/// take a picture of the app's own screen (once, or filmed or recorded while the animation replays). Nothing else is understood, and nothing
/// here reads a path, runs code or touches anything but the store and the app's own window.
@MainActor
enum TweakWire {
    /// What this package can do with the screen, said in the hello, so a Mac never asks for what an app doesn't have.
    nonisolated static let can = ["snapshot", "film", "video"]
    /// The most bytes a recording may be.
    nonisolated static let videoBytesMax = 1_400_000

    private struct Request: Decodable {
        let op: String
        let id: String?
        let value: Double?
        let x: Double?
        let y: Double?
        let frames: Int?
        let every_ms: Int?
    }

    /// Answers a line: `record` and `film` replay the animation and take a moment, the rest answer at once.
    static func answer(to line: Data, store: TweakStore, tags: TagRegistry = .shared) async -> Data {
        if let request = try? JSONDecoder().decode(Request.self, from: line), request.op == "record" {
            return await record(store: store)
        }
        if let request = try? JSONDecoder().decode(Request.self, from: line), request.op == "film" {
            guard let shots = await TweakShot.film(frames: request.frames ?? 10, everyMs: request.every_ms ?? 80, replay: { store.replay() }) else {
                return failure("The screen can't be photographed right now.")
            }
            return encode(["ok": true, "frames": shots])
        }
        return reply(to: line, store: store, tags: tags)
    }

    /// Replays the animation and records the screen as it plays.
    private static func record(store: TweakStore) async -> Data {
        #if canImport(UIKit)
        if TweakRecorder.busy { return failure("The app is recording already.") }
        guard let clip = await TweakRecorder.record(replay: { store.replay() }) else { return failure("The screen can't be recorded right now.") }
        guard clip.video.count <= videoBytesMax else { return failure("The recording came out too large.") }
        return encode([
            "ok": true, "video": clip.video.base64EncodedString(), "still": clip.still.base64EncodedString(),
            "width": clip.width, "height": clip.height, "duration_ms": Int((clip.duration * 1000).rounded()), "stats": clip.stats,
        ])
        #else
        return failure("The screen can't be recorded right now.")
        #endif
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
        case "snapshot":
            guard let jpeg = TweakShot.jpeg() else { return failure("The screen can't be photographed right now.") }
            return encode(["ok": true, "image": jpeg.base64EncodedString()])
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
