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

/// What Claude wrote, drawn: its blocks one under another. Parsed only when the words change.
struct MarkdownView: View, Equatable {
    let text: String
    var font: Font = .lantern(.reply)

    static func == (a: Self, b: Self) -> Bool { a.text == b.text }

    var body: some View {
        let blocks = parseMarkdown(text)
        VStack(alignment: .leading, spacing: 12) {
            ForEach(Array(blocks.enumerated()), id: \.offset) { _, block in
                BlockView(block: block, font: font)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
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
            CodeBlockView(code: code)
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
    }
}

/// A fenced block of code: the file it names over it, the code in mono, scrolling sideways rather than wrapping.
struct CodeBlockView: View {
    let code: CodeBlock
    @Environment(\.theme) private var theme
    @State private var copied = false

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 8) {
                Text(header)
                    .font(.lantern(.caption).monospaced())
                    .foregroundStyle(theme.muted)
                    .lineLimit(1)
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
                Text(code.text)
                    .font(.lantern(.mono))
                    .foregroundStyle(theme.ink)
                    .textSelection(.enabled)
                    .fixedSize(horizontal: true, vertical: true)
                    .padding(12)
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
