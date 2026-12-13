// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// Work web Claude sent from claude.ai, waiting for the user's Run (the Mac's Run card, see webclaude/store.rs).
public struct RemoteWebCard: Codable, Sendable, Hashable {
    /// An answer to a question a chat left web Claude: it goes back to that chat (`chat`).
    public var answer: Bool
    /// When web Claude sent it (ms since the epoch).
    public var at: Int
    /// The canvas's claude.ai link or title; empty for work with no design.
    public var canvas: String
    /// The chat it goes to, when it is known.
    public var chat: String?
    /// What Request::WebRun names it by.
    public var id: String
    /// What web Claude asks the chat to do.
    public var message: String
    /// The project it runs in (one of Request::Projects' ids), when web Claude or the canvas named one; none: the user picks.
    public var project: String?
    /// That project's name, for showing.
    public var projectName: String?
    /// The design canvas's title, or "Work for <project>" for work with no design.
    public var title: String

    public init(answer: Bool, at: Int, canvas: String, chat: String? = nil, id: String, message: String, project: String? = nil, projectName: String? = nil, title: String) {
        self.answer = answer
        self.at = at
        self.canvas = canvas
        self.chat = chat
        self.id = id
        self.message = message
        self.project = project
        self.projectName = projectName
        self.title = title
    }

    enum CodingKeys: String, CodingKey {
        case answer
        case at
        case canvas
        case chat
        case id
        case message
        case project
        case projectName = "project_name"
        case title
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        answer = try c.decode(Bool.self, forKey: .answer)
        at = try c.decode(Int.self, forKey: .at)
        canvas = try c.decode(String.self, forKey: .canvas)
        chat = try c.decodeIfPresent(String.self, forKey: .chat)
        id = try c.decode(String.self, forKey: .id)
        message = try c.decode(String.self, forKey: .message)
        project = try c.decodeIfPresent(String.self, forKey: .project)
        projectName = try c.decodeIfPresent(String.self, forKey: .projectName)
        title = try c.decode(String.self, forKey: .title)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(answer, forKey: .answer)
        try c.encode(at, forKey: .at)
        try c.encode(canvas, forKey: .canvas)
        try c.encodeIfPresent(chat, forKey: .chat)
        try c.encode(id, forKey: .id)
        try c.encode(message, forKey: .message)
        try c.encodeIfPresent(project, forKey: .project)
        try c.encodeIfPresent(projectName, forKey: .projectName)
        try c.encode(title, forKey: .title)
    }
}
