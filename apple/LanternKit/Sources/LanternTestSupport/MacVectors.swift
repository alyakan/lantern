import Foundation
import LanternNoise

/// One of the Mac's own handshakes, recorded by src-tauri's secure.rs tests with fixed keys (snow on the Mac's side).
nonisolated public struct MacCase: Decodable, Sendable {
    public struct Frames: Decodable, Sendable {
        public let plain: String
        public let frames: [String]
    }

    public let impostor: Bool
    public let pattern: String
    public let psk: String
    public let phone_static: String
    public let phone_ephemeral: String
    public let mac_static: String
    public let messages: [String]
    public let phone_to_mac: Frames
    public let mac_to_phone: Frames

    /// Every recorded case.
    public static func all() throws -> [MacCase] {
        guard let url = Bundle.module.url(forResource: "noise-vectors", withExtension: "json") else {
            throw CocoaError(.fileNoSuchFile)
        }
        return try JSONDecoder().decode([MacCase].self, from: Data(contentsOf: url))
    }

    // swiftlint:disable force_try
    /// A pairing handshake with the real Mac.
    public static let pair = try! all().first { !$0.psk.isEmpty && !$0.impostor }!
    /// Connecting again to the real Mac.
    public static let connect = try! all().first { $0.psk.isEmpty && !$0.impostor }!
    /// A Mac with a key of its own that completes a pairing handshake: what a phone pinned to the real Mac must refuse.
    public static let impostor = try! all().first(where: \.impostor)!
    // swiftlint:enable force_try

    /// What the phone needs to replay the case: its key and ephemeral, and the Mac's key and the code's secret.
    public var phone: (device: Keypair, ephemeral: [UInt8], macKey: [UInt8], secret: [UInt8]?) {
        // swiftlint:disable:next force_try
        try! (Keypair(privateKey: bytes(phone_static)), bytes(phone_ephemeral), Keypair(privateKey: bytes(mac_static)).publicKey, psk.isEmpty ? nil : bytes(psk))
    }
}

nonisolated public func bytes(_ hex: String) -> [UInt8] {
    var out: [UInt8] = []
    var index = hex.startIndex
    while index < hex.endIndex {
        let next = hex.index(index, offsetBy: 2)
        out.append(UInt8(hex[index ..< next], radix: 16)!)
        index = next
    }
    return out
}

nonisolated public func hex(_ bytes: [UInt8]) -> String {
    bytes.map { String(format: "%02x", $0) }.joined()
}
