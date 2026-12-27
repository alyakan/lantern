import LanternDesign
import LanternProtocol
import LanternSync
import SwiftUI
import UIKit

extension EnvironmentValues {
    /// Drawn on a page over the chat ("Read it all", a highlight card turned over), which takes a widget from the chat under it.
    @Entry var overChat = false
}

/// A whole reply: its words, with its widgets where they stand when it has any. Wherever a reply is read whole, this draws it.
struct ReplyView: View {
    /// The chat it is in.
    let slot: String
    let item: AssistantItem

    var body: some View {
        if let segments = replySegments(item) {
            ReplySegments(slot: slot, item: item, segments: segments)
        } else {
            MarkdownView(text: item.streaming ? item.text + " ▍" : item.text, message: item.text)
        }
    }
}

/// A reply with widgets in it: its words and its widgets, in order.
struct ReplySegments: View {
    /// The chat it is in: a block's id is only the chat's own.
    let slot: String
    let item: AssistantItem
    let segments: [ReplyPart]

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            ForEach(Array(segments.enumerated()), id: \.offset) { n, part in
                if let widget = part.widget {
                    WidgetCard(key: "\(slot)/\(item.id)#\(n)", widget: widget, words: part.text, message: item.text)
                } else if !part.text.allSatisfy(\.isWhitespace) {
                    MarkdownView(text: item.streaming && n == segments.count - 1 ? part.text + " ▍" : part.text, message: item.text)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// The frame Lantern draws round a widget: its title, and the widget, its picture, or why it isn't there. Nothing the widget
/// does can draw outside it.
struct WidgetCard: View {
    let key: String
    let widget: LanternProtocol.Widget
    /// Its plain words, for what can't see the widget.
    let words: String
    let message: String
    @Environment(\.theme) private var theme
    @Environment(\.dynamicTypeSize) private var size
    @Environment(\.overChat) private var overChat
    /// This view of the widget, among those that may show it.
    @State private var holder = UUID().uuidString
    /// How wide the widget stands here.
    @State private var width: CGFloat = 0

    private var session: WidgetSession { WidgetShelf.shared.session(key) }

    private var source: WidgetSession.Source {
        let traits = UITraitCollection(preferredContentSizeCategory: UIContentSizeCategory(size))
        let text = UIFont.preferredFont(forTextStyle: .body, compatibleWith: traits).pointSize
        return .init(source: widget.source, done: widget.done, style: widgetStyle(theme.palette, textSize: text), textSize: text)
    }

    var body: some View {
        let session = session
        if session.unavailable {
            // Nothing is drawn that couldn't be sealed: its words say it.
            MarkdownView(text: words, message: message)
        } else {
            card(session)
        }
    }

    private func card(_ session: WidgetSession) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            if !widget.title.isEmpty {
                // Claude's words: a small quiet caption with a sign of what it is, unlike the headline of a card of Lantern's own.
                Label {
                    Text(verbatim: widget.title).lineLimit(2)
                } icon: {
                    Image(systemName: "macwindow").accessibilityHidden(true)
                }
                .font(.lantern(.caption))
                .foregroundStyle(theme.muted)
                .padding(.horizontal, 14)
                .padding(.top, 10)
                .padding(.bottom, 6)
            }
            content(session)
                .padding(.top, widget.title.isEmpty ? 12 : 0)
            if session.stopped { stopped(session) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .background(theme.surface, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(theme.line, lineWidth: 0.5))
        .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
        .contextMenu {
            Button("Copy Source", systemImage: "chevron.left.forwardslash.chevron.right") { UIPasteboard.general.string = widget.source }
            Button("Reload", systemImage: "arrow.clockwise") { session.reload() }
        }
        .onChange(of: source, initial: true) { _, now in session.show(now) }
        .onScrollVisibilityChange(threshold: 0.05) { visible in
            visible ? WidgetShelf.shared.appeared(key, by: holder) : WidgetShelf.shared.left(key, by: holder)
        }
        .onAppear { if overChat { session.cover(by: holder) } }
        .onDisappear {
            WidgetShelf.shared.left(key, by: holder)
            session.uncover(by: holder)
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(widget.title.isEmpty ? "Widget" : "Widget, \(widget.title)")
    }

    @ViewBuilder private func content(_ session: WidgetSession) -> some View {
        let measured = session.height(width: width)
        let height = measured > 0 ? measured : 120
        // A page over the chat has it: nothing of it is taken from there.
        let elsewhere = !overChat && !session.pages.isEmpty
        Group {
            if let box = session.box, !elsewhere {
                WidgetHost(session: session, holder: holder, overChat: overChat)
                    .id(ObjectIdentifier(box))
                    .frame(height: height)
                    // Until it has said how tall it is, it is there but not seen.
                    .opacity(measured > 0 ? 1 : 0)
                    .overlay { if measured == 0 { ProgressView().tint(theme.muted) } }
            } else if let picture = session.picture(width: width) {
                Image(uiImage: picture)
                    .resizable()
                    .aspectRatio(contentMode: .fit)
                    .frame(maxWidth: .infinity)
                    .contentShape(Rectangle())
                    .onTapGesture { WidgetShelf.shared.touched(key) }
                    .accessibilityLabel(words.isEmpty ? "Picture of the widget" : words)
                    .accessibilityHint("Makes it work again")
                    .accessibilityAddTraits(.isButton)
            } else if elsewhere {
                Color.clear.frame(height: height)
            } else if session.isLive, !session.stopped {
                // Its box is being made.
                ProgressView().tint(theme.muted).frame(maxWidth: .infinity, minHeight: height)
            } else {
                Button { WidgetShelf.shared.touched(key) } label: {
                    Label("Show", systemImage: "play.circle")
                        .font(.lantern(.callout).weight(.semibold))
                        .foregroundStyle(theme.ink2)
                        .frame(maxWidth: .infinity, minHeight: height)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
        }
    }

    private func stopped(_ session: WidgetSession) -> some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 12) { stoppedParts(session) }
            VStack(alignment: .leading, spacing: 4) { stoppedParts(session) }
        }
        .padding(.horizontal, 14)
        .padding(.bottom, 4)
    }

    @ViewBuilder private func stoppedParts(_ session: WidgetSession) -> some View {
        Label("This view stopped.", systemImage: "exclamationmark.triangle")
            .font(.lantern(.footnote))
            .foregroundStyle(theme.muted)
        Button("Reload") {
            session.reload()
            WidgetShelf.shared.touched(key)
        }
        .font(.lantern(.footnote).weight(.semibold))
        .foregroundStyle(theme.accentInk)
        .frame(minWidth: 44, minHeight: 44)
        .contentShape(Rectangle())
        .buttonStyle(.plain)
    }
}

/// A box's web view in the chat: it doesn't scroll, so a drag up or down scrolls the chat.
private struct WidgetHost: UIViewRepresentable {
    let session: WidgetSession
    let holder: String
    let overChat: Bool

    func makeUIView(context _: Context) -> WidgetPlace {
        let place = WidgetPlace(session: session, holder: holder, overChat: overChat)
        session.add(place)
        return place
    }

    func updateUIView(_: WidgetPlace, context _: Context) {
        session.settle()
    }

    static func dismantleUIView(_ place: WidgetPlace, coordinator _: ()) {
        place.leave()
    }
}
