import ImageIO
import LanternProtocol
import LanternStore
import LanternSync
import LanternView
import SwiftUI
import UIKit

/// What a row can ask the chat to do: send words (a page's button), answer what waits, open the steps, open a file's change.
struct ChatActions {
    /// The chat the rows are in.
    var slot = ""
    var send: (String) -> Void = { _ in }
    var answer: (_ requestId: String, _ allow: Bool, _ answers: [(String, String)]?) async -> Bool = { _, _, _ in false }
    var activity: (StepsRow) -> Void = { _ in }
    /// Opens one of this chat's threads, by its name (nil: the chat has none by that name).
    var thread: ((String) -> Void)?
    /// Opens the changes of these files.
    var files: ([String]) -> Void = { _ in }
    var retry: (String) -> Void = { _ in }
    /// Asks the Mac for the photos of a message that has none here.
    var photos: (String) -> Void = { _ in }
    /// What to draw where a message's pictures go (nil: the count).
    var tiles: (UserItem) -> [PhotoTile]? = { $0.photoTiles(canFetch: false, notHad: []) }
    var retryTurn: (() -> Void)?
    /// Opens a prompt whole, to read all of it before deciding.
    var decide: (String) -> Void = { _ in }
    /// Opens a Cards deck full screen.
    var deck: (DeckRow) -> Void = { _ in }
    /// A command run from the terminal: stop it, answer what it asks, or put what it printed in the box for Claude.
    var shell = ShellActions()
    /// Opens this chat's Changes, and New chat in its project: what a page's buttons that send nothing do (nil: there is no
    /// way there from this screen).
    var changes: (() -> Void)?
    var newChat: (() -> Void)?

    /// A page's buttons that have somewhere to go from here: one that opens what this screen can't is left out.
    func offered(_ actions: [PageAction]) -> [PageAction] {
        actions.filter { action in action.go.map { opening($0) != nil } ?? true }
    }

    func press(_ action: PageAction) {
        if let reply = action.reply { send(reply) }
        if let go = action.go { opening(go)?() }
    }

    private func opening(_ go: PageGo) -> (() -> Void)? {
        switch go {
        case .changes: changes
        case .new: newChat
        }
    }
}

/// One row of the chat.
struct TimelineRowView: View {
    let row: TimelineRow
    let actions: ChatActions
    let now: Int
    /// Your own message that a flight from the box is carrying in: it waits unseen where it will be.
    var flying = false
    @Environment(\.theme) private var theme

    /// When the turn's last reply finished, when this reply is what says it.
    private var ended: Int? {
        switch row {
        case let .assistant(_, _, at): at
        case let .summary(summary): summary.ended
        default: nil
        }
    }

    /// The reply this row is, when it is one: and, on a turn that did real work, what the turn did.
    private var reply: (item: AssistantItem, summary: SummaryRow?)? {
        switch row {
        case let .assistant(item, _, _): (item, nil)
        case let .summary(summary): (summary.item, summary)
        default: nil
        }
    }

    var body: some View {
        // A reply that finishes becomes (same id) a summary. It is the one view before and after, so its widgets stay as they are.
        if let reply {
            // What it was and what it is must not cross-fade while the row's size changes (the words would show twice, a step apart).
            ReplyRow(slot: actions.slot, item: reply.item, summary: reply.summary, ended: ended, files: actions.files)
                .transition(.identity)
        } else {
            other
        }
    }

    @ViewBuilder private var other: some View {
        switch row {
        case let .user(item):
            UserBubble(item: item, now: now, flying: flying, tiles: actions.tiles(item), photos: actions.photos, retry: actions.retry)
        // Drawn above (see `reply`).
        case .assistant, .summary:
            EmptyView()
        case let .update(update):
            UpdateCard(slot: actions.slot, row: update, open: actions.thread)
                .transition(.identity)
        case let .page(page):
            PageCard(row: page, chat: actions)
                .modifier(FinishedUnder(at: page.ended))
                .transition(.identity)
        case let .deck(deck):
            DeckCardRow(row: deck) { actions.deck(deck) }
                .modifier(FinishedUnder(at: deck.ended))
                .transition(.identity)
        case let .steps(steps):
            StepsLine(row: steps) { actions.activity(steps) }
        case let .prompt(item):
            PromptCard(item: item, answer: actions.answer, open: { actions.decide(item.id) })
        case let .desktop(item):
            DesktopCard(item: item)
        case let .turn(item, ended):
            TurnRowView(item: item, ended: ended, retry: actions.retryTurn)
        case let .shell(item):
            ShellCard(item: item, actions: actions.shell)
        case let .compact(item):
            CompactRow(item: item)
        case let .day(_, label):
            DayRow(label: label)
        case let .hook(hook):
            HookLine(row: hook)
        case let .report(report):
            ReportCard(row: report, now: now, open: actions.thread.map { open in { open(report.name) } })
        case let .started(started):
            StartedCard(row: started, open: actions.thread.map { open in { open(started.name) } })
        case let .note(_, text):
            Text(text)
                .font(.lantern(.footnote))
                .foregroundStyle(theme.muted)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}

/// What the person wrote: on the right, in a soft bubble, as a messages app has it.
struct UserBubble: View {
    let item: UserItem
    let now: Int
    var flying = false
    var tiles: [PhotoTile]?
    var photos: (String) -> Void = { _ in }
    let retry: (String) -> Void
    /// Room was made for pictures. Should they all turn out gone while it is on screen it stays, so nothing moves.
    @State private var madeRoom = false
    /// The photo pressed, and the rest of the message's, in the viewer.
    @State private var viewing: SentPhotosRequest?
    @Environment(\.theme) private var theme
    @Environment(\.sendFlights) private var flights
    @Environment(\.dynamicTypeSize) private var textSize
    /// A long message being read in full, once its bubble is tapped.
    @State private var reading: PastedRead?

    var body: some View {
        VStack(alignment: .trailing, spacing: 4) {
            // Its photos, above the words: a tile each, there before the pictures are.
            if let room {
                PhotoGrid(side: room.count == 1 ? 112 : 72) {
                    // Only a photo that is here is a button.
                    ForEach(room.indices, id: \.self) { at in
                        if let pressed = SentPhotosRequest(room, at: at) {
                            Button { viewing = pressed } label: {
                                PhotoSquare(tile: room[at]).contentShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                            }
                            .buttonStyle(.plain)
                            .accessibilityLabel("Photo \(at + 1) of \(room.count)")
                        } else {
                            PhotoSquare(tile: room[at]).accessibilityHidden(true)
                        }
                    }
                }
                .onAppear { madeRoom = true }
                .opacity(item.sending || item.held ? 0.6 : 1)
                .accessibilityElement(children: room.contains { if case .picture = $0 { true } else { false } } ? .contain : .ignore)
                .accessibilityLabel(spoken(room))
                .sheet(item: $viewing) { SentPhotosSheet(request: $0).themed() }
                // The time goes beside the words; beside the photos when there are none.
                .modifier(Stamped(time: item.text.isEmpty ? beside : nil, flying: flying))
            }
            if !item.text.isEmpty {
                let sent = sentMessages(item.text)
                if sent.plain {
                    plain(sent.pieces[0])
                } else {
                    withCode(sent.pieces)
                }
            }
            // At the large text sizes there is no room beside a message: its time goes under it.
            if textSize.isAccessibilitySize, let at = item.at {
                MessageTime(at: at, flying: flying)
            }
            if let failed = item.failed {
                HStack(spacing: 6) {
                    Image(systemName: "exclamationmark.circle.fill").foregroundStyle(theme.del)
                    Text(failed).foregroundStyle(theme.ink2)
                    if !item.stale {
                        Button("Try again") { retry(item.id) }
                            .fontWeight(.semibold)
                            .foregroundStyle(theme.accentInk)
                    }
                }
                .font(.lantern(.footnote))
            } else if item.held {
                Label("Sends when your Mac is back", systemImage: "clock")
                    .font(.lantern(.footnote))
                    .foregroundStyle(theme.muted)
                    .opacity(flying ? 0 : 1)
                    .animation(.calm(.smooth(duration: 0.25)), value: flying)
            } else if room == nil, item.images > 0 {
                Label(photosLabel(item.images), systemImage: "photo")
                    .font(.lantern(.footnote))
                    .foregroundStyle(theme.muted)
            }
        }
        .task(id: item.record) { if item.record != nil, item.images > item.thumbs.count { photos(item.id) } }
        .padding(.top, 8)
        .sheet(item: $reading) { read in
            PastedSheet(text: read.text, title: read.title).themed()
        }
    }

    private var room: [PhotoTile]? {
        // Pictures the message itself has are drawn whoever draws it (a chat still starting says nothing of tiles).
        tiles ?? item.photoTiles(canFetch: false, notHad: []) ?? (madeRoom && item.images > 0 ? Array(repeating: .missing, count: item.images) : nil)
    }

    /// One count for the message, and how many of them are missing.
    private func spoken(_ room: [PhotoTile]) -> String {
        let missing = room.count { $0 == .missing }
        return photosLabel(room.count) + (missing > 0 ? ", \(missing) missing" : "")
    }

    /// The time that goes beside the message.
    private var beside: Int? { textSize.isAccessibilitySize ? nil : item.at }

    /// Faint while the message is being taken; fully there once it was.
    private var faint: Bool { item.sending || item.held }

    /// A message of words alone.
    private func plain(_ piece: SentMessage.Piece) -> some View {
        Group {
            if piece.long {
                longBubble(item.text, piece)
            } else {
                // Selectable where it is, as a reply is (see SelectableText).
                PlainBubble(text: item.text)
                    .opacity(flying ? 0 : faint ? 0.6 : 1)
                    .animation(.calm(.smooth(duration: 0.3)), value: faint)
                    .flightTarget(flights, row: "u-\(item.id)", flying: flying, dim: faint ? 0.6 : 1)
            }
        }
        .modifier(Stamped(time: beside, flying: flying))
    }

    /// A message with code in it: the words in bubbles as ever, each block of code in a card of its own, all on the right.
    /// It doesn't fly from the box (see ChatScreen.send): it comes in as its row does.
    private func withCode(_ pieces: [SentMessage.Piece]) -> some View {
        VStack(alignment: .trailing, spacing: 6) {
            ForEach(Array(pieces.enumerated()), id: \.offset) { _, piece in
                switch piece.part {
                case let .prose(words):
                    if piece.long {
                        longBubble(words, piece)
                    } else {
                        PlainBubble(text: words, message: item.text)
                            .opacity(faint ? 0.6 : 1)
                    }
                case let .code(code):
                    codeCard(code, piece)
                        .opacity(faint ? 0.6 : 1)
                }
            }
        }
        .animation(.calm(.smooth(duration: 0.3)), value: faint)
        .modifier(Stamped(time: beside, flying: flying))
    }

    /// A block of code you sent, drawn as a reply's is, as wide as its code. A long one shows its start and opens whole.
    private func codeCard(_ code: CodeBlock, _ piece: SentMessage.Piece) -> some View {
        let preview = piece.preview ?? CodePreview(text: code.text, cut: false)
        let language = codeLangs.first { !$0.id.isEmpty && $0.id == code.lang }?.label ?? code.lang
        let name = code.title.map { nameAndDir($0).name }
        return CodeBlockView(
            code: code, message: item.text, hug: true, preview: preview.cut ? preview.text : nil, lines: piece.size,
            showAll: preview.cut ? { reading = PastedRead(text: code.text, title: name ?? (language.isEmpty ? "Code" : language)) } : nil
        )
        .accessibilityElement(children: .contain)
        .accessibilityLabel("\(language.isEmpty ? "Code" : "\(language) code"), \(piece.size)")
    }

    /// A message too long for the chat: its first lines in the bubble, a line saying what it is, and a tap that opens all of it.
    /// A long press copies the whole message, as a short one's selection does. (With code in it, `words` is the long stretch of
    /// words, which the tap opens.)
    private func longBubble(_ words: String, _ piece: SentMessage.Piece) -> some View {
        Button {
            reading = PastedRead(text: words)
        } label: {
            VStack(alignment: .leading, spacing: 6) {
                Text(piece.firstLines)
                    .font(.lantern(.body))
                    .foregroundStyle(theme.ink)
                    .lineLimit(5)
                    .multilineTextAlignment(.leading)
                    .frame(maxWidth: .infinity, alignment: .leading)
                Text("Pasted text · \(piece.size)")
                    .font(.lantern(.caption))
                    .foregroundStyle(theme.muted)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 10)
            .background(theme.raised, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
        }
        .buttonStyle(.plain)
        .contextMenu {
            Button("Copy", systemImage: "doc.on.doc") {
                UIPasteboard.general.string = item.text
            }
        }
        .opacity(faint ? 0.6 : 1)
        .accessibilityLabel("Long message, \(piece.size)")
        .accessibilityHint("Opens all of it")
    }
}

/// When a message was sent, by the clock as this device writes it.
private struct MessageTime: View {
    let at: Int
    let flying: Bool
    @Environment(\.theme) private var theme

    var body: some View {
        let time = clockTime(at)
        Text(time)
            .font(.lantern(.caption))
            .monospacedDigit()
            .foregroundStyle(theme.muted)
            .accessibilityLabel("Sent \(time)")
            // What goes with the bubble (its time, its caption) comes in as the flight ends, not before.
            .opacity(flying ? 0 : 1)
            .animation(.calm(.smooth(duration: 0.25)), value: flying)
    }
}

/// A time by the clock, as this device writes it (12 or 24 hours).
func clockTime(_ at: Int) -> String {
    Date(timeIntervalSince1970: Double(at) / 1000).formatted(date: .omitted, time: .shortened)
}

/// When a turn's last reply finished: after what the turn did where a line says that, else on its own under the reply.
struct FinishedTime: View {
    let at: Int
    /// How long the turn took, said ahead of the time.
    var took: String?
    @Environment(\.theme) private var theme

    /// The same said aloud, where "·" and a bare time would say too little.
    static func spoken(_ at: Int, took: String?) -> String {
        let time = clockTime(at)
        return took.map { "Took \($0), finished at \(time)" } ?? "Finished at \(time)"
    }

    var body: some View {
        let time = clockTime(at)
        Text(took.map { "\($0) · \(time)" } ?? time)
            .font(.lantern(.caption).monospacedDigit())
            .foregroundStyle(theme.muted)
            .accessibilityLabel(Self.spoken(at, took: took))
    }
}

/// A message at the right, with its time in the room it leaves on the left, so it takes no line of its own. The room is as
/// wide as it was without one.
private struct Stamped: ViewModifier {
    let time: Int?
    let flying: Bool

    func body(content: Content) -> some View {
        HStack(alignment: .bottom, spacing: 0) {
            Spacer(minLength: time == nil ? 48 : 0)
            if let time {
                MessageTime(at: time, flying: flying)
                    .fixedSize()
                    .frame(minWidth: 42, alignment: .trailing)
                    .padding(.trailing, 6)
                    // By the last line of the words, inside the bubble's own padding.
                    .padding(.bottom, 6)
                    // Heard after the message it is about.
                    .accessibilitySortPriority(-1)
            }
            // The message has the width first, as when it stood alone: the time only takes of what is left of its left side.
            content.layoutPriority(1)
        }
        .accessibilityElement(children: .contain)
    }
}

/// A card that ends a turn, with when it finished under it.
private struct FinishedUnder: ViewModifier {
    let at: Int?

    func body(content: Content) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            content
            if let at { FinishedTime(at: at) }
        }
    }
}

/// The photos you sent: squares at the right, three in a row, four as two and two. Never wider than the room, whatever the
/// number and however narrow the screen (the squares get smaller): one row wider than the screen takes the page with it.
private struct PhotoGrid: Layout {
    var side: CGFloat
    var spacing: CGFloat = 6

    private func columns(_ count: Int) -> Int { count == 4 ? 2 : min(count, 3) }

    private func tile(_ count: Int, in width: CGFloat?) -> CGFloat {
        guard let width, width.isFinite else { return side }
        let columns = CGFloat(columns(count))
        return max(0, min(side, ((width - spacing * (columns - 1)) / columns).rounded(.down)))
    }

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        guard !subviews.isEmpty else { return .zero }
        let columns = columns(subviews.count)
        let tile = tile(subviews.count, in: proposal.width)
        func span(_ n: Int) -> CGFloat { CGFloat(n) * tile + CGFloat(n - 1) * spacing }
        return CGSize(width: span(columns), height: span((subviews.count + columns - 1) / columns))
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        guard !subviews.isEmpty else { return }
        let columns = columns(subviews.count)
        let tile = tile(subviews.count, in: bounds.width)
        for (i, view) in subviews.enumerated() {
            // Each row ends at the right edge, a shorter last one too.
            let row = i / columns, inRow = min(columns, subviews.count - row * columns)
            let x = bounds.maxX - CGFloat(inRow - i % columns) * (tile + spacing) + spacing
            let y = bounds.minY + CGFloat(row) * (tile + spacing)
            view.place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(width: tile, height: tile))
        }
    }
}

/// The photos of a sent message that are here, and which of them to open on.
private struct SentPhotosRequest: Identifiable {
    /// Each with its place in the message, from 1.
    var photos: [(place: Int, uri: String)]
    var start: Int
    var id: String { photos[start].uri }

    /// Nil when the tile at `at` has no photo to open.
    init?(_ room: [PhotoTile], at: Int) {
        photos = room.enumerated().compactMap { i, tile in if case let .picture(uri) = tile { (i + 1, uri) } else { nil } }
        guard let start = photos.firstIndex(where: { $0.place == at + 1 }) else { return nil }
        self.start = start
    }
}

/// A sent message's photos full size, in the viewer a thread's pictures open in: the one pressed, and a swipe to the others.
private struct SentPhotosSheet: View {
    let request: SentPhotosRequest
    @State private var loader: PictureLoader

    init(request: SentPhotosRequest) {
        self.request = request
        _loader = State(initialValue: PictureLoader(count: request.photos.count))
    }

    var body: some View {
        // No captions: a photo's place in its message would be a second number beside the viewer's count.
        PictureViewer(items: request.photos.indices.map { PictureItem(id: $0, label: "Photo") }, loader: loader, start: request.start, captions: false)
            .task {
                loader.fetch = { index in
                    guard let url = URL(string: request.photos[index].uri), let image = await Self.read(url) else { throw CocoaError(.fileReadUnknown) }
                    return image
                }
                await loader.loadAll()
            }
    }

    /// The copy this phone keeps, or the one just sent.
    @concurrent private static func read(_ url: URL) async -> UIImage? {
        (try? Data(contentsOf: url)).flatMap(UIImage.init(data:))
    }
}

/// One of a message's photos. The square is the grid's; the picture fills it, what hangs over is cut off, and it fades in.
private struct PhotoSquare: View {
    let tile: PhotoTile
    /// The last picture drawn: it stays while another copy of it (the one kept, for the one just sent) is read.
    @State private var image: UIImage?
    @Environment(\.theme) private var theme

    init(tile: PhotoTile) {
        self.tile = tile
        if case let .picture(uri) = tile { _image = State(initialValue: PhotoThumbnails.kept(uri)) }
    }

    var body: some View {
        theme.raised
            .overlay {
                switch tile {
                case .picture:
                    if let image { Image(uiImage: image).resizable().scaledToFill().transition(.opacity) }
                case .coming:
                    EmptyView()
                case .missing:
                    Image(systemName: "photo.badge.exclamationmark")
                        .font(.system(size: 22))
                        .foregroundStyle(theme.muted)
                }
            }
            .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
            .task(id: tile) {
                guard case let .picture(uri) = tile else { return }
                if let kept = PhotoThumbnails.kept(uri) { return image = kept }
                guard let read = await PhotoThumbnails.read(uri) else { return }
                withAnimation(.easeIn(duration: 0.25)) { image = read }
            }
    }
}

/// The small pictures of sent photos. Read by hand: AsyncImage tries once, and a read that was cut off (the row left the screen, the
/// chat was drawn anew) or came before the file was written left the tile blank for good.
@MainActor
enum PhotoThumbnails {
    private static let cache: NSCache<NSString, UIImage> = {
        let cache = NSCache<NSString, UIImage>()
        cache.countLimit = 80
        return cache
    }()

    static func kept(_ uri: String) -> UIImage? { cache.object(forKey: uri as NSString) }

    /// Tried again for a few seconds: nil once it can't be read, or whoever asked has gone.
    static func read(_ uri: String) async -> UIImage? {
        guard let url = URL(string: uri) else { return nil }
        for wait in [0, 200, 800, 2000, 4000] {
            if wait > 0 { try? await Task.sleep(for: .milliseconds(wait)) }
            if Task.isCancelled { return nil }
            if let image = await small(url) {
                cache.setObject(image, forKey: uri as NSString)
                return image
            }
        }
        return nil
    }

    /// Cut down as it is decoded: a tile fills its square with the short side, so a tall screenshot's long side has to be larger.
    @concurrent private static func small(_ url: URL) async -> UIImage? {
        guard let data = try? Data(contentsOf: url), let source = CGImageSourceCreateWithData(data as CFData, nil) else { return nil }
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceShouldCacheImmediately: true, kCGImageSourceThumbnailMaxPixelSize: 800,
        ]
        return CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary).map { UIImage(cgImage: $0) }
    }
}

/// A short message's bubble: what a message you sent is, and what flies from the box to become it.
struct PlainBubble: View {
    let text: String
    /// What the selection's Copy Message copies, when this is only part of a message (nil: these words).
    var message: String?
    /// How much of the bubble's colour is there (the flight brings it in as the message leaves the box).
    var fill = 1.0
    @Environment(\.theme) private var theme
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        SelectableText(text: ProseStyle(theme: theme, size: size).bubble(text), message: message ?? text, hug: true)
            .padding(.horizontal, 14)
            .padding(.vertical, 10)
            .background(theme.raised.opacity(fill), in: RoundedRectangle(cornerRadius: 20, style: .continuous))
    }
}

/// A run of steps as one quiet line ("Read 6 files · edited 2 · ran tests"), and how long the turn took. A tap lists them.
private struct StepsLine: View {
    let row: StepsRow
    let open: () -> Void
    @Environment(\.theme) private var theme

    var body: some View {
        if let ended = row.ended {
            // The finish time shares the line when the words fit beside it whole, and has the next one when they would be cut.
            ViewThatFits(in: .horizontal) {
                button(beside: ended)
                VStack(alignment: .leading, spacing: 0) {
                    button(beside: nil)
                    // Under the words: past the icon and the space beside it.
                    FinishedTime(at: ended, took: row.took).padding(.leading, 24)
                }
            }
        } else {
            button(beside: nil)
        }
    }

    private func button(beside ended: Int?) -> some View {
        let line = activityLine(row.chips)
        return Button(action: open) {
            HStack(spacing: 8) {
                Group {
                    if line.running {
                        ProgressView().controlSize(.mini)
                    } else {
                        Image(systemName: "checklist")
                            .font(.system(size: 12, weight: .semibold))
                            .foregroundStyle(theme.faint)
                    }
                }
                .frame(width: 16)
                // A step that failed along the way is said in red; the rest of the line stays quiet.
                (Text(line.failing).foregroundStyle(theme.del)
                    + Text(line.failing.isEmpty || line.rest.isEmpty ? "" : " · ")
                    + Text(line.rest))
                    .font(.lantern(.footnote))
                    .foregroundStyle(theme.muted)
                    .lineLimit(1)
                    // The line counts up as steps run ("Read 3 files" to "Read 4"): the words change in place.
                    .contentTransition(.numericText())
                    .animation(.calm(.smooth(duration: 0.3)), value: line.text)
                if !row.notes.isEmpty {
                    Text("· \(row.notes.count == 1 ? "1 note" : "\(row.notes.count) notes")")
                        .font(.lantern(.footnote))
                        .foregroundStyle(theme.faint)
                        .lineLimit(1)
                }
                Spacer(minLength: 4)
                if let ended {
                    FinishedTime(at: ended, took: row.took).fixedSize()
                } else if row.ended == nil, let took = row.took {
                    Text(took)
                        .font(.lantern(.caption).monospacedDigit())
                        .foregroundStyle(theme.faint)
                }
                Image(systemName: "chevron.right")
                    .font(.system(size: 10, weight: .semibold))
                    .foregroundStyle(theme.faint)
            }
            .padding(.vertical, 6)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(ended.map { "\(line.text). \(FinishedTime.spoken($0, took: row.took))" } ?? line.text)
        .accessibilityHint("Lists what it did")
    }
}

/// A reply, and, for the message a turn that did real work ended on, what the turn did in numbers.
private struct ReplyRow: View {
    let slot: String
    let item: AssistantItem
    let summary: SummaryRow?
    let ended: Int?
    let files: ([String]) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            ReplyView(slot: slot, item: item)
            if let summary {
                ResultPills(result: summary.result, took: tookOf(summary.durationMs), ended: ended) { files(summary.result.files.map(\.path)) }
            } else if let ended {
                // A turn with no line of its own (a chat read back from its transcript): the time goes under the reply.
                FinishedTime(at: ended)
            }
        }
    }
}

/// What a turn changed and how its tests went, as small pills.
struct ResultPills: View {
    let result: TurnResult
    let took: String?
    var ended: Int?
    var openFiles: (() -> Void)?
    @Environment(\.theme) private var theme

    var body: some View {
        let added = result.files.reduce(0) { $0 + $1.added }
        let removed = result.files.reduce(0) { $0 + $1.removed }
        // With no room beside it (the largest text), what comes next goes under: nothing is squeezed into two words a line.
        FlowLayout(spacing: 8) {
            if !result.files.isEmpty {
                let name = HStack(spacing: 5) {
                    Image(systemName: "doc.text")
                    Text(result.files.count == 1 ? "1 file" : "\(result.files.count) files")
                }
                let counts = HStack(spacing: 5) {
                    if added > 0 || removed == 0 { Text("+\(added)").foregroundStyle(theme.add) }
                    if removed > 0 { Text("−\(removed)").foregroundStyle(theme.del) }
                }
                Button { openFiles?() } label: {
                    pill {
                        // Too narrow for both, the counts go under the files.
                        ViewThatFits(in: .horizontal) {
                            HStack(spacing: 5) {
                                name
                                counts
                            }
                            // Whole or not at all: given just its own width it cut "file" short.
                            .fixedSize()
                            VStack(alignment: .leading, spacing: 2) {
                                name
                                counts
                            }
                        }
                    }
                }
                .buttonStyle(.plain)
                .disabled(openFiles == nil)
                .accessibilityHint("Shows what changed")
            }
            if let tests = result.tests {
                pill {
                    Image(systemName: tests.failed > 0 ? "xmark.circle.fill" : "checkmark.circle.fill")
                        .foregroundStyle(tests.failed > 0 ? theme.del : theme.done)
                    Text(tests.failed > 0 ? "\(tests.failed) failed" : "\(tests.passed) passed")
                }
            }
            Group {
                if let ended {
                    FinishedTime(at: ended, took: took)
                } else if let took {
                    Text(took)
                        .font(.lantern(.caption).monospacedDigit())
                        .foregroundStyle(theme.faint)
                }
            }
            // As tall as a pill, so the two line up.
            .padding(.vertical, 5)
        }
    }

    private func pill(@ViewBuilder _ content: () -> some View) -> some View {
        HStack(spacing: 5) { content() }
            .font(.lantern(.caption).weight(.medium).monospacedDigit())
            .foregroundStyle(theme.ink2)
            .padding(.horizontal, 10)
            .padding(.vertical, 5)
            // Round ends on one line; still a tidy box on two.
            .background(theme.surface, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(theme.line, lineWidth: 1))
    }
}

/// A page from a chat before Cards (Step by step): its kicker, its title, what it says, and its buttons while it is the live one.
private struct PageCard: View {
    let row: PageRow
    let chat: ChatActions
    @Environment(\.theme) private var theme
    /// How tall the buttons are once drawn, so they can close to nothing from that height.
    @State private var actionsHeight: CGFloat?
    /// The buttons have faded (once answered) and their height now closes: the fade comes first, so no half-drawn button is ever
    /// seen at the card's foot while it shrinks.
    @State private var closed = false
    @Environment(\.accessibilityReduceMotion) private var reduceSetting

    var body: some View {
        let buttons = chat.offered(row.page.actions)
        // Spaced by hand (a stack's own spacing stays between a view that has closed to nothing and what is above it), so the gap above
        // the buttons can close with them.
        VStack(alignment: .leading, spacing: 0) {
            Text(row.page.kicker.uppercased())
                .font(.lantern(.caption).weight(.bold))
                .tracking(0.6)
                .foregroundStyle(theme.muted)
            Text(row.page.title)
                .font(.lantern(.heading))
                .foregroundStyle(theme.ink)
                .padding(.top, 10)
            if !row.page.body.isEmpty {
                MarkdownView(text: row.page.body, message: row.page.body)
                    .padding(.top, 10)
            }
            // The buttons leave with their card's height, in the same animation that resizes the card, and never drawn outside it:
            // they are clipped to a frame that shrinks to nothing (the gap above them inside it), rather than faded where they were
            // while the card around them closes.
            if !buttons.isEmpty, row.live || actionsHeight != nil {
                PageButtons(actions: buttons) { chat.press($0) }
                .padding(.top, 14)
                .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { if row.live, $0 > 0 { actionsHeight = $0 } }
                // The buttons are gone before the card has closed much: a quick fade of their own, so no half-drawn button shows at
                // the card's foot while its height is still collapsing.
                .opacity(row.live ? 1 : 0)
                .animation(.easeOut(duration: 0.12 * Motion.slow), value: row.live)
                .allowsHitTesting(row.live)
                // Answered, the closed buttons are not there for VoiceOver either.
                .accessibilityHidden(!row.live)
                .frame(height: row.live || !closed ? actionsHeight : 0, alignment: .top)
                .clipped()
                .task(id: row.live) {
                    guard !row.live else {
                        closed = false
                        return
                    }
                    try? await Task.sleep(for: .seconds(0.14 * Motion.slow))
                    withAnimation(Motion.arrival(reduce: Motion.reduced(reduceSetting))) { closed = true }
                }
            }
        }
        .padding(16)
        .background(theme.surface, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(row.live ? theme.accent.opacity(0.5) : theme.line, lineWidth: 1))
        .opacity(row.live ? 1 : 0.85)
    }
}

/// What waits on the person, in the chat: allowed or denied right here; once decided, a small card says how it went.
private struct PromptCard: View {
    let item: PromptItem
    let answer: (_ requestId: String, _ allow: Bool, _ answers: [(String, String)]?) async -> Bool
    let open: () -> Void
    @Environment(AppModel.self) private var model
    @Environment(\.theme) private var theme
    @State private var sent: Bool?
    /// Answers that didn't go: each brings a fresh swipe back.
    @State private var tries = 0
    /// Set from the swipe until the check has had its time: the card stays as it was though the Mac has already said "allowed".
    @State private var holding = false
    /// The timer that ends it: cancelled by a failed answer and by the next swipe, so an old one can't cut a new hold short.
    @State private var holdTimer: Task<Void, Never>?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        let view = promptView(item.toolName, item.input)
        if item.state == .open || holding {
            open(view)
                .transition(.grows(from: 0.98, anchor: .top))
        } else {
            decided(view)
                .transition(.opacity)
        }
    }

    private func open(_ view: PromptView) -> some View {
        let card = cardText(item.toolName, item.input, chatProvider: providerAsking(model.sync.state, item.id))
        return VStack(alignment: .leading, spacing: 8) {
            Text(view.tag.uppercased())
                .font(.lantern(.caption).weight(.bold))
                .tracking(0.6)
                .foregroundStyle(theme.accentInk)
            // The words, not the card: what is under them swipes and taps.
            Text(view.title)
                .font(.lantern(.body).weight(.semibold))
                .foregroundStyle(theme.ink)
                .copies([("Copy", view.title), ("Copy Card", card)], margin: 10)
            if let detail = view.detail {
                Text(detail)
                    .font(view.kind == .allow && approvalOf(item.toolName, item.input) == nil ? .lantern(.mono) : .lantern(.callout))
                    .foregroundStyle(theme.ink2)
                    .lineLimit(4)
                    .copies([("Copy", detail), ("Copy Card", card)], margin: 10)
            }
            if view.kind == .question, view.questions.count == 1, let q = view.questions.first, !q.multiSelect {
                VStack(spacing: 8) {
                    ForEach(q.options, id: \.label) { option in
                        choice(option.label, primary: false) { await go(true, [(q.question, option.label)]) }
                            .copies([("Copy Option", option.description.isEmpty ? option.label : "\(option.label): \(option.description)"), ("Copy Card", card)])
                    }
                }
                .padding(.top, 4)
            } else if view.kind == .allow, approvalOf(item.toolName, item.input) != nil {
                // An approval Claude asks for by name is all in its title: it is swiped here, Deny under it.
                VStack(spacing: 2) {
                    SwipeToAllow(label: "Swipe to approve", doneLabel: "Approved", compact: true, trackColor: theme.surface) { Task { await go(true, nil) } }
                        .id(tries)
                    QuietAction(label: sent == false ? "Not approved" : "Don't approve", disabled: sent != nil) { Task { await go(false, nil) } }
                        .opacity(sent == true ? 0 : 1)
                }
                .padding(.top, 4)
            } else if item.toolName == variationsTool {
                // Versions of a screen are looked at on a page of their own: swiped through, pointed at, then chosen.
                choice("Choose a version", primary: true) { open() }
                    .padding(.top, 4)
            } else if item.toolName == knobsTool {
                // A running app's knobs are turned on a page of their own, then kept or put back.
                choice("Tune the app", primary: true) { open() }
                    .padding(.top, 4)
            } else {
                // A plan, a change too long to read here, or a question of several parts: read it whole before deciding.
                choice("Review", primary: true) { open() }
                    .padding(.top, 4)
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(theme.accentSoft, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(theme.accent, lineWidth: 1.5))
    }

    private func choice(_ label: String, primary: Bool, run: @escaping () async -> Void) -> some View {
        Button {
            Task { await run() }
        } label: {
            Text(label)
                .font(.lantern(.callout).weight(.semibold))
                .foregroundStyle(primary ? theme.onAccent : theme.ink)
                .frame(maxWidth: .infinity)
                .padding(.vertical, 11)
                .background(primary ? theme.accent : theme.surface, in: Capsule())
                .overlay(Capsule().strokeBorder(primary ? .clear : theme.line, lineWidth: 1))
        }
        .buttonStyle(.plain)
        .disabled(sent != nil)
        .sensoryFeedback(.impact(weight: .light), trigger: sent)
    }

    private func go(_ allow: Bool, _ answers: [(String, String)]?) async {
        guard sent == nil else { return }
        sent = allow
        // A swipe closes to a check: the card waits for it (the answer itself isn't held), then lets the Mac's word replace it.
        if allow, answers == nil {
            holding = true
            let hold = answerHold(reduceMotion: reduceMotion)
            holdTimer?.cancel()
            holdTimer = Task {
                try? await Task.sleep(for: hold)
                if !Task.isCancelled { holding = false }
            }
        }
        if await !answer(item.id, allow, answers) {
            holdTimer?.cancel()
            holding = false
            sent = nil
            tries += 1
        }
    }

    private func decided(_ view: PromptView) -> some View {
        let title = view.title.hasSuffix("?") ? String(view.title.dropLast()) : view.title
        let how: String = switch item.state {
        case .withdrawn: "No longer pending"
        case .allowed: isShapeCard(item.toolName) ? (item.answer ?? "Answered") : view.kind == .question ? (item.answer.map { "Answered: \($0)" } ?? "Answered") : "Allowed"
        default: view.kind == .question ? "Declined" : "Denied"
        }
        let by = item.by.map { " on \($0)" } ?? ""
        return HStack(spacing: 10) {
            Image(systemName: item.state == .allowed ? "checkmark.circle.fill" : item.state == .denied ? "xmark.circle.fill" : "minus.circle.fill")
                .foregroundStyle(item.state == .allowed ? theme.done : item.state == .denied ? theme.del : theme.faint)
            VStack(alignment: .leading, spacing: 1) {
                Text(title)
                    .font(.lantern(.footnote).weight(.semibold))
                    .foregroundStyle(theme.ink)
                    .lineLimit(1)
                Text(how + by)
                    .font(.lantern(.caption))
                    .foregroundStyle(theme.muted)
                    .lineLimit(2)
            }
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 9)
        .background(theme.surface, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .copies([("Copy Card", cardText(item.toolName, item.input, chatProvider: providerAsking(model.sync.state, item.id)))])
    }
}

private struct DesktopCard: View {
    let item: DesktopItem
    @Environment(\.theme) private var theme

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: "laptopcomputer")
                .foregroundStyle(theme.muted)
            VStack(alignment: .leading, spacing: 2) {
                Text("Answer this on your Mac")
                    .font(.lantern(.footnote).weight(.semibold))
                    .foregroundStyle(theme.ink)
                Text(item.what)
                    .font(.lantern(.footnote))
                    .foregroundStyle(theme.ink2)
            }
            Spacer(minLength: 0)
        }
        .padding(12)
        .background(theme.surface, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(theme.line, lineWidth: 1))
        .copies([("Copy", item.what)])
    }
}

/// A turn's end, only when it is worth a line: a stop, or a failure with a way to try again.
private struct TurnRowView: View {
    let item: TurnItem
    let ended: Int?
    let retry: (() -> Void)?
    @Environment(\.theme) private var theme

    var body: some View {
        let line = turnLine(item)
        if line.bad || item.stopped {
            HStack(spacing: 10) {
                Image(systemName: line.bad ? "exclamationmark.octagon" : "stop.circle")
                Text(ended.map { "\(line.text) · \(clockTime($0))" } ?? line.text)
                    .lineLimit(3)
                if line.bad, let retry {
                    Button("Try again", action: retry)
                        .fontWeight(.semibold)
                        .foregroundStyle(theme.accentInk)
                }
            }
            .font(.lantern(.footnote))
            .foregroundStyle(line.bad ? theme.del : theme.muted)
        } else if let ended {
            FinishedTime(at: ended)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}

private struct CompactRow: View {
    let item: CompactItem
    @Environment(\.theme) private var theme

    var body: some View {
        HStack(spacing: 10) {
            rule
            HStack(spacing: 6) {
                if item.state == .running { ProgressView().controlSize(.mini) }
                Text(item.state == .running ? "Compacting the conversation" : item.state == .done ? "Conversation compacted" : "Compacting stopped")
                    .multilineTextAlignment(.center)
            }
            .font(.lantern(.caption))
            .foregroundStyle(theme.faint)
            .layoutPriority(1)
            rule
        }
        .padding(.vertical, 6)
    }

    private var rule: some View {
        Rectangle().fill(theme.line).frame(minWidth: 12).frame(height: 1)
    }
}

private struct DayRow: View {
    let label: String
    @Environment(\.theme) private var theme

    var body: some View {
        Text(label)
            .font(.lantern(.caption).weight(.semibold))
            .foregroundStyle(theme.faint)
            .frame(maxWidth: .infinity)
            .padding(.top, 14)
    }
}

/// What the person's post-hook made Claude do, folded into one quiet line: the hook, and what it ended on.
private struct HookLine: View {
    let row: HookRow
    @Environment(\.theme) private var theme

    var body: some View {
        HStack(spacing: 8) {
            Group {
                if row.going { ProgressView().controlSize(.mini) } else {
                    Image(systemName: "arrow.turn.down.right")
                        .font(.system(size: 11, weight: .semibold))
                }
            }
            .frame(width: 16)
            .foregroundStyle(theme.faint)
            Text(row.text)
                .foregroundStyle(theme.muted)
                .lineLimit(1)
            let said = lastLine(row.said)
            if !said.isEmpty {
                Text("· \(said)")
                    .foregroundStyle(theme.faint)
                    .lineLimit(1)
            }
            Spacer(minLength: 0)
        }
        .font(.lantern(.footnote))
        .padding(.vertical, 4)
    }
}

/// A thread the chat started: its name, a line saying so, and a tap to open it (the design's Started card).
struct StartedCard: View {
    let row: StartedRow
    let open: (() -> Void)?
    @Environment(\.theme) private var theme

    var body: some View {
        Button { open?() } label: {
            HStack(spacing: 10) {
                Circle().fill(theme.working).frame(width: 9, height: 9)
                VStack(alignment: .leading, spacing: 1) {
                    Text(row.name).font(.lantern(.callout).weight(.semibold)).foregroundStyle(theme.ink).lineLimit(1)
                    Text("Thread started").font(.lantern(.caption)).foregroundStyle(theme.ink2)
                }
                Spacer(minLength: 6)
                if open != nil {
                    Image(systemName: "chevron.right").font(.system(size: 11, weight: .semibold)).foregroundStyle(theme.faint)
                }
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 9)
            .contentShape(Rectangle())
            .background(theme.surface, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(theme.line, lineWidth: 0.5))
        }
        .buttonStyle(.plain)
        .disabled(open == nil)
        .accessibilityElement(children: .combine)
        .accessibilityLabel("Started thread \(row.name)")
        .accessibilityHint(open == nil ? "" : "Opens this thread")
    }
}

/// A thread finished its turn: who, when, its report, and Open thread (the Mac's report card).
struct ReportCard: View {
    let row: ReportRow
    let now: Int
    let open: (() -> Void)?
    @Environment(\.theme) private var theme

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 6) {
                Text(row.error ? "THREAD HIT AN ERROR" : "THREAD FINISHED")
                    .font(.lantern(.caption).weight(.semibold))
                    .kerning(0.6)
                    .foregroundStyle(row.error ? theme.del : theme.done)
                if let at = row.at {
                    Text(Date(timeIntervalSince1970: Double(at) / 1000), format: .dateTime.hour().minute())
                        .font(.lantern(.caption))
                        .foregroundStyle(theme.faint)
                }
            }
            Text(row.name).font(.lantern(.body).weight(.semibold)).foregroundStyle(theme.ink)
            if !row.message.isEmpty {
                Text(row.message).font(.lantern(.callout)).foregroundStyle(theme.ink2).lineLimit(6)
            }
            if let open {
                Button("Open thread", action: open)
                    .font(.lantern(.callout).weight(.semibold))
                    .foregroundStyle(theme.ink)
                    .padding(.horizontal, 14)
                    .frame(height: 32)
                    .background(theme.raised, in: Capsule())
                    .buttonStyle(.plain)
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(theme.surface, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).stroke(theme.line, lineWidth: 0.5))
        .accessibilityElement(children: .contain)
    }
}
