// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// What closing a team's Lead or agent would throw away: each agent it closes (one for an agent, all of a Lead's for a Lead).
public struct RemoteCloseCheck: Codable, Sendable, Hashable {
    public var agents: [RemoteAgentLoss]

    public init(agents: [RemoteAgentLoss]) {
        self.agents = agents
    }

    enum CodingKeys: String, CodingKey {
        case agents
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        agents = try c.decode([RemoteAgentLoss].self, forKey: .agents)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(agents, forKey: .agents)
    }
}
