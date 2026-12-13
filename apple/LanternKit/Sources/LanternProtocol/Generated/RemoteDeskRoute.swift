// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// Where a message typed on a phone's Desk goes (the answer to Request::DeskRoute). The phone sends it there itself, as it would
/// from the chat or the New chat sheet: the Mac only decides.
public enum RemoteDeskRoute: Codable, Sendable, Hashable {
    /// One of the Desk's open chats.
    case chat(Chat)
    /// A new chat in one of the Desk's projects (a Projects id), in Chat or Step by step.
    case start(Start)
    /// The user picks: the likeliest of the Desk's chats (`unsure`: the router couldn't tell or couldn't be asked, so a new chat is
    /// offered too).
    case ask(Ask)
    /// The message asked which chat has something: past chats of the Desk's projects that say it, newest first (`failed`: the
    /// search couldn't be done).
    case search(Search)
    /// The message asked how something stands: the Desk's own answer (Markdown, with [1], [2] for its `sources`, in order), made
    /// from the Desk's chats about `terms`. No sources: no chat talks about it. `error`: why there is no answer.
    case answer(Answer)
    /// A `kind` this phone doesn't know yet (sent by a newer Mac).
    case unknown(String)

    public struct Chat: Codable, Sendable, Hashable {
        public var slot: String

        public init(slot: String) {
            self.slot = slot
        }

        enum CodingKeys: String, CodingKey {
            case slot
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            slot = try c.decode(String.self, forKey: .slot)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(slot, forKey: .slot)
        }
    }

    public struct Start: Codable, Sendable, Hashable {
        public var project: String
        public var workflow: RemoteWorkflow

        public init(project: String, workflow: RemoteWorkflow) {
            self.project = project
            self.workflow = workflow
        }

        enum CodingKeys: String, CodingKey {
            case project
            case workflow
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            project = try c.decode(String.self, forKey: .project)
            workflow = try c.decode(RemoteWorkflow.self, forKey: .workflow)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(project, forKey: .project)
            try c.encode(workflow, forKey: .workflow)
        }
    }

    public struct Ask: Codable, Sendable, Hashable {
        public var slots: [String]
        public var unsure: Bool

        public init(slots: [String], unsure: Bool) {
            self.slots = slots
            self.unsure = unsure
        }

        enum CodingKeys: String, CodingKey {
            case slots
            case unsure
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            slots = try c.decode([String].self, forKey: .slots)
            unsure = try c.decode(Bool.self, forKey: .unsure)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(slots, forKey: .slots)
            try c.encode(unsure, forKey: .unsure)
        }
    }

    public struct Search: Codable, Sendable, Hashable {
        public var failed: Bool
        public var hits: [RemoteDeskHit]
        public var terms: String

        public init(failed: Bool, hits: [RemoteDeskHit], terms: String) {
            self.failed = failed
            self.hits = hits
            self.terms = terms
        }

        enum CodingKeys: String, CodingKey {
            case failed
            case hits
            case terms
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            failed = try c.decode(Bool.self, forKey: .failed)
            hits = try c.decode([RemoteDeskHit].self, forKey: .hits)
            terms = try c.decode(String.self, forKey: .terms)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(failed, forKey: .failed)
            try c.encode(hits, forKey: .hits)
            try c.encode(terms, forKey: .terms)
        }
    }

    public struct Answer: Codable, Sendable, Hashable {
        public var error: String?
        public var sources: [RemoteDeskHit]
        public var terms: String
        public var text: String

        public init(error: String? = nil, sources: [RemoteDeskHit], terms: String, text: String) {
            self.error = error
            self.sources = sources
            self.terms = terms
            self.text = text
        }

        enum CodingKeys: String, CodingKey {
            case error
            case sources
            case terms
            case text
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            error = try c.decodeIfPresent(String.self, forKey: .error)
            sources = try c.decode([RemoteDeskHit].self, forKey: .sources)
            terms = try c.decode(String.self, forKey: .terms)
            text = try c.decode(String.self, forKey: .text)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encodeIfPresent(error, forKey: .error)
            try c.encode(sources, forKey: .sources)
            try c.encode(terms, forKey: .terms)
            try c.encode(text, forKey: .text)
        }
    }

    private enum TagKey: String, CodingKey {
        case tag = "kind"
    }

    public init(from decoder: Decoder) throws {
        let tag = try decoder.container(keyedBy: TagKey.self).decode(String.self, forKey: .tag)
        switch tag {
        case "chat": self = .chat(try Chat(from: decoder))
        case "start": self = .start(try Start(from: decoder))
        case "ask": self = .ask(try Ask(from: decoder))
        case "search": self = .search(try Search(from: decoder))
        case "answer": self = .answer(try Answer(from: decoder))
        default: self = .unknown(tag)
        }
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: TagKey.self)
        switch self {
        case let .chat(payload):
            try c.encode("chat", forKey: .tag)
            try payload.encode(to: encoder)
        case let .start(payload):
            try c.encode("start", forKey: .tag)
            try payload.encode(to: encoder)
        case let .ask(payload):
            try c.encode("ask", forKey: .tag)
            try payload.encode(to: encoder)
        case let .search(payload):
            try c.encode("search", forKey: .tag)
            try payload.encode(to: encoder)
        case let .answer(payload):
            try c.encode("answer", forKey: .tag)
            try payload.encode(to: encoder)
        case let .unknown(tag):
            try c.encode(tag, forKey: .tag)
        }
    }
}
