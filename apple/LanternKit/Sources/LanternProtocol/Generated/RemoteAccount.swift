// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// A Claude account a chat may run on besides the user's own login, as a phone lists it (the default login is "no account" and is
/// always there). Only the id and the name: where its folder is and who it is signed in as stay on the Mac.
public struct RemoteAccount: Codable, Sendable, Hashable {
    /// What a phone sends back to choose it. The Mac only takes one it listed.
    public var id: String
    public var name: String

    public init(id: String, name: String) {
        self.id = id
        self.name = name
    }

    enum CodingKeys: String, CodingKey {
        case id
        case name
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        name = try c.decode(String.self, forKey: .name)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(id, forKey: .id)
        try c.encode(name, forKey: .name)
    }
}
