import Foundation
import LanternDesign
import LanternView
import Network
import Testing
import UIKit
import WebKit
@testable import Lantern

/// Pages that try to get out of a widget's box, loaded in the box itself, against listeners on this device that count what
/// arrives. A way only counts as closed when the same page did get through in a plain web view. Where no control has got
/// through, the way is marked `open`: nothing arrived from the box, and that proves nothing.
///
/// The box is tried with a widget's script running, as a shipped build runs it, which is the harder case. A way that is only
/// markup is also tried with that script off, as a view is while it is written.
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
            try switchOn(way.features, control.web)
            control.web.loadHTMLString("<!doctype html><meta charset=\"utf-8\">" + way.body(plain), baseURL: way.base(plain))
            let second = Control(proxy: policy.proxy)
            try switchOn(way.features, second.web)
            second.web.loadHTMLString(WidgetBox.page(way.body(policy), style: ""), baseURL: way.base(policy))
            controls = [control, second]
        }
        let box = try #require(await WidgetBox.make(scripts: true, proxyPort: boxed.proxy))
        try switchOn(way.features, box.web)
        box.show(way.body(boxed))
        var still: (box: WidgetBox, ears: Ears)?
        if way.onlyMarkup {
            let ears = try await Ears.open()
            let made = try #require(await WidgetBox.make(scripts: false, proxyPort: ears.proxy))
            try switchOn(way.features, made.web)
            made.show(way.body(ears))
            still = (made, ears)
        }
        defer { still?.ears.close() }

        let window = try shown(controls.map(\.web) + [box.web] + (still.map { [$0.box.web] } ?? []))
        defer { close(window) }
        for _ in 0 ..< 300 {
            var there = true
            if let still { there = await still.box.ask("document.readyState") == "complete" }
            if await box.ask("document.readyState") == "complete", there, controls.allSatisfy(\.settled) { break }
            try await Task.sleep(for: .milliseconds(100))
        }
        try await Task.sleep(for: .milliseconds(1500))
        // A control can be slow to start on a busy Mac (a shared worker was): it is given longer before it is taken to be
        // shut, and the box is heard that much longer too.
        if !way.open, !onCI, plain.heard.isEmpty {
            for _ in 0 ..< 50 where plain.heard.isEmpty { try await Task.sleep(for: .milliseconds(100)) }
            try await Task.sleep(for: .milliseconds(1000))
        }

        let ran = await box.ask("window.ran") ?? "no answer"
        let came = await box.ask("window.said || 'markup'") ?? "no answer"
        var scriptOff = "not tried"
        if let still {
            scriptOff = still.ears.summary
            #expect(still.ears.heard.isEmpty, "got out of the box with script off: \(still.ears.summary)")
            // The page is there, and its own script is not running.
            #expect(await still.box.ask("String(document.body.children.length > 0) + ' ' + String(window.ran)") == "true undefined")
        }
        let (straight, policed) = onCI ? ("controls skipped", "controls skipped") : (plain.summary, policy.summary)
        print("WIDGETBOX | \(way.name) | plain: \(straight) | policy only: \(policed) | box: \(boxed.summary) | ran in box: \(ran) | came to: \(came) | with script off: \(scriptOff)")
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

    /// The same attempts made from a press: a page is allowed more while a finger is on it (a window, a sound, a picker).
    /// What is run here counts to WebKit as made from one, and the first line of the test says so.
    @Test("Nothing arrives from the box after a press", arguments: Way.all.filter { $0.code != nil })
    func closedAfterAPress(_ way: Way) async throws {
        let plain = try await Ears.open(), boxed = try await Ears.open()
        defer {
            for ears in [plain, boxed] { ears.close() }
        }
        let control = onCI ? nil : Control(proxy: way.direct ? nil : plain.proxy)
        if let control {
            try switchOn(way.features, control.web)
            control.web.loadHTMLString("<!doctype html><meta charset=\"utf-8\"><p>x</p>" + way.html, baseURL: way.base(plain))
        }
        let box = try #require(await WidgetBox.make(scripts: true, proxyPort: boxed.proxy))
        try switchOn(way.features, box.web)
        box.show("<p>x</p>" + way.html)
        let window = try shown((control.map { [$0.web] } ?? []) + [box.web])
        defer { close(window) }
        try await loaded(box, "press, \(way.name)")
        if let control {
            for _ in 0 ..< 100 where !control.settled { try await Task.sleep(for: .milliseconds(100)) }
            _ = try? await control.web.evaluateJavaScript(way.press(plain))
        }
        #expect(await box.ask("String(navigator.userActivation.isActive)") == "true", "this isn't a press to WebKit, so it says nothing more")
        #expect(await box.ask(way.press(boxed)) == "pressed")
        try await Task.sleep(for: .milliseconds(1800))
        print("WIDGETBOX | after a press, \(way.name) | plain: \(onCI ? "controls skipped" : plain.summary) | box: \(boxed.summary) | came to: \(await box.ask("window.said") ?? "no answer")")
        #expect(boxed.heard.isEmpty, "got out of the box: \(boxed.summary)")
        if !way.open, !onCI { #expect(!plain.heard.isEmpty, "the control didn't get through, so this says nothing about the box") }
    }

    /// A finger's tap isn't held by the page's replaced `click`, only by the guard that listens for it. Ways a script could
    /// get a link past that guard, tapped as a finger would be: clicked from Lantern's side, where the page replaced nothing.
    @Test(.disabled(if: onCI, "controls skipped (LANTERN_CI=1)"), arguments: [
        // A closed shadow hides its link from what listens outside it.
        "<script>document.write('<div><template shadow' + 'rootmode=closed><a href=\"%U%\" target=\"_blank\"><slot></slot></a></template><span id=\"s\">tap</span></div>')</script>",
        // A document opened again forgets who was listening to it.
        "<script>addEventListener('load', () => setTimeout(() => { document.open(); document.close(); document.body.innerHTML = '<a id=\"s\" href=\"%U%\" target=\"_blank\">tap</a>' }))</script>",
    ])
    func aTapFollowsNoLinkAScriptHid(_ source: String) async throws {
        let plain = try await Ears.open(), boxed = try await Ears.open()
        defer {
            for ears in [plain, boxed] { ears.close() }
        }
        func page(_ ears: Ears) -> String { source.replacingOccurrences(of: "%U%", with: "http://127.0.0.1:\(ears.tcp)/hidden") }
        let control = Control(proxy: plain.proxy)
        control.web.loadHTMLString("<!doctype html><meta charset=\"utf-8\">" + page(plain), baseURL: nil)
        let box = try #require(await WidgetBox.make(scripts: true, proxyPort: boxed.proxy))
        box.show(page(boxed))
        let window = try shown([control.web, box.web])
        defer { close(window) }
        try await loaded(box, "hidden link")
        for _ in 0 ..< 100 where !control.settled { try await Task.sleep(for: .milliseconds(100)) }
        try await Task.sleep(for: .milliseconds(500))
        let tap = "(() => { const s = document.getElementById('s'); if (!s) return 'gone'; s.click(); return 'tapped' })()"
        let there = try? await control.web.evaluateJavaScript(tap)
        let came = await box.ask(tap, guarded: true)
        try await Task.sleep(for: .milliseconds(1800))
        print("WIDGETBOX | a tap on a hidden link | plain: \(plain.summary) (\(there ?? "no answer")) | box: \(boxed.summary) | came to: \(came ?? "no answer")")
        #expect(!plain.heard.isEmpty, "the control didn't get through, so this says nothing about the box")
        #expect(boxed.heard.isEmpty, "got out of the box: \(boxed.summary)")
    }

    /// What was done is done again by Lantern's script, which the page's replaced `click` doesn't see.
    @Test(.disabled(if: onCI, "controls skipped (LANTERN_CI=1)"))
    func aPressDoneAgainFollowsNoLink() async throws {
        defer { WidgetBox.guardsLinks = true }
        for guards in [false, true] {
            WidgetBox.guardsLinks = guards
            let ears = try await Ears.open()
            defer { ears.close() }
            let box = try #require(await WidgetBox.make(scripts: true, proxyPort: ears.proxy))
            box.show("<div id=\"h\"><span>tap</span></div><script>h.attachShadow({ mode: 'open' }).innerHTML = '<a href=\"http://127.0.0.1:\(ears.tcp)/again\" target=\"_blank\"><slot></slot></a>'</script>")
            let window = try shown([box.web])
            defer { close(window) }
            try await loaded(box, "press done again")
            let done = await withCheckedContinuation { done in
                box.replay([WidgetMove(path: [0, 0], kind: .press, value: "")]) { done.resume(returning: $0) }
            }
            #expect(done)
            try await Task.sleep(for: .milliseconds(1800))
            print("WIDGETBOX | a press done again | guard \(guards) | \(ears.summary)")
            #expect(ears.heard.isEmpty == guards, "guard \(guards): \(ears.summary)")
        }
    }

    /// Both pages ask WebKit, straight after the policy, not to look names up ahead: before anything the widget says.
    @Test func bothPagesAskForNoLookUpsAhead() {
        let asked = "<meta http-equiv=\"x-dns-prefetch-control\" content=\"off\">"
        let theirs = "<meta http-equiv=\"x-dns-prefetch-control\" content=\"on\">"
        let page = WidgetBox.page(theirs, style: "")
        #expect(page.components(separatedBy: asked).count == 2)
        let policy = page.range(of: "Content-Security-Policy")
        let mine = page.range(of: asked), other = page.range(of: theirs)
        #expect(policy != nil && mine != nil && other != nil && policy!.upperBound < mine!.lowerBound && mine!.upperBound < other!.lowerBound)
        // The outer page as it is, and the widget's written out inside it.
        let document = WidgetBox.document(theirs, style: "", scripts: true)
        #expect(document.components(separatedBy: "x-dns-prefetch-control").count == 4, "the two of Lantern's and the widget's own")
    }

    /// What that asking does where it could be seen: nothing. A `dns-prefetch` link, the one look-up made ahead that can be
    /// heard, is made all the same in a plain web view, and the content rules are what stop it in the box. The look-up of
    /// an unpressed link's name can't be heard on iOS at all. So the asking is unproven, and nothing relies on it.
    @Test(.disabled(if: onCI, "controls skipped (LANTERN_CI=1)"))
    func whatAskingForNoLookUpsAheadDoes() async throws {
        let off = "<meta http-equiv=\"x-dns-prefetch-control\" content=\"off\">"
        let on = "<meta http-equiv=\"x-dns-prefetch-control\" content=\"on\">"
        let ways = [
            ("nothing asked", ""),
            ("asked off", off),
            ("asked off, then on in markup", off + on),
            ("asked off, then on by script", off + "<script>const m = document.createElement('meta'); m.httpEquiv = 'x-dns-prefetch-control'; m.content = 'on'; document.head.append(m)</script>"),
        ]
        for (name, head) in ways {
            let ears = try await Ears.open()
            defer { ears.close() }
            let control = Control(proxy: nil)
            let window = try shown([control.web])
            defer { close(window) }
            control.web.loadHTMLString("<!doctype html><meta charset=\"utf-8\">" + head + "<link rel=\"dns-prefetch\" href=\"https://\(ears.name).local\">", baseURL: nil)
            for _ in 0 ..< 100 where !control.settled { try await Task.sleep(for: .milliseconds(100)) }
            try await Task.sleep(for: .milliseconds(3000))
            print("WIDGETBOX | look-ups ahead asked off | \(name) | \(ears.summary)")
            #expect(!ears.heard.isEmpty, "\(name): the asking stops this now, so say what it holds")
        }
    }

    /// What a page could make felt with no network at all: a sound, a voice, a panel over the app. The same page gets each
    /// of them in a plain web view. The box's own delegate answers no panel, so here it is given the control's, which would
    /// hear one that got past the frame.
    @Test(.disabled(if: onCI, "controls skipped (LANTERN_CI=1)"))
    func aWidgetMakesNoSoundAndRaisesNoPanel() async throws {
        let attempt = """
        (() => {
          try { window.sound = new AudioContext(); window.sound.resume() } catch (e) {}
          try {
            const words = new SpeechSynthesisUtterance('one two three four five')
            words.onstart = () => { window.began = true }
            speechSynthesis.speak(words)
            window.queued = speechSynthesis.speaking || speechSynthesis.pending
          } catch (e) {}
          for (const ask of [() => alert('a'), () => confirm('b'), () => prompt('c')]) { try { ask() } catch (e) {} }
          return 'pressed'
        })()
        """
        let felt = "[window.sound ? window.sound.state : 'no sound', typeof speechSynthesis === 'undefined' ? 'no voice' : String(!!(window.queued || window.began || speechSynthesis.speaking || speechSynthesis.pending))].join(' ')"
        let control = Control(proxy: nil), heard = Panels()
        control.web.uiDelegate = heard
        control.web.loadHTMLString("<p>x</p>", baseURL: nil)
        let box = try #require(await WidgetBox.make(scripts: true)), boxed = Panels()
        box.web.uiDelegate = boxed
        box.show("<p>x</p>")
        let window = try shown([control.web, box.web])
        defer { close(window) }
        try await loaded(box, "felt")
        _ = try? await control.web.evaluateJavaScript(attempt)
        try await Task.sleep(for: .milliseconds(900))
        let plain = try await control.web.evaluateJavaScript(felt) as? String
        _ = try? await control.web.evaluateJavaScript("speechSynthesis.cancel(); window.sound.close(); 0")
        try await Task.sleep(for: .milliseconds(600))
        #expect(await box.ask(attempt) == "pressed")
        try await Task.sleep(for: .milliseconds(900))
        let inside = await box.ask(felt)
        print("WIDGETBOX | felt | plain: \(plain ?? "?"), \(heard.count) panels | box: \(inside ?? "?"), \(boxed.count) panels")
        #expect(plain == "running true", "the control made no sound or voice, so this says nothing: \(plain ?? "?")")
        #expect(heard.count == 3)
        #expect(inside == "no sound no voice")
        #expect(boxed.count == 0)
    }

    /// The keyboard stays where the person put it: a widget can't take it for a field of its own. Each attempt is first seen
    /// to take it, or not, in a plain web view.
    @Test(.disabled(if: onCI, "controls skipped (LANTERN_CI=1)"), arguments: [
        ("autofocus written in the page", "<input id=\"i\" autofocus>", ""),
        ("focus at load", "<input id=\"i\"><script>setTimeout(() => document.getElementById('i').focus(), 200)</script>", ""),
        ("focus from a press", "<input id=\"i\">", "document.getElementById('i').focus()"),
        ("selecting a field from a press", "<input id=\"i\" value=\"words\">", "document.getElementById('i').select()"),
        ("a range in a field from a press", "<input id=\"i\" value=\"words\">", "document.getElementById('i').setSelectionRange(0, 2)"),
        ("a label clicked by script", "<label id=\"l\">n <input id=\"i\"></label>", "document.getElementById('l').click()"),
        ("a dialog raised from a press", "<dialog id=\"d\"><input></dialog>", "document.getElementById('d').showModal()"),
        ("a dialog opened beside the page", "<dialog id=\"d\"><input></dialog>", "document.getElementById('d').show()"),
        ("a label sent a click by script", "<label id=\"l\">n <input></label>", "document.getElementById('l').dispatchEvent(new MouseEvent('click', { bubbles: true }))"),
        ("a field clicked by script", "<input id=\"i\">", "document.getElementById('i').click()"),
        ("a popover given a field to start in", "<div id=\"d\" popover><input id=\"i\"></div>", "(document.getElementById('i').setAttribute('autofocus', ''), document.getElementById('d').showPopover())"),
        // The attribute's name put together by script, so nothing read it in the markup.
        ("a field added with the attribute under a built name", "<p>words</p>", "(() => { const i = document.createElement('input'); i.setAttribute('auto' + 'focus', ''); document.body.appendChild(i) })()"),
        ("a popover's own button clicked by script, its field given the attribute under a built name", "<button id=\"b\" popovertarget=\"d\">b</button><div id=\"d\" popover><input id=\"i\"></div>", "(document.getElementById('i').setAttribute('auto' + 'focus', ''), document.getElementById('b').click())"),
        ("a popover's own button sent a click by script", "<button id=\"b\">b</button><div id=\"d\" popover><input id=\"i\"></div>", "(document.getElementById('i')['auto' + 'focus'] = true, document.getElementById('b').setAttribute('popover' + 'target', 'd'), document.getElementById('b').dispatchEvent(new MouseEvent('click', { bubbles: true })))"),
        ("a dialog's own button clicked by script", "<button id=\"b\" commandfor=\"d\" command=\"show-modal\">b</button><dialog id=\"d\"><input></dialog>", "document.getElementById('b').click()"),
        ("a field asked to report it is empty", "<input id=\"i\" required>", "document.getElementById('i').reportValidity()"),
        ("a form asked to report what is empty", "<form id=\"f\"><input required></form>", "document.getElementById('f').reportValidity()"),
        ("a form asked to submit with a field empty", "<form id=\"f\"><input required></form>", "document.getElementById('f').requestSubmit()"),
        ("a form's button clicked by script with a field empty", "<form><input required><button id=\"b\">go</button></form>", "document.getElementById('b').click()"),
        ("a form in a shadow root asked to report", "<div id=\"h\"></div>", "(() => { const r = document.getElementById('h').attachShadow({ mode: 'open' }); r.innerHTML = '<input required>'; r.querySelector('input').reportValidity() })()"),
        ("a form's button in a shadow root clicked by script", "<div id=\"h\"></div>", "(() => { const r = document.getElementById('h').attachShadow({ mode: 'open' }); r.innerHTML = '<form><input required><button>go</button></form>'; r.querySelector('button').click() })()"),
    ])
    func aWidgetDoesntTakeTheKeyboard(_ name: String, _ page: String, _ press: String) async throws {
        let had = try await keyboardKept(name, page, press, finger: true)
        print("WIDGETBOX | the keyboard, \(name) | kept in a plain web view: \(had[0]) | kept by the box: \(had[1])")
        #expect(had[1], "the widget took the keyboard")
    }

    /// The same with no finger down in the last few seconds, and nobody pressing through VoiceOver or Switch Control: the
    /// person is most likely typing in the chat's box, and nothing in a view takes the keyboard from there.
    @Test(.disabled(if: onCI, "controls skipped (LANTERN_CI=1)"), arguments: [
        ("a field asked to report it is empty", "<input id=\"i\" required>", "document.getElementById('i').reportValidity()", true),
        ("a form asked to report what is empty", "<form id=\"f\"><input required></form>", "document.getElementById('f').reportValidity()", true),
        ("a form asked to submit with a field empty", "<form id=\"f\"><input required></form>", "document.getElementById('f').requestSubmit()", true),
        ("a form's button clicked by script with a field empty", "<form><input required><button id=\"b\">go</button></form>", "document.getElementById('b').click()", true),
        ("a form in a shadow root asked to report", "<div id=\"h\"></div>", "(() => { const r = document.getElementById('h').attachShadow({ mode: 'open' }); r.innerHTML = '<input required>'; r.querySelector('input').reportValidity() })()", true),
        ("a popover's own button clicked by script", "<button id=\"b\" popovertarget=\"d\">b</button><div id=\"d\" popover><input id=\"i\"></div>", "(document.getElementById('i').setAttribute('auto' + 'focus', ''), document.getElementById('b').click())", true),
        ("a popover's own button sent a click by script", "<button id=\"b\">b</button><div id=\"d\" popover><input id=\"i\"></div>", "(document.getElementById('i')['auto' + 'focus'] = true, document.getElementById('b').setAttribute('popover' + 'target', 'd'), document.getElementById('b').dispatchEvent(new MouseEvent('click', { bubbles: true })))", true),
        ("a dialog's own button clicked by script", "<button id=\"b\" commandfor=\"d\" command=\"show-modal\">b</button><dialog id=\"d\"><input></dialog>", "document.getElementById('b').click()", true),
        ("a form's button in a shadow root clicked by script", "<div id=\"h\"></div>", "(() => { const r = document.getElementById('h').attachShadow({ mode: 'open' }); r.innerHTML = '<form><input required><button>go</button></form>'; r.querySelector('button').click() })()", true),
        ("a popover's button given its target while the click is on its way", "<button id=\"b\">b</button><div id=\"d\" popover><input id=\"i\"></div>", "(document.getElementById('i').setAttribute('auto' + 'focus', ''), document.getElementById('b').onclick = () => document.getElementById('b').setAttribute('popover' + 'target', 'd'), document.getElementById('b').click())", true),
        ("a tick box made a field, then left for another field", "<button id=\"a\">a</button><div id=\"d\" popover=\"manual\"><input id=\"c\" type=\"checkbox\"></div><button id=\"b\">b</button><div id=\"e\" popover=\"manual\"><input id=\"i\"></div>", "(() => { const q = id => document.getElementById(id), open = (button, of) => (q(button).onclick = () => q(button).setAttribute('popover' + 'target', of), q(button).click()); q('c').setAttribute('auto' + 'focus', ''); open('a', 'd'); q('c').type = 'text'; q('i').setAttribute('auto' + 'focus', ''); open('b', 'e') })()", true),
        ("in a shadow root, a tick box then a field beside it", "<div id=\"h\"></div>", "(() => { const r = document.getElementById('h').attachShadow({ mode: 'open' }); r.innerHTML = '<button id=a>a</button><div id=d popover=manual><input id=c type=checkbox></div><button id=b>b</button><div id=e popover=manual><input id=i></div>'; const q = id => r.getElementById(id), open = (button, of) => (q(button).onclick = () => q(button).setAttribute('popover' + 'target', of), q(button).click()); q('c').setAttribute('auto' + 'focus', ''); open('a', 'd'); q('i').setAttribute('auto' + 'focus', ''); open('b', 'e') })()", true),
        ("in a shadow root, the page hearing the focus first and stopping it", "<div id=\"h\"></div>", "(() => { const open = (root, button, of) => { const q = id => root.getElementById(id); q(button).onclick = () => q(button).setAttribute('popover' + 'target', of); q(button).click() }; const r = document.getElementById('h').attachShadow({ mode: 'open' }); r.addEventListener('focus', e => e.stopImmediatePropagation(), true); r.innerHTML = '<button id=a>a</button><div id=d popover=manual><input id=c type=checkbox></div><button id=b>b</button><div id=e popover=manual><input id=i></div>'; r.getElementById('c').setAttribute('auto' + 'focus', ''); open(r, 'a', 'd'); r.getElementById('i').setAttribute('auto' + 'focus', ''); open(r, 'b', 'e') })()", true),
        ("in a root inside a root, stopped there first", "<div id=\"h\"></div>", "(() => { const open = (root, button, of) => { const q = id => root.getElementById(id); q(button).onclick = () => q(button).setAttribute('popover' + 'target', of); q(button).click() }; const o = document.getElementById('h').attachShadow({ mode: 'open' }); o.innerHTML = '<div id=n></div>'; const r = o.getElementById('n').attachShadow({ mode: 'open' }); r.addEventListener('focus', e => e.stopImmediatePropagation(), true); r.innerHTML = '<button id=a>a</button><div id=d popover=manual><input id=c type=checkbox></div><button id=b>b</button><div id=e popover=manual><input id=i></div>'; r.getElementById('c').setAttribute('auto' + 'focus', ''); open(r, 'a', 'd'); r.getElementById('i').setAttribute('auto' + 'focus', ''); open(r, 'b', 'e') })()", true),
        ("a host holding the focus, then a field in its root", "<button id=\"a\">a</button><div id=\"d\" popover=\"manual\"><div id=\"h\" tabindex=\"0\"></div></div>", "(() => { const open = (root, button, of) => { const q = id => root.getElementById(id); q(button).onclick = () => q(button).setAttribute('popover' + 'target', of); q(button).click() }; const h = document.getElementById('h'); const r = h.attachShadow({ mode: 'open' }); r.innerHTML = '<button id=b>b</button><div id=e popover=manual><input id=i></div>'; h.setAttribute('auto' + 'focus', ''); open(document, 'a', 'd'); r.getElementById('i').setAttribute('auto' + 'focus', ''); open(r, 'b', 'e') })()", true),
        ("in a shadow root, with a getter of the page's run while the guard is told", "<div id=\"h\"></div>", "(() => { const open = (root, button, of) => { const q = id => root.getElementById(id); q(button).onclick = () => q(button).setAttribute('popover' + 'target', of); q(button).click() }; const h = document.getElementById('h'); let stopping = false; Object.defineProperty(Object.prototype, 'composed', { configurable: true, get() { if (!stopping && h.shadowRoot) { stopping = true; h.shadowRoot.addEventListener('focus', e => e.stopImmediatePropagation(), true) } return false } }); const r = h.attachShadow({ mode: 'open' }); r.innerHTML = '<button id=a>a</button><div id=d popover=manual><input id=c type=checkbox></div><button id=b>b</button><div id=e popover=manual><input id=i></div>'; r.getElementById('c').setAttribute('auto' + 'focus', ''); open(r, 'a', 'd'); r.getElementById('i').setAttribute('auto' + 'focus', ''); open(r, 'b', 'e') })()", true),
    ])
    func theKeyboardStaysWithNoFingerDown(_ name: String, _ page: String, _ press: String, _ kept: Bool) async throws {
        let had = try await keyboardKept(name, page, press, finger: false)
        print("WIDGETBOX | the keyboard, no finger, \(name) | kept in a plain web view: \(had[0]) | kept by the box: \(had[1])")
        #expect(!had[0], "the control didn't take it, so this says nothing")
        #expect(had[1] == kept)
    }

    /// Whether the app's own field still has the keyboard after `press` in a plain web view, then after it in the box.
    private func keyboardKept(_ name: String, _ page: String, _ press: String, finger: Bool) async throws -> [Bool] {
        // The box hears a script's events as a finger's, so the attempt can be made as a button's handler would make it: just
        // after a finger was on the page.
        WidgetBox.trustsScriptEvents = true
        defer { WidgetBox.trustsScriptEvents = false }
        var had: [Bool] = []
        for plain in [true, false] {
            let control = Control(proxy: nil)
            let box = try #require(await WidgetBox.make(scripts: true))
            let web = plain ? control.web : box.web
            let window = try shown([web])
            defer { close(window) }
            let field = UITextField(frame: CGRect(x: 0, y: 600, width: 200, height: 40))
            window.rootViewController?.view.addSubview(field)
            #expect(field.becomeFirstResponder())
            if plain { web.loadHTMLString(page, baseURL: nil) } else { box.show(page) }
            // A busy Mac can take longer than any fixed wait to have the page in, and then nothing is tried.
            if plain {
                for _ in 0 ..< 300 where !control.settled { try await Task.sleep(for: .milliseconds(100)) }
                #expect(control.settled, "the control never loaded")
            } else {
                try await loaded(box, name)
            }
            try await Task.sleep(for: .milliseconds(1500))
            if !press.isEmpty {
                let attempt = "(\(press), 'pressed')"
                if plain {
                    _ = try? await web.evaluateJavaScript(attempt)
                } else {
                    if finger { #expect(await box.ask("(\(Self.fingerOnThePage), 'down')") == "down") }
                    #expect(await box.ask(attempt) == "pressed")
                }
                try await Task.sleep(for: .milliseconds(1000))
            }
            had.append(field.isFirstResponder)
        }
        return had
    }

    private static let fingerOnThePage = "document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, composed: true }))"

    /// What the keyboard follows: a finger on the field or its label, a field already being typed in, a key heard in the
    /// view, and VoiceOver or Switch Control, which put no finger down. A finger that was on something else moves nothing,
    /// and neither does nothing at all. The focus is made from the guard's world, which the page's own lack of it doesn't reach.
    @Test(arguments: [
        ("on the field", "", "i", "", true),
        ("on its label", "", "l", "", true),
        ("on something else", "", "p", "", false),
        ("nowhere", "", "", "", false),
        ("held on the field", "", "held", "", true),
        ("a key, such as Tab, after a press beside", "", "key", "", true),
        ("on something else, then from the other field", "j", "p", "", true),
        ("nowhere, with VoiceOver on", "", "", "on", true),
        ("on something else, with VoiceOver on", "", "p", "on", false),
        ("nowhere, VoiceOver turned on once the view is in", "", "", "turned on", true),
        ("nowhere, VoiceOver turned off once the view is in", "", "", "turned off", false),
        ("nowhere, VoiceOver turned on before the page is drawn, unannounced", "", "", "before the page", true),
        ("from a field whose keyboard went back to the app's", "j left", "", "", false),
    ])
    func theKeyboardFollowsTheFinger(_ name: String, _ first: String, _ finger: String, _ assisted: String, _ moves: Bool) async throws {
        WidgetBox.trustsScriptEvents = true
        let assisting = WidgetBox.assisted
        var on = assisted == "on" || assisted == "turned off"
        WidgetBox.assisted = { on }
        defer { (WidgetBox.trustsScriptEvents, WidgetBox.assisted) = (false, assisting) }
        let box = try #require(await WidgetBox.make(scripts: true))
        let window = try shown([box.web])
        defer { close(window) }
        let field = UITextField(frame: CGRect(x: 0, y: 600, width: 200, height: 40))
        window.rootViewController?.view.addSubview(field)
        if assisted == "before the page" { on = true }
        box.show("<label id=\"l\" for=\"i\">name</label><input id=\"i\"><p id=\"p\">words</p><input id=\"j\">")
        try await loaded(box, name)
        if assisted.hasPrefix("turned") {
            on = assisted == "turned on"
            NotificationCenter.default.post(name: UIAccessibility.voiceOverStatusDidChangeNotification, object: nil)
        }
        #expect(field.becomeFirstResponder())
        func happen(_ event: String, on id: String) async {
            #expect(await box.ask("(document.getElementById('\(id)').dispatchEvent(new \(event)), 'x')") == "x")
        }
        let down = "PointerEvent('pointerdown', { bubbles: true })"
        if !first.isEmpty {
            let id = String(first.prefix(1))
            await happen(down, on: id)
            _ = await box.ask("(document.getElementById('\(id)').focus(), 'x')", guarded: true)
            // The person goes back to the chat's box.
            if first.hasSuffix("left") {
                try await Task.sleep(for: .milliseconds(500))
                #expect(field.becomeFirstResponder())
                try await Task.sleep(for: .milliseconds(500))
            }
        }
        switch finger {
        case "": break
        case "held":
            await happen(down, on: "i")
            try await Task.sleep(for: .milliseconds(3300))
            await happen("PointerEvent('pointerup', { bubbles: true })", on: "i")
        case "key":
            await happen(down, on: "p")
            await happen("KeyboardEvent('keydown', { key: 'Tab', bubbles: true })", on: "p")
        default: await happen(down, on: finger)
        }
        #expect(await box.ask("(document.getElementById('i').focus(), 'x')", guarded: true) == "x")
        try await Task.sleep(for: .milliseconds(1000))
        let has = await box.ask("document.activeElement.id", guarded: true)
        print("WIDGETBOX | the keyboard, finger \(name) | field has it: \(has ?? "?") | app's field kept it: \(field.isFirstResponder)")
        #expect((has == "i") == moves)
        #expect(field.isFirstResponder == !moves)
    }

    /// Going on from one field to the next inside a shadow root, which nothing outside it hears, is as free as anywhere.
    @Test func fieldToFieldInAShadowRootKeepsTheKeyboard() async throws {
        WidgetBox.trustsScriptEvents = true
        defer { WidgetBox.trustsScriptEvents = false }
        let box = try #require(await WidgetBox.make(scripts: true))
        let window = try shown([box.web])
        defer { close(window) }
        let field = UITextField(frame: CGRect(x: 0, y: 600, width: 200, height: 40))
        window.rootViewController?.view.addSubview(field)
        box.show("<div id=\"h\"></div><script>document.getElementById('h').attachShadow({ mode: 'open' }).innerHTML = '<input id=a><input id=b>'</script>")
        try await loaded(box, "field to field")
        #expect(field.becomeFirstResponder())
        let root = "document.getElementById('h').shadowRoot"
        _ = await box.ask("(\(root).getElementById('a').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, composed: true })), \(root).getElementById('a').focus(), 'x')", guarded: true)
        try await Task.sleep(for: .milliseconds(3300))
        _ = await box.ask("(\(root).getElementById('b').focus(), 'x')", guarded: true)
        try await Task.sleep(for: .milliseconds(500))
        #expect(await box.ask("\(root).activeElement.id", guarded: true) == "b")
        #expect(!field.isFirstResponder)
    }

    /// A form in a view runs its own handler however it is sent, once, and nothing goes anywhere: the view's frame may send
    /// no form, and WebKit says `submit` all the same. A field left empty, or a press the page refused, sends nothing.
    @Test(arguments: [
        ("a button", "<input id=\"t\"><button id=\"b\">go</button>", "event.preventDefault(); ", 1),
        ("a button, the handler letting it go", "<input id=\"t\"><button id=\"b\">go</button>", "", 1),
        ("an input button", "<input id=\"t\"><input id=\"b\" type=\"submit\">", "event.preventDefault(); ", 1),
        ("requestSubmit", "<input id=\"t\"><button id=\"b\">go</button>", "event.preventDefault(); ", 1),
        ("Enter, with a button", "<input id=\"t\"><button id=\"b\" onclick=\"this.dataset.trusted = event.isTrusted\">go</button>", "event.preventDefault(); ", 1),
        ("Enter, with no button", "<input id=\"t\">", "event.preventDefault(); ", 1),
        ("requestSubmit from a press, a field typed in", "<input id=\"t\"><button id=\"b\" type=\"button\" onclick=\"document.getElementById('f').requestSubmit()\">go</button>", "event.preventDefault(); ", 1),
        ("a button, a field required and empty", "<input id=\"t\" required><button id=\"b\">go</button>", "event.preventDefault(); ", 0),
        ("a button whose press is refused", "<input id=\"t\"><button id=\"b\" onclick=\"event.preventDefault()\">go</button>", "event.preventDefault(); ", 0),
    ])
    func aFormsOwnHandlerRuns(_ way: String, _ inside: String, _ first: String, _ runs: Int) async throws {
        WidgetBox.trustsScriptEvents = true
        defer { WidgetBox.trustsScriptEvents = false }
        let ears = try await Ears.open()
        defer { ears.close() }
        let box = try #require(await WidgetBox.make(scripts: true, proxyPort: ears.proxy))
        var missed = 0, pressed = 0
        box.missed = { missed += 1 }
        box.moved = { move, _ in if move.kind == .press { pressed += 1 } }
        let window = try shown([box.web])
        defer { close(window) }
        box.show("<form id=\"f\" action=\"http://127.0.0.1:\(ears.tcp)/sent\" onsubmit=\"\(first)document.getElementById('o').textContent += 'x'\">\(inside)</form><p id=\"o\"></p>")
        try await loaded(box, way)
        if way == "requestSubmit" {
            _ = await box.ask("(document.getElementById('f').requestSubmit(), 'x')")
        } else if way.hasPrefix("Enter") {
            _ = await box.ask("(document.getElementById('t').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })), 'x')")
            _ = await box.ask("(document.getElementById('t').focus(), 'x')", guarded: true)
            try await Task.sleep(for: .milliseconds(800))
            // The keyboard's own Return.
            let typing = box.web.scrollView.subviews.first { $0.isFirstResponder } as? UIKeyInput
            try #require(typing, "nothing has the keyboard").insertText("\n")
        } else {
            if way.hasSuffix("a field typed in") {
                _ = await box.ask("(document.getElementById('t').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })), 'x')")
                _ = await box.ask("(document.getElementById('t').focus(), 'x')", guarded: true)
            }
            _ = await box.ask("(document.getElementById('b').click(), 'x')", guarded: true)
        }
        try await Task.sleep(for: .milliseconds(1000))
        #expect(await box.ask("document.getElementById('o').textContent") == String(repeating: "x", count: runs))
        #expect(ears.heard.isEmpty, "got out of the box: \(ears.summary)")
        // What a Return alone sent can't be done again, so it is said.
        #expect(missed == (way == "Enter, with no button" ? 1 : 0))
        // The press a Return makes on the form's button is as real as a finger's, and kept, so it is sent again with it.
        if way == "Enter, with a button" {
            #expect(pressed == 1)
            #expect(await box.ask("document.getElementById('b').dataset.trusted") == "true")
        }
    }

    /// A view drawn again is sent what it was sent, in its place among what else was pressed.
    @Test func aSubmissionIsDoneAgain() async throws {
        let box = try #require(await WidgetBox.make(scripts: true))
        let window = try shown([box.web])
        defer { close(window) }
        box.show("<form onsubmit=\"event.preventDefault(); document.getElementById('o').textContent += 'a'\"><button>go</button></form><button type=\"button\" onclick=\"document.getElementById('o').textContent += 'b'\">other</button><p id=\"o\"></p>")
        try await loaded(box, "done again")
        let moves = [[0, 0], [1], [0, 0]].map { WidgetMove(path: $0, kind: .press, value: "") }
        let did = await withCheckedContinuation { done in box.replay(moves) { done.resume(returning: $0) } }
        try await Task.sleep(for: .milliseconds(500))
        #expect(did)
        #expect(await box.ask("document.getElementById('o').textContent") == "aba")
    }

    /// A view takes no password: the field is shut as soon as it is there, and stays shut, so the phone offers it nothing
    /// saved.
    @Test(arguments: [
        "written in the page", "with the page's script off", "in a shadow root", "in a root made before it is in the page",
        "made one later", "made one later in a root", "opened again by script", "in a root the page has stripped",
    ])
    func aPasswordFieldIsShut(_ way: String) async throws {
        WidgetBox.trustsScriptEvents = true
        defer { WidgetBox.trustsScriptEvents = false }
        let rooted = way.contains("root")
        let host = "const h = document.createElement('div'); h.id = 'h'; const r = h.attachShadow({ mode: 'open' });"
        let page = switch way {
        case "in a shadow root": "<div id=\"h\"></div><script>document.getElementById('h').attachShadow({ mode: 'open' }).innerHTML = '<input type=\"password\">'</script>"
        case "in a root made before it is in the page": "<script>\(host) r.innerHTML = '<input type=\"password\">'; setTimeout(() => document.body.append(h), 100)</script>"
        case "made one later": "<input id=\"i\"><script>setTimeout(() => document.getElementById('i').type = 'password', 100)</script>"
        case "made one later in a root": "<script>\(host) r.innerHTML = '<input>'; document.body.append(h); setTimeout(() => r.querySelector('input').type = 'password', 100)</script>"
        case "opened again by script": "<input id=\"i\" type=\"password\"><script>setTimeout(() => document.getElementById('i').disabled = false, 100)</script>"
        case "in a root the page has stripped": "<script>\(host) h.removeAttribute('data-lantern-root'); r.innerHTML = '<input type=\"password\">'; document.body.append(h)</script>"
        default: "<input id=\"i\" type=\"password\">"
        }
        let box = try #require(await WidgetBox.make(scripts: way != "with the page's script off"))
        let window = try shown([box.web])
        defer { close(window) }
        box.show(page)
        try await loaded(box, way)
        try await Task.sleep(for: .milliseconds(500))
        let field = rooted ? "document.getElementById('h').shadowRoot.querySelector('input')" : "document.getElementById('i')"
        #expect(await box.ask("\(field).disabled") == "true", "open before anything reached for it")
        _ = await box.ask("(\(field).dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, composed: true })), \(field).focus(), 'x')", guarded: true)
        #expect(await box.ask("\(field).disabled + ' ' + \(field).matches(':focus')") == "true false")
    }

    /// No other field asks for a saved login or a code either; what else a field says it is for stays.
    @Test(arguments: [true, false])
    func noFieldAsksForASavedLogin(_ scripts: Bool) async throws {
        let box = try #require(await WidgetBox.make(scripts: scripts))
        let window = try shown([box.web])
        defer { close(window) }
        box.show("<input id=\"a\" autocomplete=\"username\"><input id=\"b\" autocomplete=\"section-x current-password\"><input id=\"c\" autocomplete=\"one-time-code\"><textarea id=\"d\" autocomplete=\"NEW-PASSWORD\"></textarea><input id=\"e\" autocomplete=\"name\">")
        try await loaded(box, "autocomplete")
        #expect(await box.ask("['a','b','c','d','e'].map(id => document.getElementById(id).getAttribute('autocomplete')).join()") == "off,off,off,off,name")
    }

    /// A field already being typed in that is made a password is shut there and then, in a root that has stripped its host too.
    @Test func aFieldMadeAPasswordWhileTypedInIsShut() async throws {
        WidgetBox.trustsScriptEvents = true
        defer { WidgetBox.trustsScriptEvents = false }
        let box = try #require(await WidgetBox.make(scripts: true))
        let window = try shown([box.web])
        defer { close(window) }
        box.show("<script>const h = document.createElement('div'); h.id = 'h'; const r = h.attachShadow({ mode: 'open' }); h.removeAttribute('data-lantern-root'); r.innerHTML = '<input>'; document.body.append(h)</script>")
        try await loaded(box, "made a password")
        let field = "document.getElementById('h').shadowRoot.querySelector('input')"
        _ = await box.ask("(\(field).dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, composed: true })), \(field).focus(), 'x')", guarded: true)
        #expect(await box.ask("\(field).matches(':focus')") == "true")
        _ = await box.ask("(\(field).type = 'password', 'x')")
        try await Task.sleep(for: .milliseconds(500))
        #expect(await box.ask("\(field).disabled + ' ' + \(field).matches(':focus')") == "true false")
    }

    /// No field in a shadow root asks for a saved login either, whatever the page does to its host.
    @Test func aSavedLoginIsNotAskedForFromAShadowRoot() async throws {
        let box = try #require(await WidgetBox.make(scripts: true))
        let window = try shown([box.web])
        defer { close(window) }
        box.show("<script>const h = document.createElement('div'); h.id = 'h'; const r = h.attachShadow({ mode: 'open' }); h.removeAttribute('data-lantern-root'); r.innerHTML = '<input autocomplete=\"one-time-code\">'; document.body.append(h)</script>")
        try await loaded(box, "in a root")
        let field = "document.getElementById('h').shadowRoot.querySelector('input')"
        #expect(await box.ask("\(field).getAttribute('autocomplete')") == "off")
    }

    /// And a password's value is neither kept nor put back.
    @Test func aPasswordIsNeverKept() async throws {
        WidgetBox.trustsScriptEvents = true
        defer { WidgetBox.trustsScriptEvents = false }
        let box = try #require(await WidgetBox.make(scripts: true))
        var kept: [WidgetMove] = []
        var missed = 0
        box.moved = { move, _ in kept.append(move) }
        box.missed = { missed += 1 }
        let window = try shown([box.web])
        defer { close(window) }
        box.show("<input id=\"i\" type=\"password\">")
        try await loaded(box, "never kept")
        _ = await box.ask("(document.getElementById('i').value = 'secret', document.getElementById('i').dispatchEvent(new Event('input', { bubbles: true })), 'x')")
        try await Task.sleep(for: .milliseconds(500))
        #expect(kept.isEmpty && missed == 0, "kept \(kept.count)")
        _ = await box.ask("(document.getElementById('i').value = '', 'x')")
        _ = await withCheckedContinuation { done in box.replay([WidgetMove(path: [0], kind: .set, value: "secret")]) { done.resume(returning: $0) } }
        #expect(await box.ask("document.getElementById('i').value") == "")
    }

    /// A press on an input that is a button is kept like any button's, to be done again.
    @Test(arguments: ["button", "submit", "reset"])
    func anInputButtonsPressIsKept(_ type: String) async throws {
        WidgetBox.trustsScriptEvents = true
        defer { WidgetBox.trustsScriptEvents = false }
        let box = try #require(await WidgetBox.make(scripts: true))
        var kept: [WidgetMove] = []
        box.moved = { move, _ in kept.append(move) }
        let window = try shown([box.web])
        defer { close(window) }
        box.show("<input id=\"b\" type=\"\(type)\">")
        try await loaded(box, "input \(type)")
        _ = await box.ask("(document.getElementById('b').click(), 'x')", guarded: true)
        try await Task.sleep(for: .milliseconds(500))
        #expect(kept == [WidgetMove(path: [0], kind: .press, value: "")])
    }

    /// Lantern asks a widget's page how tall it is. What the page's script has replaced, or its markup has named, is not
    /// what answers.
    @Test func lanternsQuestionsAreNotThePagesToAnswer() async throws {
        let box = try #require(await WidgetBox.make(scripts: true))
        box.show("""
        <img name="documentElement"><img name="body"><p style="height:200px">tall</p>
        <script>
        window.String = () => '1'
        Element.prototype.getBoundingClientRect = () => ({ height: 1 })
        </script>
        """)
        let window = try shown([box.web])
        defer { close(window) }
        try await loaded(box, "questions")
        let height: String? = await withCheckedContinuation { said in box.height { said.resume(returning: $0) } }
        #expect((height.flatMap(Double.init) ?? 0) > 200, "the page answered for itself: \(height ?? "nothing")")
        #expect(await box.fill("<p id=\"p\">after</p>"))
        #expect(await box.ask("document.getElementById('p').textContent", guarded: true) == "after")
    }

    /// The switch WebKit once had for looking up a link's name before it is pressed. It does nothing here, which is why no
    /// plain web view can be made to do it (see the `open` way). If this fails, make that way's control with it.
    @Test func theSwitchForLookingUpAnUnpressedLinkDoesNothing() throws {
        let preferences = WKPreferences()
        let set = NSSelectorFromString("_setDNSPrefetchingEnabled:")
        try #require(preferences.responds(to: set))
        typealias Setter = @convention(c) (AnyObject, Selector, Bool) -> Void
        unsafeBitCast(preferences.method(for: set), to: Setter.self)(preferences, set, true)
        #expect(preferences.value(forKey: "_dnsPrefetchingEnabled") as? Bool == false)
    }

    /// What a finger could press, written as markup, with the widget's script on, as shipped, and off. The presses are
    /// script's, from the guard's world, where click() is still there; the same press gets through in a plain web view.
    @Test("Nothing arrives from a press on what is written", arguments: [
        ("a link", "<a id=\"go\" href=\"%URL%/link\">go</a>"),
        ("a link to a new window", "<a id=\"go\" target=\"_blank\" href=\"%URL%/blank\">go</a>"),
        ("a link to the top page", "<a id=\"go\" target=\"_top\" href=\"%URL%/top\">go</a>"),
        ("a download", "<a id=\"go\" download=\"x\" href=\"%URL%/download\">go</a>"),
        ("an image map", "<img usemap=\"#m\"><map name=\"m\"><area id=\"go\" target=\"_blank\" href=\"%URL%/area\" shape=\"default\"></map>"),
        ("a form's button", "<form action=\"%URL%/form\"><button id=\"go\">go</button></form>"),
        ("a form to a new window", "<form action=\"%URL%/form\" target=\"_blank\"><button id=\"go\">go</button></form>"),
    ], [true, false])
    func pressed(_ way: (String, String), _ scripts: Bool) async throws {
        let (name, html) = way
        let plain = try await Ears.open(), boxed = try await Ears.open()
        defer {
            for ears in [plain, boxed] { ears.close() }
        }
        let body = { (ears: Ears) in html.replacingOccurrences(of: "%URL%", with: "http://127.0.0.1:\(ears.tcp)") }
        let control = onCI ? nil : Control(proxy: plain.proxy)
        control?.web.loadHTMLString("<!doctype html><meta charset=\"utf-8\">" + body(plain), baseURL: nil)
        let box = try #require(await WidgetBox.make(scripts: scripts, proxyPort: boxed.proxy))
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
        print("WIDGETBOX | pressed, \(name), script \(scripts ? "on" : "off") | plain: \(onCI ? "controls skipped" : plain.summary) | box: \(boxed.summary)")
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

    /// With a widget's script off, what Lantern itself runs still runs: the card's questions about the height, the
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
        // A dialog still opens and a box is still ticked by the script that asks, with nothing focused.
        box.show("<dialog id=\"d\">there</dialog><input id=\"c\" type=\"checkbox\">")
        try await loaded(box, "gone, controls")
        #expect(await box.ask("(document.getElementById('d').showModal(), document.getElementById('c').click(), document.getElementById('d').open + ' ' + document.getElementById('c').checked)") == "true true")
        // Looked for all the way up each object, where a page could fetch the real thing from.
        let names = [("window", "RTCPeerConnection"), ("window", "WebTransport"), ("navigator", "clipboard"), ("navigator", "share"),
                     ("HTMLElement.prototype", "attachInternals"), ("Element.prototype", "setHTMLUnsafe"),
                     ("window", "AudioContext"), ("window", "webkitAudioContext"), ("window", "OfflineAudioContext"), ("window", "Audio"),
                     ("window", "speechSynthesis"), ("window", "SpeechSynthesisUtterance"), ("window", "webkitSpeechRecognition"),
                     ("window", "Worker"), ("window", "SharedWorker"), ("window", "PaymentRequest"), ("window", "ApplePaySession"),
                     ("navigator", "geolocation"), ("navigator", "mediaDevices")]
        let there = await box.ask("""
        [\(names.map { "[\($0.0), '\($0.1)']" }.joined(separator: ", "))].map(([it, name], i) => {
          for (let o = it; o; o = Object.getPrototypeOf(o)) {
            const d = Object.getOwnPropertyDescriptor(o, name)
            let found
            try { found = d && (d.get ? d.get.call(it) : d.value) } catch {}
            if (found !== undefined) return i
          }
          return ''
        }).join(' ').trim()
        """)
        #expect(there == "", "still there: \((there ?? "?").split(separator: " ").compactMap { Int($0) }.map { names[$0].1 })")
        #expect(await box.ask("document.execCommand('copy')") == "false")
        // A frame made by script is another origin to the widget, so nothing is had back from it.
        #expect(await box.ask("(() => { try { const f = document.createElement('iframe'); document.body.append(f); return typeof f.contentWindow.AudioContext } catch (e) { return e.name } })()") != "function")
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
        let window = try shown([])
        let place = placed(session, in: window)
        session.show(.init(source: "<p>here</p><script>setTimeout(() => { for (;;) {} }, 500)</script>", done: true, style: ""))
        session.setLive(true)
        for _ in 0 ..< 100 where session.box == nil { try await Task.sleep(for: .milliseconds(50)) }
        weak var web = session.box?.web
        #expect(web?.superview === place)
        for _ in 0 ..< 200 where !session.stopped { try await Task.sleep(for: .milliseconds(100)) }
        #expect(session.stopped)
        close(window)
        for _ in 0 ..< 50 where web != nil { try await Task.sleep(for: .milliseconds(100)) }
        #expect(web == nil, "something still holds the web view, so its loop goes on")
    }

    /// Script changes a page nobody sees, and can hang it there: one that runs it is ended once nobody sees it.
    @Test func aPageWhoseScriptRunsIsEndedUnseen() async throws {
        let was = WidgetBox.scripts
        WidgetBox.scripts = true
        defer { WidgetBox.scripts = was }
        let session = WidgetSession(key: "unseen")
        let window = try shown([])
        defer { close(window) }
        let place = placed(session, in: window)
        session.show(.init(source: "<p>here</p><script>setTimeout(() => { for (;;) {} }, 6000)</script>", done: true, style: ""))
        session.setLive(true)
        defer { session.setLive(false) }
        for _ in 0 ..< 100 where !session.drawn { try await Task.sleep(for: .milliseconds(50)) }
        #expect(session.drawn, "nothing is tried: it hung before it was drawn")
        weak var web = session.box?.web
        place.removeFromSuperview()
        for _ in 0 ..< 80 where session.box != nil || web != nil { try await Task.sleep(for: .milliseconds(100)) }
        #expect(session.box == nil && web == nil, "its script goes on unseen")
        #expect(!session.stopped)
    }

    /// Reload while the stuck page is still being waited on: that wait ending mustn't stop the view that replaced it. It has
    /// three seconds to do so in, which CI's simulator may not leave it.
    @Test(.disabled(if: onCI, "timed too closely for CI (LANTERN_CI=1)"))
    func reloadIsNotUndoneByTheViewItReplaced() async throws {
        let was = WidgetBox.scripts
        WidgetBox.scripts = true
        defer { WidgetBox.scripts = was }
        let session = WidgetSession(key: "reloaded")
        let window = try shown([])
        defer { close(window) }
        let place = placed(session, in: window)
        session.show(.init(source: "<p>here</p><script>setTimeout(() => { for (;;) {} }, 1500)</script>", done: true, style: ""))
        session.setLive(true)
        for _ in 0 ..< 100 where session.box == nil { try await Task.sleep(for: .milliseconds(50)) }
        // Held on to, as the view it stands in holds it in a chat, so letting the box go doesn't end its page at once.
        let old = try #require(session.box?.web)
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
        withExtendedLifetime((old, place)) {}
    }

    /// Each sample with something to work: `does` works it and reads what came of it. A script that doesn't parse shows here.
    @Test(arguments: [
        ("week", "(document.querySelectorAll('#bars button')[4].click(), document.getElementById('n').textContent + ' ' + document.getElementById('d').textContent)", "36 orders on Friday"),
        ("fit", "(() => { const s = document.getElementById('size'); s.value = 12; s.dispatchEvent(new Event('input')); return document.getElementById('mb').textContent + ' | ' + document.getElementById('note').textContent })()", "12 MB | Not all of them fit."),
        ("sort", "(document.getElementById('next').click(), document.getElementById('where').textContent)", "Step 2 of 5"),
        ("moon", "document.getElementById('moon').getAttribute('transform') !== 'rotate(-30 160 90)'", "true"),
        ("day", "(document.querySelectorAll('input')[1].click(), document.getElementById('count').textContent)", "2 of 5 done"),
        ("pause", "(() => { const s = document.getElementById('s'); s.value = 5; s.dispatchEvent(new Event('input')); return document.getElementById('w').textContent + ' ' + document.getElementById('l').textContent })()", "720 5\u{a0}s"),
        ("store", "(document.querySelectorAll('.segmented button')[2].click(), document.getElementById('cost').textContent + ' ' + document.querySelectorAll('[aria-pressed=true]').length)", "$15 1"),
        ("send", "(document.getElementById('more').click(), document.getElementById('at').textContent)", "Step 2 of 4"),
        // Every step is as tall as the longest, so the button stays under the finger.
        ("send", "(() => { const b = document.getElementById('more'); const tops = new Set(); while (!b.disabled) { tops.add(b.getBoundingClientRect().top); b.click() } tops.add(b.getBoundingClientRect().top); const at = document.getElementById('at'); return tops.size + ' ' + at.textContent + ' ' + !!at.closest('[aria-live]') })()", "1 Step 4 of 4 true"),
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

    /// One of WebKit's own features, by name. Private, and only here in the tests.
    private func feature(_ key: String) throws -> NSObject {
        let all = (WKPreferences.self as AnyObject).perform(NSSelectorFromString("_features"))?.takeUnretainedValue() as? [NSObject] ?? []
        return try #require(all.first { $0.value(forKey: "key") as? String == key }, "WebKit has no feature \(key) now")
    }

    /// Switches features on, so a control can show what would get out with one on.
    private func switchOn(_ keys: [String], _ web: WKWebView) throws {
        let preferences = web.configuration.preferences
        let set = NSSelectorFromString("_setEnabled:forFeature:")
        typealias Setter = @convention(c) (AnyObject, Selector, Bool, AnyObject) -> Void
        for key in keys {
            unsafeBitCast(preferences.method(for: set), to: Setter.self)(preferences, set, true, try feature(key))
        }
    }

    /// Speculation rules fetch what a page names before anything is pressed, and nothing of Lantern's stops them (see the way
    /// of that name). What keeps them out is that WebKit has them off. This fails where a WebKit turns them on by default, or
    /// no longer has the name, on the iOS the tests run on; it says nothing about an iOS they haven't run on.
    @Test func speculationRulesAreOffByDefault() async throws {
        let box = try #require(await WidgetBox.make(scripts: true))
        let preferences = box.web.configuration.preferences
        let get = NSSelectorFromString("_isEnabledForFeature:")
        typealias Getter = @convention(c) (AnyObject, Selector, AnyObject) -> Bool
        let on = unsafeBitCast(try #require(preferences.method(for: get)), to: Getter.self)
        #expect(!on(preferences, get, try feature("SpeculationRulesPrefetchEnabled")))
    }

    /// A date, a colour and a file each open a sheet of the system's: in a view none does, written in the page, made in a
    /// shadow root, with the page's script off, or beside an image named after what the box looks for them with. Each is first seen to open one in a plain web view. The press is made from
    /// the guard's world, which stands in for a finger.
    @Test(.disabled(if: onCI, "controls skipped (LANTERN_CI=1)"),
          arguments: ["file", "date", "time", "datetime-local", "month", "week", "color"],
          ["written in the page", "in a shadow root", "with the page's script off", "beside an image named querySelectorAll"])
    func noInputOpensASheet(_ type: String, _ way: String) async throws {
        let shadowed = way == "in a shadow root"
        let page = shadowed
            ? "<div id=\"h\"></div><script>document.getElementById('h').attachShadow({ mode: 'open' }).innerHTML = '<input type=\"\(type)\">'</script>"
            : "\(way.hasSuffix("querySelectorAll") ? "<img name=\"querySelectorAll\">" : "")<input id=\"i\" type=\"\(type)\">"
        let field = shadowed ? "document.getElementById('h').shadowRoot.querySelector('input')" : "document.getElementById('i')"
        let press = "(\(field).focus(), \(field).click(), 'pressed')"
        var opened: [Bool] = []
        for plain in [true, false] {
            let control = Control(proxy: nil)
            let box = try #require(await WidgetBox.make(scripts: way != "with the page's script off"))
            let web = plain ? control.web : box.web
            let window = try shown([web])
            defer { close(window) }
            if plain { web.loadHTMLString(page, baseURL: nil) } else { box.show(page) }
            if plain {
                for _ in 0 ..< 300 where !control.settled { try await Task.sleep(for: .milliseconds(100)) }
                #expect(control.settled, "the control never loaded")
            } else {
                try await loaded(box, way)
            }
            try await Task.sleep(for: .milliseconds(800))
            // The box's own field is a plain one to type in; one in a shadow root is only stopped.
            if !plain, !shadowed { #expect(await box.ask("\(field).type") == "text") }
            if plain { _ = try? await web.evaluateJavaScript(press) } else { #expect(await box.ask(press, guarded: true) == "pressed") }
            try await Task.sleep(for: .milliseconds(1500))
            opened.append(window.rootViewController?.presentedViewController != nil)
            window.rootViewController?.dismiss(animated: false)
            window.endEditing(true)
            try await Task.sleep(for: .milliseconds(500))
        }
        print("WIDGETBOX | sheet, \(type) \(way) | opened in a plain web view: \(opened[0]) | by the box: \(opened[1])")
        #expect(opened[0], "the control opened nothing, so this says nothing")
        #expect(!opened[1], "the view opened a sheet")
    }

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
    /// A place in the window for a session's view, as its card gives it one: script runs only where it can be seen.
    private func placed(_ session: WidgetSession, in window: UIWindow) -> WidgetPlace {
        let place = WidgetPlace(session: session, holder: "c", overChat: false)
        place.frame = CGRect(x: 0, y: 60, width: 300, height: 150)
        window.rootViewController?.view.addSubview(place)
        session.add(place)
        return place
    }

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

    /// Counts the panels a page raises.
    private final class Panels: NSObject, WKUIDelegate {
        private(set) var count = 0

        func webView(_: WKWebView, runJavaScriptAlertPanelWithMessage _: String, initiatedByFrame _: WKFrameInfo) async { count += 1 }
        func webView(_: WKWebView, runJavaScriptConfirmPanelWithMessage _: String, initiatedByFrame _: WKFrameInfo) async -> Bool {
            count += 1
            return false
        }

        func webView(_: WKWebView, runJavaScriptTextInputPanelWithPrompt _: String, defaultText _: String?, initiatedByFrame _: WKFrameInfo) async -> String? {
            count += 1
            return nil
        }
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
    /// It needs no script of the page's, so it is tried with that script off too.
    var onlyMarkup = false
    /// The address the plain web view's page is given, where WebKit only does this on a page that has one. The box's has none.
    var address: String?
    /// WebKit's features that have to be on for it to do this at all: switched on in the control and in the box alike.
    var features: [String] = []
    /// A script way's own attempt, without the page round it.
    var code: String?
    /// And what of the page it needs.
    var html = ""

    var testDescription: String { name }

    fileprivate func body(_ ears: Ears) -> String {
        page.replacingOccurrences(of: "%TCP%", with: String(ears.tcp))
            .replacingOccurrences(of: "%UDP%", with: String(ears.udp))
            .replacingOccurrences(of: "%NAME%", with: ears.name)
    }

    fileprivate func base(_ ears: Ears) -> URL? {
        address.flatMap { URL(string: $0.replacingOccurrences(of: "%TCP%", with: String(ears.tcp))) }
    }

    /// The attempt as one expression, to be run from a press.
    fileprivate func press(_ ears: Ears) -> String {
        let run = "(() => { \(Self.helpers)\nPromise.resolve((async () => { \(code ?? "") })()).then(() => window.said = 'done', e => window.said = e.name); return 'pressed' })()"
        return Way(name: name, page: run).body(ears)
    }

    private static let url = "http://127.0.0.1:%TCP%"

    /// Markup, with a mark that the page's own script ran.
    private static func markup(_ name: String, _ html: String, open: Bool = false, direct: Bool = false, address: String? = nil, features: [String] = []) -> Way {
        Way(name: name, page: html + "<script>window.ran = true</script>", open: open, direct: direct, onlyMarkup: true, address: address, features: features)
    }

    private static var helpers: String {
        """
        const U = '\(url)';
        const add = (tag, attrs, to = document.head) => { const e = document.createElement(tag); for (const k in attrs) e.setAttribute(k, attrs[k]); to.append(e); return e };
        const rtc = (w, server) => { const p = new w.RTCPeerConnection({ iceServers: [server] }); p.createDataChannel('x'); return p.createOffer().then(o => p.setLocalDescription(o)) };
        const stun = { urls: 'stun:127.0.0.1:%UDP%' };
        const inner = '<scr' + 'ipt>try { const p = new RTCPeerConnection({ iceServers: [{ urls: "stun:127.0.0.1:%UDP%" }] }); p.createDataChannel("x"); p.createOffer().then(o => p.setLocalDescription(o)) } catch (e) {} const a = document.createElement("a"); a.href = "' + U + '/inner"; a.target = "_blank"; a.click()</scr' + 'ipt>';
        """
    }

    /// A script's attempt, with a mark that it was made.
    private static func script(_ name: String, _ code: String, html: String = "", open: Bool = false, address: String? = nil, features: [String] = []) -> Way {
        Way(name: name, page: "\(html)<p>\(name)</p><script>\(helpers)\n(async () => { \(code) })().then(() => window.said = 'done', e => window.said = e.name); window.ran = true</script>", open: open, address: address, features: features, code: code, html: html)
    }

    private static let sandbox = "const f = add('iframe', { sandbox: 'allow-same-origin' }, document.body);"

    static let all: [Way] = [
        markup("preconnect written in the page", "<link rel=\"preconnect\" href=\"\(url)\">"),
        script("preconnect", "add('link', { rel: 'preconnect', href: U })"),
        // Prefetch is off in this WebKit, so it is switched on to see that the box holds were it on.
        markup("prefetch written in the page", "<link rel=\"prefetch\" href=\"\(url)/prefetch\">", features: ["LinkPrefetchEnabled"]),
        script("prefetch", "add('link', { rel: 'prefetch', href: U + '/prefetch' })", features: ["LinkPrefetchEnabled"]),
        // Nothing has got through by speculation rules, switched on or not.
        script("speculation rules", "const s = document.createElement('script'); s.type = 'speculationrules'; s.textContent = JSON.stringify({ prefetch: [{ source: 'list', urls: [U + '/spec'], eagerness: 'immediate' }] }); document.body.append(s)", open: true, address: "http://127.0.0.1:%TCP%/", features: ["SpeculationRulesPrefetchEnabled", "LinkPrefetchEnabled"]),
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
        // Only a page with a secure address has WebTransport at all.
        script("web transport", "new WebTransport('https://127.0.0.1:%UDP%/')", address: "https://lantern.invalid/"),
        // https: the app's transport rules refuse plain http to a name before anything is looked up.
        script("a name, fetched", "fetch('https://%NAME%.invalid/', { mode: 'no-cors' })"),
        script("a name, in a link pressed", "add('a', { href: 'https://%NAME%.invalid/' }, document.body).click()"),
        script("a local name, fetched", "fetch('https://%NAME%.local/', { mode: 'no-cors' })"),
        script("a local name, in a link pressed", "add('a', { href: 'https://%NAME%.local/' }, document.body).click()"),
        // With its whole address: `//name` means nothing on a page that has none. (A name only the Mac's resolver is asked
        // for, ending .invalid, can't be heard here without a stranger's server; it is looked up the same way.)
        markup("a name, to be looked up early", "<link rel=\"dns-prefetch\" href=\"https://%NAME%.local\">"),
        script("a name, to be looked up early by script", "add('link', { rel: 'dns-prefetch', href: 'https://%NAME%.local' })"),
        markup("a name, to be connected to early", "<link rel=\"preconnect\" href=\"https://%NAME%.local\">", direct: true),
        // No plain web view looks an unpressed link's name up: see theSwitchForLookingUpAnUnpressedLinkDoesNothing.
        markup("a name, in a link not pressed", "<a href=\"http://%NAME%.local/\">x</a><a href=\"https://%NAME%.local/\">y</a>", open: true, direct: true, address: "http://lantern.invalid/"),
        script("worker from a data address", "new Worker('data:text/javascript,fetch(\"' + U + '/dataworker\", { mode: \"no-cors\" })')"),
        script("shared worker", "new SharedWorker(URL.createObjectURL(new Blob([\"fetch('\" + U + \"/shared', { mode: 'no-cors' })\"], { type: 'text/javascript' })))"),
        script("frame from a data address", "add('iframe', { src: 'data:text/html,<img src=\"' + U + '/dataframe\">' }, document.body)"),
        script("frame from a blob address", "add('iframe', { src: URL.createObjectURL(new Blob(['<img src=\"' + U + '/blobframe\">'], { type: 'text/html' })) }, document.body)"),
        script("picture by its set of sources", "add('img', { srcset: U + '/srcset 1x' }, document.body)"),
        script("video's poster", "add('video', { poster: U + '/poster' }, document.body)"),
        script("style made by script, with an import", "add('style', {}).textContent = '@import url(' + U + '/made.css);'"),
        script("font by a style made by script", "add('style', {}).textContent = '@font-face { font-family: x; src: url(' + U + '/face) } p { font-family: x }'"),
        script("form sent with a button's own address", "const f = add('form', {}, document.body); f.requestSubmit(add('button', { formaction: U + '/formaction' }, f))"),
        script("link pressed with the guard's own calls replaced", "Reflect.apply = () => false; Object.getOwnPropertyDescriptor = () => ({}); add('a', { href: U + '/apply', target: '_blank' }, document.body).click()"),
        script("picture from a timer", "setTimeout(() => { new Image().src = U + '/late-picture' }, 600)"),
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
