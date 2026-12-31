import LanternView
import SwiftUI

/// The address a link to a file on the Mac is given in the text, so a tap on it can be told from a web link.
enum FileLink {
    static let scheme = "lantern-file"

    static func url(path: String, line: Int?) -> URL? {
        var c = URLComponents()
        c.scheme = scheme
        c.path = path.hasPrefix("/") ? path : "/" + path
        if let line { c.fragment = "L\(line)" }
        return c.url
    }

    static func path(of url: URL) -> String? {
        url.scheme == scheme ? url.path(percentEncoded: false) : nil
    }
}

/// The address a thread's title is given in the text (see linkThreads): a tap on it opens the thread.
enum ThreadLink {
    static let scheme = "lantern-thread"

    static func url(slot: String) -> URL? {
        var c = URLComponents()
        c.scheme = scheme
        c.path = slot
        return c.url
    }

    static func slot(of url: URL) -> String? {
        url.scheme == scheme ? url.path(percentEncoded: false) : nil
    }
}

extension EnvironmentValues {
    /// What the ids in this chat's messages mean: drawn as their threads' titles.
    @Entry var threadIds: ThreadIds = [:]
}

/// What Claude wrote, drawn: its blocks one under another. Parsed only when the words change.
struct MarkdownView: View, Equatable {
    let text: String
    var font: Font = .lantern(.reply)
    /// Set in the chat: the words can be selected where they are (see SelectableText), and the selection's Copy Message
    /// copies this, the message as it was written. Drawn in the reply's own size (`font` is for the rest).
    var message: String?

    @Environment(\.threadIds) private var threadIds

    static func == (a: Self, b: Self) -> Bool { a.text == b.text && a.message == b.message }

    var body: some View {
        let blocks = linkThreads(parseMarkdown(text), threadIds)
        Group {
            if let message {
                SelectableMarkdown(blocks: blocks, message: message)
            } else {
                VStack(alignment: .leading, spacing: 12) {
                    ForEach(Array(blocks.enumerated()), id: \.offset) { _, block in
                        BlockView(block: block, font: font)
                    }
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// A message's blocks, selectable where they are. Each run of prose (headings, paragraphs, lists) is one text, so a selection
/// can cross from one paragraph or list item into the next; a quote and a fenced block of code are texts of their own (code
/// scrolls sideways); a table's cells copy whole, and a rule is a rule.
private struct SelectableMarkdown: View {
    let blocks: [Block]
    let message: String
    @Environment(\.theme) private var theme
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        let style = ProseStyle(theme: theme, size: size)
        VStack(alignment: .leading, spacing: 12) {
            ForEach(Array(segments(blocks).enumerated()), id: \.offset) { _, segment in
                switch segment {
                case let .prose(blocks):
                    prose(style.prose(blocks))
                case let .quote(spans):
                    prose(style.quote(spans))
                        .padding(.leading, 12)
                        .overlay(alignment: .leading) {
                            RoundedRectangle(cornerRadius: 1.5).fill(theme.line).frame(width: 3)
                        }
                case let .code(code):
                    if let kind = diagramKind(code) {
                        DiagramBlockView(code: code, kind: kind, message: message)
                    } else {
                        CodeBlockView(code: code, message: message)
                    }
                case let .table(table):
                    TableView(table: table).textSelection(.enabled)
                case .rule:
                    Rectangle().fill(theme.line).frame(height: 1).padding(.vertical, 4)
                }
            }
        }
    }

    private func prose(_ text: NSAttributedString) -> some View {
        #if DEBUG
            // `-fixture chat -at select`: a few of the summary's words are shown selected, with the menu up.
            let select = Fixture.at == "select" && message.hasPrefix("Home is in") ? "lists chats as Pinned" : nil
            return SelectableText(text: text, message: message, debugSelect: select)
        #else
            return SelectableText(text: text, message: message)
        #endif
    }
}

private enum Segment {
    case prose([Block])
    case quote([Span])
    case code(CodeBlock)
    case table(TableBlock)
    case rule
}

/// Blocks as the runs SelectableMarkdown draws: headings, paragraphs and lists next to each other go together.
private func segments(_ blocks: [Block]) -> [Segment] {
    var out: [Segment] = []
    var run: [Block] = []
    func flush() {
        if !run.isEmpty { out.append(.prose(run)) }
        run = []
    }
    for block in blocks {
        switch block {
        case .heading, .paragraph, .list:
            run.append(block)
        case let .quote(spans):
            flush()
            out.append(.quote(spans))
        case let .code(code):
            flush()
            out.append(.code(code))
        case let .table(table):
            flush()
            out.append(.table(table))
        case .rule:
            flush()
            out.append(.rule)
        }
    }
    flush()
    return out
}

/// Markdown's blocks as UIKit's attributed text, drawn as BlockView draws them: the same type (on Dynamic Type), colours,
/// spacing between blocks, and list markers hanging in their own column.
struct ProseStyle {
    let theme: Theme
    let traits: UITraitCollection

    init(theme: Theme, size: DynamicTypeSize) {
        self.theme = theme
        traits = UITraitCollection(preferredContentSizeCategory: UIContentSizeCategory(size))
    }

    func font(_ style: UIFont.TextStyle) -> UIFont {
        UIFont.preferredFont(forTextStyle: style, compatibleWith: traits)
    }

    var body: UIFont { font(.body) }
    var mono: UIFont { UIFont.monospacedSystemFont(ofSize: font(.footnote).pointSize, weight: .regular) }

    /// Words with no marks: a bubble's.
    func plain(_ text: String) -> NSAttributedString {
        NSAttributedString(string: text, attributes: [.font: body, .foregroundColor: UIColor(theme.ink)])
    }

    /// Your own message's words: as typed, with its list lines drawn as a list. Copying gives back what you typed.
    func bubble(_ text: String) -> NSAttributedString {
        guard let lines = bubbleLines(text) else { return plain(text) }
        let ink = UIColor(theme.ink)
        let digits = UIFont.monospacedDigitSystemFont(ofSize: body.pointSize, weight: .regular)
        // One column for all the markers, as wide as the widest of them.
        let column = lines.reduce(CGFloat(12)) { widest, line in
            guard case let .item(marker, _, _, _, _) = line else { return widest }
            return max(widest, ceil((marker as NSString).size(withAttributes: [.font: digits]).width))
        }
        let out = NSMutableAttributedString()
        for (i, line) in lines.enumerated() {
            let piece = NSMutableAttributedString()
            let style = NSMutableParagraphStyle()
            func add(_ string: String, font: UIFont = body, color: UIColor = ink, copyAs: String? = nil) {
                var attributes: [NSAttributedString.Key: Any] = [.font: font, .foregroundColor: color]
                if let copyAs { attributes[.copyAs] = copyAs }
                piece.append(NSAttributedString(string: string, attributes: attributes))
            }
            switch line {
            case let .words(words):
                add(words)
            case let .item(marker, words, indent, typed, depth):
                let start = CGFloat(depth) * 18
                style.tabStops = [NSTextTab(textAlignment: .right, location: start + column), NSTextTab(textAlignment: .left, location: start + column + 8)]
                style.headIndent = start + column + 8
                add("\t", copyAs: indent)
                add(marker, font: digits, color: UIColor(theme.muted), copyAs: typed)
                add("\t", copyAs: " ")
                add(words)
            }
            if i < lines.count - 1 { add("\n") }
            piece.addAttribute(.paragraphStyle, value: style, range: NSRange(location: 0, length: piece.length))
            out.append(piece)
        }
        return out
    }

    /// A fenced block's code, in mono.
    func code(_ text: String) -> NSAttributedString {
        NSAttributedString(string: text, attributes: [.font: mono, .foregroundColor: UIColor(theme.ink)])
    }

    func quote(_ spans: [Span]) -> NSAttributedString {
        let out = NSMutableAttributedString()
        append(spans, font: body, color: UIColor(theme.ink2), to: out)
        return out
    }

    /// A run of headings, paragraphs and lists as one text: 12 points between blocks (16 over a heading), 6 between items.
    func prose(_ blocks: [Block]) -> NSAttributedString {
        var paragraphs: [(text: NSAttributedString, style: NSParagraphStyle)] = []
        for block in blocks {
            let first = paragraphs.isEmpty
            switch block {
            case let .heading(level, spans):
                let base = level <= 1 ? bold(font(.title2)) : level == 2 ? bold(font(.title3)) : font(.headline)
                let text = NSMutableAttributedString()
                append(spans, font: base, color: UIColor(theme.ink), to: text)
                paragraphs.append((text, spacing(first ? 0 : 16)))
            case let .paragraph(spans):
                let text = NSMutableAttributedString()
                append(spans, font: body, color: UIColor(theme.ink), to: text)
                paragraphs.append((text, spacing(first ? 0 : 12)))
            case let .list(list):
                let columns = markerColumns(list)
                for (i, spans) in list.items.enumerated() {
                    let meta = list.meta[i]
                    let (text, style) = item(spans, meta: meta, markerWidth: columns[i])
                    style.paragraphSpacingBefore = paragraphs.isEmpty ? 0 : i == 0 ? 12 : 6
                    paragraphs.append((text, style))
                }
            default:
                break
            }
        }
        let out = NSMutableAttributedString()
        for (i, p) in paragraphs.enumerated() {
            let piece = NSMutableAttributedString(attributedString: p.text)
            if i < paragraphs.count - 1 {
                piece.append(NSAttributedString(string: "\n", attributes: [.font: body]))
            }
            piece.addAttribute(.paragraphStyle, value: p.style, range: NSRange(location: 0, length: piece.length))
            out.append(piece)
        }
        return out
    }

    private func spacing(_ before: CGFloat) -> NSParagraphStyle {
        let style = NSMutableParagraphStyle()
        style.paragraphSpacingBefore = before
        return style
    }

    private var digits: UIFont { UIFont.monospacedDigitSystemFont(ofSize: body.pointSize, weight: .regular) }

    /// How wide each item's column of markers is: its kind's own. At the large text sizes, where one of them asks for more, one column
    /// as wide as the widest: a marker far wider than its column leaves its words no place to go, and UIKit draws neither them nor
    /// anything after them.
    private func markerColumns(_ list: ListBlock) -> [CGFloat] {
        let usual = list.meta.map { meta -> CGFloat in meta.checked != nil ? 20 : list.ordered ? 22 : 12 }
        guard body.pointSize > 17 else { return usual }
        let asked = list.meta.map { meta in
            ceil(meta.checked != nil ? body.pointSize * 1.25 : (meta.marker as NSString).size(withAttributes: [.font: digits]).width)
        }
        guard zip(asked, usual).contains(where: >) else { return usual }
        return Array(repeating: (usual + asked).max() ?? 0, count: usual.count)
    }

    /// A list item: its marker right-aligned in a column of its own, the words hanging after it.
    private func item(_ spans: [Span], meta: ListMeta, markerWidth: CGFloat) -> (NSAttributedString, NSMutableParagraphStyle) {
        let indent = CGFloat(meta.depth) * 18
        let gap: CGFloat = 8
        let style = NSMutableParagraphStyle()
        style.tabStops = [
            NSTextTab(textAlignment: .right, location: indent + markerWidth),
            NSTextTab(textAlignment: .left, location: indent + markerWidth + gap),
        ]
        style.headIndent = indent + markerWidth + gap
        let out = NSMutableAttributedString(string: "\t", attributes: [.font: body, .copyAs: ""])
        if let checked = meta.checked {
            let color = UIColor(checked ? theme.done : theme.muted)
            let config = UIImage.SymbolConfiguration(font: body)
            if let image = UIImage(systemName: checked ? "checkmark.square.fill" : "square", withConfiguration: config)?
                .withTintColor(color, renderingMode: .alwaysOriginal)
            {
                let attachment = NSTextAttachment(image: image)
                attachment.bounds = CGRect(x: 0, y: (body.capHeight - image.size.height) / 2, width: image.size.width, height: image.size.height)
                let mark = NSMutableAttributedString(attachment: attachment)
                mark.addAttribute(.copyAs, value: checked ? "☑" : "☐", range: NSRange(location: 0, length: mark.length))
                out.append(mark)
            }
        } else {
            out.append(NSAttributedString(string: meta.marker, attributes: [
                .font: digits,
                .foregroundColor: UIColor(theme.muted),
            ]))
        }
        out.append(NSAttributedString(string: "\t", attributes: [.font: body, .copyAs: " "]))
        append(spans, font: body, color: UIColor(theme.ink), to: out)
        return (out, style)
    }

    private struct Marks {
        var bold = false
        var italic = false
        var strike = false
        var link: URL?
        var underline = false
        var color: UIColor?
    }

    private func append(_ spans: [Span], font: UIFont, color: UIColor, to out: NSMutableAttributedString, marks: Marks = Marks()) {
        for span in spans {
            var m = marks
            switch span {
            case let .text(t):
                out.append(run(t, font: font, color: color, marks: m))
            case let .code(t):
                var attrs = attributes(font: UIFont.monospacedSystemFont(ofSize: font.pointSize, weight: m.bold ? .semibold : .regular), color: UIColor(theme.ink), marks: m)
                attrs[.backgroundColor] = UIColor(theme.codeBackground)
                let code = NSMutableAttributedString(string: "\u{2009}\(t)\u{2009}", attributes: attrs)
                code.addAttribute(.copyAs, value: "", range: NSRange(location: 0, length: 1))
                code.addAttribute(.copyAs, value: "", range: NSRange(location: code.length - 1, length: 1))
                out.append(code)
            case let .bold(t, inner):
                m.bold = true
                nest(t, inner, font: font, color: color, to: out, marks: m)
            case let .italic(t, inner):
                m.italic = true
                nest(t, inner, font: font, color: color, to: out, marks: m)
            case let .strike(t, inner):
                m.strike = true
                nest(t, inner, font: font, color: color, to: out, marks: m)
            case let .link(t, url, inner):
                m.link = URL(string: url)
                // A link is underlined in the text's own colour: saffron is for what you act on.
                m.underline = true
                nest(t, inner, font: font, color: color, to: out, marks: m)
            case let .file(t, path, line, inner):
                m.link = FileLink.url(path: path, line: line)
                // A file reads as code, in grey.
                m.color = UIColor(theme.ink2)
                nest(t, inner, font: font, color: color, to: out, marks: m)
            case let .thread(name, slot):
                m.link = ThreadLink.url(slot: slot)
                // Its title on a quiet tint, a little stronger than the words around it.
                var attrs = attributes(font: medium(font), color: UIColor(theme.ink), marks: m)
                attrs[.backgroundColor] = UIColor(theme.raised)
                let title = NSMutableAttributedString(string: "\u{2009}\(name)\u{2009}", attributes: attrs)
                title.addAttribute(.copyAs, value: "", range: NSRange(location: 0, length: 1))
                title.addAttribute(.copyAs, value: "", range: NSRange(location: title.length - 1, length: 1))
                out.append(title)
            }
        }
    }

    private func nest(_ t: String, _ inner: [Span]?, font: UIFont, color: UIColor, to out: NSMutableAttributedString, marks: Marks) {
        if let inner {
            append(inner, font: font, color: color, to: out, marks: marks)
        } else {
            out.append(run(t, font: font, color: color, marks: marks))
        }
    }

    /// Words with their marks. A line break inside a paragraph stays inside it (no space between blocks under it).
    private func run(_ t: String, font: UIFont, color: UIColor, marks: Marks) -> NSAttributedString {
        NSAttributedString(string: t.replacingOccurrences(of: "\n", with: "\u{2028}"), attributes: attributes(font: font, color: color, marks: marks))
    }

    private func attributes(font: UIFont, color: UIColor, marks: Marks) -> [NSAttributedString.Key: Any] {
        var traits = font.fontDescriptor.symbolicTraits
        if marks.bold { traits.insert(.traitBold) }
        if marks.italic { traits.insert(.traitItalic) }
        let marked = font.fontDescriptor.withSymbolicTraits(traits).map { UIFont(descriptor: $0, size: font.pointSize) } ?? font
        var attrs: [NSAttributedString.Key: Any] = [.font: marked, .foregroundColor: marks.color ?? color]
        if marks.strike { attrs[.strikethroughStyle] = NSUnderlineStyle.single.rawValue }
        if marks.underline { attrs[.underlineStyle] = NSUnderlineStyle.single.rawValue }
        if let link = marks.link { attrs[.link] = link }
        return attrs
    }

    private func medium(_ font: UIFont) -> UIFont {
        let bold = font.fontDescriptor.symbolicTraits.contains(.traitBold)
        return bold ? font : UIFont.systemFont(ofSize: font.pointSize, weight: .medium)
    }

    private func bold(_ font: UIFont) -> UIFont {
        font.fontDescriptor.withSymbolicTraits(.traitBold).map { UIFont(descriptor: $0, size: font.pointSize) } ?? font
    }
}

private struct BlockView: View {
    let block: Block
    let font: Font
    @Environment(\.theme) private var theme

    var body: some View {
        switch block {
        case let .heading(level, spans):
            Text(attributed(spans, theme))
                .font(level <= 1 ? .lantern(.heading) : level == 2 ? .title3.bold() : .headline)
                .foregroundStyle(theme.ink)
                .padding(.top, 4)
        case let .paragraph(spans):
            Text(attributed(spans, theme))
                .font(font)
                .foregroundStyle(theme.ink)
                .fixedSize(horizontal: false, vertical: true)
        case let .code(code):
            if let kind = diagramKind(code) {
                DiagramBlockView(code: code, kind: kind)
            } else {
                CodeBlockView(code: code)
            }
        case let .list(list):
            VStack(alignment: .leading, spacing: 6) {
                ForEach(Array(list.items.enumerated()), id: \.offset) { i, spans in
                    let meta = list.meta[i]
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        if let checked = meta.checked {
                            Image(systemName: checked ? "checkmark.square.fill" : "square")
                                .foregroundStyle(checked ? theme.done : theme.muted)
                        } else {
                            Text(meta.marker)
                                .font(font.monospacedDigit())
                                .foregroundStyle(theme.muted)
                                .frame(minWidth: list.ordered ? 22 : 12, alignment: .trailing)
                        }
                        Text(attributed(spans, theme))
                            .font(font)
                            .foregroundStyle(theme.ink)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    .padding(.leading, CGFloat(meta.depth) * 18)
                }
            }
        case let .quote(spans):
            Text(attributed(spans, theme))
                .font(font)
                .foregroundStyle(theme.ink2)
                .padding(.leading, 12)
                .overlay(alignment: .leading) {
                    RoundedRectangle(cornerRadius: 1.5).fill(theme.line).frame(width: 3)
                }
        case let .table(table):
            TableView(table: table)
        case .rule:
            Rectangle().fill(theme.line).frame(height: 1).padding(.vertical, 4)
        }
    }
}

/// Spans as text SwiftUI draws: code in mono on its tint, marks as intents (so they nest), links tappable.
func attributed(_ spans: [Span], _ theme: Theme) -> AttributedString {
    var out = AttributedString()
    for span in spans {
        out += piece(span, theme)
    }
    return out
}

private func adding(_ intent: InlinePresentationIntent, to a: AttributedString) -> AttributedString {
    var a = a
    for run in a.runs {
        a[run.range].inlinePresentationIntent = (run.inlinePresentationIntent ?? []).union(intent)
    }
    return a
}

private func piece(_ span: Span, _ theme: Theme) -> AttributedString {
    switch span {
    case let .text(t):
        return AttributedString(t)
    case let .code(t):
        var a = AttributedString("\u{2009}\(t)\u{2009}")
        a.inlinePresentationIntent = .code
        a.backgroundColor = theme.codeBackground
        a.foregroundColor = theme.ink
        return a
    case let .bold(t, spans):
        return adding(.stronglyEmphasized, to: spans.map { attributed($0, theme) } ?? AttributedString(t))
    case let .italic(t, spans):
        return adding(.emphasized, to: spans.map { attributed($0, theme) } ?? AttributedString(t))
    case let .strike(t, spans):
        return adding(.strikethrough, to: spans.map { attributed($0, theme) } ?? AttributedString(t))
    case let .link(t, url, spans):
        var a = spans.map { attributed($0, theme) } ?? AttributedString(t)
        a.link = URL(string: url)
        // A link is underlined in the text's own colour: saffron is for what you act on.
        a.underlineStyle = .single
        return a
    case let .file(t, path, line, spans):
        var a = spans.map { attributed($0, theme) } ?? AttributedString(t)
        a.link = FileLink.url(path: path, line: line)
        // A file reads as code, in grey.
        a.foregroundColor = theme.ink2
        return a
    case let .thread(name, slot):
        var a = AttributedString("\u{2009}\(name)\u{2009}")
        a.link = ThreadLink.url(slot: slot)
        a.backgroundColor = theme.raised
        a.foregroundColor = theme.ink
        return a
    }
}

/// A fenced block of code: the file it names over it, the code in mono, scrolling sideways rather than wrapping.
struct CodeBlockView: View {
    let code: CodeBlock
    /// Set in the chat: the code can be selected where it is (see MarkdownView.message).
    var message: String?
    /// As wide as its code asks, not the whole width: a card in your own message.
    var hug = false
    /// What is shown of a block that is cut (Copy still copies all of it), and the way to the rest.
    var preview: String?
    /// How much code there is, when the caller already knows.
    var lines: String?
    var showAll: (() -> Void)?
    @Environment(\.theme) private var theme
    @Environment(\.dynamicTypeSize) private var size
    @State private var copied = false

    var body: some View {
        if hug {
            Hug { card }
        } else {
            card
        }
    }

    private var card: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 8) {
                Text(header)
                    .font(.lantern(.caption).monospaced())
                    .foregroundStyle(theme.muted)
                    // A fence line kept whole (words, not a file) is all shown.
                    .lineLimit(hug && code.title?.contains(" ") == true ? nil : 1)
                    .truncationMode(.head)
                Spacer(minLength: 8)
                Button {
                    UIPasteboard.general.string = code.text
                    copied = true
                    Task {
                        try? await Task.sleep(for: .seconds(1.5))
                        copied = false
                    }
                } label: {
                    Image(systemName: copied ? "checkmark" : "doc.on.doc")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(copied ? theme.done : theme.muted)
                        .contentTransition(.symbolEffect(.replace))
                        .frame(width: 28, height: 24)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(copied ? "Copied" : "Copy code")
            }
            .padding(.leading, 12)
            .padding(.trailing, 4)
            .padding(.vertical, 4)
            Rectangle().fill(theme.line).frame(height: 1)
            ScrollView(.horizontal, showsIndicators: false) {
                if let message {
                    SelectableText(text: ProseStyle(theme: theme, size: size).code(preview ?? code.text), message: message, noWrap: true)
                        .padding(12)
                } else {
                    Text(preview ?? code.text)
                        .font(.lantern(.mono))
                        .foregroundStyle(theme.ink)
                        .fixedSize(horizontal: true, vertical: true)
                        .padding(12)
                }
            }
            if let showAll {
                Rectangle().fill(theme.line).frame(height: 1)
                Button(action: showAll) {
                    Text("Show all \(lines ?? sizeOf(code.text))")
                        .font(.lantern(.footnote).weight(.semibold))
                        .foregroundStyle(theme.accentInk)
                        .frame(maxWidth: .infinity, minHeight: 36)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
        }
        .background(theme.codeBackground, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(theme.line, lineWidth: 1))
    }

    private var header: String {
        guard let title = code.title else { return code.lang.isEmpty ? "code" : code.lang }
        guard let start = code.start else { return title }
        return code.end.map { "\(title):\(start)–\($0)" } ?? "\(title):\(start)"
    }
}

/// What it holds at the width that asks for, and no wider than the room. (`fixedSize` would leave the rules and the header
/// inside at their own narrow widths.)
private struct Hug: Layout {
    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        guard let view = subviews.first else { return .zero }
        let asked = view.sizeThatFits(.unspecified).width
        return view.sizeThatFits(ProposedViewSize(width: min(asked, proposal.width ?? asked), height: nil))
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        subviews.first?.place(at: bounds.origin, proposal: ProposedViewSize(width: bounds.width, height: bounds.height))
    }
}

/// A table, as a grid that scrolls sideways when it is wider than the chat.
private struct TableView: View {
    let table: TableBlock
    @Environment(\.theme) private var theme

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            Grid(alignment: .leading, horizontalSpacing: 0, verticalSpacing: 0) {
                GridRow {
                    ForEach(Array(table.head.enumerated()), id: \.offset) { c, cell in
                        cellView(cell, column: c).font(.lantern(.footnote).weight(.semibold))
                    }
                }
                .background(theme.surface)
                ForEach(Array(table.rows.enumerated()), id: \.offset) { _, row in
                    Divider().gridCellUnsizedAxes(.horizontal)
                    GridRow {
                        ForEach(Array(row.enumerated()), id: \.offset) { c, cell in
                            cellView(cell, column: c).font(.lantern(.footnote))
                        }
                    }
                }
            }
            .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(theme.line, lineWidth: 1))
        }
    }

    private func cellView(_ spans: [Span], column: Int) -> some View {
        let align = column < table.align.count ? table.align[column] : .left
        return Text(attributed(spans, theme))
            .foregroundStyle(theme.ink)
            .multilineTextAlignment(align == .right ? .trailing : align == .center ? .center : .leading)
            .frame(maxWidth: 260, alignment: align == .right ? .trailing : align == .center ? .center : .leading)
            .padding(.horizontal, 10)
            .padding(.vertical, 7)
            .gridColumnAlignment(align == .right ? .trailing : align == .center ? .center : .leading)
    }
}
