// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// A prompt waiting on the user, in any chat (the home screen's stack, oldest first).
public struct Waiting: Codable, Sendable, Hashable {
    public var at: Int
    public var chatTitle: String?
    public var input: JSONValue?
    public var requestId: String
    public var slot: String
    public var toolName: String

    public init(at: Int, chatTitle: String? = nil, input: JSONValue? = nil, requestId: String, slot: String, toolName: String) {
        self.at = at
        self.chatTitle = chatTitle
        self.input = input
        self.requestId = requestId
        self.slot = slot
        self.toolName = toolName
    }

    enum CodingKeys: String, CodingKey {
        case at
        case chatTitle = "chat_title"
        case input
        case requestId = "request_id"
        case slot
        case toolName = "tool_name"
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        at = try c.decode(Int.self, forKey: .at)
        chatTitle = try c.decodeIfPresent(String.self, forKey: .chatTitle)
        input = try c.decodeIfPresent(JSONValue.self, forKey: .input)
        requestId = try c.decode(String.self, forKey: .requestId)
        slot = try c.decode(String.self, forKey: .slot)
        toolName = try c.decode(String.self, forKey: .toolName)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(at, forKey: .at)
        try c.encodeIfPresent(chatTitle, forKey: .chatTitle)
        try c.encodeIfPresent(input, forKey: .input)
        try c.encode(requestId, forKey: .requestId)
        try c.encode(slot, forKey: .slot)
        try c.encode(toolName, forKey: .toolName)
    }
}
