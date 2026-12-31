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
