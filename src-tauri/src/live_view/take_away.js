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
