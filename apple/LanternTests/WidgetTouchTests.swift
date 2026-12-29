import LanternDesign
import LanternProtocol
import LanternSync
import LanternView
import SwiftUI
import Testing
import UIKit
import WebKit

@testable import Lantern

/// A view that answers a finger. What is done in it is kept and done again to a page drawn afresh; it is ended while nobody
/// sees it; one whose script fails or hangs says so and stops taking touches.
///
/// Part of the box's suite, which runs one test at a time: they share the switches on WidgetBox.
extension WidgetBoxTests {
    /// One of each control. Body's children: range 0, output 1, button 2, span 3, label 4 (its box 0), select 5.
    private static let controls = """
    <input id="r" type="range" min="0" max="10" value="2"><output id="o">2</output>
    <button id="b">Add</button><span id="n">0</span>
    <label><input id="c" type="checkbox"> Extra</label>
    <select id="s"><option>a</option><option>b</option></select>
    <script>
    r.oninput = () => o.textContent = r.value
    b.onclick = () => n.textContent = +n.textContent + 1
    </script>
    """
    /// Works every control as a script, which the box takes for a finger only when a test says so.
    private static let work = """
    (r.value = 7, r.dispatchEvent(new Event('input', {bubbles: true})), b.click(), b.click(), c.click(),
     s.value = 'b', s.dispatchEvent(new Event('change', {bubbles: true})), 'worked')
    """
    private static let reads = "[r.value, o.textContent, n.textContent, c.checked, s.value].join()"

    private static let kept = [
        WidgetMove(path: [0], kind: .set, value: "7"),
        WidgetMove(path: [2], kind: .press, value: ""),
        WidgetMove(path: [2], kind: .press, value: ""),
        WidgetMove(path: [4, 0], kind: .check, value: "1"),
        WidgetMove(path: [5], kind: .set, value: "b"),
    ]

    private func stage() throws -> UIWindow {
        let scene = try #require(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        window.frame = CGRect(x: 0, y: 0, width: 400, height: 800)
        window.rootViewController = UIViewController()
        window.makeKeyAndVisible()
        return window
    }

    private func strike(_ window: UIWindow) {
        window.isHidden = true
        window.rootViewController = nil
    }

    private func wait(_ what: String, seconds: Double = 8, _ met: () async -> Bool) async throws {
        let end = ContinuousClock.now + .seconds(seconds)
        while ContinuousClock.now < end {
            if await met() { return }
            try await Task.sleep(for: .milliseconds(50))
        }
        let came = await met()
        try #require(came, "never: \(what)")
    }

    /// A view with its script on, in a place in the window, drawn.
    private func live(_ source: String, key: String, in window: UIWindow) async throws -> (WidgetSession, WidgetPlace) {
        let session = WidgetSession(key: key)
        session.scriptsOn = { true }
        let place = WidgetPlace(session: session, holder: "c", overChat: false)
        place.frame = CGRect(x: 0, y: 0, width: 340, height: 400)
        window.rootViewController?.view.addSubview(place)
        session.add(place)
        session.show(.init(source: source, done: true, style: "", textSize: 17))
        session.setLive(true)
        try await wait("it is drawn") { session.drawn }
        return (session, place)
    }

    @Test func whatIsDoneInAViewIsKept() async throws {
        WidgetBox.trustsScriptEvents = true
        defer { WidgetBox.trustsScriptEvents = false }
        let window = try stage()
        defer { strike(window) }
        let (session, _) = try await live(Self.controls, key: "kept", in: window)
        defer { session.setLive(false) }
        _ = await session.box?.ask(Self.work)
        try await wait("all is kept") { session.moves.all.count >= Self.kept.count }
        #expect(session.moves.all == Self.kept)
    }

    /// The page's own events are not a finger's, and it has no way to say they were.
    @Test func whatAPageDoesToItselfIsNotKept() async throws {
        let window = try stage()
        defer { strike(window) }
        let (session, _) = try await live(Self.controls, key: "own", in: window)
        defer { session.setLive(false) }
        _ = await session.box?.ask(Self.work)
        try await Task.sleep(for: .milliseconds(500))
        #expect(session.moves.all.isEmpty, "\(session.moves.all)")
        let handler = "String(window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.lanternMoves)"
        #expect(await session.box?.ask(handler) == "undefined", "the page can post for itself")
        // The control: it is there to be found, where Lantern's own script is.
        #expect(await session.box?.ask(handler, guarded: true) != "undefined")
    }

    /// A page can tick its own box, which changes it with an event as real as a finger's. What is heard from a view after a
    /// touch stays bounded, however much its script does, so it can't keep the app busy.
    @Test func aViewCannotFloodTheApp() async throws {
        WidgetBox.trustsScriptEvents = true
        defer { WidgetBox.trustsScriptEvents = false }
        let window = try stage()
        defer { strike(window) }
        let (session, _) = try await live("<input id=\"c\" type=\"checkbox\"><input id=\"r\" type=\"range\">", key: "flood", in: window)
        defer { session.setLive(false) }
        let box = try #require(session.box)
        var heard = 0
        box.moved = { _, _ in heard += 1 }
        // One finger down, then the page ticks its own box over and over.
        _ = await box.ask("(c.dispatchEvent(new PointerEvent('pointerdown', {bubbles: true})), [...Array(3000)].forEach(() => c.click()), 'done')")
        try await Task.sleep(for: .milliseconds(1500))
        #expect(heard >= 1 && heard <= 4, "ticks heard: \(heard)")
        // Nor by another road: what is heard in a second has an end.
        heard = 0
        _ = await box.ask("([...Array(3000)].forEach(() => r.dispatchEvent(new Event('input'))), 'done')")
        try await Task.sleep(for: .milliseconds(1500))
        #expect(heard >= 1 && heard <= 200, "values heard: \(heard)")
    }

    enum Unseen: CaseIterable {
        /// Its row left the screen, the chat was left, the app went behind, a sheet came over it, or Low Power Mode came on.
        case rowGone, noWindow, appBehind, sheetOver, lowPower
    }

    @MainActor final class Switches {
        var front = true
        var saving = false
    }

    /// Script that nobody sees doesn't run: the view's page is ended, and comes back as it was left.
    @Test(arguments: Unseen.allCases)
    func aViewNobodySeesIsEndedAndComesBackAsItWasLeft(_ unseen: Unseen) async throws {
        WidgetBox.trustsScriptEvents = true
        defer { WidgetBox.trustsScriptEvents = false }
        let window = try stage()
        defer { strike(window) }
        let (session, place) = try await live(Self.controls, key: "unseen-\(unseen)", in: window)
        defer { session.setLive(false) }
        let switches = Switches()
        session.appIsActive = { switches.front }
        session.lowPower = { switches.saving }
        _ = await session.box?.ask(Self.work)
        try await wait("all is kept") { session.moves.all.count >= Self.kept.count }
        let was = await session.box?.ask(Self.reads)
        #expect(was == "7,7,2,true,b")
        // A trust left on would keep what is done again as if it were done anew.
        WidgetBox.trustsScriptEvents = false
        weak var web = session.box?.web

        switch unseen {
        case .rowGone: session.shown(false)
        case .noWindow: place.removeFromSuperview()
        case .appBehind: switches.front = false
        case .sheetOver:
            let sheet = UIViewController()
            sheet.modalPresentationStyle = .pageSheet
            window.rootViewController?.present(sheet, animated: false)
        case .lowPower: switches.saving = true
        }
        try await wait("it sleeps", seconds: 2) { session.asleep }
        #expect(web?.superview == nil)
        try await wait("its page is ended") { session.box == nil && web == nil }
        #expect(!session.stopped)
        #expect(session.moves.all == Self.kept)
        // And it stays ended.
        try await Task.sleep(for: .milliseconds(1500))
        #expect(session.box == nil)

        switch unseen {
        case .rowGone: session.shown(true)
        case .noWindow: window.rootViewController?.view.addSubview(place)
        case .appBehind: switches.front = true
        case .sheetOver: window.rootViewController?.dismiss(animated: false)
        // A finger on its picture brings it, Low Power Mode or not.
        case .lowPower: session.touched()
        }
        try await wait("it is back") { !session.asleep && session.drawn }
        let now = await session.box?.ask(Self.reads)
        #expect(now == was)
        #expect(session.moves.all == Self.kept, "doing it again added to it")
    }

    /// A tap done again is a script's, not a finger's, and a handler can tell, and loop on it. The view is stopped, what was
    /// done is forgotten, and its process is ended, however often it comes back on screen.
    @Test func aHandlerThatHangsOnWhatIsDoneAgainStopsTheView() async throws {
        let window = try stage()
        defer { strike(window) }
        let source = "<button id=\"b\">Go</button><script>b.onclick = e => { if (!e.isTrusted) for (;;) {} }</script>"
        let (session, _) = try await live(source, key: "hangs-again", in: window)
        defer { session.setLive(false) }
        // As the box's recorder reports a finger's tap on the button.
        session.box?.moved?(WidgetMove(path: [0], kind: .press, value: ""), false)
        session.shown(false)
        try await wait("it is ended unseen") { session.box == nil }
        session.shown(true)
        try await wait("a new page is up") { session.box != nil }
        weak var web = session.box?.web
        var process: pid_t = 0
        try await wait("it has a process") {
            process = (web?.value(forKey: "_webProcessIdentifier") as? NSNumber)?.int32Value ?? 0
            return process > 0
        }
        try await wait("it is stopped") { session.stopped }
        #expect(session.moves.all.isEmpty, "\(session.moves.all)")
        try await wait("its web view is let go") { web == nil }
        try await wait("its process is gone") { kill(process, 0) != 0 }
        // Coming back on screen starts no other one.
        session.shown(false)
        session.shown(true)
        try await Task.sleep(for: .milliseconds(1500))
        #expect(session.box == nil && session.stopped)
    }

    /// Sleep, or Reload, while it is being done again is not a hang.
    @Test func aViewPutToSleepWhileItIsDoneAgainIsNotStopped() async throws {
        let window = try stage()
        defer { strike(window) }
        let source = "<button id=\"b\">Go</button><script>b.onclick = e => { if (!e.isTrusted) { const until = Date.now() + 2500; while (Date.now() < until) {} } }</script>"
        let (session, _) = try await live(source, key: "slow-again", in: window)
        defer { session.setLive(false) }
        session.box?.moved?(WidgetMove(path: [0], kind: .press, value: ""), false)
        session.shown(false)
        try await wait("it is ended unseen") { session.box == nil }
        session.shown(true)
        try await wait("a new page is up") { session.box != nil }
        try await Task.sleep(for: .milliseconds(600))
        // Away again while the tap is still being done: ended, and not held to have hung.
        session.sleep(now: true)
        try await Task.sleep(for: .milliseconds(3500))
        #expect(!session.stopped)
    }

    /// What can't be kept, or done again where it was done, leaves no history to do again: a view started afresh shows
    /// itself untouched rather than a state it never had.
    @Test(arguments: [
        ("a value too long to keep", "<textarea id=\"t\"></textarea>",
         "(t.value = 'a', t.dispatchEvent(new Event('input')), t.value = 'x'.repeat(501), t.dispatchEvent(new Event('input')), 'ok')"),
        ("a press inside a shadow root", "<div id=\"h\"></div><button id=\"b\">B</button><script>h.attachShadow({ mode: 'open' }).innerHTML = '<button>in</button>'</script>",
         "(b.click(), h.shadowRoot.querySelector('button').click(), 'ok')"),
        ("a press too deep to place", String(repeating: "<div>", count: 70) + "<button id=\"d\">d</button>" + String(repeating: "</div>", count: 70),
         "(d.click(), 'ok')"),
        ("typing in what is no field", "<div id=\"e\" contenteditable>w</div>", "(e.dispatchEvent(new Event('input', { bubbles: true })), 'ok')"),
    ])
    func whatCannotBeKeptStartsTheViewAfresh(_ name: String, _ source: String, _ does: String) async throws {
        WidgetBox.trustsScriptEvents = true
        defer { WidgetBox.trustsScriptEvents = false }
        let window = try stage()
        defer { strike(window) }
        let (session, _) = try await live(source + "<script>window.born = Math.random()</script>", key: "lost-\(name)", in: window)
        defer { session.setLive(false) }
        let born = await session.box?.ask("window.born")
        _ = await session.box?.ask(does)
        try await wait("nothing is kept") { session.moves.lost }
        #expect(session.moves.all.isEmpty, "\(session.moves.all)")
        // Its picture was of what can't be brought back.
        #expect(session.picture(width: 340) == nil)
        WidgetBox.trustsScriptEvents = false
        session.shown(false)
        try await wait("it is ended unseen") { session.box == nil }
        #expect(session.picture(width: 340) == nil)
        session.shown(true)
        try await wait("it is back") { !session.asleep && session.drawn }
        let again = await session.box?.ask("window.born")
        #expect(again != nil && again != born)
        #expect(!session.moves.lost && session.moves.all.isEmpty)
    }

    /// A tap on nothing is nothing to lose.
    @Test func aTapBesideEverythingLosesNothing() async throws {
        WidgetBox.trustsScriptEvents = true
        defer { WidgetBox.trustsScriptEvents = false }
        let window = try stage()
        defer { strike(window) }
        let (session, _) = try await live("<button id=\"b\">B</button>", key: "beside", in: window)
        defer { session.setLive(false) }
        _ = await session.box?.ask("(b.click(), document.documentElement.click(), 'ok')")
        try await wait("the press is kept") { session.moves.all.count == 1 }
        try await Task.sleep(for: .milliseconds(300))
        #expect(!session.moves.lost && session.moves.all.count == 1)
    }

    /// A script can change its height for ever, and each change moves the chat. Once drawn, the card follows the person's
    /// own doing, and only a few changes besides.
    @Test func aViewCannotKeepMovingTheChat() async throws {
        let window = try stage()
        defer { strike(window) }
        let source = "<div id=\"m\" style=\"height:100px\">m</div><script>setTimeout(() => window.t = setInterval(() => m.style.height = m.style.height === '100px' ? '300px' : '100px', 900), 1500)</script>"
        let (session, _) = try await live(source, key: "restless", in: window)
        defer { session.setLive(false) }
        let around = session.height - 100
        var seen = [session.height]
        for _ in 0 ..< 100 {
            try await Task.sleep(for: .milliseconds(100))
            if let last = seen.last, abs(session.height - last) > 0.5 { seen.append(session.height) }
        }
        #expect(seen.count - 1 >= 1 && seen.count - 1 <= 3, "it moved \(seen.count - 1) times")
        _ = await session.box?.ask("(clearInterval(window.t), m.style.height = '220px', 'x')")
        try await Task.sleep(for: .milliseconds(1800))
        #expect(abs(session.height - around - 220) > 1, "it moved with nobody touching it")
        // Right after a finger, it follows.
        session.box?.moved?(WidgetMove(path: [0], kind: .press, value: ""), false)
        _ = await session.box?.ask("(m.style.height = '240px', 'x')")
        try await wait("it follows the finger") { abs(session.height - around - 240) <= 1 }
    }

    /// The card follows what any finger or key does, not only what is kept to be done again (a drag of its own, a tap in a
    /// shadow root), and what comes of it a while later. None of it counts as something done that can't be kept.
    @Test(arguments: ["pointerdown", "pointermove", "pointerup", "keydown"])
    func aFingerIsAFinger(_ event: String) async throws {
        WidgetBox.trustsScriptEvents = true
        defer { WidgetBox.trustsScriptEvents = false }
        let window = try stage()
        defer { strike(window) }
        let (session, _) = try await live("<div id=\"m\" style=\"height:100px\">m</div>", key: "felt-\(event)", in: window)
        defer { session.setLive(false) }
        let around = session.height - 100
        try await spend(session, around)
        let made = event == "keydown" ? "KeyboardEvent('keydown', { key: 'a', bubbles: true })" : "PointerEvent('\(event)', { bubbles: true, buttons: 1 })"
        _ = await session.box?.ask("(m.dispatchEvent(new \(made)), 'x')")
        _ = await session.box?.ask("(m.style.height = '240px', 'x')")
        try await wait("it follows the finger") { abs(session.height - around - 240) <= 1 }
        try await Task.sleep(for: .milliseconds(1800))
        _ = await session.box?.ask("(m.style.height = '260px', 'x')")
        try await wait("it follows what came of it") { abs(session.height - around - 260) <= 1 }
        #expect(!session.moves.lost && session.moves.all.isEmpty)
    }

    /// Turning the phone is the chat's doing: the heights it brings use up none of the view's own changes.
    @Test func aNewWidthUsesNoneUp() async throws {
        let window = try stage()
        defer { strike(window) }
        let (session, place) = try await live("<div id=\"m\" style=\"height:100px\">m</div>", key: "turned", in: window)
        defer { session.setLive(false) }
        let around = session.height - 100
        try await spend(session, around)
        place.frame.size.width = 300
        _ = await session.box?.ask("(m.style.height = '220px', 'x')")
        try await wait("it stands at this width") { abs(session.height - around - 220) <= 1 }
        try await Task.sleep(for: .milliseconds(1800))
        place.frame.size.width = 340
        _ = await session.box?.ask("(m.style.height = '240px', 'x')")
        try await wait("and back at the first") { abs(session.height - around - 240) <= 1 }
    }

    /// Uses up the changes a view has with nobody touching it.
    private func spend(_ session: WidgetSession, _ around: CGFloat) async throws {
        for height in [140, 160, 180] {
            _ = await session.box?.ask("(m.style.height = '\(height)px', 'x')")
            try await wait("a free change to \(height)") { abs(session.height - around - CGFloat(height)) <= 1 }
        }
        _ = await session.box?.ask("(m.style.height = '200px', 'x')")
        try await Task.sleep(for: .milliseconds(1800))
        #expect(abs(session.height - around - 180) <= 1, "it has a change left")
    }

    /// A view's own style can't make its controls harder to reach than Lantern's (Sonnet asked for 40 points).
    @Test func aViewCannotShrinkItsControls() async throws {
        let box = try #require(await WidgetBox.make(scripts: true))
        box.show("<style>.row button, .segmented button { min-height: 20px; padding: 0 } input[type=range] { height: 20px }</style><div class=\"row\"><button>A</button></div><div class=\"segmented\"><button>B</button></div><input type=\"range\">", style: widgetStyle(.light, textSize: 17))
        let window = try stage()
        defer { strike(window) }
        box.web.frame = CGRect(x: 0, y: 0, width: 340, height: 300)
        window.rootViewController?.view.addSubview(box.web)
        try await wait("it is in") { await box.ask("document.querySelectorAll('button').length") == "2" }
        #expect(await box.ask("[...document.querySelectorAll('button')].every(b => b.getBoundingClientRect().height >= 43.5)") == "true")
        #expect(await box.ask("document.querySelector('input').getBoundingClientRect().height >= 43.5") == "true")
    }

    /// The chat holds its foot still when something in it grows, which would slide a view up from under the finger that
    /// grew it. It stays where it is instead, and what is added comes below.
    @Test func aViewThatGrowsUnderAFingerStaysWhereItIs() async throws {
        let was = WidgetBox.scripts
        WidgetBox.scripts = true
        WidgetBox.trustsScriptEvents = true
        defer { (WidgetBox.scripts, WidgetBox.trustsScriptEvents) = (was, false) }
        let source = "<button id=\"b\">More</button><div id=\"m\"></div><script>b.onclick = () => m.style.height = '160px'</script>"
        let item = AssistantItem(id: "a1", text: "", streaming: false, parts: [ReplyPart(text: "", widget: Widget(done: true, source: source, title: "Grows"))])
        let chat = ScrollView {
            VStack {
                Color.clear.frame(height: 900)
                ReplyView(slot: "grows", item: item)
            }
        }
        .defaultScrollAnchor(.bottom)
        .defaultScrollAnchor(.bottom, for: .sizeChanges)
        .themed()
        .environment(Fixture.chat.model(appVersion: "1"))
        let window = try stage()
        window.rootViewController = UIHostingController(rootView: chat)
        defer { strike(window) }
        let session = WidgetShelf.shared.session("grows/a1#0")
        defer { session.setLive(false) }
        try await wait("it is drawn") { session.drawn }
        try await Task.sleep(for: .milliseconds(800))
        func top(_ view: UIView) -> CGFloat? {
            if let place = view as? WidgetPlace { return place.convert(CGPoint.zero, to: nil).y }
            return view.subviews.lazy.compactMap(top).first
        }
        let before = try #require(top(window))
        let stood = session.height
        _ = await session.box?.ask("b.click()")
        try await wait("it has grown") { session.height > stood + 100 }
        try await Task.sleep(for: .milliseconds(900))
        let after = try #require(top(window))
        #expect(abs(after - before) <= 2, "it moved \(before - after) points up")
    }

    @Test func otherWordsForgetWhatWasDone() async throws {
        WidgetBox.trustsScriptEvents = true
        defer { WidgetBox.trustsScriptEvents = false }
        let window = try stage()
        defer { strike(window) }
        let (session, _) = try await live(Self.controls, key: "other", in: window)
        defer { session.setLive(false) }
        _ = await session.box?.ask(Self.work)
        try await wait("all is kept") { session.moves.all.count >= Self.kept.count }
        // A new look is the same view.
        session.show(.init(source: Self.controls, done: true, style: "body{color:red}", textSize: 17))
        try await wait("it is drawn again") { session.drawn }
        #expect(session.moves.all == Self.kept)
        #expect(await session.box?.ask(Self.reads) == "7,7,2,true,b")
        session.reload()
        #expect(session.moves.all.isEmpty)
    }

    @Test(arguments: ["<script>nothing()</script>", "<script>let = </script>", "<button id=\"b\">Go</button><script>b.onclick = () => nothing(); setTimeout(() => b.click(), 50)</script>", "sample"])
    func aViewWhoseScriptFailsSaysSo(_ script: String) async throws {
        let window = try stage()
        defer { strike(window) }
        let (session, _) = try await live(script == "sample" ? WidgetSamples.broken.source : "<p>here</p>" + script, key: "fails\(script.count)", in: window)
        defer { session.setLive(false) }
        try await wait("it says so") { session.failed }
    }

    @Test func aViewWhoseScriptWorksDoesNotSayItFailed() async throws {
        let window = try stage()
        defer { strike(window) }
        let (session, _) = try await live(Self.controls, key: "works", in: window)
        defer { session.setLive(false) }
        try await Task.sleep(for: .milliseconds(700))
        #expect(!session.failed)
    }

    /// A finger on a page stuck in a loop would wait with it, and the chat couldn't be scrolled from there.
    @Test func aViewThatHangsStopsTakingTouchesBeforeItIsEnded() async throws {
        let window = try stage()
        defer { strike(window) }
        let (session, _) = try await live("<p>here</p><script>setTimeout(() => { for (;;) {} }, 1500)</script>", key: "hangs", in: window)
        defer { session.setLive(false) }
        try await wait("touches go past it") { session.box?.web.isUserInteractionEnabled == false }
        #expect(!session.stopped)
        try await wait("it is ended") { session.stopped }
        #expect(session.box == nil)
    }
}
