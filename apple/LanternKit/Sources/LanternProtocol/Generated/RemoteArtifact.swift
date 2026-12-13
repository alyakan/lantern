// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// One of a chat's folder's artifacts (`.lantern/artifacts/`), as the phone lists it: no path, only the name it asks for it by.
public struct RemoteArtifact: Codable, Sendable, Hashable {
    /// "html", "svg", "markdown" or "mermaid".
    public var kind: String
    /// Last changed, in milliseconds since 1970.
    public var modified: Int
    /// From the artifacts folder, with `/` between folders: `maps/auth.html`.
    public var name: String
    public var size: Int

    public init(kind: String, modified: Int, name: String, size: Int) {
        self.kind = kind
        self.modified = modified
        self.name = name
        self.size = size
    }

    enum CodingKeys: String, CodingKey {
        case kind
        case modified
        case name
        case size
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        kind = try c.decode(String.self, forKey: .kind)
        modified = try c.decode(Int.self, forKey: .modified)
        name = try c.decode(String.self, forKey: .name)
        size = try c.decode(Int.self, forKey: .size)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(kind, forKey: .kind)
        try c.encode(modified, forKey: .modified)
        try c.encode(name, forKey: .name)
        try c.encode(size, forKey: .size)
    }
}
