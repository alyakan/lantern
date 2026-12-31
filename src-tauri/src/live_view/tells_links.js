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
