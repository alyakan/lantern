import LanternDesign
import LanternProtocol
import LanternSync
import LanternView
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
    /// The chat's foot, when this is drawn in the chat itself.
    @Environment(FootTracker.self) private var foot: FootTracker?
    /// This view of the widget, among those that may show it.
    @State private var holder = UUID().uuidString
    /// How wide the widget stands here.
    @State private var width: CGFloat = 0
    /// It has been waited for long enough to say so.
    @State private var late = false
    @Environment(\.accessibilityReduceMotion) private var reduceSetting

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
        // Said from the start, while it is still being written, so the card doesn't move when it comes alive.
        let caption = WidgetCaption(title: widget.title, runs: session.scriptsOn())
        return VStack(alignment: .leading, spacing: 0) {
            if !caption.words.isEmpty {
                // A small quiet caption with a sign of what it is, unlike the headline of a card of Lantern's own. Lantern's
                // word comes first and is never the view's to leave out.
                Label {
                    Text(captioned(caption)).lineLimit(2)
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
                .padding(.top, caption.words.isEmpty ? 12 : 0)
            // Its script threw: what it draws still shows, and its words say the rest.
            if session.failed, !words.isEmpty {
                Label("Its controls don't work. In words:", systemImage: "exclamationmark.triangle")
                    .font(.lantern(.footnote))
                    .foregroundStyle(theme.muted)
                    .padding(.horizontal, 14)
                inWords
            }
            if session.stopped { stopped(session) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .background(theme.surface, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(theme.line, lineWidth: 0.5))
        // A tall view can have its caption scrolled off: a live one has a rail down its side as well, which no card that
        // asks for anything has.
        .overlay(alignment: .leading) {
            if caption.runs { theme.muted.opacity(0.55).frame(width: 3).accessibilityHidden(true) }
        }
        .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
        .contextMenu {
            Button("Copy Source", systemImage: "chevron.left.forwardslash.chevron.right") { UIPasteboard.general.string = widget.source }
            Button("Reload", systemImage: "arrow.clockwise") { session.reload() }
        }
        .onChange(of: source, initial: true) { _, now in session.show(now) }
        // Grown under a finger, it stays put: the chat must not carry it off to follow its foot.
        .onChange(of: session.grown) { foot?.readerLeft() }
        .onScrollVisibilityChange(threshold: 0.05) { visible in
            visible ? WidgetShelf.shared.appeared(key, by: holder) : WidgetShelf.shared.left(key, by: holder)
        }
        .onAppear { if overChat { session.cover(by: holder) } }
        .onDisappear {
            WidgetShelf.shared.left(key, by: holder)
            session.uncover(by: holder)
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(caption.spoken)
    }

    /// Lantern's word a touch heavier than the title after it.
    private func captioned(_ caption: WidgetCaption) -> AttributedString {
        var said = AttributedString()
        for (n, words) in caption.words.enumerated() {
            var part = AttributedString(words)
            if caption.runs, n == 0 { part.inlinePresentationIntent = .stronglyEmphasized }
            said += (n == 0 ? AttributedString() : AttributedString(" · ")) + part
        }
        return said
    }

    @ViewBuilder private func content(_ session: WidgetSession) -> some View {
        // A page over the chat has it: nothing of it is taken from there.
        let elsewhere = !overChat && !session.pages.isEmpty
        let stands = CGFloat(WidgetStand(written: widget.done, known: Double(session.height(width: width, of: source))).height)
        let box = elsewhere || session.asleep ? nil : session.box
        let ready = widget.done && box != nil && session.drawn
        let picture = widget.done && !ready ? session.picture(width: width) : nil
        // Written, live and not yet drawn, or being written: it is on its way. Otherwise a tap brings it.
        let coming = !ready && !elsewhere && !session.waitsForTap && (!widget.done || session.isLive && !session.stopped && box == nil || box != nil)
        // Its place in the window: where its view stands, and how its session knows it can be seen.
        let place = WidgetHost(session: session, holder: holder, overChat: overChat)
        let reduce = Motion.reduced(reduceSetting)
        VStack(spacing: 0) {
            if box == nil, let picture {
                Image(uiImage: picture)
                    .resizable()
                    .aspectRatio(contentMode: .fit)
                    .frame(maxWidth: .infinity)
                    .contentShape(Rectangle())
                    .onTapGesture { WidgetShelf.shared.touched(key) }
                    .accessibilityLabel(words.isEmpty ? "Picture of the widget" : words)
                    .accessibilityHint("Makes it work again")
                    .accessibilityAddTraits(.isButton)
                    .background { place.allowsHitTesting(false).accessibilityHidden(true) }
            } else if box == nil, !coming, !elsewhere, session.stopped, !words.isEmpty {
                inWords
                    .background { place.allowsHitTesting(false).accessibilityHidden(true) }
            } else if box == nil, !coming, !elsewhere {
                Button { WidgetShelf.shared.touched(key) } label: {
                    Label("Show", systemImage: "play.circle")
                        .font(.lantern(.callout).weight(.semibold))
                        .foregroundStyle(theme.ink2)
                        .frame(maxWidth: .infinity, minHeight: stands)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .background { place.allowsHitTesting(false).accessibilityHidden(true) }
            } else {
                ZStack(alignment: .top) {
                    if let picture {
                        Image(uiImage: picture).resizable().aspectRatio(contentMode: .fit).accessibilityHidden(true)
                    }
                    // At its full height from the start, behind the card's: it is painted before the card opens onto it.
                    place
                        .id(box.map(ObjectIdentifier.init))
                        .frame(height: ready ? stands : max(session.laying, stands))
                        .opacity(ready ? 1 : 0)
                        // Over its own picture it is simply there: a fade would blink it.
                        .animation(session.picture(width: width) == nil ? .easeIn(duration: 0.22 * Motion.slow) : nil, value: ready)
                        .allowsHitTesting(ready)
                        .accessibilityHidden(!ready)
                    if coming, late, picture == nil {
                        Label("Drawing…", systemImage: "scribble.variable")
                            .font(.lantern(.footnote))
                            .foregroundStyle(theme.muted)
                            .frame(maxWidth: .infinity, minHeight: CGFloat(WidgetStand.unknown) - 12)
                            // It comes gently and is gone at once: never over the widget.
                            .transition(.asymmetric(insertion: .opacity, removal: .identity))
                    }
                }
                // One short ease to its height, as it fades in. Each frame of it is a real height, which the chat's foot
                // follows as it follows a reply that grows.
                .modifier(Standing(height: stands))
                .animation(ready && !reduce ? .easeOut(duration: 0.28 * Motion.slow) : nil, value: stands)
            }
        }
        // Nothing is said of a wait that is over in half a second.
        .task(id: coming) {
            late = false
            guard coming else { return }
            try? await Task.sleep(for: .milliseconds(500))
            if !Task.isCancelled { withAnimation(.easeIn(duration: 0.2)) { late = true } }
        }
    }

    /// What the view says, for when it can't say it itself.
    private var inWords: some View {
        MarkdownView(text: words, message: message)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 14)
            .padding(.vertical, 10)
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

/// The part of a widget the card shows: its top `height` points. Animated, it is that tall at every frame, not only drawn so.
private struct Standing: ViewModifier, Animatable {
    var height: CGFloat

    var animatableData: CGFloat {
        get { height }
        set { height = newValue }
    }

    func body(content: Content) -> some View {
        content
            .frame(height: height, alignment: .top)
            .clipped()
            .contentShape(Rectangle())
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
