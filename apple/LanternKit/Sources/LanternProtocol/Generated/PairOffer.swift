// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// A pairing code made for a phone to show another device (the answer to Request::PairOffer). Secret until it is used or has
/// expired: it is never logged, and the phone shows it only behind Face ID.
public struct PairOffer: Codable, Sendable, Hashable {
    /// When it stops working, in milliseconds since 1970.
    public var expiresAt: Int
    /// The link the QR code holds (lantern://pair?…), for pasting where a camera can't scan it.
    public var link: String
    /// The QR code's squares, one string per row: "1" a dark square, "0" a light one. No margin around it.
    public var modules: [String]

    public init(expiresAt: Int, link: String, modules: [String]) {
        self.expiresAt = expiresAt
        self.link = link
        self.modules = modules
    }

    enum CodingKeys: String, CodingKey {
        case expiresAt = "expires_at"
        case link
        case modules
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        expiresAt = try c.decode(Int.self, forKey: .expiresAt)
        link = try c.decode(String.self, forKey: .link)
        modules = try c.decode([String].self, forKey: .modules)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(expiresAt, forKey: .expiresAt)
        try c.encode(link, forKey: .link)
        try c.encode(modules, forKey: .modules)
    }
}
