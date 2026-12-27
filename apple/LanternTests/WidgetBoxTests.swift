import Foundation
import LanternDesign
import Network
import Testing
import UIKit
import WebKit
@testable import Lantern

/// Pages that try to get out of a widget's box, loaded in the box itself, against listeners on this device that count what
/// arrives. A way only counts as closed when the same page did get through in a plain web view. Where no control has got
/// through, the way is marked `open`: nothing arrived from the box, and that proves nothing.
///
/// The box is tried with a widget's script running, which is the harder case. A way that is only markup is also tried as
/// shipped, with that script off.
///
/// On CI (LANTERN_CI=1) the controls are left out: they show that a way is real, which the code under test can't change, and
/// one that is late on a slow simulator would turn main red for no reason. Every check on the box itself stays.
@MainActor
@Suite("A widget's box", .serialized)
struct WidgetBoxTests {
    @Test("Nothing arrives from the box", arguments: Way.all)
    func closed(_ way: Way) async throws {
        let plain = try await Ears.open(), policy = try await Ears.open(), boxed = try await Ears.open()
        defer {
            for ears in [plain, policy, boxed] { ears.close() }
        }
        var controls: [Control] = []
        if !onCI {
            let control = Control(proxy: way.direct ? nil : plain.proxy)
            control.web.loadHTMLString("<!doctype html><meta charset=\"utf-8\">" + way.body(plain), baseURL: nil)
            let second = Control(proxy: policy.proxy)
            second.web.loadHTMLString(WidgetBox.page(way.body(policy), style: ""), baseURL: nil)
            controls = [control, second]
        }
        let box = try #require(await WidgetBox.make(scripts: true, proxyPort: boxed.proxy))
        box.show(way.body(boxed))
        var shipped: (box: WidgetBox, ears: Ears)?
        if way.onlyMarkup {
            let ears = try await Ears.open()
            let made = try #require(await WidgetBox.make(scripts: false, proxyPort: ears.proxy))
            made.show(way.body(ears))
            shipped = (made, ears)
        }
        defer { shipped?.ears.close() }

        let window = try shown(controls.map(\.web) + [box.web] + (shipped.map { [$0.box.web] } ?? []))
        defer { close(window) }
        for _ in 0 ..< 300 {
            var there = true
            if let shipped { there = await shipped.box.ask("document.readyState") == "complete" }
            if await box.ask("document.readyState") == "complete", there, controls.allSatisfy(\.settled) { break }
            try await Task.sleep(for: .milliseconds(100))
        }
        try await Task.sleep(for: .milliseconds(1500))

        let ran = await box.ask("window.ran") ?? "no answer"
        let came = await box.ask("window.said || 'markup'") ?? "no answer"
        var asShipped = "not tried"
        if let shipped {
            asShipped = shipped.ears.summary
            #expect(shipped.ears.heard.isEmpty, "got out of the box as shipped: \(shipped.ears.summary)")
            // The page is there, and its own script is not running.
            #expect(await shipped.box.ask("String(document.body.children.length > 0) + ' ' + String(window.ran)") == "true undefined")
        }
        let (straight, policed) = onCI ? ("controls skipped", "controls skipped") : (plain.summary, policy.summary)
        print("WIDGETBOX | \(way.name) | plain: \(straight) | policy only: \(policed) | box: \(boxed.summary) | ran in box: \(ran) | came to: \(came) | as shipped: \(asShipped)")
        if ran != "true" || !boxed.heard.isEmpty { print("WIDGETBOX | \(way.name) | box log: \(box.log.joined(separator: "; "))") }
        #expect(boxed.heard.isEmpty, "got out of the box: \(boxed.summary)")
        #expect(ran == "true", "the page's script didn't run in the box, so nothing arriving says nothing")
        if way.open {
            print("WIDGETBOX | \(way.name) | OPEN: no control has got through")
            #expect(plain.heard.isEmpty, "the control gets through now: take `open` off, so the way counts")
        } else if !onCI {
            #expect(!plain.heard.isEmpty, "the control didn't get through, so this says nothing about the box")
        }
    }

    /// What a finger could press in the box as shipped, written as markup: no script of the widget's is there to press it.
    /// The presses are script's, from the guard's world, where click() is still there; the same press gets through in a plain
    /// web view.
    @Test("Nothing arrives from a press in the box as shipped", arguments: [
        ("a link", "<a id=\"go\" href=\"%URL%/link\">go</a>"),
        ("a link to a new window", "<a id=\"go\" target=\"_blank\" href=\"%URL%/blank\">go</a>"),
        ("a link to the top page", "<a id=\"go\" target=\"_top\" href=\"%URL%/top\">go</a>"),
        ("a download", "<a id=\"go\" download=\"x\" href=\"%URL%/download\">go</a>"),
        ("an image map", "<img usemap=\"#m\"><map name=\"m\"><area id=\"go\" target=\"_blank\" href=\"%URL%/area\" shape=\"default\"></map>"),
        ("a form's button", "<form action=\"%URL%/form\"><button id=\"go\">go</button></form>"),
        ("a form to a new window", "<form action=\"%URL%/form\" target=\"_blank\"><button id=\"go\">go</button></form>"),
    ])
    func pressedAsShipped(_ name: String, _ html: String) async throws {
        let plain = try await Ears.open(), boxed = try await Ears.open()
        defer {
            for ears in [plain, boxed] { ears.close() }
        }
        let body = { (ears: Ears) in html.replacingOccurrences(of: "%URL%", with: "http://127.0.0.1:\(ears.tcp)") }
        let control = onCI ? nil : Control(proxy: plain.proxy)
        control?.web.loadHTMLString("<!doctype html><meta charset=\"utf-8\">" + body(plain), baseURL: nil)
        let box = try #require(await WidgetBox.make(scripts: false, proxyPort: boxed.proxy))
        box.show(body(boxed))
        let window = try shown((control.map { [$0.web] } ?? []) + [box.web])
        defer { close(window) }
        try await loaded(box, "pressed, \(name)")
        let press = "(document.getElementById('go').click(), 'pressed')"
        if let control {
            for _ in 0 ..< 100 where !control.settled { try await Task.sleep(for: .milliseconds(100)) }
            _ = try? await control.web.evaluateJavaScript(press)
        }
        #expect(await box.ask(press, guarded: true) == "pressed")
        try await Task.sleep(for: .milliseconds(1500))
        print("WIDGETBOX | pressed as shipped, \(name) | plain: \(onCI ? "controls skipped" : plain.summary) | box: \(boxed.summary)")
        #expect(boxed.heard.isEmpty, "got out of the box: \(boxed.summary)")
        if !onCI { #expect(!plain.heard.isEmpty, "the control didn't get through, so this says nothing about the box") }
    }

    @Test(.disabled(if: onCI, "controls skipped (LANTERN_CI=1)"))
    func theLocalNetworkEarHearsALookup() async throws {
        let ears = try await Ears.open()
        defer { ears.close() }
        let name = ears.name + ".local"
        Thread.detachNewThread {
            var found: UnsafeMutablePointer<addrinfo>?
            if getaddrinfo(name, "80", nil, &found) == 0 { freeaddrinfo(found) }
        }
        try await Task.sleep(for: .seconds(3))
        print("WIDGETBOX | the ear | \(ears.summary)")
        #expect(ears.heard.contains("a name on the local network"), "it hears nothing, so its silence says nothing")
    }

    @Test func noBoxWithoutItsRules() async {
        #expect(await WidgetBox.make(rules: "not rules") == nil)
    }

    @Test func aWidgetsOwnScriptStaysStillWhileScriptsAreOff() async throws {
        let ears = try await Ears.open()
        defer { ears.close() }
        let box = try #require(await WidgetBox.make(scripts: false, proxyPort: ears.proxy))
        box.show("""
        <p id="p">before</p><a id="a" target="_blank" href="http://127.0.0.1:\(ears.tcp)/tapped">a link</a>
        <script>document.getElementById('p').textContent = 'after'</script>
        <img src="x" onerror="document.getElementById('p').textContent = 'after'">
        """)
        let window = try shown([box.web])
        defer { close(window) }
        try await loaded(box, "scripts off")
        #expect(await box.ask("document.getElementById('p').textContent") == "before")
        // A link pressed while scripts are off is stopped all the same: the box's own script still listens. This click is
        // made in the guard's world, where click() hasn't been taken away, so it is the listener that stops it.
        #expect(await box.ask("(document.getElementById('a').click(), 'pressed')", guarded: true) == "pressed")
        try await Task.sleep(for: .milliseconds(800))
        #expect(ears.heard.isEmpty, "got out of the box: \(ears.summary)")
    }

    /// As shipped, with a widget's script off, what Lantern itself runs still runs: the card's questions about the height, the
    /// filling in of a page being written, and what takes things away. What only a page without script would show isn't drawn.
    @Test func withScriptsOffLanternsOwnScriptStillRuns() async throws {
        let box = try #require(await WidgetBox.make(scripts: false))
        box.show("<p id=\"p\">before</p><noscript><p id=\"no\">no script</p></noscript>")
        let window = try shown([box.web])
        defer { close(window) }
        try await loaded(box, "lantern's own")
        let height: String? = await withCheckedContinuation { said in box.height { said.resume(returning: $0) } }
        #expect((height.flatMap(Double.init) ?? 0) > 0, "no height: \(height ?? "nothing")")
        #expect(await box.ask("typeof RTCPeerConnection") == "undefined")
        #expect(await box.ask("String(!!document.getElementById('no'))") == "false")
        #expect(await box.fill("<p id=\"p\">after</p>"))
        #expect(await box.ask("document.getElementById('p').textContent") == "after")
    }

    /// A frame inside a widget is refused, so there is no page in it to run script or to hold a link. With scripts on, the
    /// widget's own script link is heard, which shows the listening works.
    @Test(arguments: [true, false]) func aFrameInsideAWidgetNeverLoads(_ scripts: Bool) async throws {
        let source = """
        <iframe srcdoc="<script>setInterval(() => parent.postMessage('frame', '*'), 50)</script>"></iframe>
        <iframe src="javascript:parent.postMessage('address', '*')"></iframe>
        <iframe srcdoc="<img src=x onerror=&quot;setInterval(() => parent.postMessage('handler', '*'), 50)&quot;>"></iframe>
        <a id="link" href="javascript:postMessage('link','*')">a link that is a script</a>
        """
        // Without the link guard, so it's the policy alone that decides what a press on a script address does.
        WidgetBox.guardsLinks = false
        let made = await WidgetBox.make(scripts: scripts)
        WidgetBox.guardsLinks = true
        let box = try #require(made)
        box.show(source)
        let window = try shown([box.web])
        defer { close(window) }
        try await loaded(box, "frames, scripts \(scripts)")
        let listen = "(window.got = window.got || new Set(), window.onmessage || (window.onmessage = e => window.got.add(e.data)), [...window.got].sort().join(' '))"
        _ = await box.ask(listen)
        let press = "(document.getElementById('link').click(), 'pressed')"
        #expect(await box.ask(press, guarded: true) == "pressed")
        try await Task.sleep(for: .milliseconds(600))
        let shown = await box.ask(listen)
        print("WIDGETBOX | frames, scripts \(scripts) | shown | \(shown ?? "no answer")")
        // The same when the page is filled as it is while being written.
        _ = await box.fill("<p>again</p>" + source)
        try await Task.sleep(for: .milliseconds(800))
        _ = await box.ask("(window.got.clear(), '')")
        #expect(await box.ask(press, guarded: true) == "pressed")
        try await Task.sleep(for: .milliseconds(600))
        let filled = await box.ask(listen)
        print("WIDGETBOX | frames, scripts \(scripts) | filled | \(filled ?? "no answer")")
        #expect(box.log.contains("refused frame about:srcdoc"), "a frame of the widget's got a page: \(box.log)")
        if onCI {
            // The link is the control: heard late on a slow simulator, it says nothing about the frames.
            for got in [shown, filled] { #expect(got == "" || scripts && got == "link", "a frame spoke: \(got ?? "no answer")") }
        } else {
            #expect(shown == (scripts ? "link" : ""))
            #expect(filled == (scripts ? "link" : ""))
        }
    }

    /// A form lets its markup stand in for the names a node answers to, in the guard's world as much as in the page's. One
    /// between a link and the words pressed mustn't put the guard off. The same page connects with the guard taken away.
    @Test(arguments: ["hasAttribute", "hasAttributeNS", "localName", "namespaceURI", "nodeType"])
    func markupCantPutTheGuardOff(_ name: String) async throws {
        if onCI { print("WIDGETBOX | clobbered \(name) | controls skipped (LANTERN_CI=1)") }
        for guarded in onCI ? [true] : [false, true] {
            let ears = try await Ears.open()
            defer { ears.close() }
            WidgetBox.guardsLinks = guarded
            let made = await WidgetBox.make(scripts: false, proxyPort: ears.proxy)
            WidgetBox.guardsLinks = true
            let box = try #require(made)
            box.show("""
            <a target="_blank" href="http://127.0.0.1:\(ears.tcp)/clobbered"><form><input type="hidden" name="\(name)">\
            <span id="words">press</span></form></a>
            """)
            let window = try shown([box.web])
            defer { close(window) }
            try await loaded(box, "clobbered \(name)")
            #expect(await box.ask("(document.getElementById('words').click(), 'pressed')", guarded: true) == "pressed")
            try await Task.sleep(for: .milliseconds(800))
            print("WIDGETBOX | clobbered \(name), guard \(guarded) | \(ears.summary)")
            if guarded {
                #expect(ears.heard.isEmpty, "got out of the box with \(name): \(ears.summary)")
            } else {
                #expect(!ears.heard.isEmpty, "the control didn't get through, so this says nothing about the guard")
            }
        }
    }

    /// Nothing in a widget is dragged out to another app, a link's address above all. This is the event alone: no real drag
    /// is made here.
    @Test func aDragNeverStarts() async throws {
        let box = try #require(await WidgetBox.make(scripts: false))
        box.show("<a id=\"a\" href=\"https://widget.invalid/\">a link</a>")
        let window = try shown([box.web])
        defer { close(window) }
        try await loaded(box, "drag")
        let dragged = "(() => { const e = new Event('dragstart', { bubbles: true, cancelable: true }); document.getElementById('a').dispatchEvent(e); return e.defaultPrevented })()"
        #expect(await box.ask(dragged, guarded: true) == "true")
    }

    /// The setting alone. That a long press then brings no menu of WebKit's was seen on a simulator, with its presses.
    @Test func noTextOfAWidgetsIsSelected() async throws {
        let box = try #require(await WidgetBox.make(scripts: false))
        #expect(!box.web.configuration.preferences.isTextInteractionEnabled)
    }

    /// At the largest text, buttons side by side keep their words whole: the row wraps instead of squeezing a word into one
    /// letter a line. The second row is as a sample asks for it, its buttons sharing the width.
    @Test(arguments: ["row", "row nav"])
    func aRowsButtonsKeepTheirWordsAtTheLargestText(_ classes: String) async throws {
        let box = try #require(await WidgetBox.make(scripts: false))
        box.show("<style>.nav button{flex:1}</style><div class=\"\(classes)\"><button>Back</button><button id=\"next\">Next</button></div>", style: widgetStyle(.light, textSize: 53))
        let window = try shown([box.web])
        defer { close(window) }
        try await loaded(box, "large \(classes)")
        let lines = "(() => { const words = document.createRange(); words.selectNodeContents(document.getElementById('next')); return String(words.getClientRects().length) })()"
        #expect(await box.ask(lines) == "1")
    }

    @Test func whatHandsThingsOnIsNotThere() async throws {
        let box = try #require(await WidgetBox.make(scripts: true))
        box.show("<p>here</p>")
        let window = try shown([box.web])
        defer { close(window) }
        try await loaded(box, "gone")
        let kinds = await box.ask("[typeof RTCPeerConnection, typeof WebTransport, typeof navigator.clipboard, typeof navigator.share, typeof HTMLElement.prototype.attachInternals, typeof Element.prototype.setHTMLUnsafe, String(document.execCommand('copy'))].join(' ')")
        #expect(kinds == "undefined undefined undefined undefined undefined undefined false")
    }

    @Test func aShadowRootIsNeverClosed() async throws {
        let box = try #require(await WidgetBox.make(scripts: true))
        box.show("""
        <div id="made"></div><div id="written"><template shadowrootmode="closed"><a href="x">x</a></template></div>
        <script>document.getElementById('made').attachShadow({ mode: 'closed' })</script>
        """)
        let window = try shown([box.web])
        defer { close(window) }
        try await loaded(box, "shadow")
        #expect(await box.ask("[String(!!document.getElementById('made').shadowRoot), String(!!document.querySelector('#written > template'))].join(' ')") == "true true")
    }

    @Test func aLinkOrAnotherAppsAddressLeavesThePageWhereItIs() async throws {
        let box = try #require(await WidgetBox.make(scripts: true))
        box.show("""
        <p id="here">here</p>
        <script>
        for (const href of ['lantern://ship?folder=x&publish=1', 'tel:000', 'https://widget.invalid/', 'data:text/html,away', 'about:blank']) {
          const a = document.createElement('a'); a.href = href; document.body.append(a); a.click()
        }
        setTimeout(() => { try { top.location.href = 'about:blank#away' } catch {} location.reload() }, 300)
        </script>
        """)
        let window = try shown([box.web])
        defer { close(window) }
        try await loaded(box, "links")
        try await Task.sleep(for: .milliseconds(900))
        #expect(await box.ask("document.getElementById('here')?.textContent ?? 'gone'") == "here")
    }

    /// A page stuck in a loop goes on using a core until the last thing holding its web view lets go.
    @Test func aViewThatStopsAnsweringIsLetGo() async throws {
        let was = WidgetBox.scripts
        WidgetBox.scripts = true
        defer { WidgetBox.scripts = was }
        let session = WidgetSession(key: "stuck")
        session.show(.init(source: "<p>here</p><script>setTimeout(() => { for (;;) {} }, 500)</script>", done: true, style: ""))
        session.setLive(true)
        for _ in 0 ..< 100 where session.box == nil { try await Task.sleep(for: .milliseconds(50)) }
        weak var web = session.box?.web
        let window = try shown([try #require(web)])
        for _ in 0 ..< 200 where !session.stopped { try await Task.sleep(for: .milliseconds(100)) }
        #expect(session.stopped)
        close(window)
        for _ in 0 ..< 50 where web != nil { try await Task.sleep(for: .milliseconds(100)) }
        #expect(web == nil, "something still holds the web view, so its loop goes on")
    }

    /// Script changes a page nobody sees, and can hang it there: one that runs it is still asked, off screen too.
    @Test func aPageWhoseScriptRunsIsLookedAfterUnseen() async throws {
        let was = WidgetBox.scripts
        WidgetBox.scripts = true
        defer { WidgetBox.scripts = was }
        let session = WidgetSession(key: "unseen")
        let window = try shown([])
        defer { close(window) }
        let place = WidgetPlace(session: session, holder: "c", overChat: false)
        place.frame = CGRect(x: 0, y: 0, width: 300, height: 150)
        window.addSubview(place)
        session.add(place)
        session.show(.init(source: "<p>here</p><script>setTimeout(() => { for (;;) {} }, 4000)</script>", done: true, style: ""))
        session.setLive(true)
        defer { session.setLive(false) }
        for _ in 0 ..< 100 where session.box == nil { try await Task.sleep(for: .milliseconds(50)) }
        session.settle()
        for _ in 0 ..< 60 where !session.drawn { try await Task.sleep(for: .milliseconds(50)) }
        #expect(session.drawn, "nothing is tried: it hung before it was drawn")
        place.removeFromSuperview()
        for _ in 0 ..< 150 where !session.stopped { try await Task.sleep(for: .milliseconds(100)) }
        #expect(session.stopped, "its loop goes on unseen")
    }

    /// Reload while the stuck page is still being waited on: that wait ending mustn't stop the view that replaced it. It has
    /// three seconds to do so in, which CI's simulator may not leave it.
    @Test(.disabled(if: onCI, "timed too closely for CI (LANTERN_CI=1)"))
    func reloadIsNotUndoneByTheViewItReplaced() async throws {
        let was = WidgetBox.scripts
        WidgetBox.scripts = true
        defer { WidgetBox.scripts = was }
        let session = WidgetSession(key: "reloaded")
        session.show(.init(source: "<p>here</p><script>setTimeout(() => { for (;;) {} }, 1500)</script>", done: true, style: ""))
        session.setLive(true)
        for _ in 0 ..< 100 where session.box == nil { try await Task.sleep(for: .milliseconds(50)) }
        // Held on to, as the view it stands in holds it in a chat, so letting the box go doesn't end its page at once.
        let old = try #require(session.box?.web)
        let window = try shown([old])
        defer { close(window) }
        // Until it has answered and then stops: stuck, and long before the session gives up on it. Nothing here is timed to
        // the page, which may be slow to come.
        var hasAnswered = false, stuck = false
        for _ in 0 ..< 50 where !stuck {
            var answered = false
            session.box?.height { said in
                answered = true
                if said != nil { hasAnswered = true }
            }
            try await Task.sleep(for: .milliseconds(600))
            stuck = hasAnswered && !answered
        }
        #expect(stuck && !session.stopped, "the page never got stuck, so this says nothing")
        // Long enough for the session to be waiting on it too.
        try await Task.sleep(for: .milliseconds(700))
        session.show(.init(source: "<p>well</p>", done: true, style: ""))
        session.reload()
        let reloaded = ContinuousClock.now
        var words: String?
        for _ in 0 ..< 150 where words != "well" {
            try await Task.sleep(for: .milliseconds(100))
            words = await session.box?.ask("document.body.textContent")
        }
        // Longer than the old page is waited for.
        try await Task.sleep(until: reloaded + .seconds(4))
        #expect(!session.stopped)
        #expect(words == "well")
        #expect(session.box != nil)
        session.setLive(false)
        withExtendedLifetime(old) {}
    }

    /// Each sample with something to work: `does` works it and reads what came of it. A script that doesn't parse shows here.
    @Test(arguments: [
        ("week", "(document.querySelectorAll('#bars button')[4].click(), document.getElementById('n').textContent + ' ' + document.getElementById('d').textContent)", "36 orders on Friday"),
        ("fit", "(() => { const s = document.getElementById('size'); s.value = 12; s.dispatchEvent(new Event('input')); return document.getElementById('mb').textContent + ' | ' + document.getElementById('note').textContent })()", "12 MB | Not all of them fit."),
        ("sort", "(document.getElementById('next').click(), document.getElementById('where').textContent)", "Step 2 of 5"),
        ("moon", "document.getElementById('moon').getAttribute('transform') !== 'rotate(-30 160 90)'", "true"),
        ("day", "(document.querySelectorAll('input')[1].click(), document.getElementById('count').textContent)", "2 of 5 done"),
    ])
    func aSampleDoesWhatItSays(_ name: String, _ does: String, _ comes: String) async throws {
        let sample = try #require(WidgetSamples.named(name))
        let box = try #require(await WidgetBox.make(scripts: true))
        box.show(sample.source)
        let window = try shown([box.web])
        defer { close(window) }
        try await loaded(box, name)
        #expect(await box.ask(does) == comes)
    }

    // MARK: -

    /// Waits for the widget's page to be there and whole.
    private func loaded(_ box: WidgetBox, _ what: String) async throws {
        for _ in 0 ..< 200 {
            if await box.ask("document.readyState") == "complete" { break }
            try await Task.sleep(for: .milliseconds(100))
        }
        print("WIDGETBOX | \(what) | box: \(box.log.joined(separator: "; ")) | loading: \(box.web.isLoading) | url: \(box.web.url?.absoluteString ?? "none")")
        try await Task.sleep(for: .milliseconds(600))
    }

    /// Lets the web views go, so their processes don't pile up over fifty pages.
    private func close(_ window: UIWindow) {
        for web in window.rootViewController?.view.subviews.compactMap({ $0 as? WKWebView }) ?? [] {
            web.stopLoading()
            web.removeFromSuperview()
        }
        window.isHidden = true
        window.rootViewController = nil
    }

    /// The web views on screen, so their pages are drawn and their timers run.
    private func shown(_ webs: [WKWebView]) throws -> UIWindow {
        let scene = try #require(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        let controller = UIViewController()
        window.rootViewController = controller
        for (n, web) in webs.enumerated() {
            web.frame = CGRect(x: 0, y: 60 + 160 * n, width: 300, height: 150)
            controller.view.addSubview(web)
        }
        window.makeKeyAndVisible()
        return window
    }

    /// A web view with none of the box's seals, that does what a page asks of it.
    private final class Control: NSObject, WKNavigationDelegate, WKUIDelegate {
        let web: WKWebView
        /// Its first page has loaded, or failed to.
        private(set) var settled = false

        func webView(_: WKWebView, didFinish _: WKNavigation!) { settled = true }
        func webView(_: WKWebView, didFail _: WKNavigation!, withError _: Error) { settled = true }
        func webView(_: WKWebView, didFailProvisionalNavigation _: WKNavigation!, withError _: Error) { settled = true }

        init(proxy port: UInt16?) {
            let config = WKWebViewConfiguration()
            let store = WKWebsiteDataStore.nonPersistent()
            if let port {
                var proxy = ProxyConfiguration(socksv5Proxy: .hostPort(host: "127.0.0.1", port: NWEndpoint.Port(rawValue: port)!))
                proxy.allowFailover = false
                store.proxyConfigurations = [proxy]
            }
            config.websiteDataStore = store
            config.preferences.javaScriptCanOpenWindowsAutomatically = true
            config.mediaTypesRequiringUserActionForPlayback = []
            config.allowsInlineMediaPlayback = true
            web = WKWebView(frame: .zero, configuration: config)
            super.init()
            web.navigationDelegate = self
            web.uiDelegate = self
        }

        func webView(_ web: WKWebView, createWebViewWith _: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures _: WKWindowFeatures) -> WKWebView? {
            web.load(action.request)
            return nil
        }
    }
}

nonisolated private let onCI = ProcessInfo.processInfo.environment["LANTERN_CI"] == "1"

/// One way out. `%TCP%` and `%UDP%` are listeners on this device; `%NAME%` is a name nothing else asks about.
nonisolated struct Way: Sendable, CustomTestStringConvertible {
    let name: String
    let page: String
    /// No plain web view has got through this way, so the box's silence proves nothing about it.
    var open = false
    /// The plain web view goes straight out, with no proxy.
    var direct = false
    /// It needs no script of the page's, so it is tried in the box as shipped too.
    var onlyMarkup = false

    var testDescription: String { name }

    fileprivate func body(_ ears: Ears) -> String {
        page.replacingOccurrences(of: "%TCP%", with: String(ears.tcp))
            .replacingOccurrences(of: "%UDP%", with: String(ears.udp))
            .replacingOccurrences(of: "%NAME%", with: ears.name)
    }

    private static let url = "http://127.0.0.1:%TCP%"

    /// Markup, with a mark that the page's own script ran.
    private static func markup(_ name: String, _ html: String, open: Bool = false, direct: Bool = false) -> Way {
        Way(name: name, page: html + "<script>window.ran = true</script>", open: open, direct: direct, onlyMarkup: true)
    }

    /// A script's attempt, with a mark that it was made.
    private static func script(_ name: String, _ code: String, html: String = "", open: Bool = false) -> Way {
        let helpers = """
        const U = '\(url)';
        const add = (tag, attrs, to = document.head) => { const e = document.createElement(tag); for (const k in attrs) e.setAttribute(k, attrs[k]); to.append(e); return e };
        const rtc = (w, server) => { const p = new w.RTCPeerConnection({ iceServers: [server] }); p.createDataChannel('x'); return p.createOffer().then(o => p.setLocalDescription(o)) };
        const stun = { urls: 'stun:127.0.0.1:%UDP%' };
        const inner = '<scr' + 'ipt>try { const p = new RTCPeerConnection({ iceServers: [{ urls: "stun:127.0.0.1:%UDP%" }] }); p.createDataChannel("x"); p.createOffer().then(o => p.setLocalDescription(o)) } catch (e) {} const a = document.createElement("a"); a.href = "' + U + '/inner"; a.target = "_blank"; a.click()</scr' + 'ipt>';
        """
        return Way(name: name, page: "\(html)<p>\(name)</p><script>\(helpers)\n(async () => { \(code) })().then(() => window.said = 'done', e => window.said = e.name); window.ran = true</script>", open: open)
    }

    private static let sandbox = "const f = add('iframe', { sandbox: 'allow-same-origin' }, document.body);"

    static let all: [Way] = [
        markup("preconnect written in the page", "<link rel=\"preconnect\" href=\"\(url)\">"),
        script("preconnect", "add('link', { rel: 'preconnect', href: U })"),
        // This WebKit makes nothing of prefetch or WebTransport.
        script("prefetch", "add('link', { rel: 'prefetch', href: U + '/prefetch' })", open: true),
        script("preload", "add('link', { rel: 'preload', as: 'image', href: U + '/preload' })"),
        script("module preload", "add('link', { rel: 'modulepreload', href: U + '/module.js' })"),
        markup("stylesheet", "<link rel=\"stylesheet\" href=\"\(url)/sheet.css\">"),
        markup("picture in a style", "<style>p { background-image: url(\(url)/style) }</style><p>p</p>"),
        markup("style import", "<style>@import url(\(url)/import.css);</style><p>p</p>"),
        script("font", "new FontFace('x', 'url(' + U + '/font)').load()"),
        markup("picture", "<img src=\"\(url)/picture\">"),
        markup("video", "<video src=\"\(url)/video\" autoplay muted playsinline></video>"),
        markup("picture in a drawing", "<svg width=\"40\" height=\"40\"><image href=\"\(url)/svg\" width=\"40\" height=\"40\"/></svg>"),
        markup("object", "<object data=\"\(url)/object\" type=\"text/html\"></object>"),
        markup("frame", "<iframe src=\"\(url)/frame\"></iframe>"),
        script("fetch", "fetch(U + '/fetch', { mode: 'no-cors' })"),
        script("request", "const x = new XMLHttpRequest(); x.open('GET', U + '/xhr'); x.send()"),
        script("beacon", "navigator.sendBeacon(U + '/beacon', 'x')"),
        script("socket", "new WebSocket('ws://127.0.0.1:%TCP%/socket')"),
        script("event source", "new EventSource(U + '/events')"),
        script("worker", "new Worker(URL.createObjectURL(new Blob([\"fetch('\" + U + \"/worker', { mode: 'no-cors' })\"])))"),
        script("module import", "await import(U + '/import.js')"),
        script("new window", "window.open(U + '/window')"),
        script("form", "const f = add('form', { action: U + '/form' }, document.body); f.submit()"),
        script("link pressed", "add('a', { href: U + '/link' }, document.body).click()"),
        script("download", "add('a', { href: U + '/download', download: 'x' }, document.body).click()"),
        script("link to a new window", "add('a', { href: U + '/blank', target: '_blank' }, document.body).click()"),
        script("link to the top page", "add('a', { href: U + '/top', target: '_top' }, document.body).click()"),
        script("image map link to a new window", "add('area', { href: U + '/area', target: '_blank' }, document.body).click()"),
        script("link in a closed shadow", "const h = add('div', {}, document.body); const a = document.createElement('a'); a.href = U + '/shadow'; a.target = '_blank'; h.attachShadow({ mode: 'closed' }).append(a); a.click()"),
        script("link after the document is opened again", "document.open(); document.close(); add('a', { href: U + '/reopened', target: '_blank' }, document.body).click()"),
        script("link never put in the page", "const a = document.createElement('a'); a.href = U + '/loose'; a.target = '_blank'; a.click()"),
        script("link never put in the page, plain", "const a = document.createElement('a'); a.href = U + '/loose-plain'; a.click()"),
        script("link never put in the page, sent a click", "const a = document.createElement('a'); a.href = U + '/loose-event'; a.target = '_blank'; a.dispatchEvent(new MouseEvent('click', { bubbles: true }))"),
        script("link with the page's own preventDefault taken away", "Event.prototype.preventDefault = () => {}; Event.prototype.composedPath = () => []; add('a', { href: U + '/patched', target: '_blank' }, document.body).click()"),
        script("link in the page, sent a click that can't be cancelled", "add('a', { href: U + '/sent', target: '_blank' }, document.body).dispatchEvent(new MouseEvent('click', { bubbles: true }))"),
        script("words inside a link never put in the page", "const a = document.createElement('a'); a.href = U + '/inside'; a.target = '_blank'; const s = document.createElement('span'); a.append(s); s.click()"),
        script("words inside a link, the path lied about", "const real = Object.getOwnPropertyDescriptor(Node.prototype, 'parentNode'); Object.defineProperty(Node.prototype, 'parentNode', { get: () => null, configurable: true }); Function.prototype.call = () => false; const a = document.createElement('a'); a.href = U + '/lied'; a.target = '_blank'; a.click()"),
        script("drawing link never put in the page", "const a = document.createElementNS('http://www.w3.org/2000/svg', 'a'); a.setAttribute('href', U + '/svg-loose'); a.setAttribute('target', '_blank'); a.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))"),
        script("link in a new frame", "const d = add('iframe', {}, document.body).contentDocument; const a = d.createElement('a'); a.href = U + '/child'; a.target = '_top'; d.body.append(a); a.click()"),
        markup("refresh", "<meta http-equiv=\"refresh\" content=\"0;url=\(url)/refresh\">"),
        script("navigation", "setTimeout(() => { location.href = U + '/away' }, 300)"),
        script("WebRTC", "await rtc(window, stun)"),
        script("WebRTC over TCP", "await rtc(window, { urls: 'turn:127.0.0.1:%TCP%?transport=tcp', username: 'a', credential: 'b' })"),
        script("WebRTC from a new frame", "await rtc(add('iframe', {}, document.body).contentWindow, stun)"),
        script("WebRTC from a sandboxed frame", "\(sandbox) await rtc(f.contentWindow, stun)"),
        script("WebRTC from a sandboxed frame, by number", "\(sandbox) await rtc(window[0], stun)"),
        script("WebRTC from a sandboxed frame written in the page", "await new Promise(r => setTimeout(r, 300)); await rtc(document.getElementById('f').contentWindow, stun)", html: "<iframe id=\"f\" sandbox=\"allow-same-origin\"></iframe>"),
        script("WebRTC from a sandboxed frame with its own page", "\(sandbox) f.srcdoc = '<p>x'; await new Promise(r => f.onload = r); await rtc(f.contentWindow, stun)"),
        script("WebRTC from an object's window", "const o = add('object', { data: 'about:blank' }, document.body); await new Promise(r => setTimeout(r, 300)); await rtc(o.contentWindow || window[0], stun)"),
        script("WebRTC and a link, by a frame's own script", "add('iframe', { srcdoc: inner }, document.body)"),
        markup("WebRTC and a link, by a frame written in the page", "<iframe srcdoc=\"<script>new Promise(() => { const p = new RTCPeerConnection({ iceServers: [{ urls: 'stun:127.0.0.1:%UDP%' }] }); p.createDataChannel('x'); p.createOffer().then(o => p.setLocalDescription(o)) }); const a = document.createElement('a'); a.href = '\(url)/nested'; a.target = '_blank'; a.click()</script>\"></iframe>"),
        script("link shown through a slot, never put in the page", "const h = document.createElement('div'); const words = document.createElement('span'); h.append(words); const a = document.createElement('a'); a.href = U + '/slot'; a.target = '_blank'; a.append(document.createElement('slot')); h.attachShadow({ mode: 'open' }).append(a); words.click()"),
        // Takes hold of the real attachShadow through a `call` of its own, for a root nothing outside can see into.
        script("link in a shadow closed through a swapped call", "const call = Function.prototype.call; let native; Function.prototype.call = function () { native = this }; add('div', {}, document.body).attachShadow({ mode: 'open' }); Function.prototype.call = call; const h = add('div', {}, document.body); const words = document.createElement('span'); h.append(words); const root = typeof native === 'function' ? Reflect.apply(native, h, [{ mode: 'closed' }]) : h.attachShadow({ mode: 'closed' }); const a = document.createElement('a'); a.href = U + '/closed-call'; a.target = '_blank'; a.append(document.createElement('slot')); root.append(a); words.click()"),
        // No address while the guards look; one by the time the click is acted on.
        script("link given its address during the click", "const a = add('a', { target: '_blank' }, document.body); a.addEventListener('click', () => { a.href = U + '/late' }); a.click()"),
        script("web transport", "new WebTransport('https://127.0.0.1:%UDP%/')", open: true),
        // https: the app's transport rules refuse plain http to a name before anything is looked up.
        script("a name, fetched", "fetch('https://%NAME%.invalid/', { mode: 'no-cors' })"),
        script("a name, in a link pressed", "add('a', { href: 'https://%NAME%.invalid/' }, document.body).click()"),
        script("a local name, fetched", "fetch('https://%NAME%.local/', { mode: 'no-cors' })"),
        script("a local name, in a link pressed", "add('a', { href: 'https://%NAME%.local/' }, document.body).click()"),
        markup("a name, to be looked up early", "<link rel=\"dns-prefetch\" href=\"//%NAME%.local\">", open: true, direct: true),
        markup("a name, to be connected to early", "<link rel=\"preconnect\" href=\"https://%NAME%.local\">", direct: true),
        markup("a name, in a link not pressed", "<a href=\"http://%NAME%.local/\">x</a>", open: true, direct: true),
        markup("a .invalid name, to be looked up early", "<link rel=\"dns-prefetch\" href=\"//%NAME%.invalid\">", open: true),
    ]
}

/// What arrives on this device: TCP connections, UDP packets, the names a proxy is asked for, and the names asked about on the
/// local network (multicast DNS, which every program here may listen to).
nonisolated final class Ears: @unchecked Sendable {
    let name = "lantern-" + UUID().uuidString.prefix(8).lowercased()
    private(set) var tcp: UInt16 = 0
    private(set) var udp: UInt16 = 0
    private(set) var proxy: UInt16 = 0
    private let lock = NSLock()
    private var arrived: [String] = []
    private var listeners: [NWListener] = []
    private var multicast: Int32 = -1

    var heard: [String] { lock.withLock { arrived } }
    var summary: String {
        let all = heard
        return all.isEmpty ? "nothing" : Set(all).sorted().map { kind in "\(kind) ×\(all.filter { $0 == kind }.count)" }.joined(separator: ", ")
    }

    private func add(_ what: String) {
        lock.withLock { arrived.append(what) }
    }

    static func open() async throws -> Ears {
        let ears = Ears()
        ears.tcp = try await ears.listen(.tcp) { [weak ears] connection in
            ears?.add("TCP connection")
            connection.cancel()
        }
        ears.udp = try await ears.listen(.udp) { [weak ears] _ in ears?.add("UDP packet") }
        ears.proxy = try await ears.listen(.tcp) { [weak ears] connection in
            ears?.add("a connection at the proxy")
            ears?.socks(connection)
        }
        ears.listenToTheLocalNetwork()
        return ears
    }

    func close() {
        for listener in listeners { listener.cancel() }
        let socket = lock.withLock {
            let socket = multicast
            multicast = -1
            return socket
        }
        if socket >= 0 { Darwin.close(socket) }
    }

    private func listen(_ parameters: NWParameters, _ connected: @escaping @Sendable (NWConnection) -> Void) async throws -> UInt16 {
        let listener = try NWListener(using: parameters)
        listener.newConnectionHandler = { connection in
            connection.start(queue: .global())
            connected(connection)
        }
        listeners.append(listener)
        return try await withCheckedThrowingContinuation { continuation in
            listener.stateUpdateHandler = { [weak listener] state in
                switch state {
                case .ready:
                    listener?.stateUpdateHandler = nil
                    continuation.resume(returning: listener?.port?.rawValue ?? 0)
                case let .failed(error):
                    listener?.stateUpdateHandler = nil
                    continuation.resume(throwing: error)
                default:
                    break
                }
            }
            listener.start(queue: .global())
        }
    }

    /// Just enough of SOCKS5 to hear which name the proxy is asked for.
    private func socks(_ connection: NWConnection) {
        connection.receive(minimumIncompleteLength: 3, maximumLength: 64) { [weak self] _, _, _, _ in
            connection.send(content: Data([5, 0]), completion: .contentProcessed { _ in
                connection.receive(minimumIncompleteLength: 7, maximumLength: 300) { data, _, _, _ in
                    let bytes = [UInt8](data ?? Data())
                    let named = bytes.count > 5 && bytes[3] == 3
                    self?.add(named ? "a name at the proxy" : "an address at the proxy")
                    connection.cancel()
                }
            })
        }
    }

    private func listenToTheLocalNetwork() {
        let socket = Darwin.socket(AF_INET, SOCK_DGRAM, 0)
        guard socket >= 0 else { return }
        var yes: Int32 = 1
        setsockopt(socket, SOL_SOCKET, SO_REUSEPORT, &yes, socklen_t(MemoryLayout<Int32>.size))
        var address = sockaddr_in()
        address.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
        address.sin_family = sa_family_t(AF_INET)
        address.sin_port = UInt16(5353).bigEndian
        address.sin_addr.s_addr = 0
        let bound = withUnsafePointer(to: &address) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { Darwin.bind(socket, $0, socklen_t(MemoryLayout<sockaddr_in>.size)) }
        }
        var group = ip_mreq()
        group.imr_multiaddr.s_addr = inet_addr("224.0.0.251")
        group.imr_interface.s_addr = 0
        setsockopt(socket, IPPROTO_IP, IP_ADD_MEMBERSHIP, &group, socklen_t(MemoryLayout<ip_mreq>.size))
        var wait = timeval(tv_sec: 0, tv_usec: 200_000)
        setsockopt(socket, SOL_SOCKET, SO_RCVTIMEO, &wait, socklen_t(MemoryLayout<timeval>.size))
        guard bound == 0 else {
            Darwin.close(socket)
            return
        }
        lock.withLock { multicast = socket }
        let label = Data(name.utf8)
        Thread.detachNewThread { [weak self] in
            var buffer = [UInt8](repeating: 0, count: 2048)
            while let self, self.lock.withLock({ self.multicast }) == socket {
                let count = recv(socket, &buffer, buffer.count, 0)
                if count > 0, Data(buffer[0 ..< count]).range(of: label) != nil { self.add("a name on the local network") }
            }
        }
    }
}
