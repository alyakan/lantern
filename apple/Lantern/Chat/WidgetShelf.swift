import LanternDesign
import LanternProtocol
import LanternView
import SwiftUI
import UIKit
import WebKit

/// The widgets of the chats, by where each is: at most two are live (see LiveWidgets), and the latest few of the rest are the
/// pictures they left. A picture is megabytes, so further back a widget keeps only its height, and is drawn again when it is
/// next on screen.
@MainActor
final class WidgetShelf {
    static let shared = WidgetShelf()

    private var live = LiveWidgets(limit: 2)
    private var sessions: [String: WidgetSession] = [:]
    private static let pictures = 8

    init() {
        _ = NotificationCenter.default.addObserver(forName: UIApplication.didReceiveMemoryWarningNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated {
                for session in self?.sessions.values ?? [:].values { session.holdPicture(false) }
            }
        }
    }

    func session(_ key: String) -> WidgetSession {
        if let session = sessions[key] { return session }
        let session = WidgetSession(key: key)
        sessions[key] = session
        return session
    }

    func appeared(_ key: String, by holder: String = "") {
        live.appeared(key, by: holder)
        settle()
    }

    func left(_ key: String, by holder: String = "") {
        live.left(key, by: holder)
        settle()
    }

    func touched(_ key: String) {
        live.touched(key)
        session(key).stopped = false
        settle()
    }

    private func settle() {
        let now = Set(live.live)
        let pictured = now.union(live.pictured(most: Self.pictures))
        for (key, session) in sessions {
            session.holdPicture(pictured.contains(key))
            session.setLive(now.contains(key))
        }
    }
}

/// A place in a card where a widget's web view can stand. Its session puts the view in exactly one of those on screen: a page
/// over the chat before the chat itself, so it doesn't matter which of the two SwiftUI brings up to date last.
final class WidgetPlace: UIView {
    /// The card it is in, as `cover` names it.
    let holder: String
    let overChat: Bool
    private weak var session: WidgetSession?

    init(session: WidgetSession, holder: String, overChat: Bool) {
        self.session = session
        self.holder = holder
        self.overChat = overChat
        super.init(frame: .zero)
        backgroundColor = .clear
        clipsToBounds = true
    }

    @available(*, unavailable)
    required init?(coder _: NSCoder) { fatalError("made in code only") }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        // After the move, not in the middle of it.
        Task { @MainActor [weak session] in session?.settle() }
    }

    /// Its card is done with it.
    func leave() {
        session?.remove(self)
    }
}

/// One widget: its web view while it is live, and the height and picture that stand for it when it isn't.
@MainActor
@Observable
final class WidgetSession {
    /// What a widget is drawn from.
    struct Source: Equatable {
        var source: String
        var done: Bool
        var style: String
        var textSize: Double = 17
    }

    let key: String
    private(set) var box: WidgetBox?
    /// How tall it stood when last asked, at whatever width that was.
    private(set) var height: CGFloat = 0
    /// How tall it stands at each width it has been drawn at: the chat's, and a page's over it, which isn't as wide.
    private var heights: [Int: CGFloat] = [:]
    /// How it looked at each of those widths. A picture is megabytes, so only the two latest widths have one.
    private var pictures: [Int: UIImage] = [:]
    /// The width the web view had when last asked how tall it is.
    private var askedAt = 0
    /// It stopped answering, or its process died: its picture stands until Reload.
    var stopped = false
    /// No box could be made (its rules didn't compile): the widget is its plain words.
    private(set) var unavailable = false

    private var wanted: Source?
    /// What the box was last given, and whether with its script running.
    private var given: (source: Source, scripts: Bool)?
    private(set) var isLive = false
    /// Whether it may hold a picture just now.
    private var holdsPicture = true
    /// The cards of it on pages over the chat ("Read it all", a card turned over). While there is one, its box is drawn there
    /// and the chat under it shows its picture: a view is only ever in one place.
    private(set) var pages: Set<String> = []
    private var work: Task<Void, Never>?
    /// Where its web view can stand just now, the latest made last.
    @ObservationIgnored private var places: [Held] = []

    private struct Held {
        weak var place: WidgetPlace?
    }

    /// The least and the most a widget stands, so one can't take the whole chat; larger text is given more room. What is
    /// taller still is dragged to inside it.
    static func heights(textSize: Double) -> ClosedRange<CGFloat> {
        44 ... CGFloat(900 * max(1, textSize / 17))
    }

    init(key: String) {
        self.key = key
    }

    #if DEBUG
        /// For the tests: a picture and a height, as a widget that has been drawn has them.
        func standIn(_ picture: UIImage, height: CGFloat) {
            pictures[0] = picture
            self.height = height
        }
    #endif

    func show(_ source: Source) {
        guard wanted != source else { return }
        // A new look (the theme, the text size) starts it over; more of the same is added to it.
        if wanted?.style != source.style { pictures = [:] }
        wanted = source
        if isLive { run() }
    }

    func setLive(_ live: Bool) {
        guard live != isLive else { return }
        isLive = live
        if live { run() } else { rest() }
    }

    /// A picture of it, whatever the width.
    var picture: UIImage? { pictures.values.first }

    /// How it looked at this width, else at another.
    func picture(width: CGFloat) -> UIImage? {
        pictures[Int(width.rounded())] ?? pictures.values.first
    }

    /// How tall it stands at this width: as last drawn there, else as last drawn anywhere. 0 when it never was.
    func height(width: CGFloat) -> CGFloat {
        heights[Int(width.rounded())] ?? height
    }

    func add(_ place: WidgetPlace) {
        places.removeAll { $0.place == nil }
        places.append(Held(place: place))
        settle()
    }

    func remove(_ place: WidgetPlace) {
        places.removeAll { $0.place == nil || $0.place === place }
        settle()
    }

    /// Puts the web view where it belongs: the latest place on a page over the chat whose card covers it, else the latest in
    /// the chat. A page's card that has gone from view keeps its place and gives up its claim. One that is in a window comes
    /// before one that isn't yet, or isn't any more.
    func settle() {
        guard let web = box?.web else { return }
        let all = places.compactMap(\.place)
        let shown = all.filter { $0.window != nil }
        let from = shown.isEmpty ? all : shown
        let covering = from.last { $0.overChat && pages.contains($0.holder) }
        guard let place = covering ?? from.last(where: { !$0.overChat }) ?? from.last, web.superview !== place else { return }
        web.frame = place.bounds
        web.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        place.addSubview(web)
    }

    func cover(by page: String) {
        pages.insert(page)
        settle()
    }

    func uncover(by page: String) {
        pages.remove(page)
        settle()
    }

    /// Lets the picture go, or says it may have one again. The height stays, so nothing moves.
    func holdPicture(_ holds: Bool) {
        holdsPicture = holds
        if !holds, !pictures.isEmpty { pictures = [:] }
    }

    func reload() {
        stopped = false
        drop()
        if isLive { run() }
    }

    private func rest() {
        work?.cancel()
        work = Task { @MainActor in
            await photograph()
            if !Task.isCancelled { drop() }
        }
    }

    private func drop() {
        box?.web.removeFromSuperview()
        box = nil
        given = nil
    }

    /// Puts what is wanted on screen, then keeps its height right and checks it still answers, for as long as it is live.
    private func run() {
        work?.cancel()
        guard !stopped else { return }
        work = Task { @MainActor in
            var turns = 0
            while !Task.isCancelled, let wanted {
                guard await put(wanted) else { return }
                // Soon after it is put there, while it settles; then often enough that a tap that makes it taller isn't cut off.
                try? await Task.sleep(for: .milliseconds(turns < 8 ? 120 : 600))
                turns += 1
                if Task.isCancelled { return }
                let answers = await measure()
                // A wait that outlived a Reload is about the view that was replaced.
                if Task.isCancelled { return }
                if !answers {
                    stop()
                    return
                }
                if turns == 6 || turns == 14 { await photograph() }
                if self.wanted != wanted { turns = 0 }
            }
        }
    }

    /// The box holding `wanted`: a new one when what runs in it changes, else the same one given more.
    private func put(_ wanted: Source) async -> Bool {
        let scripts = wanted.done && WidgetBox.scripts
        if let box, let given, given.scripts == scripts, given.source.style == wanted.style {
            guard given.source.source != wanted.source else { return true }
            // While it is written the page is filled as it goes, with nothing flashing.
            guard await box.fill(wanted.source) else { return true }
            self.given = (wanted, scripts)
            return true
        }
        guard let made = await WidgetBox.make(scripts: scripts) else {
            unavailable = true
            return false
        }
        guard !Task.isCancelled else { return false }
        made.stopped = { [weak self] in self?.stop() }
        made.web.frame = CGRect(x: 0, y: 0, width: box?.web.bounds.width ?? 340, height: max(height, Self.heights(textSize: wanted.textSize).lowerBound))
        made.show(wanted.source, style: wanted.style)
        box?.web.removeFromSuperview()
        box = made
        given = (wanted, scripts)
        return true
    }

    /// Reads the height, which is also the question of whether the page still answers. False when it has had three seconds
    /// and said nothing at all; a page that isn't there to be asked yet says so at once.
    private func measure() async -> Bool {
        let said: String?
        do {
            said = try await timed(limit: .seconds(3)) { [weak self] finish in
                guard let box = self?.box else { return finish(.success(nil)) }
                box.height { finish(.success($0)) }
            }
        } catch {
            return false
        }
        guard let said, let value = Double(said), value > 0, let web = box?.web else { return true }
        // The height is the width's it was laid out at. The first answer after a move may still be the old width's.
        let width = Int(web.bounds.width.rounded())
        guard width > 0, width == askedAt else {
            askedAt = width
            return true
        }
        let range = Self.heights(textSize: wanted?.textSize ?? 17)
        var new = min(max(CGFloat(value.rounded(.up)), range.lowerBound), range.upperBound)
        // While it is written it only grows, so nothing under it jumps back.
        if wanted?.done == false { new = max(new, heights[width] ?? 0) }
        if abs(new - (heights[width] ?? 0)) > 0.5 { heights[width] = new }
        if abs(new - height) > 0.5 { height = new }
        return true
    }

    private func stop() {
        stopped = true
        work?.cancel()
        drop()
    }

    private func photograph() async {
        guard box?.web.window != nil else { return }
        let width = Int((box?.web.bounds.width ?? 0).rounded())
        guard width > 0 else { return }
        // A page that has stopped answering may never be drawn either.
        let image: UIImage? = try? await timed(limit: .seconds(3)) { [weak self] finish in
            guard let box = self?.box else { return finish(.success(nil)) }
            box.picture { finish(.success($0)) }
        }
        // Moved to another width while it was taken: not a picture of either.
        guard let image, holdsPicture, Int((box?.web.bounds.width ?? 0).rounded()) == width else { return }
        if pictures[width] == nil, pictures.count > 1 { pictures = [:] }
        pictures[width] = image
    }
}
