/** Formulieronderdelen. Concepten staan in app.ui.drafts en overleven opnieuw tekenen. */
import { h } from './dom.js'

export function field(app, key, label, { type = 'text', decimal = false, fallback = '', hint, oninput, ...props } = {}) {
  const id = 'f-' + key.replace(/[^\w-]/g, '-')
  const hintId = hint ? id + '-hint' : null
  return h('div', { class: 'field' },
    h('label', { for: id }, label),
    h('input', {
      id, type, inputmode: decimal ? 'decimal' : null, autocomplete: type === 'password' ? 'new-password' : 'off',
      'aria-describedby': hintId, value: app.ui.drafts[key] ?? fallback,
      oninput: e => { app.ui.drafts[key] = e.target.value; oninput?.(e.target.value) }, ...props,
    }),
    hint && h('p', { class: 'hint', id: hintId }, hint))
}
export const draft = (app, key, fallback = '') => app.ui.drafts[key] ?? fallback
export const forget = (app, prefix) => { for (const k of Object.keys(app.ui.drafts)) if (k.startsWith(prefix)) delete app.ui.drafts[k] }

/** Formulier zonder navigatie: Enter en de knop roepen beide submit aan. */
export const form = (submit, ...children) => h('form', { novalidate: true, onsubmit: e => { e.preventDefault(); submit() } }, ...children)
export const submit = (label, props = {}) => h('button', { type: 'submit', class: 'primary', ...props }, label)

export const message = (app, key) => {
  const m = app.ui.messages[key]
  return m ? h('p', { class: m.bad ? 'msg bad' : 'msg' }, m.text) : null
}
/** multiple = true: onfile krijgt de lijst met bestanden. */
export function filePicker(app, id, label, accept, onfile, multiple = false) {
  return h('div', { class: 'field' }, h('label', { for: id }, label),
    h('input', { id, type: 'file', accept, multiple, onchange: e => { const f = [...e.target.files]; if (f.length) onfile(multiple ? f : f[0]) } }))
}
