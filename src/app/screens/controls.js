/** Bediening die de onderdelen van Projectie delen. */
import { h, button } from '../dom.js'
import { parseAmount, num, toInput } from '../format.js'
import { field, message, forget } from '../ui.js'

export function controls(app) {
  const hidden = app.state.meta.hide
  const whole = x => hidden ? app.money(x) : `€\u00a0${num(Math.round(x))}`
  const choice = (label, items) => h('div', { class: 'choice', role: 'group', 'aria-label': label },
    items.map(([id, text, on, act]) => button(text, act, '', { id, 'aria-pressed': String(on) })))
  const line = (label, value) => h('li', null, h('span', null, label), h('strong', null, value))
  const fold = (key, title, ...children) => h('details', { open: !!app.ui.open[key], ontoggle: e => { app.ui.open[key] = e.target.open } },
    h('summary', null, title), ...children)
  const tick = (id, label, checked, act) => h('label', { class: 'check', for: id },
    h('input', { type: 'checkbox', id, checked, onchange: e => act(e.target.checked) }), label)
  /** Getalveld dat bij verlaten bewaart; leeg = terug naar standaard. */
  const number = (key, label, value, max, apply, { hint, secret = false, placeholder } = {}) => [
    field(app, 'pro.' + key, label, {
      decimal: true, hint, placeholder, fallback: value == null || (secret && hidden) ? '' : toInput(value),
      onchange: e => {
        const text = e.target.value.trim()
        const n = text ? parseAmount(text) : { value: null }
        if (n.error || n.value > max) return app.say('pro.' + key, `${label}: ${n.error ?? `hooguit ${num(max)}.`}`, true)
        forget(app, 'pro.' + key)
        delete app.ui.messages['pro.' + key]
        apply(n.value)
      },
    }),
    message(app, 'pro.' + key),
  ]
  const slider = (key, label, shown, value, min, max, step, format, apply) => {
    const id = 'f-pro-' + key, out = h('span', null, shown)
    return [
      h('label', { class: 'slider', for: id }, label, out),
      h('input', {
        type: 'range', id, min, max, step, value,
        oninput: e => { out.textContent = format(Number(e.target.value)) }, onchange: e => apply(Number(e.target.value)),
      }),
    ]
  }
  return { hidden, whole, choice, line, fold, tick, number, slider }
}

/** Uitkomst uit het geheugen, of null en straks rekenen: zo blijft typen en tikken soepel. */
export function simulation(app, key, compute) {
  const cache = (app.ui.sim ??= new Map())
  if (cache.has(key)) return cache.get(key)
  cache.set(key, null)
  setTimeout(() => {
    if (app.ui.sim !== cache) return
    let result
    try { result = compute() } catch (e) { result = { error: e.message } }
    cache.set(key, result)
    while (cache.size > 8) cache.delete(cache.keys().next().value)
    if (app.ui.route === 'projection') app.refresh()
  }, 30)
  return null
}
