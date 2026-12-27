// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

public struct Widget: Codable, Sendable, Hashable {
    /// The block has closed: this is all of it.
    public var done: Bool
    /// The HTML fragment, as written. While it is being written, only as far as a whole element goes, and no part of a
    /// script or a style that hasn't ended.
    public var source: String
    /// One line of plain words; empty when it has none.
    public var title: String

    public init(done: Bool, source: String, title: String) {
        self.done = done
        self.source = source
        self.title = title
    }

    enum CodingKeys: String, CodingKey {
        case done
        case source
        case title
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        done = try c.decode(Bool.self, forKey: .done)
        source = try c.decode(String.self, forKey: .source)
        title = try c.decode(String.self, forKey: .title)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(done, forKey: .done)
        try c.encode(source, forKey: .source)
        try c.encode(title, forKey: .title)
    }
}
