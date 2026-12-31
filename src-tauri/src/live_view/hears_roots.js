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
