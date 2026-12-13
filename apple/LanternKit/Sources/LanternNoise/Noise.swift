import CryptoKit
import Foundation

/// The phone's half of Lantern's Noise handshakes (the Mac's src-tauri/src/remote/secure.rs), on CryptoKit. Pairing is
/// Noise_XXpsk3_25519_ChaChaPoly_SHA256 with the QR code's one-time secret; connecting again is
/// Noise_XX_25519_ChaChaPoly_SHA256. The phone always starts, and it checks the Mac's key against the one it pinned from the
/// QR code before it sends its own: a Mac with another key never learns this phone's.
public enum Noise {
    public static let pairPattern = "Noise_XXpsk3_25519_ChaChaPoly_SHA256"
    public static let connectPattern = "Noise_XX_25519_ChaChaPoly_SHA256"
    /// Bound into every handshake: one for anything else (another protocol, another version) fails.
    public static let prologue = Array("lantern-remote/1".utf8)
    /// What the phone sends before its handshake (secure.rs's PAIR and CONNECT).
    public static let pairByte: UInt8 = 0x50
    public static let connectByte: UInt8 = 0x43
}

public enum NoiseError: Error, Equatable, LocalizedError {
    case macKeyMismatch
    case notPhonesTurn
    case notMacsTurn
    case notFinished
    case badSecret
    case badKey
    case tooShort
    case authentication
    case tooBig
    case frameTooBig
    case emptyFrame
    case badFlag
    case macMessageTooBig
    case closed

    public var errorDescription: String? {
        switch self {
        case .macKeyMismatch: "This isn't the Mac you paired with."
        case .notPhonesTurn: "It isn't the phone's turn in the handshake."
        case .notMacsTurn: "It isn't the Mac's turn in the handshake."
        case .notFinished: "The handshake isn't finished."
        case .badSecret: "A pairing secret is 32 bytes."
        case .badKey: "That isn't a key."
        case .tooShort: "The Mac's handshake message is too short."
        case .authentication: "A message from the Mac didn't check out."
        case .tooBig: "That message is too big to send."
        case .frameTooBig: "A frame bigger than a Noise message."
        case .emptyFrame: "An empty frame."
        case .badFlag: "A frame with a bad flag."
        case .macMessageTooBig: "The Mac sent a message that is too big."
        case .closed: "The secure channel is closed."
        }
    }
}

/// An X25519 key pair.
public struct Keypair: Sendable {
    public let privateKey: [UInt8]
    public let publicKey: [UInt8]

    public init(privateKey: [UInt8]) throws {
        guard let key = try? Curve25519.KeyAgreement.PrivateKey(rawRepresentation: privateKey) else { throw NoiseError.badKey }
        self.privateKey = privateKey
        publicKey = Array(key.publicKey.rawRepresentation)
    }

    public static func generate() -> Keypair {
        let key = Curve25519.KeyAgreement.PrivateKey()
        // swiftlint:disable:next force_try
        return try! Keypair(privateKey: Array(key.rawRepresentation))
    }
}

private func sha256(_ data: [UInt8]) -> [UInt8] {
    Array(SHA256.hash(data: data))
}

private func hmac(_ key: [UInt8], _ data: [UInt8]) -> [UInt8] {
    Array(HMAC<SHA256>.authenticationCode(for: data, using: SymmetricKey(data: key)))
}

/// HKDF as Noise defines it, with HMAC-SHA256: two or three 32-byte outputs.
private func hkdf(_ ck: [UInt8], _ ikm: [UInt8], _ n: Int) -> [[UInt8]] {
    let temp = hmac(ck, ikm)
    let o1 = hmac(temp, [1])
    let o2 = hmac(temp, o1 + [2])
    return n == 2 ? [o1, o2] : [o1, o2, hmac(temp, o2 + [3])]
}

private func dh(_ privateKey: [UInt8], _ publicKey: [UInt8]) throws -> [UInt8] {
    guard let mine = try? Curve25519.KeyAgreement.PrivateKey(rawRepresentation: privateKey),
          let theirs = try? Curve25519.KeyAgreement.PublicKey(rawRepresentation: publicKey),
          let shared = try? mine.sharedSecretFromKeyAgreement(with: theirs)
    else { throw NoiseError.badKey }
    return shared.withUnsafeBytes { Array($0) }
}

/// ChaCha20-Poly1305 with Noise's nonce: 4 zero bytes, then the counter, little-endian.
public final class CipherState {
    private let key: [UInt8]?
    private var n: UInt64 = 0

    init(key: [UInt8]? = nil) {
        self.key = key
    }

    var hasKey: Bool { key != nil }

    private func nonce() -> ChaChaPoly.Nonce {
        var bytes = [UInt8](repeating: 0, count: 12)
        withUnsafeBytes(of: n.littleEndian) { bytes.replaceSubrange(4 ..< 12, with: $0) }
        // A 12-byte nonce is always valid.
        return try! ChaChaPoly.Nonce(data: bytes)
    }

    public func encrypt(ad: [UInt8], _ plain: [UInt8]) throws -> [UInt8] {
        guard let key else { return plain }
        let box = try ChaChaPoly.seal(plain, using: SymmetricKey(data: key), nonce: nonce(), authenticating: ad)
        n += 1
        return Array(box.ciphertext) + Array(box.tag)
    }

    /// Throws on a message that doesn't authenticate; the counter doesn't move then.
    public func decrypt(ad: [UInt8], _ cipher: [UInt8]) throws -> [UInt8] {
        guard let key else { return cipher }
        guard cipher.count >= 16 else { throw NoiseError.authentication }
        do {
            let box = try ChaChaPoly.SealedBox(nonce: nonce(), ciphertext: cipher.dropLast(16), tag: cipher.suffix(16))
            let plain = try ChaChaPoly.open(box, using: SymmetricKey(data: key), authenticating: ad)
            n += 1
            return Array(plain)
        } catch {
            throw NoiseError.authentication
        }
    }
}

private enum Token { case e, s, ee, es, se, psk }

/// The phone's side of a handshake, a message at a time: write, read, write.
public final class Handshake {
    private static let xx: [[Token]] = [[.e], [.e, .ee, .s, .es], [.s, .se]]
    private static let xxPsk3: [[Token]] = [[.e], [.e, .ee, .s, .es], [.s, .se, .psk]]

    private let s: Keypair
    private let pinned: [UInt8]
    private let psk: [UInt8]?
    private let fixedEphemeral: [UInt8]?
    private let tokens: [[Token]]
    private var ck: [UInt8]
    /// The handshake hash: what both sides end up with once it is finished.
    public private(set) var hash: [UInt8]
    private var cipher = CipherState()
    private var e: Keypair?
    private var re: [UInt8]?
    private var rs: [UInt8]?
    private var step = 0
    private var failed = false

    /// `pinned`: the Mac's key from the QR code; the handshake fails if the Mac proves another. `fixedEphemeral` is for
    /// tests (the recorded transcripts and the published vectors), as is a prologue other than Lantern's.
    init(phone: Keypair, pinned: [UInt8], psk: [UInt8]?, fixedEphemeral: [UInt8]? = nil, prologue: [UInt8] = Noise.prologue) throws {
        s = phone
        self.pinned = pinned
        self.psk = psk
        self.fixedEphemeral = fixedEphemeral
        tokens = psk == nil ? Self.xx : Self.xxPsk3
        let name = Array((psk == nil ? Noise.connectPattern : Noise.pairPattern).utf8)
        hash = name.count <= 32 ? name + [UInt8](repeating: 0, count: 32 - name.count) : sha256(name)
        ck = hash
        mixHash(prologue)
    }

    public static func pair(phone: Keypair, macKey: [UInt8], secret: [UInt8], fixedEphemeral: [UInt8]? = nil) throws -> Handshake {
        guard secret.count == 32 else { throw NoiseError.badSecret }
        return try Handshake(phone: phone, pinned: macKey, psk: secret, fixedEphemeral: fixedEphemeral)
    }

    public static func connect(phone: Keypair, macKey: [UInt8], fixedEphemeral: [UInt8]? = nil) throws -> Handshake {
        try Handshake(phone: phone, pinned: macKey, psk: nil, fixedEphemeral: fixedEphemeral)
    }

    private func mixHash(_ data: [UInt8]) {
        hash = sha256(hash + data)
    }

    private func mixKey(_ ikm: [UInt8]) {
        let out = hkdf(ck, ikm, 2)
        ck = out[0]
        cipher = CipherState(key: out[1])
    }

    private func mixKeyAndHash(_ ikm: [UInt8]) {
        let out = hkdf(ck, ikm, 3)
        ck = out[0]
        mixHash(out[1])
        cipher = CipherState(key: out[2])
    }

    private func encryptAndHash(_ plain: [UInt8]) throws -> [UInt8] {
        let c = try cipher.encrypt(ad: hash, plain)
        mixHash(c)
        return c
    }

    private func decryptAndHash(_ c: [UInt8]) throws -> [UInt8] {
        let p = try cipher.decrypt(ad: hash, c)
        mixHash(c)
        return p
    }

    /// Messages 1 and 3. `payload`: what goes in them (Lantern's handshakes carry none).
    public func write(payload: [UInt8] = []) throws -> [UInt8] {
        guard !failed, step == 0 || step == 2 else { throw NoiseError.notPhonesTurn }
        var out: [UInt8] = []
        for token in tokens[step] {
            switch token {
            case .e:
                let ephemeral = try fixedEphemeral.map(Keypair.init(privateKey:)) ?? Keypair.generate()
                e = ephemeral
                out += ephemeral.publicKey
                mixHash(ephemeral.publicKey)
                if psk != nil { mixKey(ephemeral.publicKey) }
            case .s:
                out += try encryptAndHash(s.publicKey)
            case .se:
                mixKey(try dh(s.privateKey, re ?? []))
            case .psk:
                mixKeyAndHash(psk ?? [])
            case .ee, .es:
                break
            }
        }
        out += try encryptAndHash(payload)
        step += 1
        return out
    }

    /// Message 2: the Mac's, and its payload. Throws when it doesn't authenticate, or proves a key other than the pinned
    /// one (and then the handshake can't go on: the phone's own key is never sent).
    public func read(_ message: [UInt8]) throws -> [UInt8] {
        guard !failed, step == 1 else { throw NoiseError.notMacsTurn }
        do {
            var at = 0
            func take(_ n: Int) throws -> [UInt8] {
                guard at + n <= message.count else { throw NoiseError.tooShort }
                defer { at += n }
                return Array(message[at ..< at + n])
            }
            for token in tokens[1] {
                switch token {
                case .e:
                    let theirs = try take(32)
                    re = theirs
                    mixHash(theirs)
                    if psk != nil { mixKey(theirs) }
                case .ee:
                    mixKey(try dh(e?.privateKey ?? [], re ?? []))
                case .s:
                    let key = try decryptAndHash(take(32 + (cipher.hasKey ? 16 : 0)))
                    guard key == pinned else { throw NoiseError.macKeyMismatch }
                    rs = key
                case .es:
                    mixKey(try dh(e?.privateKey ?? [], rs ?? []))
                case .se, .psk:
                    break
                }
            }
            let payload = try decryptAndHash(Array(message[at...]))
            step += 1
            return payload
        } catch {
            failed = true
            throw error
        }
    }

    /// The open channel's two ciphers: the phone sends with the first, reads with the second.
    public func finish() throws -> (send: CipherState, receive: CipherState) {
        guard step == 3 else { throw NoiseError.notFinished }
        let out = hkdf(ck, [], 2)
        return (CipherState(key: out[0]), CipherState(key: out[1]))
    }
}
