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
    let overChat: Bool
    private weak var session: WidgetSession?

    init(session: WidgetSession, overChat: Bool) {
        self.session = session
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
    private(set) var height: CGFloat = 0
    private(set) var picture: UIImage?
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
    /// The views of it on pages over the chat ("Read it all", a card turned over). While there is one, its box is drawn there
    /// and the chat under it shows its picture: a view is only ever in one place.
    private(set) var pages: Set<String> = []
    /// How tall it stands on such a page, which isn't as wide as the chat: the chat's own height and picture are left as they were.
    private var pageHeight: CGFloat = 0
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
            self.picture = picture
            self.height = height
        }
    #endif

    func show(_ source: Source) {
        guard wanted != source else { return }
        // A new look (the theme, the text size) starts it over; more of the same is added to it.
        if wanted?.style != source.style { picture = nil }
        wanted = source
        if isLive { run() }
    }

    func setLive(_ live: Bool) {
        guard live != isLive else { return }
        isLive = live
        if live { run() } else { rest() }
    }

    /// How tall it stands: in the chat, or on a page over it.
    func height(overChat: Bool) -> CGFloat {
        overChat && pageHeight > 0 ? pageHeight : height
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

    /// Puts the web view where it belongs: the latest place over the chat, else the latest in it. One that is in a window
    /// comes before one that isn't yet, or isn't any more.
    func settle() {
        guard let web = box?.web else { return }
        let all = places.compactMap(\.place)
        let shown = all.filter { $0.window != nil }
        let from = shown.isEmpty ? all : shown
        guard let place = from.last(where: \.overChat) ?? from.last, web.superview !== place else { return }
        web.frame = place.bounds
        web.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        place.addSubview(web)
    }

    func cover(by page: String) {
        pages.insert(page)
    }

    func uncover(by page: String) {
        pages.remove(page)
        if pages.isEmpty { pageHeight = 0 }
    }

    /// Lets the picture go, or says it may have one again. The height stays, so nothing moves.
    func holdPicture(_ holds: Bool) {
        holdsPicture = holds
        if !holds, picture != nil { picture = nil }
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
        guard let said, let value = Double(said), value > 0 else { return true }
        let heights = Self.heights(textSize: wanted?.textSize ?? 17)
        var new = min(max(CGFloat(value.rounded(.up)), heights.lowerBound), heights.upperBound)
        // While it is written it only grows, so nothing under it jumps back.
        if wanted?.done == false { new = max(new, self.height(overChat: !pages.isEmpty)) }
        if pages.isEmpty {
            if abs(new - height) > 0.5 { height = new }
        } else if abs(new - pageHeight) > 0.5 {
            pageHeight = new
        }
        return true
    }

    private func stop() {
        stopped = true
        work?.cancel()
        drop()
    }

    private func photograph() async {
        // A picture taken on a page over the chat would be the wrong width for the chat.
        guard pages.isEmpty, box?.web.window != nil, (box?.web.bounds.width ?? 0) > 0 else { return }
        // A page that has stopped answering may never be drawn either.
        let image: UIImage? = try? await timed(limit: .seconds(3)) { [weak self] finish in
            guard let box = self?.box else { return finish(.success(nil)) }
            box.picture { finish(.success($0)) }
        }
        if let image, holdsPicture, pages.isEmpty { picture = image }
    }
}
