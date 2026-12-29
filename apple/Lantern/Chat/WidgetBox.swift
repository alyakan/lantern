import LanternLink
import LanternView
import Network
import UIKit
import WebKit

/// The only way a widget is ever drawn. A widget is a small page Claude wrote, so it's treated as a stranger's: it has its own
/// HTML, CSS, SVG and script, and reaches nothing else. WidgetBoxTests holds each way out against real listeners.
///
/// The seals, each there for something the others miss:
/// - a content rule list that blocks every load: without it no box is made;
/// - the widget sits in a sandboxed frame of a page Lantern writes, so it can't move that page or open another, and it gets
///   no frames of its own;
/// - a script in every frame that takes away WebRTC, which the rules don't see; stops a link being followed, for which WebKit
///   opens a connection before anyone is asked, and anything being dragged out; and takes away the ways to hand something to
///   another app, to be heard, to take the keyboard, or to ask anything of the device;
/// - a policy, first in both pages;
/// - nothing kept, no windows, no camera, no files;
/// - a proxy that answers nothing, for what would leave this device. It doesn't cover this device's own addresses.
@MainActor
final class WidgetBox: NSObject, WKNavigationDelegate, WKUIDelegate {
    /// Whether a widget's own script runs in a shipped build: see `Session.widgetTouch`, which says what isn't shown.
    static let shippedScripts = Session.widgetTouch
    #if DEBUG
        /// The widget fixtures turn scripts on, to show what they would do.
        static var scripts = shippedScripts
        /// Off only for the fixture that shows what a tap on a link does without the guard.
        static var guardsLinks = true
        /// For the tests, which have no finger: what a page's own script does is kept as if one did it.
        static var trustsScriptEvents = false
        /// Whether presses are made with no finger. (A test says so.)
        static var assisted: () -> Bool = { WidgetBox.assisting() }
    #else
        static let scripts = shippedScripts
        static let guardsLinks = true
        static let assisted: () -> Bool = { WidgetBox.assisting() }
    #endif

    /// VoiceOver and Switch Control press with no finger down. UIKit says nothing of Full Keyboard Access or Voice Control.
    private static func assisting() -> Bool { UIAccessibility.isVoiceOverRunning || UIAccessibility.isSwitchControlRunning }

    /// What the widget's page may do: its own style and pictures, and its own script or none.
    static func policy(scripts: Bool) -> String {
        "default-src 'none'; script-src \(scripts ? "'unsafe-inline'" : "'none'"); style-src 'unsafe-inline'; img-src data: blob:; "
            + "font-src data:; form-action 'none'; base-uri 'none'"
    }
    static let blockAll = #"[{"trigger":{"url-filter":".*"},"action":{"type":"block"}}]"#

    /// What both scripts below start with: what a link is. Nothing is asked of a node by its name, since a form lets its
    /// markup answer to any name (`<input name="hasAttribute">`), in every world. All of it is taken from the prototypes
    /// before there is any markup or any script of the widget's.
    private static let tellsLinks = """
    // Taken now, before the widget can replace it: `call` on a function is looked up when it is used.
    const apply = Reflect.apply
    const read = (proto, name) => Object.getOwnPropertyDescriptor(proto, name).get
    const kind = read(Node.prototype, 'nodeType'), named = read(Element.prototype, 'localName'), space = read(Element.prototype, 'namespaceURI')
    const has = Element.prototype.hasAttribute, hasIn = Element.prototype.hasAttributeNS
    // What can be a link, told by what it is: its address may be given to it while the click is on its way.
    const linkable = node => {
      if (apply(kind, node, []) !== 1) return false
      const name = apply(named, node, [])
      return name === 'a' || name === 'area' || apply(space, node, []) === 'http://www.w3.org/1998/Math/MathML'
        || apply(has, node, ['href']) || apply(hasIn, node, ['http://www.w3.org/1999/xlink', 'href'])
    }
    """

    /// For the guard: every shadow root, handed to `adopt` as it is made, before the page has it, so that what listens there
    /// is first. The page's world says so with the host (see takeAway), which from out here is the outermost one when it sits
    /// in another root, so all under that are looked at too.
    private static let hearsRoots = """
    const rootOf = Object.getOwnPropertyDescriptor(Element.prototype, 'shadowRoot').get, under = DocumentFragment.prototype.querySelectorAll
    const rooted = adopt => {
      const known = new WeakSet()
      const look = host => {
        const root = Reflect.apply(rootOf, host, [])
        if (!root) return
        if (!known.has(root)) { known.add(root); adopt(root) }
        for (const each of Reflect.apply(under, root, ['*'])) look(each)
      }
      addEventListener('lantern-root', event => { try { look(event.relatedTarget) } catch {} }, true)
    }
    """

    /// Run before anything else in every frame, in the page's own world: what isn't to be there.
    private static let takeAway = """
    (() => {
      const gone = (where, name, value = undefined) => { try { Object.defineProperty(where, name, { value, configurable: false, writable: false }) } catch {} }
      \(tellsLinks)
      // WebRTC finds its own way out.
      for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'RTCDataChannel', 'RTCIceTransport', 'RTCDtlsTransport', 'RTCSctpTransport', 'WebTransport']) gone(window, name)
      // Nothing is handed to the clipboard or another app, and nothing is asked about the device.
      for (const name of ['clipboard', 'share', 'canShare', 'geolocation', 'mediaDevices']) gone(Navigator.prototype, name)
      // Nothing is heard: no policy covers a made sound or a voice. No worker, which none of this would reach into, and no
      // sheet to pay with.
      for (const name of ['AudioContext', 'webkitAudioContext', 'OfflineAudioContext', 'webkitOfflineAudioContext', 'Audio', 'speechSynthesis', 'SpeechSynthesis', 'SpeechSynthesisUtterance', 'SpeechRecognition', 'webkitSpeechRecognition', 'Worker', 'SharedWorker', 'PaymentRequest', 'ApplePaySession']) gone(window, name)
      const nothing = () => {}
      gone(HTMLMediaElement.prototype, 'play', () => Promise.resolve())
      // The keyboard and the place in the chat stay the person's: script focuses nothing, raises no picker and scrolls to
      // nothing. A finger on a field still focuses it.
      for (const proto of [HTMLElement.prototype, SVGElement.prototype, window.MathMLElement && MathMLElement.prototype, window]) {
        if (proto) gone(proto, 'focus', nothing)
      }
      for (const proto of [HTMLInputElement.prototype, HTMLTextAreaElement.prototype]) {
        for (const name of ['select', 'setSelectionRange', 'setRangeText', 'showPicker']) gone(proto, name, nothing)
      }
      gone(HTMLSelectElement.prototype, 'showPicker', nothing)
      // A dialog raised the usual way moves the keyboard into itself, so it only opens. A popover script raises does the same.
      const mark = Element.prototype.setAttribute
      for (const name of ['show', 'showModal']) gone(window.HTMLDialogElement?.prototype ?? {}, name, function () { apply(mark, this, ['open', '']) })
      for (const name of ['showPopover', 'togglePopover']) gone(HTMLElement.prototype, name, nothing)
      for (const name of ['scrollIntoView', 'scrollIntoViewIfNeeded']) gone(Element.prototype, name, nothing)
      // Reporting what is empty moves the keyboard to it, so it only checks. Nothing is submitted in here anyway.
      for (const proto of [HTMLInputElement, HTMLTextAreaElement, HTMLSelectElement, HTMLButtonElement, HTMLFormElement, HTMLFieldSetElement, HTMLObjectElement, HTMLOutputElement].map(made => made.prototype)) {
        gone(proto, 'reportValidity', proto.checkValidity)
      }
      gone(Document.prototype, 'execCommand', () => false)
      // No corner the link guard can't see into: every shadow root is open, and none is made from markup.
      // What a field in one says when it is found empty doesn't come out of it, so it is silenced there, before the page has
      // the root. (A copy of a root would be without that, so none is made.)
      const attach = Element.prototype.attachShadow, listen = EventTarget.prototype.addEventListener, refuse = Event.prototype.preventDefault
      const quiet = event => apply(refuse, event, [])
      const tell = EventTarget.prototype.dispatchEvent, Told = FocusEvent
      gone(Element.prototype, 'attachShadow', function (init) {
        const root = apply(attach, this, [{ ...init, mode: 'open', clonable: false }])
        apply(listen, root, ['invalid', quiet, true])
        // The guard hears of it before the page has it (see `hearsRoots`). The options take nothing from the page's
        // Object.prototype, whose getters would run its own code in between.
        apply(tell, window, [new Told('lantern-root', { __proto__: null, relatedTarget: this })])
        return root
      })
      gone(HTMLElement.prototype, 'attachInternals')
      gone(Element.prototype, 'setHTMLUnsafe')
      gone(ShadowRoot.prototype, 'setHTMLUnsafe')
      gone(Document, 'parseHTMLUnsafe')
      // Writing the document anew would drop the guard's listeners.
      for (const name of ['open', 'write', 'writeln']) gone(Document.prototype, name, () => {})
      // A click made by script can't always be taken back: one on a link never put in the page is on no path the guard
      // hears, and one that can't be cancelled is followed whatever anyone says. So script doesn't click links at all.
      // Everything used to tell is taken now, before the widget can replace it.
      const parent = read(Node.prototype, 'parentNode'), host = read(ShadowRoot.prototype, 'host'), type = read(Event.prototype, 'type')
      const slotOfElement = read(Element.prototype, 'assignedSlot'), slotOfText = read(Text.prototype, 'assignedSlot')
      const click = HTMLElement.prototype.click, dispatch = EventTarget.prototype.dispatchEvent
      // The way a click goes up from a node: the slot it is shown in, else its parent, and from a shadow root its host.
      const above = node => {
        const is = apply(kind, node, [])
        const slot = is === 1 ? apply(slotOfElement, node, []) : is === 3 ? apply(slotOfText, node, []) : null
        return slot || apply(parent, node, []) || (is === 11 ? apply(host, node, []) : null)
      }
      const linked = target => {
        try {
          for (let node = target; node; node = above(node)) {
            if (linkable(node)) return true
          }
        } catch { return true }
        return false
      }
      // A click on a label hands its field the keyboard, so script clicks no label and nothing typed in. A box to tick or a
      // button takes none, in a label or out of one.
      const closest = Element.prototype.closest, matches = Element.prototype.matches
      const pressed = 'input:is([type=checkbox i], [type=radio i], [type=button i], [type=range i], [type=submit i], [type=reset i]), button'
      const typed = target => {
        try {
          const element = apply(kind, target, []) === 1 ? target : apply(parent, target, [])
          return !!element && !apply(matches, element, [pressed]) && !!apply(closest, element, ['label, textarea, select, input'])
        } catch { return true }
      }
      // A button that opens a popover or a dialog hands the keyboard to what is in it, so that is a finger's to press: script
      // opens none, here as with showPopover.
      const opens = target => {
        try {
          const element = apply(kind, target, []) === 1 ? target : apply(parent, target, [])
          return !!element && !!apply(closest, element, ['[popovertarget], [commandfor]'])
        } catch { return true }
      }
      gone(HTMLElement.prototype, 'click', function () { if (!linked(this) && !typed(this) && !opens(this)) apply(click, this, []) })
      gone(EventTarget.prototype, 'dispatchEvent', function (event) {
        const sent = apply(type, event, [])
        if ((sent === 'click' || sent === 'auxclick') && (linked(this) || typed(this) || opens(this))) return false
        return apply(dispatch, this, [event])
      })
    })()
    """

    /// Stops a link being followed, and anything being dragged out. In a world of its own, so the page can't take its
    /// `preventDefault` or its path away, and registered first, on the way down, so nothing in the widget gets ahead of it.
    private static let stayHere = """
    (() => {
      \(tellsLinks)
      const stay = event => {
        // When it can't be told, the link isn't followed.
        let follows = true
        try { follows = event.composedPath().some(node => node instanceof Node && linkable(node)) } catch {}
        if (follows) event.preventDefault()
      }
      addEventListener('click', stay, true)
      addEventListener('auxclick', stay, true)
      addEventListener('dragstart', event => event.preventDefault(), true)
      // A form that finds a field empty says so and moves the keyboard to it. Here it says nothing: nothing is submitted.
      addEventListener('invalid', event => event.preventDefault(), true)
      // What opens a sheet of the system's (a date, a colour, a file) is a plain field to type in. One in a shadow root is
      // out of that sight, so it is stopped where it is pressed or takes the keyboard instead.
      const sheet = 'input:is([type=date i], [type=time i], [type=datetime-local i], [type=month i], [type=week i], [type=color i], [type=file i])'
      const matches = Element.prototype.matches
      const opens = event => { try { const node = event.composedPath()[0]; return matches.call(node, sheet) ? node : null } catch { return null } }
      addEventListener('click', event => { if (opens(event)) event.preventDefault() }, true)
      addEventListener('focus', event => opens(event)?.blur(), true)
      // Both taken now: an image can answer to the name of anything a document has (`<img name="querySelectorAll">`), in
      // this world too.
      const found = Document.prototype.querySelectorAll, retype = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'type').set
      // No password is typed here, so none is offered from the phone's own: the field is shut, however and whenever it
      // became one, and no other field asks for a saved login or a code.
      const secret = 'input[type=password i]'
      const asks = ['username', 'current-password', 'new-password', 'one-time-code'].map(what => '[autocomplete~=' + what + ' i]').join()
      const set = Element.prototype.setAttribute
      const shut = event => {
        try {
          const node = event.composedPath()[0]
          if (!matches.call(node, secret)) return
          apply(set, node, ['disabled', ''])
          apply(HTMLElement.prototype.blur, node, [])
        } catch {}
      }
      addEventListener('focus', shut, true)
      addEventListener('pointerdown', shut, true)
      // The page and every shadow root in it. Only what isn't put right yet is picked, so what is written here doesn't call
      // for it to be written again.
      \(hearsRoots)
      const roots = []
      const put = (scope, query) => {
        for (const input of apply(query, scope, [sheet])) apply(retype, input, ['text'])
        for (const input of apply(query, scope, [secret + ':not([disabled])'])) {
          apply(HTMLElement.prototype.blur, input, [])
          apply(set, input, ['disabled', ''])
        }
        for (const field of apply(query, scope, [':is(' + asks + ')'])) apply(set, field, ['autocomplete', 'off'])
      }
      const seen = { subtree: true, childList: true, attributes: true, attributeFilter: ['type', 'disabled', 'autocomplete'] }
      const watcher = new MutationObserver(() => { put(document, found); for (const root of roots) put(root, under) })
      watcher.observe(document, seen)
      const hear = EventTarget.prototype.addEventListener
      rooted(root => {
        roots.push(root)
        apply(hear, root, ['focus', shut, true])
        watcher.observe(root, seen)
      })
    })()
    """

    /// Sees what a person does in the widget, so it can be done again to a page drawn afresh (see WidgetMoves), and that its
    /// script threw. In the guard's world with the only way to post: the page can neither say something was done nor hear
    /// what is said. `trusts`: the tests' stand-in for a finger.
    private static func listens(trusts: Bool, assisted: Bool) -> String {
        """
        (() => {
          const handler = window.webkit?.messageHandlers?.lanternMoves
          if (!handler) return
          const post = handler.postMessage.bind(handler)
          const apply = Reflect.apply, all = \(trusts)
          const read = (proto, name) => Object.getOwnPropertyDescriptor(proto, name).get
          const write = (proto, name) => Object.getOwnPropertyDescriptor(proto, name).set
          const kind = read(Node.prototype, 'nodeType'), parent = read(Node.prototype, 'parentNode')
          const named = read(Element.prototype, 'localName'), before = read(Element.prototype, 'previousElementSibling')
          const children = read(Element.prototype, 'children'), item = HTMLCollection.prototype.item
          const body = read(Document.prototype, 'body'), closest = Element.prototype.closest, attribute = Element.prototype.getAttribute
          const typeOf = read(HTMLInputElement.prototype, 'type'), checked = read(HTMLInputElement.prototype, 'checked')
          const click = HTMLElement.prototype.click, dispatch = EventTarget.prototype.dispatchEvent
          const targeted = read(Event.prototype, 'target'), along = Event.prototype.composedPath
          const top = read(Document.prototype, 'documentElement'), editable = read(HTMLElement.prototype, 'isContentEditable')
          // What says what became of it by itself. An input that is a button says nothing but that it was pressed.
          const fielded = 'input:not([type=button i], [type=submit i], [type=reset i], [type=image i]), textarea, select, label'
          // Something done can't be kept: said once, and then what came before isn't done again either.
          let told = false
          const lose = () => { if (!told) { told = true; post({ kind: 'lost' }) } }
          // Inside a shadow root: from out here only its host is seen, and doing it again on the host would be something else.
          const hidden = event => apply(along, event, [])[0] !== apply(targeted, event, [])
          const fields = { input: HTMLInputElement.prototype, textarea: HTMLTextAreaElement.prototype, select: HTMLSelectElement.prototype }
          // Doing it again must not keep it twice.
          let again = false
          // Somebody has touched it, and the latest finger down hasn't been answered with a tap back.
          let touched = all, fresh = false
          // A page can tick its own box, with an event as real as a finger's: a finger answers for a few, and no more.
          let choices = all ? 4 : 0
          // And whatever the road, the app is told no more than this a second.
          let since = 0, said = 0
          const now = performance.now.bind(performance)
          const real = event => !again && (all || event.isTrusted)
          const place = node => {
            const way = [], top = apply(body, document, [])
            while (node && node !== top) {
              let n = 0
              for (let left = apply(before, node, []); left; left = apply(before, left, [])) n++
              way.unshift(n)
              node = apply(parent, node, [])
              if (node && apply(kind, node, []) !== 1) return null
            }
            return node === top && way.length <= 64 ? way : null
          }
          const element = node => node && apply(kind, node, []) !== 1 ? apply(parent, node, []) : node
          const keep = (node, what, value, choice) => {
            const path = place(node)
            if (!path) return lose()
            if (now() - since > 1000) { since = now(); said = 0 }
            if (++said > 200) return lose()
            post({ path, kind: what, value, chose: choice && fresh })
            if (choice) fresh = false
          }
          // The keyboard stays where the person has it, which is most likely the chat's box: a field here keeps it only when
          // a finger has just been on it, when it goes on from the field that has the keyboard, just after a key heard here,
          // or while somebody presses with no finger (VoiceOver, Switch Control). Else it gives it straight back, before the app
          // hears of it.
          let down = null, downAt = 0, keyAt = -Infinity, assisted = \(assisted)
          Object.defineProperty(window, 'lanternAssisted', { value: on => { assisted = !!on } })
          const control = read(HTMLLabelElement.prototype, 'control'), blur = HTMLElement.prototype.blur
          const takesTyping = node => {
            try {
              if (apply(kind, node, []) !== 1) return false
              const name = apply(named, node, [])
              if (name === 'input') return !/^(checkbox|radio|button|submit|reset|image|range|file|hidden)$/.test(apply(typeOf, node, []))
              return name === 'textarea' || name === 'select' || apply(editable, node, [])
            } catch { return false }
          }
          const on = (from, field) => {
            for (let node = from; node; node = apply(parent, node, [])) {
              if (node === field || apply(kind, node, []) === 1 && apply(named, node, []) === 'label' && apply(control, node, []) === field) return true
            }
            return false
          }
          // The field let through last, and whether the view has the keyboard: a page keeps its field focused after the app's
          // own has taken it back.
          let held = null
          const focusing = Document.prototype.hasFocus
          const hear = EventTarget.prototype.addEventListener, answered = new WeakSet()
          const answer = event => {
            if (answered.has(event)) return
            answered.add(event)
            const path = apply(along, event, []), field = path[0], from = event.relatedTarget
            if (!takesTyping(field)) return
            const here = apply(focusing, document, [])
            // Going on from the field let through moves nothing. Only from that one: what else held the focus may have been
            // made a field since.
            if (!(from && from === held && here)) {
              if (again || !(now() - keyAt < 1000 || (down && now() - downAt < 3000 ? on(down, field) : assisted))) return apply(blur, field, [])
            }
            held = field
          }
          addEventListener('focus', answer, true)
          // Moving about inside a shadow root is heard in it and nowhere else.
          \(hearsRoots)
          rooted(root => apply(hear, root, ['focus', answer, true]))
          // A finger held on a field is answered when it lifts.
          addEventListener('pointerup', event => { if (real(event) && down) downAt = now() }, true)
          addEventListener('keydown', event => { if (real(event)) keyAt = now() }, true)
          addEventListener('pointerdown', event => {
            if (!real(event)) return
            down = apply(along, event, [])[0]
            downAt = now()
            touched = fresh = true
            choices = 4
          }, true)
          // Any finger or key is told, whatever comes of it, so the card follows: a drag of the view's own is never a move.
          let felt = -Infinity
          const touching = event => {
            if (!real(event) || event.type === 'pointermove' && !event.buttons || now() - felt < 200) return
            felt = now()
            post({ kind: 'finger' })
          }
          for (const type of ['pointerdown', 'pointermove', 'pointerup', 'keydown']) addEventListener(type, touching, true)
          addEventListener('input', event => {
            const node = event.target
            if (!real(event) || apply(kind, node, []) !== 1) return
            if (hidden(event)) return lose()
            const name = apply(named, node, [])
            // Typed into something that is no field, which can't be typed into again.
            if (name !== 'textarea' && name !== 'input' && name !== 'select') { if (apply(editable, node, [])) lose(); return }
            if (name !== 'textarea' && !(name === 'input' && !/^(checkbox|radio|file|button|submit|reset|image|password)$/.test(apply(typeOf, node, [])))) return
            touched = true
            keep(node, 'set', apply(read(fields[name], 'value'), node, []), false)
          }, true)
          addEventListener('change', event => {
            const node = event.target
            // A script's own click on a box changes it with an event as real as a finger's: nothing until there was a finger.
            if (!real(event) || !touched || apply(kind, node, []) !== 1) return
            if (hidden(event)) return lose()
            const name = apply(named, node, [])
            const box = name === 'input' && /^(checkbox|radio)$/.test(apply(typeOf, node, []))
            if (name !== 'select' && !box || choices < 1) return
            choices--
            if (box) keep(node, 'check', apply(checked, node, []) ? '1' : '0', true)
            else keep(node, 'set', apply(read(HTMLSelectElement.prototype, 'value'), node, []), true)
          }, true)
          // A form sent by Return alone presses nothing, so there is nothing to do it again by. The keyboard's Return says no
          // key either: what is left is a `submit` with no button behind it, while a field is typed in and nothing was just
          // pressed (a press that sends the form is done again, and sends it again).
          let tapped = -Infinity
          const focused = read(Document.prototype, 'activeElement')
          addEventListener('submit', event => {
            if (real(event) && !event.submitter && now() - tapped > 200 && takesTyping(apply(focused, document, []))) lose()
          }, true)
          addEventListener('click', event => {
            const node = element(event.target)
            // A tap beside everything, on the page itself, does nothing.
            if (!real(event) || !node || apply(kind, node, []) !== 1 || node === apply(top, document, [])) return
            if (hidden(event)) return lose()
            touched = true
            tapped = now()
            // A tap without a finger down (VoiceOver's) answers for choices too. A script's own click isn't trusted.
            if (event.isTrusted) choices = 4
            if (apply(closest, node, [fielded])) return
            const pressed = apply(closest, node, ['button, summary, [role=button], [role=tab], [role=radio], [onclick]'])
            keep(node, 'press', '', !!pressed && apply(attribute, pressed, ['role']) !== 'switch')
          }, true)
          let failed = false
          addEventListener('error', event => {
            if (failed || !(event instanceof ErrorEvent)) return
            failed = true
            post({ kind: 'failed' })
          }, true)
          const find = way => way.reduce((node, n) => node && apply(item, apply(children, node, []), [n]), apply(body, document, []))
          Object.defineProperty(window, 'lanternReplay', { value: moves => {
            again = true
            try {
              for (const move of moves) {
                try {
                  const node = find(move.path)
                  if (!node) continue
                  const name = apply(named, node, [])
                  if (move.kind === 'press') {
                    // Never a field or a link: the page may not be the one the press was made on.
                    if (!apply(closest, node, [fielded + ', a, area'])) apply(dispatch, node, [new MouseEvent('click', { bubbles: true, cancelable: true, composed: true })])
                  } else if (move.kind === 'check') {
                    if (name === 'input' && /^(checkbox|radio)$/.test(apply(typeOf, node, [])) && apply(checked, node, []) !== (move.value === '1')) apply(click, node, [])
                  } else if (fields[name] && !(name === 'input' && /^(file|password)$/.test(apply(typeOf, node, [])))) {
                    apply(write(fields[name], 'value'), node, [move.value])
                    apply(dispatch, node, [new Event('input', { bubbles: true })])
                    apply(dispatch, node, [new Event('change', { bubbles: true })])
                  }
                } catch {}
              }
            } finally { again = false }
          } })
        })()
        """
    }

    private static let guardWorld = WKContentWorld.world(name: "lantern-widget-guard")

    /// The content controller keeps its handler, so the handler keeps no box.
    private final class Relay: NSObject, WKScriptMessageHandler {
        weak var box: WidgetBox?

        func userContentController(_: WKUserContentController, didReceive message: WKScriptMessage) {
            box?.heard(message.body)
        }
    }

    private static var compiled: [String: WKContentRuleList] = [:]

    let web: WKWebView
    private let scripts: Bool
    /// The widget's own frame, once it is there.
    private var frame: WKFrameInfo?
    /// Set while the page Lantern wrote is on its way in: the only navigation there ever is.
    private var loading = false
    /// The page's process died.
    var stopped: (() -> Void)?
    /// Something was done in the widget by a person; `chose`: a choice was made, worth a tap back.
    var moved: ((WidgetMove, _ chose: Bool) -> Void)?
    /// The widget's script threw.
    var failed: (() -> Void)?
    /// Something was done that can't be kept to be done again.
    var missed: (() -> Void)?
    /// A finger or a key is on the view.
    var felt: (() -> Void)?
    /// What was done before has been done again in this page.
    private(set) var replayed = false
    /// What the box was asked and what it answered, for the tests to print when a page isn't what they expect.
    var log: [String] = []

    /// A box, or none: when the rules can't be compiled, nothing is loaded at all. `rules` and `proxyPort` are for the tests.
    static func make(scripts: Bool = WidgetBox.scripts, rules: String = WidgetBox.blockAll, proxyPort: UInt16 = 9) async -> WidgetBox? {
        guard let list = await list(rules), let port = NWEndpoint.Port(rawValue: proxyPort) else { return nil }
        return WidgetBox(list, scripts: scripts, proxyPort: port)
    }

    private static func list(_ rules: String) async -> WKContentRuleList? {
        if let list = compiled[rules] { return list }
        let list = try? await WKContentRuleListStore.default()?.compileContentRuleList(forIdentifier: "lantern-widget", encodedContentRuleList: rules)
        compiled[rules] = list
        return list
    }

    private init(_ list: WKContentRuleList, scripts: Bool, proxyPort: NWEndpoint.Port) {
        let config = WKWebViewConfiguration()
        let store = WKWebsiteDataStore.nonPersistent()
        var proxy = ProxyConfiguration(socksv5Proxy: .hostPort(host: "127.0.0.1", port: proxyPort))
        proxy.allowFailover = false
        store.proxyConfigurations = [proxy]
        config.websiteDataStore = store
        config.userContentController.add(list)
        config.userContentController.addUserScript(WKUserScript(source: Self.takeAway, injectionTime: .atDocumentStart, forMainFrameOnly: false))
        if Self.guardsLinks {
            config.userContentController.addUserScript(WKUserScript(source: Self.stayHere, injectionTime: .atDocumentStart, forMainFrameOnly: false, in: Self.guardWorld))
        }
        let relay = Relay()
        if scripts {
            config.userContentController.add(relay, contentWorld: Self.guardWorld, name: "lanternMoves")
            #if DEBUG
                let trusts = Self.trustsScriptEvents
            #else
                let trusts = false
            #endif
            config.userContentController.addUserScript(WKUserScript(source: Self.listens(trusts: trusts, assisted: Self.assisted()), injectionTime: .atDocumentStart, forMainFrameOnly: false, in: Self.guardWorld))
        }
        config.preferences.javaScriptCanOpenWindowsAutomatically = false
        config.preferences.isFraudulentWebsiteWarningEnabled = false
        config.preferences.isElementFullscreenEnabled = false
        // No text of a widget's is selected, so there is no menu to copy or share a link's words from, with its address
        // behind them. Its own style can't ask for it back; `selectstart` cancelled in a script doesn't stop a long press.
        config.preferences.isTextInteractionEnabled = false
        config.dataDetectorTypes = []
        config.mediaTypesRequiringUserActionForPlayback = .all
        config.allowsInlineMediaPlayback = true
        config.allowsAirPlayForMediaPlayback = false
        config.allowsPictureInPictureMediaPlayback = false
        config.writingToolsBehavior = .none
        web = WKWebView(frame: .zero, configuration: config)
        self.scripts = scripts
        super.init()
        relay.box = self
        web.navigationDelegate = self
        web.uiDelegate = self
        web.allowsLinkPreview = false
        web.allowsBackForwardNavigationGestures = false
        web.isOpaque = false
        web.backgroundColor = .clear
        web.scrollView.backgroundColor = .clear
        web.scrollView.isScrollEnabled = false
        web.scrollView.bounces = false
        web.scrollView.contentInsetAdjustmentBehavior = .never
        for name in [UIAccessibility.voiceOverStatusDidChangeNotification, UIAccessibility.switchControlStatusDidChangeNotification] {
            NotificationCenter.default.addObserver(self, selector: #selector(assistanceChanged), name: name, object: nil)
        }
    }

    /// Told to the page's guard, once it is in and whenever it changes.
    @objc private func assistanceChanged() {
        guard scripts, let frame else { return }
        web.callAsyncJavaScript("lanternAssisted(on)", arguments: ["on": Self.assisted()], in: frame, in: Self.guardWorld)
    }

    /// The start of both pages Lantern writes: the policy comes before anything the widget says. Then WebKit is asked not to
    /// look names up ahead. No test shows the asking holds anything (see whatAskingForNoLookUpsAheadDoes).
    private static func head(scripts: Bool) -> String {
        "<!doctype html><html><head><meta http-equiv=\"Content-Security-Policy\" content=\"\(policy(scripts: scripts))\">"
            + "<meta http-equiv=\"x-dns-prefetch-control\" content=\"off\">"
            + "<meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1,maximum-scale=1\">"
    }

    /// The widget's own page.
    static func page(_ source: String, style: String, scripts: Bool = true) -> String {
        head(scripts: scripts) + "<style>\(style)</style></head><body>\(WidgetMarkup.tamed(source))</body></html>"
    }

    /// What the web view is given: a page of Lantern's own with nothing in it but the widget, in a frame that may run script
    /// and nothing else.
    static func document(_ source: String, style: String, scripts: Bool) -> String {
        let inside = page(source, style: style, scripts: scripts)
            .replacingOccurrences(of: "&", with: "&amp;")
            .replacingOccurrences(of: "\"", with: "&quot;")
        return head(scripts: scripts) + "<style>html,body{margin:0;padding:0;height:100%;overflow:hidden;background:transparent}"
            + "iframe{display:block;border:0;width:100%;height:100%}</style></head><body>"
            + "<iframe sandbox=\"allow-scripts\" srcdoc=\"\(inside)\"></iframe></body></html>"
    }

    func show(_ source: String, style: String = "") {
        loading = true
        frame = nil
        web.loadHTMLString(Self.document(source, style: style, scripts: scripts), baseURL: nil)
    }

    /// Gives the widget's page more of itself while it is written. Script in what is added this way never runs.
    func fill(_ source: String) async -> Bool {
        guard let frame else { return false }
        return (try? await web.callAsyncJavaScript(Self.filling, arguments: ["source": WidgetMarkup.tamed(source)], in: frame, contentWorld: Self.guardWorld)) as? Bool ?? false
    }

    /// What Lantern asks of a widget's page is asked in the guard's world, where the page's script replaces nothing, and
    /// takes the document from its prototype, since markup can answer to any name (`<img name="body">`).
    private static let filling = """
    Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML').set.call(Object.getOwnPropertyDescriptor(Document.prototype, 'body').get.call(document), source)
    return true
    """
    private static let standing = """
    return '' + Element.prototype.getBoundingClientRect.call(Object.getOwnPropertyDescriptor(Document.prototype, 'documentElement').get.call(document)).height
    """

    private func heard(_ body: Any) {
        guard let posted = body as? [String: Any] else { return }
        if posted["kind"] as? String == "finger" {
            felt?()
        } else if posted["kind"] as? String == "failed" {
            failed?()
        } else if let move = WidgetMove(posted: posted) {
            moved?(move, posted["chose"] as? Bool ?? false)
        } else {
            // Out of bounds, or the box saying so: something was done that won't be done again.
            missed?()
        }
    }

    /// Does again what was done before, once the page is in: false to `done` when it isn't yet. A handler of the page's can
    /// loop on what is done again, and then nothing is ever told. As with `height`, nothing waits here holding the box.
    func replay(_ moves: [WidgetMove], _ done: @escaping @MainActor (Bool) -> Void) {
        guard let frame, !web.isLoading else { return done(false) }
        let said = moves.map { ["path": $0.path, "kind": $0.kind.rawValue, "value": $0.value] as [String: Any] }
        web.callAsyncJavaScript("lanternReplay(moves); return true", arguments: ["moves": said], in: frame, in: Self.guardWorld) { [weak self] result in
            let did = (try? result.get()) as? Bool ?? false
            self?.replayed = did
            done(did)
        }
    }

    /// What an expression comes to inside the widget's frame, or nil when nothing there answers. `guarded`: asked in the
    /// link guard's world, where nothing is taken away (the tests use it to click as a finger would).
    func ask(_ expression: String, guarded: Bool = false) async -> String? {
        guard let frame else { return nil }
        let world: WKContentWorld = guarded ? Self.guardWorld : .page
        return (try? await web.callAsyncJavaScript("return String(\(expression))", arguments: [:], in: frame, contentWorld: world)) as? String
    }

    /// How tall the widget's page stands, told to `done`; nil when there's no page to ask yet. A page stuck in a loop never
    /// answers, so nothing waits here holding the box: letting go of it is what ends the page's process.
    func height(_ done: @escaping @MainActor (String?) -> Void) {
        guard let frame else { return done(nil) }
        web.callAsyncJavaScript(Self.standing, arguments: [:], in: frame, in: Self.guardWorld) { result in
            done((try? result.get()) as? String)
        }
    }

    /// The widget as it looks now, told to `done`. Held onto no more than `height` is.
    func picture(_ done: @escaping @MainActor (UIImage?) -> Void) {
        web.takeSnapshot(with: nil) { image, _ in done(image) }
    }

    func webView(_: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
        let verdict = decide(action)
        #if DEBUG
            log.append("\(verdict == .allow ? "allowed" : "refused") \(action.targetFrame?.isMainFrame == true ? "page" : "frame") \(action.request.url?.absoluteString.prefix(80) ?? "")")
        #endif
        return verdict
    }

    private func decide(_ action: WKNavigationAction) -> WKNavigationActionPolicy {
        let url = action.request.url?.absoluteString ?? ""
        guard let target = action.targetFrame else { return .cancel }
        if !target.isMainFrame {
            // There is one frame: the widget's own, written out in Lantern's page. A frame of the widget's would be a page
            // the guard can't see into (a closed shadow root in one opens a connection when its link is pressed), so none
            // gets a page.
            guard frame == nil, url == "about:srcdoc" else { return .cancel }
            frame = target
            return .allow
        }
        guard loading, url == "about:blank" else { return .cancel }
        loading = false
        return .allow
    }

    func webView(_: WKWebView, didFinish _: WKNavigation!) {
        log.append("finished")
        assistanceChanged()
    }

    func webView(_: WKWebView, didFail _: WKNavigation!, withError error: Error) {
        log.append("failed \(error.localizedDescription)")
    }

    func webView(_: WKWebView, didFailProvisionalNavigation _: WKNavigation!, withError error: Error) {
        log.append("failed to start \(error.localizedDescription)")
    }

    func webViewWebContentProcessDidTerminate(_: WKWebView) {
        log.append("process died")
        stopped?()
    }

    func webView(_: WKWebView, createWebViewWith _: WKWebViewConfiguration, for _: WKNavigationAction, windowFeatures _: WKWindowFeatures) -> WKWebView? {
        nil
    }

    func webView(_: WKWebView, decideMediaCapturePermissionsFor _: WKSecurityOrigin, initiatedBy _: WKFrameInfo, type _: WKMediaCaptureType) async -> WKPermissionDecision {
        .deny
    }

    func webView(_: WKWebView, requestDeviceOrientationAndMotionPermissionFor _: WKSecurityOrigin, initiatedByFrame _: WKFrameInfo) async -> WKPermissionDecision {
        .deny
    }

    func webView(_: WKWebView, runOpenPanelWith _: WKOpenPanelParameters, initiatedByFrame _: WKFrameInfo) async -> [URL]? {
        nil
    }

    func webView(_: WKWebView, contextMenuConfigurationFor _: WKContextMenuElementInfo) async -> UIContextMenuConfiguration? {
        nil
    }
}
