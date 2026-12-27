// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// A stretch of a reply: words, or a widget drawn in their place.
public struct ReplyPart: Codable, Sendable, Hashable {
    /// The words, or the widget's plain version (empty while it is being written).
    public var text: String
    public var widget: Widget?

    public init(text: String, widget: Widget? = nil) {
        self.text = text
        self.widget = widget
    }

    enum CodingKeys: String, CodingKey {
        case text
        case widget
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        text = try c.decode(String.self, forKey: .text)
        widget = try c.decodeIfPresent(Widget.self, forKey: .widget)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(text, forKey: .text)
        try c.encodeIfPresent(widget, forKey: .widget)
    }
}
