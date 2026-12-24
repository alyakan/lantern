// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

public struct HighlightLine: Codable, Sendable, Hashable {
    public var kind: HighlightKind
    public var text: String

    public init(kind: HighlightKind, text: String) {
        self.kind = kind
        self.text = text
    }

    enum CodingKeys: String, CodingKey {
        case kind
        case text
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        kind = try c.decode(HighlightKind.self, forKey: .kind)
        text = try c.decode(String.self, forKey: .text)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(kind, forKey: .kind)
        try c.encode(text, forKey: .text)
    }
}
