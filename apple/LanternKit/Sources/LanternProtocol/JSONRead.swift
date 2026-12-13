import Foundation

/// Reading what the Mac (or Claude, through it) sent free-form, where any field may be missing or another kind: every read is
/// checked, and what isn't there reads as nothing.
public extension JSONValue {
    subscript(key: String) -> JSONValue? {
        if case let .object(o) = self { o[key] } else { nil }
    }

    /// The text, if this is text.
    var string: String? {
        if case let .string(s) = self { s } else { nil }
    }

    /// The text with the spaces round it taken off, if there is any left.
    var text: String? {
        if case let .string(s) = self {
            let t = s.trimmingCharacters(in: .whitespacesAndNewlines)
            return t.isEmpty ? nil : t
        }
        return nil
    }

    /// The text, as it is, if there is any.
    var nonEmpty: String? {
        if case let .string(s) = self, !s.isEmpty { s } else { nil }
    }

    /// A list, or none.
    var list: [JSONValue] {
        if case let .array(a) = self { a } else { [] }
    }

    /// The fields of an object in the order JSON doesn't keep (sorted by name, so it is always the same), or none.
    var fields: [(String, JSONValue)] {
        if case let .object(o) = self { o.sorted { $0.key < $1.key }.map { ($0.key, $0.value) } } else { [] }
    }

    var isTrue: Bool { self == .bool(true) }

    var number: Double? {
        if case let .number(n) = self { n } else { nil }
    }
}

public extension Optional where Wrapped == JSONValue {
    subscript(key: String) -> JSONValue? { self?[key] }
    var string: String? { self?.string }
    var text: String? { self?.text }
    var nonEmpty: String? { self?.nonEmpty }
    var list: [JSONValue] { self?.list ?? [] }
    var fields: [(String, JSONValue)] { self?.fields ?? [] }
    var isTrue: Bool { self?.isTrue ?? false }
    var number: Double? { self?.number }
}

