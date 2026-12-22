// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// The answer to Request::ShipPrepare: the code the phone's next ShipStart for that offer must carry (good once, for two minutes).
public struct RemoteShipConfirm: Codable, Sendable, Hashable {
    public var nonce: String

    public init(nonce: String) {
        self.nonce = nonce
    }

    enum CodingKeys: String, CodingKey {
        case nonce
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        nonce = try c.decode(String.self, forKey: .nonce)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(nonce, forKey: .nonce)
    }
}
