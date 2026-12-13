// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// What an item waits on. The words of the message a chat is sent stay on the Mac.
public struct RemoteWorkNext: Codable, Sendable, Hashable {
    /// The button's word.
    public var button: String
    /// Goes around a rule (merging a pull request nobody approved): the button is drawn in a warning colour.
    public var warn: Bool
    /// What to do, before the item's name ("Fix failing checks on").
    public var what: String
    /// Yours to decide (a merge, a publish, a release): the chat prepares it and asks on an approval card.
    public var yours: Bool

    public init(button: String, warn: Bool = false, what: String, yours: Bool) {
        self.button = button
        self.warn = warn
        self.what = what
        self.yours = yours
    }

    enum CodingKeys: String, CodingKey {
        case button
        case warn
        case what
        case yours
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        button = try c.decode(String.self, forKey: .button)
        warn = try c.decodeIfPresent(Bool.self, forKey: .warn) ?? false
        what = try c.decode(String.self, forKey: .what)
        yours = try c.decode(Bool.self, forKey: .yours)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(button, forKey: .button)
        try c.encode(warn, forKey: .warn)
        try c.encode(what, forKey: .what)
        try c.encode(yours, forKey: .yours)
    }
}
