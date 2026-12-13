// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// "Yours", "Quiet for over a month" (shown folded) or "Review requested".
public struct RemotePullSection: Codable, Sendable, Hashable {
    public var folded: Bool
    public var rows: [RemotePullRow]
    public var title: String

    public init(folded: Bool, rows: [RemotePullRow], title: String) {
        self.folded = folded
        self.rows = rows
        self.title = title
    }

    enum CodingKeys: String, CodingKey {
        case folded
        case rows
        case title
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        folded = try c.decode(Bool.self, forKey: .folded)
        rows = try c.decode([RemotePullRow].self, forKey: .rows)
        title = try c.decode(String.self, forKey: .title)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(folded, forKey: .folded)
        try c.encode(rows, forKey: .rows)
        try c.encode(title, forKey: .title)
    }
}
