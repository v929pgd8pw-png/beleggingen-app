/** Vermogen: beleggingen en banksaldo's samen. */
import { h, button, card } from '../dom.js'
import { date, pct, toInput } from '../format.js'
import { field, form, submit, message, draft, forget } from '../ui.js'
import { BANK_TYPES, addBank, bankAccounts, latestBalance, parseBalance, removeBank, setBalances, wealth } from '../bank.js'

/** Totaal met de opbouw; staat op Overzicht en bovenaan Vermogen. */
function totalCard(app, w, ...more) {
  return h('section', { class: 'card hero', id: 'wealth' },
    h('p', { class: 'label' }, w.missing.length ? `Totaal vermogen zonder ${w.missing.join(' en ')}` : 'Totaal vermogen'),
    h('p', { class: 'big' }, w.value == null ? 'nog niet bekend' : app.money(w.value)),
    w.missing.length > 0 && h('p', { class: 'msg' }, `Onvolledig: van ${w.missing.join(' en ')} is er geen actuele waarde.`),
    h('ul', { class: 'lines' }, w.parts.map(p => h('li', null,
      h('span', null, p.name + (p.share == null ? '' : ` (${pct(p.share)})`)), h('strong', null, app.money(p.value))))),
    w.old.length > 0 && h('p', { class: 'hint' }, `Klopt het saldo nog van ${w.old.join(' en ')}? Het is meer dan 45 dagen oud.`),
    more)
}

export function wealthSummary(app) {
  if (!bankAccounts(app.data).length) return null
  const w = wealth(app.data, app.today())
  return totalCard(app, w, h('div', { class: 'row' }, button('Saldo\u2019s bekijken en bijwerken', () => app.go('wealth'))))
}

export const wealthOffer = app => bankAccounts(app.data).length ? null : card('Je hele vermogen zien?',
  h('p', null, 'Vul ook het saldo van je bank- en spaarrekeningen in. Dan zie je alles samen in één totaal.'),
  button('Banksaldo toevoegen', () => app.go('wealth')))

async function saveBalances(app, accounts) {
  const values = new Map()
  for (const a of accounts) {
    const text = draft(app, 'bank.v.' + a.id, app.state.meta.hide ? '' : toInput(latestBalance(a).value))
    if (!text.trim()) continue
    const n = parseBalance(text)
    if (n.error) return app.say('bank', `${a.name}: ${n.error}`, true)
    values.set(a.id, n.value)
  }
  if (!values.size) return app.say('bank', 'Vul minstens één saldo in.', true)
  if (await app.save(setBalances(app.data, values, app.today()))) {
    forget(app, 'bank.v.')
    app.say('bank', `${values.size === 1 ? 'Saldo' : 'Saldo\u2019s'} bewaard.`)
  }
}

async function saveNew(app) {
  const n = parseBalance(draft(app, 'bank.new.value'))
  if (n.error) return app.say('bank-new', `Saldo: ${n.error}`, true)
  const added = addBank(app.data, { name: draft(app, 'bank.new.name'), type: draft(app, 'bank.new.type', 'spaar'), value: n.value }, app.today())
  if (added.error) return app.say('bank-new', added.error, true)
  if (await app.save(added.data)) {
    forget(app, 'bank.new.')
    app.say('bank-new', 'Rekening toegevoegd.')
  }
}

export function wealthScreen(app) {
  const accounts = bankAccounts(app.data), hidden = app.state.meta.hide
  return [
    h('h1', null, 'Vermogen'),
    accounts.length > 0 && totalCard(app, wealth(app.data, app.today())),
    accounts.length > 0 && card('Je saldo\u2019s',
      h('p', null, 'Pas aan wat veranderd is en bewaar. Klopt alles nog, bewaar dan ook: de datum wordt vandaag.'),
      form(() => saveBalances(app, accounts),
        accounts.map(a => field(app, 'bank.v.' + a.id, `${a.name} (euro)`, {
          fallback: hidden ? '' : toInput(latestBalance(a).value), placeholder: hidden ? 'verborgen' : null, maxlength: 20,
          hint: `${BANK_TYPES[a.type]}, saldo van ${date(latestBalance(a).date)}.`,
        })),
        submit('Saldo\u2019s bewaren')),
      message(app, 'bank'),
      h('details', null, h('summary', null, 'Eerdere saldo\u2019s en verwijderen'), accounts.map(a => h('div', { class: 'group' },
        h('h3', null, a.name),
        h('ul', { class: 'lines' }, [...a.balances].reverse().slice(0, 24).map(b => h('li', null, h('span', null, date(b.date)), h('strong', null, app.money(b.value))))),
        button('Verwijder', () => confirm(`Rekening "${a.name}" met alle saldo\u2019s verwijderen? Dit kan niet ongedaan worden gemaakt.`) && app.save(removeBank(app.data, a.id)), 'danger', { 'aria-label': `Verwijder bankrekening ${a.name}` }))))),
    card('Rekening toevoegen',
      form(() => saveNew(app),
        field(app, 'bank.new.name', 'Naam', { maxlength: 40, placeholder: 'Bijvoorbeeld Spaargeld', hint: 'Een rekeningnummer is niet nodig.' }),
        h('div', { class: 'field' }, h('label', { for: 'bank-type' }, 'Soort'),
          h('select', { id: 'bank-type', value: draft(app, 'bank.new.type', 'spaar'), onchange: e => { app.ui.drafts['bank.new.type'] = e.target.value } },
            Object.entries(BANK_TYPES).map(([id, label]) => h('option', { value: id }, label)))),
        field(app, 'bank.new.value', 'Saldo vandaag (euro)', { maxlength: 20, hint: 'Sta je rood? Zet er een min voor.' }),
        submit('Rekening toevoegen')),
      message(app, 'bank-new'),
      h('p', { class: 'hint' }, 'Geld dat nog bij DEGIRO op je rekening staat, telt niet mee bij je beleggingen. Wil je het meetellen, voeg het dan hier toe. Bij Auréus telt het al mee.')),
    h('p', { class: 'hint' }, 'De app haalt niets op bij je bank. Saldo\u2019s blijven op dit apparaat en tellen niet mee in je rendement, projectie of volgende aankoop.'),
    button('Naar overzicht', () => app.go('overview'), 'link'),
  ]
}
