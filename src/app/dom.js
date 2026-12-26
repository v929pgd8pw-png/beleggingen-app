/** Enige manier waarop DOM wordt gemaakt: tekst gaat altijd als tekstknoop, nooit als HTML. */
function fill(el, children) {
  for (const c of children.flat(Infinity)) if (c !== null && c !== undefined && c !== false) el.append(c instanceof Node ? c : String(c))
  return el
}
export function h(tag, props, ...children) {
  const el = document.createElement(tag)
  const late = []
  for (const [k, v] of Object.entries(props || {})) {
    if (v === null || v === undefined || v === false) continue
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v)
    else if (k === 'value' || k === 'checked') late.push([k, v])
    else el.setAttribute(k === 'class' ? 'class' : k, v === true ? '' : v)
  }
  fill(el, children)
  for (const [k, v] of late) el[k] = v
  return el
}
export function svg(tag, attrs, ...children) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag)
  for (const [k, v] of Object.entries(attrs || {})) el.setAttribute(k, v)
  return fill(el, children)
}
const ICONS = {
  home: 'M3 11l9-8 9 8M5 10v10h14V10',
  history: 'M4 4v16h16M7 15l4-5 3 3 5-7',
  split: 'M12 3a9 9 0 1 0 9 9h-9zM15 3.5a9 9 0 0 1 5.5 5.5H15z',
  world: 'M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18zM3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18',
  future: 'M4 18L20 6M12 6h8v8',
  more: 'M4 6h16M4 12h16M4 18h16',
}
export const icon = name => svg('svg', { viewBox: '0 0 24 24', class: 'icon', 'aria-hidden': 'true' }, svg('path', { d: ICONS[name] }))
export const card = (title, ...children) => h('section', { class: 'card' }, title && h('h2', null, title), ...children)
export const button = (label, onclick, kind = '', props = {}) => h('button', { type: 'button', class: kind, onclick, ...props }, label)
