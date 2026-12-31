import LanternProtocol
import LanternStore
import LanternSync
import LanternView
import SwiftUI

/// A chat at a glance, grown out of the button in its bar: what goes on now, and each reply as one large card to swipe through, the
/// newest first in view. A card turns over for the whole reply.
struct HighlightsPage: View {
    let slot: String
    let live: LiveWords
    /// Closes the page and goes to the message box, or to what waits on an answer (a thread's, when it names one).
    let reply: (ThreadAsk?) -> Void
    /// Whether there is a box to write in: not for a chat asleep.
    var canReply = true
    /// Closes the page and opens a file a reply names.
    let openFile: (String) -> Void
    /// Closes the page and opens a thread a reply names.
    let openThread: (String) -> Void
    @Environment(AppModel.self) private var model
    @Environment(\.theme) private var theme
    @Environment(\.overApp) private var overApp
    @Environment(\.dismiss) private var dismiss
    @Environment(\.accessibilityReduceMotion) private var reduceSetting
    @Environment(\.verticalSizeClass) private var height
    /// The card gone to.
    @State private var at: String?
    /// The newest card is the one in view.
    @State private var newest = true
    /// How wide the page is, for a card narrower than it to stand in its middle.
    @State private var width: CGFloat = 0
    /// The cards turned over.
    @State private var turned: Set<String> = []
    @State private var memo = HighlightMemo()

    /// A card is never wider than is easy to read.
    fileprivate static let widest: CGFloat = 640
    /// How many replies back the page goes.
    private static let most = 20
    /// The card of a turn that has nothing to read yet.
    private static let underway = "underway"
    /// The card of what waits on you.
    private static let asking = "asking"

    var body: some View {
        TimelineView(.periodic(from: .now, by: 20)) { context in
            let now = Int(context.date.timeIntervalSince1970 * 1000)
            let sync = model.sync.state
            let chat = sync.chats.first { $0.slot == slot }
            let view = sync.views[slot]
            let mark = chatMarkOf(sync.chats, slot: slot, view: view, waiting: sync.waiting, connected: model.looksConnected, now: now)
            let deck = highlightDeck(view ?? ChatView(), working: chat?.status == .working || chat?.status == .needsYou, most: Self.most, memo: memo)
            let ask = mark.needsYou ? highlightAsk(sync.chats, slot: slot, view: view, waiting: sync.waiting, now: now) : nil
            VStack(spacing: 0) {
                head(chat, mark: mark, ask: ask, now: now)
                if let why = view?.loadError, deck.pages.isEmpty {
                    ContentUnavailableView {
                        Label("Couldn't load this chat", systemImage: "exclamationmark.bubble")
                    } description: {
                        Text(why)
                    } actions: {
                        Button("Try again") { model.sync.retryLoad(slot) }
                    }
                    .frame(maxHeight: .infinity)
                } else if view?.loaded != true, deck.pages.isEmpty, ask == nil {
                    ProgressView().tint(theme.muted).frame(maxWidth: .infinity, maxHeight: .infinity)
                } else if deck.pages.isEmpty, deck.underway == nil, ask == nil {
                    nothing
                } else {
                    cards(deck, ask: ask, plan: planOf(view?.todos ?? []))
                }
                if height != .compact { foot(ask) }
            }
        }
        .background(theme.page(overApp: overApp))
        .environment(\.overChat, true)
        .environment(\.openURL, OpenURLAction { url in
            if let thread = ThreadLink.slot(of: url) {
                openThread(thread)
                return .handled
            }
            guard let path = FileLink.path(of: url) else { return .systemAction }
            openFile(path)
            return .handled
        })
        .onAppear { model.highlightChats.open(slot) }
        #if DEBUG
            .task {
                // `-at highlights-flip` turns the newest card over after a moment, `-at highlights-back` starts it turned;
                // `-at highlights-lands` has Claude's reply come while the page is open.
                if Fixture.at == "highlights-lands", var v = model.sync.state.views[slot] {
                    try? await Task.sleep(for: .seconds(2.5))
                    let card = Highlights(headline: "The test is fixed and the build is ready", lines: [HighlightLine(kind: .ask, text: "Send it to the team now?")], more: 0)
                    v.items.append(.assistant(AssistantItem(id: "a3", text: "Fixed, and the build is ready. Send it to the team now?", streaming: false, highlights: card)))
                    model.sync.pretend(v, for: slot)
                    model.sync.flush()
                }
                guard Fixture.at == "highlights-flip" else { return }
                try? await Task.sleep(for: .seconds(2.5))
                if let id = highlightPages(model.sync.state.views[slot] ?? ChatView(), most: 1).last?.id { turn(id) }
            }
        #endif
    }

    private func turn(_ id: String) {
        withAnimation(Motion.turn(reduce: Motion.reduced(reduceSetting))) {
            if turned.remove(id) == nil { turned.insert(id) }
        }
    }

    // MARK: The head

    private func head(_ chat: RemoteChat?, mark: ChatMark, ask: HighlightAsk?, now: Int) -> some View {
        HStack(spacing: 14) {
            LanternMark(mark: mark, size: height == .compact ? 34 : 46)
            VStack(alignment: .leading, spacing: 1) {
                Text(state(chat, mark: mark, now: now))
                    .font(.title3.weight(.semibold))
                    .foregroundStyle(theme.ink)
                    .contentTransition(.opacity)
                Text(chat.flatMap(nameOf) ?? "Chat")
                    .font(.subheadline)
                    .foregroundStyle(theme.muted)
            }
            .lineLimit(1)
            .accessibilityElement(children: .combine)
            .accessibilityAddTraits(.isHeader)
            Spacer(minLength: 8)
            // On its side a phone has no height for a foot.
            if height == .compact { replyButton(ask, height: 44) }
            Button { dismiss() } label: {
                Image(systemName: "xmark")
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(theme.ink)
                    .frame(width: 44, height: 44)
                    .contentShape(Circle())
                    .glassEffect(.regular.interactive(), in: Circle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Close")
        }
        .dynamicTypeSize(...DynamicTypeSize.accessibility1)
        .padding(.horizontal, 24)
        .frame(maxWidth: Self.widest + 40)
        .frame(maxWidth: .infinity)
        .padding(.top, height == .compact ? 10 : 14)
        .padding(.bottom, height == .compact ? 10 : 18)
    }

    private func state(_ chat: RemoteChat?, mark: ChatMark, now: Int) -> String {
        if mark.needsYou { return "Needs you" }
        if let words = live.shown { return words }
        if mark.working { return "Working" }
        guard model.looksConnected else { return "Your Mac is out of reach" }
        guard let at = chat?.activeAt, at > 0 else { return "Resting" }
        let since = ago(at, now: now)
        return since == "now" ? "Done just now" : "Done \(since) ago"
    }

    // MARK: The cards

    private func cards(_ deck: HighlightDeck, ask: HighlightAsk?, plan: PlanProgress) -> some View {
        let ids = deck.pages.map(\.id) + (ask != nil ? [Self.asking] : deck.underway != nil ? [Self.underway] : [])
        return ScrollView(.horizontal) {
            LazyHStack(spacing: 12) {
                ForEach(deck.pages) { page in
                    HighlightCard(slot: slot, page: page, turned: turned.contains(page.id)) { turn(page.id) }
                        .cardWidth()
                        .id(page.id)
                }
                if let ask {
                    AskCard(ask: ask)
                        .cardWidth()
                        .id(Self.asking)
                        .transition(.opacity)
                } else if let going = deck.underway {
                    UnderwayCard(going: going, plan: plan)
                        .cardWidth()
                        .id(Self.underway)
                        .transition(.opacity)
                }
            }
            .scrollTargetLayout()
        }
        .contentMargins(.horizontal, max(20, (width - Self.widest) / 2), for: .scrollContent)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .scrollIndicators(.hidden)
        .scrollTargetBehavior(.viewAligned(limitBehavior: .always))
        .scrollPosition(id: $at, anchor: .center)
        .defaultScrollAnchor(.trailing)
        .scrollClipDisabled()
        // A reply that comes while the newest card is in view takes its place; a reader further back stays there.
        .onScrollGeometryChange(for: Bool.self) { $0.visibleRect.maxX > $0.contentSize.width - $0.visibleRect.width / 2 } action: { _, now in newest = now }
        .onChange(of: ids) { _, new in
            guard newest else { return }
            withAnimation(Motion.arrival(reduce: Motion.reduced(reduceSetting))) { at = new.last }
        }
        #if DEBUG
            .task {
                if Fixture.at?.hasPrefix("highlights-back") == true, let id = deck.pages.last?.id { turned.insert(id) }
                if Fixture.at == "highlights-earlier", deck.pages.count > 1 { at = deck.pages[deck.pages.count - 2].id }
            }
        #endif
    }

    private var nothing: some View {
        ContentUnavailableView {
            Label("Nothing yet", systemImage: "rectangle.portrait.on.rectangle.portrait")
        } description: {
            Text("Each reply lands here as a card.")
        }
        .frame(maxHeight: .infinity)
    }

    // MARK: The foot

    private static func verb(_ ask: HighlightAsk?) -> String {
        guard let ask else { return "Reply" }
        return switch ask.thread?.action {
        case .answer, nil: "Answer"
        case .merge: "Look at the merge"
        case .look: "Open the thread"
        }
    }

    @ViewBuilder
    private func foot(_ ask: HighlightAsk?) -> some View {
        if canReply || ask != nil {
            replyButton(ask, height: 50)
                .dynamicTypeSize(...DynamicTypeSize.accessibility1)
                .padding(.top, 16)
                .padding(.bottom, 8)
        } else {
            Color.clear.frame(height: 16)
        }
    }

    @ViewBuilder
    private func replyButton(_ ask: HighlightAsk?, height: CGFloat) -> some View {
        let needsYou = ask != nil
        if canReply || needsYou {
            Button { reply(ask?.thread) } label: {
                Text(Self.verb(ask))
                    .font(.body.weight(.semibold))
                    .foregroundStyle(needsYou ? theme.onAccent : theme.ink)
                    .padding(.horizontal, height < 50 ? 20 : 28)
                    .frame(minHeight: height)
                    .contentShape(Capsule())
                    .glassEffect(needsYou ? .regular.tint(theme.accent).interactive() : .regular.interactive(), in: Capsule())
            }
            .buttonStyle(.plain)
        }
    }
}

private extension View {
    /// As wide as the page less its margins, and never wider than is easy to read.
    func cardWidth() -> some View {
        containerRelativeFrame(.horizontal) { width, _ in min(width, HighlightsPage.widest) }
    }
}

// MARK: - A reply

/// One reply: what was asked, the one thing to know, and what it needs from you. Turned over, all of it.
struct HighlightCard: View {
    /// The chat it is in.
    let slot: String
    let page: HighlightPage
    let turned: Bool
    let turn: () -> Void
    @Environment(\.theme) private var theme
    @Environment(\.threadIds) private var threadIds

    var body: some View {
        GeometryReader { room in
            FlipCard(turned: turned) {
                CardFrame(height: room.size.height) {
                    front
                } foot: {
                    if hasMore { CardButton(title: "Read it all", icon: "text.alignleft", action: turn) }
                    Spacer(minLength: 8)
                }
            } back: {
                CardFrame(height: room.size.height) {
                    whole
                } foot: {
                    CardButton(title: "Highlights", icon: "arrow.uturn.backward", action: turn)
                    Spacer(minLength: 8)
                    // Only here: the front is for what the reply says.
                    CardTime(at: page.at)
                }
            }
        }
    }

    /// All of the reply: its blocks one by one when one of them has a widget, else its words as one.
    @ViewBuilder private var whole: some View {
        if drawsWidgets {
            VStack(alignment: .leading, spacing: 12) {
                ForEach(page.replies.filter { !$0.text.isEmpty || replySegments($0) != nil }, id: \.id) { ReplyView(slot: slot, item: $0) }
            }
        } else {
            MarkdownView(text: page.whole, message: page.whole)
        }
    }

    private var drawsWidgets: Bool {
        page.replies.contains { replySegments($0) != nil }
    }

    private var front: some View {
        VStack(alignment: .leading, spacing: 0) {
            if !page.asked.isEmpty { Asked(text: page.asked).padding(.bottom, 24) }
            Headline(text: withThreadTitles(page.headline, threadIds))
            if !page.next.isEmpty {
                Quieter(text: withThreadTitles(page.next, threadIds))
            }
            if !page.lines.isEmpty {
                VStack(alignment: .leading, spacing: 20) {
                    ForEach(Array(page.lines.enumerated()), id: \.offset) { _, line in HighlightLineRow(line: line) }
                }
                .padding(.top, 30)
            }
            if page.more > 0 { AndMore(count: page.more).padding(.top, 18) }
        }
    }

    /// Whether the other side says anything the headline doesn't.
    private var hasMore: Bool {
        drawsWidgets || !page.whole.isEmpty && page.whole.trimmingCharacters(in: .whitespacesAndNewlines) != page.headline
    }
}

/// A turn that has nothing to read yet: what it is about, and how far its plan has come.
private struct UnderwayCard: View {
    let going: HighlightDeck.Underway
    let plan: PlanProgress
    @Environment(\.theme) private var theme

    var body: some View {
        GeometryReader { room in
            CardFrame(height: room.size.height) {
                VStack(alignment: .leading, spacing: 0) {
                    Text("Working on").font(.callout).foregroundStyle(theme.muted).padding(.bottom, 10)
                    Headline(text: going.asked.isEmpty ? "The next step" : going.asked)
                    if plan.shows {
                        VStack(alignment: .leading, spacing: 12) {
                            ProgressView(value: Double(plan.done), total: Double(max(1, plan.total)))
                                .tint(theme.accent)
                            if let current = plan.current { Text(current).font(.title2).foregroundStyle(theme.ink2) }
                            Text(plan.count).font(.callout).foregroundStyle(theme.muted)
                        }
                        .padding(.top, 28)
                        .accessibilityElement(children: .combine)
                    }
                }
            } foot: {}
            .modifier(FlipFace())
        }
    }
}

/// What waits on you, in the words it was asked in. The button under it goes to it.
private struct AskCard: View {
    let ask: HighlightAsk
    @Environment(\.theme) private var theme
    @Environment(\.threadIds) private var threadIds

    var body: some View {
        GeometryReader { room in
            CardFrame(height: room.size.height) {
                VStack(alignment: .leading, spacing: 0) {
                    Text(ask.from ?? "Waiting for you").font(.callout).foregroundStyle(theme.muted).padding(.bottom, 10)
                    Headline(text: withThreadTitles(ask.text, threadIds))
                    if !ask.why.isEmpty { Quieter(text: ask.why) }
                }
            } foot: {}
            .modifier(FlipFace())
        }
    }
}

// MARK: - What the cards are made of

/// A card's side: its words, which scroll when there are too many, over a foot that stays.
private struct CardFrame<Content: View, Foot: View>: View {
    let height: CGFloat
    @ViewBuilder var content: Content
    @ViewBuilder var foot: Foot
    /// There are words below the ones in view.
    @State private var more = false

    var body: some View {
        VStack(spacing: 0) {
            ScrollView {
                content
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(24)
            }
            .scrollBounceBehavior(.basedOnSize)
            .onScrollGeometryChange(for: Bool.self) { $0.contentSize.height - $0.visibleRect.maxY > 25 } action: { _, now in more = now }
            // Words that go on below fade out at the foot; a card that shows all of them has nothing to fade.
            .mask {
                VStack(spacing: 0) {
                    Color.black
                    LinearGradient(colors: [.black, .black.opacity(more ? 0 : 1)], startPoint: .top, endPoint: .bottom).frame(height: 44)
                }
                .animation(.easeInOut(duration: 0.2), value: more)
            }
            HStack(spacing: 0) { foot }
                .frame(minHeight: 44)
                .padding(.horizontal, 24)
                .padding(.bottom, 12)
                // The words have the room; what is under them stays on one line.
                .lineLimit(1)
                .dynamicTypeSize(...DynamicTypeSize.accessibility1)
        }
        .frame(height: height)
    }
}

/// What the user asked, quietly, as a quote is marked in Mail.
private struct Asked: View {
    let text: String
    @Environment(\.theme) private var theme

    var body: some View {
        Text(text)
            .font(.callout)
            .foregroundStyle(theme.muted)
            .lineLimit(2)
            .padding(.leading, 12)
            .overlay(alignment: .leading) { Capsule().fill(theme.line).frame(width: 3) }
            .accessibilityLabel("You asked: \(text)")
    }
}

/// The one thing to know. Larger when it is short.
private struct Headline: View {
    let text: String
    /// Dynamic Type's largest title, a step up: this is a page to read at arm's length.
    @ScaledMetric(relativeTo: .largeTitle) private var large: CGFloat = 40
    @ScaledMetric(relativeTo: .title) private var long: CGFloat = 30
    @Environment(\.verticalSizeClass) private var height
    @Environment(\.theme) private var theme

    var body: some View {
        Text(text)
            .font(.system(size: text.count <= 70 && height != .compact ? large : long, weight: .bold))
            .tracking(-0.4)
            .foregroundStyle(theme.ink)
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityAddTraits(.isHeader)
    }
}

/// The words after a headline, a paragraph to a line.
private struct Quieter: View {
    let text: String
    @Environment(\.theme) private var theme

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            ForEach(Array(text.split(separator: "\n").enumerated()), id: \.offset) { _, line in
                Text(line).font(.title3).foregroundStyle(theme.ink2).fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(.top, 22)
    }
}

private struct HighlightLineRow: View {
    let line: HighlightLine
    @Environment(\.theme) private var theme
    @Environment(\.threadIds) private var threadIds

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            Image(systemName: icon)
                .font(.title2.weight(.semibold))
                .foregroundStyle(tint)
                .frame(minWidth: 30)
            Text(withThreadTitles(line.text, threadIds)).font(.title2).foregroundStyle(theme.ink)
                .fixedSize(horizontal: false, vertical: true)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(kind): \(withThreadTitles(line.text, threadIds))")
    }

    private var icon: String {
        switch line.kind {
        case .ask: "questionmark.circle.fill"
        case .todo: "arrow.right.circle.fill"
        case .problem: "exclamationmark.triangle.fill"
        default: "circle.fill"
        }
    }

    private var tint: Color {
        switch line.kind {
        case .ask, .todo: theme.attn
        case .problem: theme.del
        default: theme.faint
        }
    }

    private var kind: String {
        switch line.kind {
        case .ask: "Question"
        case .todo: "For you to do"
        case .problem: "Problem"
        default: "Also"
        }
    }
}

private struct AndMore: View {
    let count: Int
    @Environment(\.theme) private var theme

    var body: some View {
        Text("and \(count) more in the reply").font(.callout).foregroundStyle(theme.muted)
    }
}

private struct CardButton: View {
    let title: String
    let icon: String
    let action: () -> Void
    @Environment(\.theme) private var theme

    var body: some View {
        Button(action: action) {
            Label(title, systemImage: icon)
                .font(.body.weight(.semibold))
                .foregroundStyle(theme.accentInk)
                .frame(minHeight: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

private struct CardTime: View {
    let at: Int?
    @Environment(\.theme) private var theme

    var body: some View {
        if let at {
            // No day row here says which day: an older one says it itself.
            let date = Date(timeIntervalSince1970: Double(at) / 1000)
            let time = Date.FormatStyle.dateTime.hour().minute()
            let style = switch stampAge(at, now: Int(Date().timeIntervalSince1970 * 1000)) {
            case .today: time
            case .week: time.weekday(.abbreviated)
            case .year: time.day().month(.abbreviated)
            case .older: time.day().month(.abbreviated).year()
            }
            Text(date, format: style)
                .font(.footnote.monospacedDigit())
                .foregroundStyle(theme.muted)
        }
    }
}
