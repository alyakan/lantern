// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// Something the phone may start, and the token a start must carry: the Mac starts it only if it is still exactly what it showed.
public struct RemoteShipOffer: Codable, Sendable, Hashable {
    /// "ship" or "publish".
    public var action: String
    public var build: Int?
    /// What it will run, in order, to be read before it is confirmed.
    public var steps: [RemoteShipStep]
    public var token: String
    public var version: String?
    /// For a ship: "both", "mac" or "phone".
    public var which: String?

    public init(action: String, build: Int? = nil, steps: [RemoteShipStep], token: String, version: String? = nil, which: String? = nil) {
        self.action = action
        self.build = build
        self.steps = steps
        self.token = token
        self.version = version
        self.which = which
    }

    enum CodingKeys: String, CodingKey {
        case action
        case build
        case steps
        case token
        case version
        case which
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        action = try c.decode(String.self, forKey: .action)
        build = try c.decodeIfPresent(Int.self, forKey: .build)
        steps = try c.decode([RemoteShipStep].self, forKey: .steps)
        token = try c.decode(String.self, forKey: .token)
        version = try c.decodeIfPresent(String.self, forKey: .version)
        which = try c.decodeIfPresent(String.self, forKey: .which)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(action, forKey: .action)
        try c.encodeIfPresent(build, forKey: .build)
        try c.encode(steps, forKey: .steps)
        try c.encode(token, forKey: .token)
        try c.encodeIfPresent(version, forKey: .version)
        try c.encodeIfPresent(which, forKey: .which)
    }
}
