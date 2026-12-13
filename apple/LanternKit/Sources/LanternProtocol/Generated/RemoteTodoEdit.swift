// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// What a phone may change on a to-do list. `until` is ms since 1970.
public enum RemoteTodoEdit: Codable, Sendable, Hashable {
    case add(Add)
    case done(Done)
    case snooze(Snooze)
    case delete(Delete)
    /// A `op` this phone doesn't know yet (sent by a newer Mac).
    case unknown(String)

    public struct Add: Codable, Sendable, Hashable {
        public var dueDate: String?
        public var dueTime: String?
        public var title: String

        public init(dueDate: String? = nil, dueTime: String? = nil, title: String) {
            self.dueDate = dueDate
            self.dueTime = dueTime
            self.title = title
        }

        enum CodingKeys: String, CodingKey {
            case dueDate = "due_date"
            case dueTime = "due_time"
            case title
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            dueDate = try c.decodeIfPresent(String.self, forKey: .dueDate)
            dueTime = try c.decodeIfPresent(String.self, forKey: .dueTime)
            title = try c.decode(String.self, forKey: .title)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encodeIfPresent(dueDate, forKey: .dueDate)
            try c.encodeIfPresent(dueTime, forKey: .dueTime)
            try c.encode(title, forKey: .title)
        }
    }

    public struct Done: Codable, Sendable, Hashable {
        public var done: Bool
        public var id: String

        public init(done: Bool, id: String) {
            self.done = done
            self.id = id
        }

        enum CodingKeys: String, CodingKey {
            case done
            case id
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            done = try c.decode(Bool.self, forKey: .done)
            id = try c.decode(String.self, forKey: .id)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(done, forKey: .done)
            try c.encode(id, forKey: .id)
        }
    }

    public struct Snooze: Codable, Sendable, Hashable {
        public var id: String
        public var until: Int

        public init(id: String, until: Int) {
            self.id = id
            self.until = until
        }

        enum CodingKeys: String, CodingKey {
            case id
            case until
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            id = try c.decode(String.self, forKey: .id)
            until = try c.decode(Int.self, forKey: .until)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(id, forKey: .id)
            try c.encode(until, forKey: .until)
        }
    }

    public struct Delete: Codable, Sendable, Hashable {
        public var id: String

        public init(id: String) {
            self.id = id
        }

        enum CodingKeys: String, CodingKey {
            case id
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            id = try c.decode(String.self, forKey: .id)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(id, forKey: .id)
        }
    }

    private enum TagKey: String, CodingKey {
        case tag = "op"
    }

    public init(from decoder: Decoder) throws {
        let tag = try decoder.container(keyedBy: TagKey.self).decode(String.self, forKey: .tag)
        switch tag {
        case "add": self = .add(try Add(from: decoder))
        case "done": self = .done(try Done(from: decoder))
        case "snooze": self = .snooze(try Snooze(from: decoder))
        case "delete": self = .delete(try Delete(from: decoder))
        default: self = .unknown(tag)
        }
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: TagKey.self)
        switch self {
        case let .add(payload):
            try c.encode("add", forKey: .tag)
            try payload.encode(to: encoder)
        case let .done(payload):
            try c.encode("done", forKey: .tag)
            try payload.encode(to: encoder)
        case let .snooze(payload):
            try c.encode("snooze", forKey: .tag)
            try payload.encode(to: encoder)
        case let .delete(payload):
            try c.encode("delete", forKey: .tag)
            try payload.encode(to: encoder)
        case let .unknown(tag):
            try c.encode(tag, forKey: .tag)
        }
    }
}
