// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// A command a dashboard runs: a form's button ("action") or what loads a select's options ("options", for `field`).
public struct RemoteDashboardCommand: Codable, Sendable, Hashable {
    /// The program and its arguments, as written (`~` expanded); `{field}` is that field's value.
    public var command: [String]
    public var error: String?
    public var field: String?
    /// The form's title, or its id.
    public var form: String
    public var kind: String
    /// Where the program is on the Mac, or why it wasn't found.
    public var program: String?

    public init(command: [String], error: String? = nil, field: String? = nil, form: String, kind: String, program: String? = nil) {
        self.command = command
        self.error = error
        self.field = field
        self.form = form
        self.kind = kind
        self.program = program
    }

    enum CodingKeys: String, CodingKey {
        case command
        case error
        case field
        case form
        case kind
        case program
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        command = try c.decode([String].self, forKey: .command)
        error = try c.decodeIfPresent(String.self, forKey: .error)
        field = try c.decodeIfPresent(String.self, forKey: .field)
        form = try c.decode(String.self, forKey: .form)
        kind = try c.decode(String.self, forKey: .kind)
        program = try c.decodeIfPresent(String.self, forKey: .program)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(command, forKey: .command)
        try c.encodeIfPresent(error, forKey: .error)
        try c.encodeIfPresent(field, forKey: .field)
        try c.encode(form, forKey: .form)
        try c.encode(kind, forKey: .kind)
        try c.encodeIfPresent(program, forKey: .program)
    }
}
