// Tells Lantern how tall the view stands, that a person used it (its picture is taken again), and that its script threw.
// Run in the guard's world of the view's own frame: the page can neither say any of it nor hear that it is said. All of it
// is taken from the prototypes before there is any markup, since markup can answer to any name.
(() => {
  if (window === top) return
  const handler = window.webkit?.messageHandlers?.lanternView
  if (!handler) return
  const post = handler.postMessage.bind(handler), apply = Reflect.apply
  const root = Object.getOwnPropertyDescriptor(Document.prototype, 'documentElement').get
  const box = Element.prototype.getBoundingClientRect, now = performance.now.bind(performance)
  const later = setTimeout.bind(window), measure = () => apply(box, apply(root, document, []), []).height
  // No more than this is said, whatever the page does: a page that keeps changing its height is not worth more.
  let since = 0, said = 0
  const say = (kind, value) => {
    if (now() - since > 1000) { since = now(); said = 0 }
    if (++said > 20) return false
    post({ kind, value: value ?? 0 })
    return true
  }
  let tall = -1, due = false
  const stand = () => {
    if (due) return
    due = true
    later(() => {
      due = false
      const height = measure()
      if (height === tall) return
      if (say('height', height)) tall = height
      else later(stand, 1000)
    }, 16)
  }
  addEventListener('DOMContentLoaded', () => {
    new ResizeObserver(stand).observe(apply(root, document, []))
    say('ready', measure())
  }, true)
  const used = event => { if (event.isTrusted) say('used') }
  // `mouseup` too: with another button still down, WebKit sends no `pointerup`.
  for (const type of ['pointerup', 'mouseup', 'input', 'change', 'keyup']) addEventListener(type, used, true)
  let failed = false
  addEventListener('error', event => {
    if (failed || !(event instanceof ErrorEvent)) return
    failed = true
    say('failed')
  }, true)
})()
