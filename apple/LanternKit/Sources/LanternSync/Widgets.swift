import LanternProtocol

/// What a reply with a widget in it is drawn as: its stretches of words and widgets, in order, or nil when it is drawn as
/// plain words. The parts cover the start of the reply's text (or, for a moment, run ahead of it); words written since the last
/// layout follow them.
public func replySegments(_ item: AssistantItem) -> [ReplyPart]? {
    guard let parts = item.parts else { return nil }
    var drawn = parts.filter { $0.widget.map { $0.done || item.streaming } ?? true }
    guard drawn.contains(where: { $0.widget != nil }) else { return nil }
    // Byte for byte: a part ends where the Mac cut it, whatever the characters around it make together.
    let said = parts.map(\.text).joined().utf8
    let text = item.text.utf8
    if text.starts(with: said) {
        let tail = String(decoding: text.dropFirst(said.count), as: UTF8.self)
        if tail.isEmpty { return drawn }
        if let last = drawn.indices.last, drawn[last].widget == nil {
            drawn[last].text += tail
        } else {
            drawn.append(ReplyPart(text: tail))
        }
        return drawn
    }
    return said.starts(with: text) ? drawn : nil
}
