// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

public struct RemoteShipChange: Codable, Sendable, Hashable {
    /// "feat" or "fix".
    public var kind: String
    public var mac: Bool
    public var phone: Bool
    public var title: String

    public init(kind: String, mac: Bool, phone: Bool, title: String) {
        self.kind = kind
        self.mac = mac
        self.phone = phone
        self.title = title
    }

    enum CodingKeys: String, CodingKey {
        case kind
        case mac
        case phone
        case title
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        kind = try c.decode(String.self, forKey: .kind)
        mac = try c.decode(Bool.self, forKey: .mac)
        phone = try c.decode(Bool.self, forKey: .phone)
        title = try c.decode(String.self, forKey: .title)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(kind, forKey: .kind)
        try c.encode(mac, forKey: .mac)
        try c.encode(phone, forKey: .phone)
        try c.encode(title, forKey: .title)
    }
}
