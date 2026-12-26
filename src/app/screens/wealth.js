/** Vermogen: beleggingen en banksaldo's samen. */
import { h, button, card } from '../dom.js'
import { date, num, pct, toInput } from '../format.js'
import { field, form, submit, message, draft, forget } from '../ui.js'
import { BANK_TYPES, addBank, bankAccounts, latestBalance, parseBalance, parseRate, removeBank, setBalances, setRates, wealth } from '../bank.js'
import { interestOf, savingsInput, savingsPath } from '../savings.js'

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
  const values = new Map(), rates = new Map()
  for (const a of accounts) {
    if (a.type === 'spaar') {
      const r = parseRate(draft(app, 'bank.r.' + a.id, toInput(a.rate)))
      if (r.error) return app.say('bank', `Rente ${a.name}: ${r.error}`, true)
      if (r.value !== (a.rate ?? null)) rates.set(a.id, r.value)
    }
    const text = draft(app, 'bank.v.' + a.id, app.state.meta.hide ? '' : toInput(latestBalance(a).value))
    if (!text.trim()) continue
    const n = parseBalance(text)
    if (n.error) return app.say('bank', `${a.name}: ${n.error}`, true)
    values.set(a.id, n.value)
  }
  if (!values.size && !rates.size) return app.say('bank', 'Vul minstens één saldo in.', true)
  if (await app.save(setRates(setBalances(app.data, values, app.today()), rates))) {
    forget(app, 'bank.v.')
    forget(app, 'bank.r.')
    app.say('bank', 'Bewaard.')
  }
}

async function saveNew(app) {
  const n = parseBalance(draft(app, 'bank.new.value'))
  if (n.error) return app.say('bank-new', `Saldo: ${n.error}`, true)
  const r = parseRate(draft(app, 'bank.new.rate'))
  if (r.error) return app.say('bank-new', `Rente: ${r.error}`, true)
  const added = addBank(app.data, { rate: r.value, name: draft(app, 'bank.new.name'), type: draft(app, 'bank.new.type', 'spaar'), value: n.value }, app.today())
  if (added.error) return app.say('bank-new', added.error, true)
  if (await app.save(added.data)) {
    forget(app, 'bank.new.')
    app.say('bank-new', 'Rekening toegevoegd.')
  }
}

/** Hoe het spaargeld groeit met rente en maandinleg. */
function growthCard(app) {
  const { now, save } = savingsInput(app.data)
  if (!app.data.bank?.some(a => a.type === 'spaar')) return null
  const change = button('Inleg of rente aanpassen in Projectie', () => app.go('projection'))
  if (!save.rate && !save.pay) return card('Groei van je spaargeld',
    h('p', null, 'Vul hierboven de rente van je spaarrekening in. Dan zie je hoeveel je spaargeld groeit.'))
  return card('Groei van je spaargeld',
    h('p', null, `Rente in de komende 12 maanden: ongeveer ${app.money(interestOf(save, 1))}.`),
    h('table', null,
      h('thead', null, h('tr', null, ['Over', 'Spaargeld', 'Waarvan rente'].map(t => h('th', { scope: 'col' }, t)))),
      h('tbody', null, [1, 5, 10, 20].map(y => h('tr', null, h('th', { scope: 'row' }, `${y} jaar`),
        h('td', null, app.money(savingsPath(save, y).at(-1))), h('td', null, app.money(interestOf(save, y))))))),
    h('p', { class: 'hint' }, `Bij ${num(save.rate)}% rente per jaar en ${app.money(save.pay)} inleg per maand, met rente op rente. Vóór belasting en inflatie. Je bank kan de rente altijd veranderen.`),
    now.noRate.length > 0 && app.data.forecast.saveRate == null && h('p', { class: 'msg' }, `Van ${now.noRate.join(' en ')} is geen rente ingevuld; die telt als 0%.`),
    h('div', { class: 'row' }, change))
}

export function wealthScreen(app) {
  const accounts = bankAccounts(app.data), hidden = app.state.meta.hide
  return [
    h('h1', null, 'Vermogen'),
    accounts.length > 0 && totalCard(app, wealth(app.data, app.today())),
    accounts.length > 0 && card('Je saldo\u2019s',
      h('p', null, 'Pas aan wat veranderd is en bewaar. Klopt alles nog, bewaar dan ook: de datum wordt vandaag.'),
      form(() => saveBalances(app, accounts),
        accounts.map(a => [field(app, 'bank.v.' + a.id, `${a.name} (euro)`, {
          fallback: hidden ? '' : toInput(latestBalance(a).value), placeholder: hidden ? 'verborgen' : null, maxlength: 20,
          hint: `${BANK_TYPES[a.type]}, saldo van ${date(latestBalance(a).date)}.`,
        }), a.type === 'spaar' && field(app, 'bank.r.' + a.id, `Rente ${a.name} (% per jaar)`, { decimal: true, maxlength: 8, fallback: toInput(a.rate) })]),
        submit('Saldo\u2019s bewaren')),
      message(app, 'bank'),
      h('details', null, h('summary', null, 'Eerdere saldo\u2019s en verwijderen'), accounts.map(a => h('div', { class: 'group' },
        h('h3', null, a.name),
        h('ul', { class: 'lines' }, [...a.balances].reverse().slice(0, 24).map(b => h('li', null, h('span', null, date(b.date)), h('strong', null, app.money(b.value))))),
        button('Verwijder', () => confirm(`Rekening "${a.name}" met alle saldo\u2019s verwijderen? Dit kan niet ongedaan worden gemaakt.`) && app.save(removeBank(app.data, a.id)), 'danger', { 'aria-label': `Verwijder bankrekening ${a.name}` }))))),
    growthCard(app),
    card('Rekening toevoegen',
      form(() => saveNew(app),
        field(app, 'bank.new.name', 'Naam', { maxlength: 40, placeholder: 'Bijvoorbeeld Spaargeld', hint: 'Een rekeningnummer is niet nodig.' }),
        h('div', { class: 'field' }, h('label', { for: 'bank-type' }, 'Soort'),
          h('select', { id: 'bank-type', value: draft(app, 'bank.new.type', 'spaar'), onchange: e => { app.ui.drafts['bank.new.type'] = e.target.value; app.refresh() } },
            Object.entries(BANK_TYPES).map(([id, label]) => h('option', { value: id }, label)))),
        field(app, 'bank.new.value', 'Saldo vandaag (euro)', { maxlength: 20, hint: 'Sta je rood? Zet er een min voor.' }),
        draft(app, 'bank.new.type', 'spaar') === 'spaar' && field(app, 'bank.new.rate', 'Rente per jaar (%, mag leeg)', { decimal: true, maxlength: 8, hint: 'Staat op de site of in de app van je bank.' }),
        submit('Rekening toevoegen')),
      message(app, 'bank-new'),
      h('p', { class: 'hint' }, 'Geld dat nog bij DEGIRO op je rekening staat, telt niet mee bij je beleggingen. Wil je het meetellen, voeg het dan hier toe. Bij Auréus telt het al mee.')),
    h('p', { class: 'hint' }, 'De app haalt niets op bij je bank. Saldo\u2019s blijven op dit apparaat en tellen niet mee in je rendement of volgende aankoop. In de projectie tellen ze wel mee.'),
    button('Naar overzicht', () => app.go('overview'), 'link'),
  ]
}
