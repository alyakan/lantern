/// Two things markup can ask for that no script of Lantern's can take back in time: a shadow root that is closed, whose links
/// can't be seen to be stopped, and a field that takes the keyboard by itself. Both are attributes, so both are renamed where
/// they are attributes and nowhere else: the words are the view's to say.
///
/// It reads as WebKit's tokenizer does inside a tag, from every `<` that could open one, without trying to know whether that
/// place is in a comment, a script or a value. So a real tag is always read from where it starts, whatever is before it, and
/// the cost of being wrong is a word renamed inside a string. What a script builds out of pieces is not seen here: the box's
/// guard answers for that.
public enum WidgetMarkup {
    public static func tamed(_ source: String) -> String {
        let text = Array(source.utf8)
        var renames: [Int: (length: Int, to: String)] = [:]
        // Where a reading has been, by state: a second one arriving there goes on the same way, so it stops.
        var seen = [UInt16](repeating: 0, count: text.count)
        for start in text.indices where text[start] == UInt8(ascii: "<") {
            guard start + 1 < text.count, isLetter(text[start + 1]) else { continue }
            var at = start + 1
            var state = State.tagName
            reading: while at < text.count, seen[at] & (1 << state.rawValue) == 0 {
                seen[at] |= 1 << state.rawValue
                let byte = text[at]
                switch state {
                case .tagName:
                    if isSpace(byte) { state = .beforeName }
                    else if byte == UInt8(ascii: "/") { state = .selfClosing }
                    else if byte == UInt8(ascii: ">") { break reading }
                case .beforeName, .afterName:
                    if isSpace(byte) {}
                    else if byte == UInt8(ascii: "/") { state = .selfClosing }
                    else if byte == UInt8(ascii: ">") { break reading }
                    else if state == .afterName, byte == UInt8(ascii: "=") { state = .beforeValue }
                    else {
                        // A name starts here.
                        for (name, to) in taken where named(name, at: at, in: text) { renames[at] = (name.utf8.count, to) }
                        state = .name
                    }
                case .name:
                    if isSpace(byte) { state = .afterName }
                    else if byte == UInt8(ascii: "/") { state = .selfClosing }
                    else if byte == UInt8(ascii: ">") { break reading }
                    else if byte == UInt8(ascii: "=") { state = .beforeValue }
                case .beforeValue:
                    if isSpace(byte) {}
                    else if byte == UInt8(ascii: "\"") { state = .doubleQuoted }
                    else if byte == UInt8(ascii: "'") { state = .singleQuoted }
                    else if byte == UInt8(ascii: ">") { break reading }
                    else { state = .unquoted }
                case .doubleQuoted:
                    if byte == UInt8(ascii: "\"") { state = .afterQuoted }
                case .singleQuoted:
                    if byte == UInt8(ascii: "'") { state = .afterQuoted }
                case .unquoted:
                    if isSpace(byte) { state = .beforeName }
                    else if byte == UInt8(ascii: ">") { break reading }
                case .afterQuoted, .selfClosing:
                    if byte == UInt8(ascii: ">") { break reading }
                    else if state == .afterQuoted, byte == UInt8(ascii: "/") { state = .selfClosing }
                    else {
                        // Read again as the space before a name, or the start of one.
                        state = .beforeName
                        continue
                    }
                }
                at += 1
            }
        }
        guard !renames.isEmpty else { return source }
        var out: [UInt8] = []
        var kept = 0
        for (at, rename) in renames.sorted(by: { $0.key < $1.key }) {
            out += text[kept..<at]
            out += rename.to.utf8
            kept = at + rename.length
        }
        out += text[kept...]
        return String(decoding: out, as: UTF8.self)
    }

    private enum State: UInt16 {
        case tagName, beforeName, name, afterName, beforeValue, doubleQuoted, singleQuoted, unquoted, afterQuoted, selfClosing
    }

    private static let taken = [("autofocus", "data-no-autofocus"), ("shadowrootmode", "data-no-shadow")]

    private static func named(_ name: String, at start: Int, in text: [UInt8]) -> Bool {
        let end = start + name.utf8.count
        guard end <= text.count, zip(text[start..<end], name.utf8).allSatisfy({ lowered($0) == $1 }) else { return false }
        return end == text.count || isSpace(text[end]) || text[end] == UInt8(ascii: "/") || text[end] == UInt8(ascii: ">")
            || text[end] == UInt8(ascii: "=")
    }

    private static func isSpace(_ byte: UInt8) -> Bool { byte == 0x20 || byte == 0x09 || byte == 0x0A || byte == 0x0C || byte == 0x0D }

    private static func lowered(_ byte: UInt8) -> UInt8 { byte >= 0x41 && byte <= 0x5A ? byte + 0x20 : byte }

    private static func isLetter(_ byte: UInt8) -> Bool { (0x61...0x7A).contains(lowered(byte)) }
}
