import CryptoKit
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
        _ = NotificationCenter.default.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated {
                for session in self?.sessions.values ?? [:].values { session.resume() }
            }
        }
        // Behind, the app may not get to run again for a long time: script is ended now rather than in a moment.
        _ = NotificationCenter.default.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated {
                for session in self?.sessions.values ?? [:].values { session.sleep(now: true) }
            }
        }
        _ = NotificationCenter.default.addObserver(forName: .NSProcessInfoPowerStateDidChange, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated {
                for session in self?.sessions.values ?? [:].values { session.look() }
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
        sessions[key]?.shown(true)
        settle()
    }

    func left(_ key: String, by holder: String = "") {
        live.left(key, by: holder)
        if !live.shows(key) { sessions[key]?.shown(false) }
        settle()
    }

    func touched(_ key: String) {
        live.touched(key)
        // One that stopped is started over. It may well be live still, and saying so again would change nothing.
        session(key).touched()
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

/// How tall widgets have stood, kept across launches so a chat opened again has its cards at their size at once. A widget is
/// named by a hash of what it says and the text size: nothing of it is written down.
@MainActor
final class WidgetMemory {
    private var heights: WidgetHeights
    private let store: UserDefaults?
    private static let name = "widgetHeights"

    /// No store: it lasts as long as the app (the tests and the screenshot fixtures, which must not know of one another).
    init(store: UserDefaults?) {
        self.store = store
        heights = store?.data(forKey: Self.name).flatMap { try? JSONDecoder().decode(WidgetHeights.self, from: $0) } ?? WidgetHeights(limit: 200)
    }

    private static func key(_ source: WidgetSession.Source) -> String {
        let hash = SHA256.hash(data: Data(source.source.utf8)).prefix(16).map { String(format: "%02x", $0) }.joined()
        return "\(hash)-\(Int(source.textSize.rounded()))"
    }

    func height(of source: WidgetSession.Source) -> CGFloat {
        CGFloat(heights.height(for: Self.key(source)) ?? 0)
    }

    func keep(_ height: CGFloat, of source: WidgetSession.Source) {
        let key = Self.key(source)
        guard heights.height(for: key) != Double(height) else { return }
        heights.keep(Double(height), for: key)
        if let data = try? JSONEncoder().encode(heights) { store?.set(data, forKey: Self.name) }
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

    static var memory: WidgetMemory = {
        #if DEBUG
            if Fixture.requested != nil || NSClassFromString("XCTestCase") != nil { return WidgetMemory(store: nil) }
        #endif
        return WidgetMemory(store: .standard)
    }()

    let key: String
    private(set) var box: WidgetBox?
    /// Whether the box has painted the whole widget: until then the card stands for it, with nothing of it shown.
    private(set) var drawn = false
    /// The height the web view is given behind the card, so it has painted all of itself before it is shown.
    private(set) var laying: CGFloat = 0
    /// How tall it stood when last asked, at whatever width that was.
    private(set) var height: CGFloat = 0
    /// How tall it stands at each width it has been drawn at: the chat's, and a page's over it, which isn't as wide.
    private var heights: [Int: CGFloat] = [:]
    /// How it looked at each of those widths. A picture is megabytes, so only the two latest widths have one.
    private var pictures: [Int: UIImage] = [:]
    /// It stopped answering, or its process died: its picture stands until Reload.
    var stopped = false
    /// No box could be made (its rules didn't compile): the widget is its plain words.
    private(set) var unavailable = false
    /// Its script is stopped because nobody can see it: its view is out of the card, and soon its page is ended. Its picture
    /// stands.
    private(set) var asleep = false
    /// Its script threw: what it was to do with a finger it may not.
    private(set) var failed = false
    /// What was done in it, to be done again when its page is drawn afresh. In memory only, and never anything from it.
    @ObservationIgnored private(set) var moves = WidgetMoves()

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
    /// Whether the app is the one in front. (A test says otherwise.)
    @ObservationIgnored var appIsActive = { UIApplication.shared.applicationState == .active }
    /// Whether the phone is saving power. (A test says so.)
    @ObservationIgnored var lowPower = { ProcessInfo.processInfo.isLowPowerModeEnabled }
    /// Whether a widget's script runs. (A test says so for its own.)
    @ObservationIgnored var scriptsOn = { WidgetBox.scripts }
    /// A finger asked for it while the phone was saving power, and it hasn't left the screen since: it runs all the same.
    @ObservationIgnored private var woken = false
    /// Ends the page of one that stays unseen.
    @ObservationIgnored private var ending: Task<Void, Never>?
    /// Takes up what a finger changed: its height and its picture.
    @ObservationIgnored private var takingUp: Task<Void, Never>?
    @ObservationIgnored private var feltAt = ContinuousClock.now - .seconds(1)
    private static let tap = UISelectionFeedbackGenerator()
    @ObservationIgnored private var movedAt = ContinuousClock.now - .seconds(60)
    @ObservationIgnored private var hold: StillHold?
    /// How many more times a drawn view with script may change height with no finger behind it, for what arrives late.
    /// Each finger or key on it gives them back.
    @ObservationIgnored private var free = WidgetSession.freeChanges
    private static let freeChanges = 3
    /// The width its last height was for, and when it came to that width.
    @ObservationIgnored private var laidWidth: Int?
    @ObservationIgnored private var widened = ContinuousClock.now - .seconds(60)
    /// Counts the times a finger made it taller: the chat then stops following its foot (see WidgetCard).
    private(set) var grown = 0
    /// The last row or page to show it has let it go out of sight.
    @ObservationIgnored private var away = false
    /// It left off because nobody could see it, and is to be taken up again.
    @ObservationIgnored private var idle = false
    #if DEBUG
        /// How often the page has been asked how tall it is.
        @ObservationIgnored private(set) var asks = 0
    #endif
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
        // What the box holds isn't this any more.
        if wanted?.source != source.source || wanted?.done != source.done || wanted?.style != source.style { drawn = false }
        // Another page: nothing done in the last one belongs in it. A new look is the same page.
        if wanted?.source != source.source { forget() }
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

    /// How tall it stands at this width: as last drawn there, else as last drawn anywhere, this time or an earlier one.
    /// 0 when it never was.
    func height(width: CGFloat, of source: Source) -> CGFloat {
        heights[Int(width.rounded())] ?? (height > 0 ? height : Self.memory.height(of: source))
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
        // Where it is now may be somewhere it can be seen again.
        defer { resume() }
        guard !asleep, let web = box?.web else { return }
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

    func shown(_ shown: Bool) {
        away = !shown
        if shown { resume() } else { woken = false }
    }

    /// A finger on it, or on its picture.
    func touched() {
        woken = lowPower()
        if stopped { reload() } else { resume() }
    }

    /// Takes up what was left off, if it can be seen now. A page with its script off stood still meanwhile: it shows as it
    /// was left.
    func resume() {
        if asleep {
            guard isLive, !stopped, seen else { return }
            wake()
            return run()
        }
        guard idle, isLive, !stopped, canBePainted, !(drawn && away) else { return }
        run()
    }

    /// One whose script runs changes unseen, so it is looked after until it is put to sleep.
    private var scripted: Bool { given?.scripts == true }

    /// Whether somebody can see it, so its script may run: the app in front, its row or page on screen with nothing over it,
    /// and the phone not saving power (unless a finger asked for it).
    private var seen: Bool {
        appIsActive() && !away && (!lowPower() || woken) && places.contains { $0.place.map(Self.inView) ?? false }
    }

    private static func inView(_ place: UIView) -> Bool {
        guard let window = place.window else { return false }
        var top = window.rootViewController
        var over: UIViewController?
        while let next = top?.presentedViewController, !next.isBeingDismissed {
            // A question or a small menu leaves the chat in view behind it; a sheet or a page covers it.
            if !(next is UIAlertController), next.modalPresentationStyle != .popover { over = next }
            top = next
        }
        return over.map { place.isDescendant(of: $0.view) } ?? true
    }

    /// Asleep until a finger asks for it, the phone being set to save power.
    var waitsForTap: Bool { asleep && lowPower() }

    /// Sleeps if it runs script and nobody sees it, or wakes.
    func look() {
        if seen { resume() } else { sleep(now: false) }
    }

    /// Takes a script's view out of its card, and ends its page: at once when the app goes behind, else when it has stayed
    /// unseen for a moment, so one scrolled past and back is as it was. Nothing for a view with no script.
    func sleep(now: Bool) {
        guard isLive, !stopped, wanted?.done == true, scriptsOn(), now || !asleep else { return }
        takingUp?.cancel()
        asleep = true
        box?.web.removeFromSuperview()
        ending?.cancel()
        guard box != nil else { return }
        if now { return drop() }
        ending = Task { @MainActor [weak self] in
            try? await Task.sleep(for: .seconds(2))
            if !Task.isCancelled, self?.asleep == true { self?.drop() }
        }
    }

    private func wake() {
        ending?.cancel()
        asleep = false
        settle()
    }

    private func forget() {
        moves = WidgetMoves()
        failed = false
        free = Self.freeChanges
    }

    /// A finger or a key is on it: what its height does next is the person's doing.
    private func fingered() {
        movedAt = .now
        free = Self.freeChanges
    }

    private func moved(_ move: WidgetMove, chose: Bool) {
        moves.add(move)
        fingered()
        woken = lowPower()
        if chose, ContinuousClock.now - feltAt > .milliseconds(80) {
            feltAt = .now
            Self.tap.selectionChanged()
        }
        // Sooner than the next check: a view that grows under a finger isn't cut off, and its picture is of how it was left.
        takingUp?.cancel()
        takingUp = Task { @MainActor [weak self] in
            try? await Task.sleep(for: .milliseconds(80))
            guard let self, !Task.isCancelled, !asleep, let wanted else { return }
            if case let .stands(width, height) = await ask() { keep(height, width: width, of: wanted) }
            try? await Task.sleep(for: .milliseconds(300))
            if !Task.isCancelled, !asleep { await photograph() }
        }
    }

    /// Whether there is a window for it to be painted in, and the app in front of somebody.
    private var canBePainted: Bool { box?.web.window != nil && appIsActive() }

    /// Lets the picture go, or says it may have one again. The height stays, so nothing moves.
    func holdPicture(_ holds: Bool) {
        holdsPicture = holds
        if !holds, !pictures.isEmpty { pictures = [:] }
    }

    /// Started over, as it was first: what was done may be what stopped it.
    func reload() {
        stopped = false
        woken = lowPower()
        forget()
        ending?.cancel()
        asleep = false
        drop()
        if isLive { run() }
    }

    private func rest() {
        work?.cancel()
        ending?.cancel()
        takingUp?.cancel()
        asleep = false
        work = Task { @MainActor in
            if drawn { await photograph() }
            if !Task.isCancelled { drop() }
        }
    }

    private func drop() {
        box?.web.removeFromSuperview()
        box = nil
        given = nil
        drawn = false
        laying = 0
    }

    /// Puts what is wanted in the box. While it is written that is all; written to its end, it is drawn, and then its height
    /// is kept right and it is checked that it still answers, for as long as it is live.
    private func run() {
        work?.cancel()
        idle = false
        guard !stopped else { return }
        work = Task { @MainActor in
            var turns = 0
            // The width of the last answer: the first one after a move to another may still be the old one.
            var asked = 0
            // How often it is asked until it can be drawn: often at first, then at the pace of one already drawn.
            var pace = Duration.milliseconds(30)
            while !Task.isCancelled, let wanted {
                // A script runs only while somebody can see it.
                if wanted.done, scriptsOn() {
                    if !seen {
                        sleep(now: false)
                        try? await Task.sleep(for: .milliseconds(600))
                        continue
                    }
                    if asleep { wake() }
                }
                guard await put(wanted) else { return }
                if Task.isCancelled { return }
                guard wanted.done else {
                    // Nothing of it shows yet, so there is nothing to measure: wait for more (which starts this again).
                    return
                }
                if !drawn {
                    // With no window there is nothing to paint it in: settle() takes it up when it has one.
                    guard scripted || canBePainted else { return idle = true }
                    guard await draw(wanted, every: pace) else { return }
                    if !drawn {
                        if given?.source.source == wanted.source { pace = .milliseconds(600) }
                        try? await Task.sleep(for: .milliseconds(120))
                    }
                    turns = 0
                    continue
                }
                // Often enough that a tap that makes it taller isn't cut off.
                try? await Task.sleep(for: .milliseconds(600))
                turns += 1
                if Task.isCancelled { return }
                // What nobody is looking at doesn't change, its script being off: nothing to ask it.
                guard scripted || canBePainted && !away else { return idle = true }
                if scripted, !seen { continue }
                let answer = await ask()
                // A wait that outlived a Reload is about the view that was replaced.
                if Task.isCancelled { return }
                switch answer {
                case .stuck: return stop()
                case let .stands(width, height):
                    if width == asked { keep(height, width: width, of: wanted) }
                    asked = width
                case .none: break
                }
                if turns == 4 || turns == 12 { await photograph() }
            }
        }
    }

    /// Asks how tall it is until two answers at one width agree, has it painted at that height behind the card, and only then
    /// says both its height and that it is drawn, together. One that never stands still is shown as it last stood. False when
    /// the page has stopped answering.
    private func draw(_ wanted: Source, every pace: Duration) async -> Bool {
        var last: (width: Int, height: CGFloat)?
        var agreed = false
        var answers = 0
        for _ in 0 ..< 100 where !agreed && answers < 30 {
            // The page wasn’t up to take the last of it: back to be given it.
            guard given?.source.source == wanted.source, scripted ? seen : canBePainted else { return true }
            // What was done in it before is done again, before it is measured or shown.
            switch await redo() {
            case .done: (last, agreed, answers) = (nil, false, 0)
            case .stuck:
                stop()
                return false
            case .nothing: break
            }
            if Task.isCancelled { return true }
            let answer = await ask()
            if Task.isCancelled { return true }
            switch answer {
            case .stuck:
                stop()
                return false
            // A page still on its way in can answer before it has anything in it.
            case let .stands(width, height) where box?.web.isLoading == false:
                agreed = last.map { $0.width == width && abs($0.height - height) <= 0.5 } ?? false
                last = (width, height)
                answers += 1
            case .stands, .none:
                break
            }
            if !agreed { try? await Task.sleep(for: pace) }
            if Task.isCancelled { return true }
        }
        guard let last else { return true }
        laying = last.height
        // The card takes that in; then the picture is also the sign that all of it has been painted.
        try? await Task.sleep(for: .milliseconds(30))
        await photograph()
        if Task.isCancelled || self.wanted != wanted || box == nil { return true }
        keep(last.height, width: last.width, of: wanted)
        // Kept for the next launch as it was first shown, which is how it opens again; and the chat card’s, a page over the
        // chat being narrower and only filling a gap. Never from the checks that follow: what a page does is not a reason
        // for the app to keep writing.
        // Never how a finger left it, which the next launch doesn’t have.
        if moves.all.isEmpty, !moves.lost, pages.isEmpty || Self.memory.height(of: wanted) == 0 { Self.memory.keep(last.height, of: wanted) }
        drawn = true
        return true
    }

    private func keep(_ new: CGFloat, width: Int, of wanted: Source) {
        // A change a finger made happens where the finger is: the view stays put, and what is added comes below.
        let stood = heights[width] ?? height
        let fingers = ContinuousClock.now - movedAt < .milliseconds(1500)
        // A script could move the chat for as long as it is on screen. Once drawn at a width, it follows what a finger did,
        // and a few changes besides. A width it has just come to (the phone was turned) is the chat's doing, not the script's,
        // for as long as the page takes to settle there.
        if let laidWidth, laidWidth != width { widened = .now }
        laidWidth = width
        let settling = ContinuousClock.now - widened < .milliseconds(1500)
        if drawn, scripted, !fingers, !settling, let was = heights[width], abs(new - was) > 0.5 {
            guard free > 0 else { return }
            free -= 1
        }
        if drawn, abs(new - stood) > 0.5, fingers, let place = box?.web.superview {
            hold?.stop()
            hold = StillHold(place)
            if new > stood { grown += 1 }
        }
        if abs(new - (heights[width] ?? 0)) > 0.5 { heights[width] = new }
        if abs(new - height) > 0.5 { height = new }
        if abs(new - laying) > 0.5 { laying = new }
    }

    /// The box holding `wanted`: a new one when what runs in it changes, else the same one given more.
    private func put(_ wanted: Source) async -> Bool {
        let scripts = wanted.done && scriptsOn()
        // Script in what is added to a page never runs, so one with script is made anew for other words.
        if let box, let given, given.scripts == scripts, given.source.style == wanted.style, !scripts || given.source.source == wanted.source {
            guard given.source.source != wanted.source else { return true }
            drawn = false
            // While it is written the page is filled as it goes, with nothing flashing. A page still on its way in would take
            // nothing, or lose it when it arrives.
            guard !box.web.isLoading, await box.fill(wanted.source) else { return true }
            self.given = (wanted, scripts)
            return true
        }
        guard let made = await WidgetBox.make(scripts: scripts) else {
            unavailable = true
            return false
        }
        guard !Task.isCancelled else { return false }
        made.stopped = { [weak self] in self?.stop() }
        made.moved = { [weak self] move, chose in self?.moved(move, chose: chose) }
        made.failed = { [weak self] in self?.failed = true }
        made.felt = { [weak self] in self?.fingered() }
        // What it showed can't be brought back, so no picture of it is left to show either.
        made.missed = { [weak self] in
            self?.moves.lose()
            self?.pictures = [:]
        }
        // A page made afresh has a history of its own.
        if moves.lost { moves = WidgetMoves() }
        made.web.frame = CGRect(x: 0, y: 0, width: box?.web.bounds.width ?? 340, height: max(height, Self.heights(textSize: wanted.textSize).lowerBound))
        made.show(wanted.source, style: wanted.style)
        box?.web.removeFromSuperview()
        drawn = false
        box = made
        given = (wanted, scripts)
        // One with script is asked from the first, so it goes where it can answer.
        if scripts { settle() }
        return true
    }

    private enum Redone {
        /// Nothing was to be done, or the page isn't up to it yet, or was let go meanwhile.
        case nothing
        case done
        /// Three seconds on, the page that was asked hasn't come back from it.
        case stuck
    }

    /// Does again what was done in a page before this one. A handler can hang on that as on a finger's own tap. Put to
    /// sleep or reloaded meanwhile, its box is let go, which ends the page: that isn't a hang.
    private func redo() async -> Redone {
        guard scripted, !moves.all.isEmpty, box?.replayed == false else { return .nothing }
        // Weak, so letting the box go ends a page that is looping.
        weak var asked = box
        let deaf = deafenSlowly()
        defer { deaf.cancel() }
        let did: Bool
        do {
            did = try await timed(limit: .seconds(3)) { [weak self] finish in
                guard let self, let box else { return finish(.success(false)) }
                box.replay(moves.all) { finish(.success($0)) }
            }
        } catch {
            return asked != nil && asked === box ? .stuck : .nothing
        }
        box?.web.isUserInteractionEnabled = true
        return did ? .done : .nothing
    }

    /// A finger on a page that isn't answering would wait with it, and the chat couldn't be scrolled from there: after a
    /// second of that it takes no touches. Cancelled when it answers.
    private func deafenSlowly() -> Task<Void, Never> {
        Task { @MainActor [weak web = box?.web] in
            try? await Task.sleep(for: .seconds(1))
            if !Task.isCancelled { web?.isUserInteractionEnabled = false }
        }
    }

    private enum Answer {
        /// No page to ask yet, or none that says.
        case none
        /// It has had three seconds and said nothing at all.
        case stuck
        case stands(width: Int, height: CGFloat)
    }

    /// Reads the height, which is also the question of whether the page still answers. A page that isn't there to be asked
    /// yet says so at once.
    private func ask() async -> Answer {
        #if DEBUG
            asks += 1
        #endif
        let said: String?
        let deaf = deafenSlowly()
        defer { deaf.cancel() }
        do {
            said = try await timed(limit: .seconds(3)) { [weak self] finish in
                guard let box = self?.box else { return finish(.success(nil)) }
                box.height { finish(.success($0)) }
            }
        } catch {
            return .stuck
        }
        box?.web.isUserInteractionEnabled = true
        // The height is the width's it was laid out at.
        guard let said, let value = Double(said), value > 0, let web = box?.web, web.window != nil else { return .none }
        let width = Int(web.bounds.width.rounded())
        guard width > 0 else { return .none }
        let range = Self.heights(textSize: wanted?.textSize ?? 17)
        return .stands(width: width, height: min(max(CGFloat(value.rounded(.up)), range.lowerBound), range.upperBound))
    }

    private func stop() {
        stopped = true
        work?.cancel()
        takingUp?.cancel()
        ending?.cancel()
        asleep = false
        // What was done may be what hung it.
        forget()
        drop()
    }

    private func photograph() async {
        guard box?.web.window != nil, !moves.lost else { return }
        let width = Int((box?.web.bounds.width ?? 0).rounded())
        guard width > 0 else { return }
        // A page that has stopped answering may never be drawn either.
        let image: UIImage? = try? await timed(limit: .seconds(3)) { [weak self] finish in
            guard let box = self?.box else { return finish(.success(nil)) }
            box.picture { finish(.success($0)) }
        }
        // Moved to another width while it was taken: not a picture of either. Or its history was lost meanwhile.
        guard let image, holdsPicture, !moves.lost, Int((box?.web.bounds.width ?? 0).rounded()) == width else { return }
        if pictures[width] == nil, pictures.count > 1 { pictures = [:] }
        pictures[width] = image
    }
}

/// Keeps a view where it is on screen while its height changes: the chat holds its foot still, which would slide the view
/// up or down from under a finger. A finger on the chat ends it.
@MainActor
private final class StillHold: NSObject {
    private weak var view: UIView?
    private weak var scroll: UIScrollView?
    private let y: CGFloat
    private let until = CACurrentMediaTime() + 0.6
    private var link: CADisplayLink?

    init?(_ view: UIView) {
        var above = view.superview
        while let at = above, !(at is UIScrollView) { above = at.superview }
        guard let scroll = above as? UIScrollView, view.window != nil else { return nil }
        self.view = view
        self.scroll = scroll
        y = view.convert(CGPoint.zero, to: nil).y
        super.init()
        link = CADisplayLink(target: self, selector: #selector(tick))
        link?.add(to: .main, forMode: .common)
    }

    func stop() {
        link?.invalidate()
        link = nil
    }

    @objc private func tick() {
        guard let view, let scroll, view.window != nil, CACurrentMediaTime() < until, !scroll.isTracking, !scroll.isDragging else { return stop() }
        let off = view.convert(CGPoint.zero, to: nil).y - y
        guard abs(off) > 0.5 else { return }
        let least = -scroll.adjustedContentInset.top
        let most = max(least, scroll.contentSize.height - scroll.bounds.height + scroll.adjustedContentInset.bottom)
        scroll.contentOffset.y = min(max(scroll.contentOffset.y + off, least), most)
    }
}
