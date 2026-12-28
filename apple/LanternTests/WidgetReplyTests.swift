import LanternProtocol
import LanternSync
import SwiftUI
import Testing
import UIKit
import WebKit
@testable import Lantern
@testable import LanternView

/// A reply's widgets are drawn wherever the reply is read whole, and a widget's view is only ever in one of those places.
@MainActor
@Suite("A reply with a widget", .serialized)
struct WidgetReplyTests {
    /// The `widget-worked` fixture: steps, a long reply with two widgets, the turn's end.
    private var worked: [Item] { WidgetSamples.chat("widget-worked", now: 0).items }

    private var reply: AssistantItem { WidgetSamples.workedReply }

    /// A reply with one widget.
    private var one: AssistantItem {
        var item = WidgetSamples.workedReply
        item.parts = item.parts.map { Array($0.prefix(2)) }
        item.text = item.parts?.map(\.text).joined() ?? ""
        return item
    }

    @MainActor @Observable
    final class Shown {
        var row: TimelineRow?
        var over = false
    }

    private struct Rows: View {
        let slot: String
        let shown: Shown

        var body: some View {
            ScrollView {
                if let row = shown.row { TimelineRowView(row: row, actions: ChatActions(slot: slot), now: 0) }
            }
        }
    }

    /// A page over the chat, above, and the chat under it, below: where the widget's view is tells whose it is.
    private struct Places: View {
        let item: AssistantItem
        let shown: Shown
        var slot = "twice"
        /// Whether the chat under the page draws the reply too.
        var chat = true

        var body: some View {
            VStack(spacing: 0) {
                Group {
                    if shown.over {
                        ScrollView { ReplyView(slot: slot, item: item) }.environment(\.overChat, true)
                    } else {
                        Color.clear
                    }
                }
                .frame(height: 700)
                ScrollView { if chat { ReplyView(slot: slot, item: item) } }.frame(height: 700)
            }
            .ignoresSafeArea()
        }
    }

    @Test func theCardOfATurnThatDidWorkDrawsThem() async throws {
        let row = try #require(timeline(worked).first { $0.kind == .summary })
        let window = try window(ScrollView { TimelineRowView(row: row, actions: ChatActions(slot: "card"), now: 0) })
        defer { close(window) }
        try await until("its two widgets are drawn") { webs(window).count == 2 }
    }

    @Test func aReplyKeepsItsViewsAsTheTurnEnds() async throws {
        let items = worked
        let going = try #require(timeline(Array(items.dropLast())).last)
        let ended = try #require(timeline(items).last)
        #expect(going.kind == .assistant && ended.kind == .summary && going.id == ended.id)
        let shown = Shown()
        shown.row = going
        let window = try window(Rows(slot: "ends", shown: shown))
        defer { close(window) }
        try await until("its two widgets are drawn") { webs(window).count == 2 }
        try await Task.sleep(for: .milliseconds(900))
        let before = webs(window)
        shown.row = ended
        try await Task.sleep(for: .milliseconds(900))
        #expect(webs(window).map(ObjectIdentifier.init) == before.map(ObjectIdentifier.init), "a widget was drawn again, or lost, as the reply finished")
    }

    @Test func readItAllDrawsThem() async throws {
        let row = UpdateRow(item: reply, headline: "The week is counted.", needs: [], done: [], more: 0, hasWords: true, files: [])
        let window = try window(UpdatePage(slot: "read", row: row, openFile: { _ in }))
        defer { close(window) }
        try await until("its two widgets are drawn") { webs(window).count == 2 }
    }

    @Test func aHighlightCardTurnedOverDrawsThem() async throws {
        var view = ChatView()
        view.items = worked
        let page = try #require(highlightPages(view, most: 1).first)
        let window = try window(HighlightCard(slot: "back", page: page, turned: true, turn: {}))
        defer { close(window) }
        try await until("its two widgets are drawn") { webs(window).count == 2 }
    }

    @Test func aWidgetIsInOnePlaceAtATime() async throws {
        let shown = Shown()
        let window = try window(Places(item: one, shown: shown))
        defer { close(window) }
        /// Whether each widget's view on screen is in the top half, where the page is.
        func above() -> [Bool] { webs(window).map { $0.convert($0.bounds, to: window).midY < 700 } }
        try await until("it is drawn in the chat") { above() == [false] }
        // Over and back several times: which of the two SwiftUI brings up to date last is not the same every time.
        for turn in 1 ... 8 {
            shown.over = true
            try await until("the page over the chat has it, turn \(turn)") { above() == [true] }
            // It settles and is measured again: the chat under the page doesn't take it back.
            try await Task.sleep(for: .milliseconds(turn == 1 ? 1500 : 200))
            #expect(above() == [true], "turn \(turn)")
            shown.over = false
            try await until("the chat has it again, turn \(turn)") { above() == [false] }
        }
    }

    /// An update’s widget is only ever on a page over the chat: opened again, it stands at its height at once, over its picture.
    @Test func aWidgetSeenOnlyOnAPageIsRememberedThere() async throws {
        let shown = Shown()
        let window = try window(Places(item: one, shown: shown, slot: "page-only", chat: false))
        defer { close(window) }
        let session = WidgetShelf.shared.session("page-only/a1#1")
        shown.over = true
        try await until("it is drawn") { (webs(window).first?.superview?.bounds.height ?? 0) > 130 }
        try await until("it has a picture") { session.picture != nil }
        let tall = try #require(webs(window).first?.superview?.bounds.height)
        shown.over = false
        try await until("the page is gone") { webs(window).isEmpty }
        shown.over = true
        try await until("it is there again") { webs(window).first?.superview != nil }
        let again = try #require(webs(window).first?.superview?.bounds.height)
        #expect(abs(again - tall) < 1, "it started over at \(again), not \(tall)")
    }

    /// A page’s card can go from view (its deck swiped on) while its view is still there: the chat has the widget then.
    @Test(arguments: [true, false]) func aPageThatLetGoGivesTheWidgetBackToTheChat(scripts: Bool) async throws {
        let session = WidgetSession(key: "let-go-\(scripts)/a1#1")
        let window = try window(Color.clear)
        defer { close(window) }
        session.scriptsOn = { scripts }
        session.show(.init(source: "<p>Hello</p>", done: true, style: "", textSize: 17))
        session.setLive(true)
        defer { session.setLive(false) }
        let chat = WidgetPlace(session: session, holder: "c", overChat: false), page = WidgetPlace(session: session, holder: "p", overChat: true)
        for (n, place) in [chat, page].enumerated() {
            place.frame = CGRect(x: 0, y: CGFloat(n) * 300, width: 300, height: 200)
            window.addSubview(place)
            session.add(place)
        }
        // One that runs script has no web view until it can be seen.
        try await until("its box is made") { session.box?.web.superview === chat }
        session.cover(by: "p")
        #expect(session.box?.web.superview === page)
        session.uncover(by: "p")
        #expect(session.box?.web.superview === chat, "the page that let go still has it")
    }

    /// A view in use is the same view, with what was set in it, after its reply finishes, and after a page over the chat
    /// (Read it all) takes it and gives it back.
    @Test func aViewInUseIsNotReset() async throws {
        let source = "<input id=\"r\" type=\"range\" min=\"0\" max=\"10\" value=\"2\"><script>window.born = Math.random()</script>"
        func item(streaming: Bool) -> AssistantItem {
            AssistantItem(id: "a1", text: "", streaming: streaming, parts: [ReplyPart(text: "", widget: Widget(done: true, source: source, title: "Kept"))])
        }
        let session = WidgetShelf.shared.session("in-use/a1#0")
        session.scriptsOn = { true }
        defer { session.setLive(false) }
        let shown = Shown()
        shown.row = .assistant(item(streaming: true), files: [])
        let window = try window(Rows(slot: "in-use", shown: shown))
        defer { close(window) }
        try await until("it is drawn") { session.drawn && session.box?.web.window != nil }
        let web = try #require(session.box?.web)
        let born = try #require(await session.box?.ask("(r.value = 7, String(window.born))"))
        func same(_ when: String) async {
            let now = await session.box?.ask("[r.value, String(window.born)].join()")
            #expect(session.box?.web === web && now == "7,\(born)", "\(when): \(now ?? "no page")")
        }

        shown.row = .assistant(item(streaming: false), files: [])
        try await Task.sleep(for: .milliseconds(1500))
        await same("after the reply finished")

        let sheet = UIViewController()
        sheet.modalPresentationStyle = .pageSheet
        window.rootViewController?.present(sheet, animated: false)
        // The page's own card comes a moment after it: the view sleeps meanwhile, and its page isn't ended yet.
        try await Task.sleep(for: .milliseconds(900))
        let page = WidgetPlace(session: session, holder: "p", overChat: true)
        page.frame = CGRect(x: 0, y: 40, width: 320, height: 200)
        sheet.view.addSubview(page)
        session.add(page)
        session.cover(by: "p")
        try await until("the page has it, awake") { !session.asleep && session.box?.web.superview === page }
        await same("on the page")

        session.uncover(by: "p")
        page.removeFromSuperview()
        window.rootViewController?.dismiss(animated: false)
        try await until("the chat has it again") { !session.asleep && session.box?.web.window != nil && session.box?.web.superview !== page }
        await same("back in the chat")
    }

    /// While a widget is written its card holds still, and nothing of it shows; written to its end, it is shown at its height.
    @Test func aWidgetBeingWrittenHoldsStillAndIsShownWhole() async throws {
        let whole = try #require(one.parts?.last?.widget)
        let half = String(whole.source.prefix(whole.source.count / 2))
        func item(_ source: String, done: Bool) -> AssistantItem {
            AssistantItem(id: "a1", text: "", streaming: true, parts: [ReplyPart(text: "", widget: Widget(done: done, source: source, title: whole.title))])
        }
        let shown = Shown()
        shown.row = .assistant(item(half, done: false), files: [])
        let window = try window(Rows(slot: "written", shown: shown))
        defer { close(window) }
        func view() -> (height: CGFloat, seen: Bool)? {
            guard let web = webs(window).first, let place = web.superview else { return nil }
            var alpha: CGFloat = 1
            var at: UIView? = place
            while let here = at { alpha *= here.alpha; at = here.superview }
            return (place.bounds.height, alpha > 0.5)
        }
        // A first web view can take a while to have its page.
        try await until("its page is in") { WidgetShelf.shared.session("written/a1#0").box?.log.contains("finished") == true && view() != nil }
        try await Task.sleep(for: .milliseconds(900))
        let going = try #require(view())
        #expect(going.height == CGFloat(120) && !going.seen, "half a widget shows, at \(going.height)")
        shown.row = .assistant(item(whole.source, done: true), files: [])
        try await until("it is shown, at its height") { (view()?.height ?? 0) > 200 && view()?.seen == true }
    }

    /// The finished widget can come before its hidden page is up, when the half-written one is still on its way in.
    @Test func aWidgetFinishedBeforeItsPageIsUpIsDrawnWhole() async throws {
        let whole = try #require(one.parts?.last?.widget)
        let window = try window(Color.clear)
        defer { close(window) }
        let session = WidgetSession(key: "early/a1#0")
        let place = WidgetPlace(session: session, holder: "c", overChat: false)
        place.frame = CGRect(x: 0, y: 0, width: 370, height: 120)
        window.addSubview(place)
        session.add(place)
        WidgetBox.scripts = WidgetBox.shippedScripts
        session.show(.init(source: "<p>Half</p>", done: false, style: "", textSize: 17))
        session.setLive(true)
        defer { session.setLive(false) }
        // As soon as there is a box: its page has not had time to load.
        for _ in 0 ..< 5000 where session.box == nil { try await Task.sleep(for: .milliseconds(1)) }
        #expect(session.box?.web.isLoading == true, "its page was up already: nothing is tried")
        // As its card would, when the box comes.
        session.settle()
        session.show(.init(source: whole.source, done: true, style: "", textSize: 17))
        // Every height it says it stands at, on the way to being drawn: a card goes to each of them.
        var stood: Set<CGFloat> = []
        for _ in 0 ..< 2500 where !session.drawn {
            stood.insert(session.height)
            try await Task.sleep(for: .milliseconds(2))
        }
        stood.insert(session.height)
        #expect(session.drawn, "it was never drawn")
        #expect(stood.allSatisfy { $0 == 0 || $0 > 200 }, "stood at what was half written: \(stood)")
    }

    /// A chat opened again has its cards at their height before anything is drawn, after a launch too. What is kept for it
    /// says nothing of what the widget says.
    @Test func aWidgetsHeightIsRememberedWithoutItsWords() throws {
        let whole = try #require(one.parts?.last?.widget)
        let source = WidgetSession.Source(source: whole.source, done: true, style: "", textSize: 17)
        let name = "widget-heights-test"
        let store = try #require(UserDefaults(suiteName: name))
        store.removePersistentDomain(forName: name)
        defer { store.removePersistentDomain(forName: name) }
        WidgetMemory(store: store).keep(321, of: source)
        let again = WidgetMemory(store: store)
        #expect(again.height(of: source) == 321)
        var larger = source
        larger.textSize = 23
        #expect(again.height(of: larger) == 0, "a height at one text size says nothing of another")
        let kept = store.data(forKey: "widgetHeights").map { String(decoding: $0, as: UTF8.self) } ?? ""
        #expect(!kept.isEmpty && !kept.contains("<") && !kept.contains(String(whole.source.suffix(24))))
    }

    /// A session given a place for its view, as `WidgetCard` makes one, and waited for until it is drawn.
    private func drawn(_ session: WidgetSession, _ source: String, in window: UIWindow, overChat: Bool = false) async throws {
        let place = WidgetPlace(session: session, holder: "p", overChat: overChat)
        place.frame = CGRect(x: 0, y: 0, width: 370, height: 120)
        window.addSubview(place)
        session.add(place)
        if overChat { session.cover(by: "p") }
        session.show(.init(source: source, done: true, style: "", textSize: 17))
        session.setLive(true)
        for _ in 0 ..< 2500 where session.box == nil { try await Task.sleep(for: .milliseconds(2)) }
        session.settle()
        for _ in 0 ..< 300 where !session.drawn { try await Task.sleep(for: .milliseconds(50)) }
    }

    /// Something in it never stops moving: two heights the same never come, and it is shown all the same.
    @Test func aWidgetThatNeverStopsMovingIsShownAllTheSame() async throws {
        let window = try window(Color.clear)
        defer { close(window) }
        let session = WidgetSession(key: "moving/a1#0")
        defer { session.setLive(false) }
        let moving = "<style>@keyframes g{from{height:100px}to{height:700px}}div{animation:g .23s linear infinite alternate}</style><div></div>"
        try await drawn(session, moving, in: window)
        #expect(session.drawn && session.height > 90, "still not shown, at \(session.height)")
        // What is kept for the next launch is what it was shown at: a page that keeps moving doesn’t keep the app writing.
        let source = WidgetSession.Source(source: moving, done: true, style: "", textSize: 17)
        let shownAt = WidgetSession.memory.height(of: source)
        var kept: Set<CGFloat> = []
        for _ in 0 ..< 60 {
            kept.insert(WidgetSession.memory.height(of: source))
            try await Task.sleep(for: .milliseconds(50))
        }
        #expect(kept == [shownAt], "what is remembered keeps changing: \(kept)")
    }

    /// "Read it all" is narrower than the chat: the height kept for the next launch is the chat card's.
    @Test func aPageDoesNotChangeTheHeightRememberedForTheChat() async throws {
        let window = try window(Color.clear)
        defer { close(window) }
        let session = WidgetSession(key: "paged/a1#0")
        defer { session.setLive(false) }
        let widget = "<div style='height:200px'>Kept for the chat</div>"
        let source = WidgetSession.Source(source: widget, done: true, style: "", textSize: 17)
        WidgetSession.memory.keep(321, of: source)
        try await drawn(session, widget, in: window, overChat: true)
        #expect(session.drawn)
        #expect(WidgetSession.memory.height(of: source) == 321)
    }

    /// An old chat opened again: its card is its own size from the first moment, not the waiting size and then its own.
    @Test func aWidgetSeenBeforeStandsAtItsHeightFromTheFirst() async throws {
        let widget = "<div style='height:300px'>Seen before</div>"
        WidgetSession.memory.keep(333, of: .init(source: widget, done: true, style: "", textSize: 17))
        let shown = Shown()
        let item = AssistantItem(id: "a1", text: "", streaming: false, parts: [ReplyPart(text: "", widget: Widget(done: true, source: widget, title: "Seen"))])
        shown.row = .assistant(item, files: [])
        let window = try window(Rows(slot: "seenbefore", shown: shown))
        defer { close(window) }
        func content() -> CGFloat {
            var look: [UIView] = [window]
            while !look.isEmpty {
                let view = look.removeFirst()
                if let scroll = view as? UIScrollView { return scroll.contentSize.height }
                look += view.subviews
            }
            return 0
        }
        var stood: [CGFloat] = []
        for _ in 0 ..< 2500 where !WidgetShelf.shared.session("seenbefore/a1#0").drawn {
            let height = content()
            if height > 0, stood.last != height { stood.append(height) }
            try await Task.sleep(for: .milliseconds(2))
        }
        #expect(stood.count == 1 && stood.first ?? 0 > 333, "its card moved before it was drawn: \(stood)")
    }

    /// A widget on a shelf, with a place in the window as its card would give it, drawn.
    private func shelved(_ shelf: WidgetShelf, _ key: String, in window: UIWindow) async throws -> (WidgetSession, WidgetPlace) {
        let session = shelf.session(key)
        let place = WidgetPlace(session: session, holder: "c", overChat: false)
        place.frame = CGRect(x: 0, y: 0, width: 370, height: 300)
        window.addSubview(place)
        session.add(place)
        session.show(.init(source: "<div style='height:200px'>On a shelf</div>", done: true, style: "", textSize: 17))
        shelf.appeared(key, by: "c")
        try await placed(session)
        return (session, place)
    }

    /// Waits for its box, puts it in its place as a card does, and waits for it to be drawn.
    private func placed(_ session: WidgetSession) async throws {
        for _ in 0 ..< 2500 where session.box == nil { try await Task.sleep(for: .milliseconds(2)) }
        session.settle()
        try await until("it is drawn") { session.drawn }
    }

    /// "This view stopped": Reload, or a tap on its picture, brings it back.
    @Test(arguments: [true, false])
    func aTapBringsBackAWidgetThatStopped(pictured: Bool) async throws {
        let window = try window(Color.clear)
        defer { close(window) }
        let shelf = WidgetShelf()
        let (session, _) = try await shelved(shelf, "stops\(pictured)/a1#0", in: window)
        defer { session.setLive(false) }
        if !pictured {
            session.holdPicture(false)
            session.holdPicture(true)
        }
        #expect((session.picture != nil) == pictured)
        // Its web process dies.
        session.box?.stopped?()
        #expect(session.stopped && session.box == nil)
        shelf.touched("stops\(pictured)/a1#0")
        try await placed(session)
        #expect(!session.stopped && session.box != nil)
        withExtendedLifetime(shelf) {}
    }

    enum Away: CaseIterable {
        /// The chat was left: its view is in no window.
        case noWindow
        /// Its row was scrolled out of sight.
        case rowGone
        /// Something else is in front of the app.
        case appBehind
    }

    @MainActor final class Front {
        var on = true
    }

    /// Nothing on a page with its script off changes while nobody looks, so nothing is asked of it until somebody does.
    @Test(arguments: Away.allCases)
    func aWidgetNobodySeesIsNotAsked(away: Away) async throws {
        let window = try window(Color.clear)
        defer { close(window) }
        let shelf = WidgetShelf()
        let key = "away\(away)/a1#0"
        shelf.session(key).scriptsOn = { false }
        let (session, place) = try await shelved(shelf, key, in: window)
        defer { session.setLive(false) }
        let front = Front()
        session.appIsActive = { front.on }
        let box = try #require(session.box)
        switch away {
        case .noWindow: place.removeFromSuperview()
        case .rowGone: shelf.left(key, by: "c")
        case .appBehind: front.on = false
        }
        // What was under way finishes.
        try await Task.sleep(for: .milliseconds(900))
        let asked = session.asks
        try await Task.sleep(for: .milliseconds(1500))
        #expect(session.asks == asked, "asked \(session.asks - asked) times with nobody to see it")

        switch away {
        case .noWindow: window.addSubview(place)
        case .rowGone: shelf.appeared(key, by: "c")
        case .appBehind:
            front.on = true
            NotificationCenter.default.post(name: UIApplication.didBecomeActiveNotification, object: nil)
        }
        // As it was left, not drawn again.
        for _ in 0 ..< 30 {
            #expect(session.drawn && session.box === box)
            try await Task.sleep(for: .milliseconds(50))
        }
        #expect(session.asks > asked, "it is not looked after any more")
        withExtendedLifetime(shelf) {}
    }

    /// One with its script off, finished while its chat is not on screen, waits for a window to be painted in. (One that
    /// runs script has no web view at all until it can be seen.)
    @Test func aWidgetWithNoWindowIsNotAskedUntilItHasOne() async throws {
        let window = try window(Color.clear)
        defer { close(window) }
        let session = WidgetSession(key: "unplaced/a1#0")
        session.scriptsOn = { false }
        session.show(.init(source: "<div style='height:200px'>Not placed yet</div>", done: true, style: "", textSize: 17))
        session.setLive(true)
        defer { session.setLive(false) }
        for _ in 0 ..< 2500 where session.box == nil { try await Task.sleep(for: .milliseconds(2)) }
        try await Task.sleep(for: .milliseconds(900))
        let asked = session.asks
        try await Task.sleep(for: .milliseconds(1500))
        #expect(session.asks == asked, "asked \(session.asks - asked) times with no window")
        let place = WidgetPlace(session: session, holder: "c", overChat: false)
        place.frame = CGRect(x: 0, y: 0, width: 370, height: 300)
        window.addSubview(place)
        session.add(place)
        try await until("it is drawn") { session.drawn }
    }

    // MARK: -

    /// Tall enough that everything in it is in view.
    private func window(_ view: some View) throws -> UIWindow {
        WidgetBox.scripts = WidgetBox.shippedScripts
        let scene = try #require(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        window.frame = CGRect(x: 0, y: 0, width: 400, height: 1400)
        window.rootViewController = UIHostingController(rootView: view.themed().environment(Fixture.chat.model(appVersion: "1")))
        window.makeKeyAndVisible()
        return window
    }

    private func close(_ window: UIWindow) {
        window.isHidden = true
        window.rootViewController = nil
    }

    private func webs(_ view: UIView) -> [WKWebView] {
        ((view as? WKWebView).map { [$0] } ?? []) + view.subviews.flatMap { webs($0) }
    }

    private func until(_ what: String, _ met: () -> Bool) async throws {
        for _ in 0 ..< 100 where !met() { try await Task.sleep(for: .milliseconds(50)) }
        try #require(met(), "never: \(what)")
    }
}
