// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

public struct RemoteShipRun: Codable, Sendable, Hashable {
    public var action: String
    public var build: Int?
    public var error: String?
    /// What the step in progress printed last.
    public var line: String?
    /// Seconds since 1970.
    public var started: Int
    /// "running", "done", "failed" or "stopped".
    public var state: String
    public var steps: [RemoteShipRunStep]
    public var version: String?
    public var which: String?

    public init(action: String, build: Int? = nil, error: String? = nil, line: String? = nil, started: Int, state: String, steps: [RemoteShipRunStep], version: String? = nil, which: String? = nil) {
        self.action = action
        self.build = build
        self.error = error
        self.line = line
        self.started = started
        self.state = state
        self.steps = steps
        self.version = version
        self.which = which
    }

    enum CodingKeys: String, CodingKey {
        case action
        case build
        case error
        case line
        case started
        case state
        case steps
        case version
        case which
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        action = try c.decode(String.self, forKey: .action)
        build = try c.decodeIfPresent(Int.self, forKey: .build)
        error = try c.decodeIfPresent(String.self, forKey: .error)
        line = try c.decodeIfPresent(String.self, forKey: .line)
        started = try c.decode(Int.self, forKey: .started)
        state = try c.decode(String.self, forKey: .state)
        steps = try c.decode([RemoteShipRunStep].self, forKey: .steps)
        version = try c.decodeIfPresent(String.self, forKey: .version)
        which = try c.decodeIfPresent(String.self, forKey: .which)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(action, forKey: .action)
        try c.encodeIfPresent(build, forKey: .build)
        try c.encodeIfPresent(error, forKey: .error)
        try c.encodeIfPresent(line, forKey: .line)
        try c.encode(started, forKey: .started)
        try c.encode(state, forKey: .state)
        try c.encode(steps, forKey: .steps)
        try c.encodeIfPresent(version, forKey: .version)
        try c.encodeIfPresent(which, forKey: .which)
    }
}
