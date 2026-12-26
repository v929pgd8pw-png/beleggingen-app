/** Grote eenmalige uitgaven: één lijst (data.household.extras) die in alle onderdelen van Projectie meetelt. */
import { h, button } from '../dom.js'
import { parseAmount, num, toInput } from '../format.js'
import { field, form, submit, message, draft, forget } from '../ui.js'
import { HOUSE_LIMITS, defaultHousehold } from '../household.js'

const IDEAS = ['Nieuwe keuken', 'Nieuwe badkamer', 'Tuin', 'Verbouwing', 'Auto']
const change = (app, patch) => app.update(d => { const now = d.household ?? defaultHousehold(); return { ...d, household: { ...now, extras: patch(now.extras) } } })
export const extrasOf = data => data.household?.extras ?? []

async function save(app, firstYear) {
  const bad = text => app.say('extra', text, true), name = draft(app, 'pen.ext.name').trim().slice(0, HOUSE_LIMITS.name), id = app.ui.extra
  const amount = parseAmount(draft(app, 'pen.ext.amount')), year = Number(draft(app, 'pen.ext.year'))
  if (!name) return bad('Geef de uitgave een naam.')
  if (amount.error) return bad(`Bedrag: ${amount.error}`)
  if (amount.value > HOUSE_LIMITS.amount) return bad('Dit bedrag is te hoog.')
  if (!Number.isInteger(year) || year < firstYear || year > 2150) return bad(`Kies een jaar vanaf ${firstYear}.`)
  if (!id && extrasOf(app.data).length >= HOUSE_LIMITS.extras) return bad('Er passen niet meer uitgaven bij.')
  const item = { id: id ?? crypto.randomUUID(), name, amount: amount.value, year }
  if (!await change(app, list => [...list.filter(x => x.id !== item.id), item].sort((a, b) => a.year - b.year))) return
  forget(app, 'pen.ext.')
  app.ui.extra = null
  app.say('extra', 'Uitgave bewaard.')
}

/** Lijst en formulier. lastYear = laatste jaar dat hier meetelt, of null. */
export function extrasEditor(app, { whole, hidden }, firstYear, lastYear = null) {
  const list = extrasOf(app.data), editing = list.find(e => e.id === app.ui.extra)
  const edit = e => {
    app.ui.extra = e.id
    Object.assign(app.ui.drafts, { 'pen.ext.name': e.name, 'pen.ext.amount': hidden ? '' : toInput(e.amount), 'pen.ext.year': String(e.year) })
    app.refresh()
    document.getElementById('f-pen-ext-amount')?.focus()
  }
  const stop = () => { app.ui.extra = null; forget(app, 'pen.ext.'); app.refresh() }
  const note = e => e.year < firstYear ? ' · voorbij, telt niet mee' : lastYear != null && e.year > lastYear ? ' · na je looptijd, telt hier niet mee' : ''
  return [
    h('p', { class: 'hint' }, 'In prijzen van nu; het bedrag stijgt mee met de inflatie. De lijst telt mee in Groei, Pensioen, Overlijden en Schenken.'),
    list.length > 0 && h('ul', { class: 'positions', id: 'pro-extras' }, list.map(e => h('li', null,
      h('div', null, h('strong', null, `${e.name}: ${whole(e.amount)}`), h('p', { class: 'hint' }, `${e.year}${note(e)}`)),
      h('div', { class: 'row right' }, button('Wijzig', () => edit(e), '', { 'aria-label': `Wijzig ${e.name}` }),
        button('Wis', () => { if (app.ui.extra === e.id) { app.ui.extra = null; forget(app, 'pen.ext.') } return change(app, now => now.filter(x => x.id !== e.id)) }, '', { 'aria-label': `Wis ${e.name}` }))))),
    h('div', { class: 'choice', role: 'group', 'aria-label': 'Voorbeelden' }, IDEAS.map((name, i) => button(name, () => { app.ui.drafts['pen.ext.name'] = name; app.refresh(); document.getElementById('f-pen-ext-amount')?.focus() }, '', { id: `ext-idea-${i}` }))),
    form(() => save(app, firstYear),
      field(app, 'pen.ext.name', 'Waarvoor', { maxlength: HOUSE_LIMITS.name }),
      field(app, 'pen.ext.amount', 'Eenmalig bedrag (euro)', { decimal: true, maxlength: 20 }),
      field(app, 'pen.ext.year', 'In welk jaar', { decimal: true, maxlength: 4, hint: `Vanaf ${firstYear}. De app rekent met het midden van het jaar.` }),
      h('div', { class: 'row' }, submit(editing ? 'Wijziging bewaren' : 'Uitgave toevoegen'), editing && button('Annuleer', stop))),
    message(app, 'extra'),
  ]
}
