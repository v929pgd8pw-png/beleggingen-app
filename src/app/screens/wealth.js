/** Vermogen: beleggingen en banksaldo's samen. */
import { h, button, card } from '../dom.js'
import { date, isDate, num, parseAmount, pct, toInput } from '../format.js'
import { field, form, submit, message, draft, forget } from '../ui.js'
import { BANK_TYPES, addBank, bankAccounts, moneyAccounts, latestBalance, parseBalance, parseRate, removeBalance, removeBank, setBalances, setInterest, setRates, wealth, wealthHistory, chartPoints } from '../bank.js'
import { cashDoubt, setCashOn } from '../accounts.js'
import { axisMoney, lineChart } from '../chart.js'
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
    w.oldCash?.length > 0 && h('p', { class: 'hint' }, `${w.oldCash.join(' en ')} is meer dan 45 dagen oud. Lees een nieuw bestand in om het bij te werken.`),
    more)
}

export function wealthSummary(app) {
  if (!moneyAccounts(app.data).length) return null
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

/** Totale vermogen tot nu toe; ook te zien bij Historie. */
export function wealthChart(app, { link = false } = {}) {
  if (!moneyAccounts(app.data).length) return null
  const rows = wealthHistory(app.data, app.today()), hidden = app.state.meta.hide, known = rows.filter(r => r.total != null)
  const hasFile = app.data.sources.length > 0, first = known[0], last = known.at(-1)
  const more = link && h('div', { class: 'row' }, button('Ouder saldo toevoegen', () => { app.ui.open['bank.old'] = true; app.go('wealth') }))
  if (known.length < 2) return card('Vermogen in de tijd',
    h('p', null, 'Voor een grafiek zijn minstens twee momenten nodig waarop alles bekend is. Voeg een ouder saldo toe van elke bankrekening, bijvoorbeeld van 1 januari.'), more)
  const from = rows.filter(r => r.date >= first.date), change = last.total - first.total
  const points = chartPoints(from, 'total', r => !r.exact)
  const chart = lineChart({
    label: 'Grafiek van je totale vermogen tot nu toe. De cijfers staan in de tabel hieronder.',
    yText: hidden ? null : axisMoney, valueText: v => app.money(v),
    xText: d => date(new Date(d * 864e5).toISOString().slice(0, 10)),
    series: [
      ...(hasFile ? [{ klasse: 'deposit', name: 'Waarvan beleggingen', points: chartPoints(from, 'invest') }] : []),
      { klasse: 'value', name: 'Totaal vermogen', points },
    ],
  })
  const perMonth = [...new Map(known.map(r => [r.date.slice(0, 7), r])).values()].reverse()
  return card('Vermogen in de tijd',
    h('p', null, `Sinds ${date(first.date)}: `, h('strong', null, `${hidden ? '' : change >= 0 ? '+ ' : '− '}${app.money(Math.abs(change))}`), ', inclusief wat je zelf hebt ingelegd of opgenomen.'),
    chart,
    h('p', { class: 'hint' }, 'Raak de grafiek aan of ga eroverheen om een datum af te lezen.'),
    points.some(p => p[2] || p[3]) && h('p', { class: 'hint' }, 'Gestippeld = schatting, of een periode waarvan niet alles bekend is. Een saldo telt door tot het volgende dat je invult.'),
    h('details', null, h('summary', null, 'Als tabel'),
      h('table', null,
        h('thead', null, h('tr', null, ['Datum', hasFile && 'Beleggingen', 'Bank', 'Totaal'].filter(Boolean).map(t => h('th', { scope: 'col' }, t)))),
        h('tbody', null, perMonth.map(r => h('tr', null, h('th', { scope: 'row' }, date(r.date)),
          [hasFile && r.invest, r.bank, r.total].filter(v => v !== false).map(v => h('td', null, app.money(v)))))))),
    more)
}

async function saveOld(app, accounts) {
  const account = accounts.find(a => a.id === draft(app, 'bank.old.id')) ?? accounts[0], day = draft(app, 'bank.old.date')
  if (!isDate(day)) return app.say('bank-old', 'Kies een datum.', true)
  if (day > app.today()) return app.say('bank-old', 'De datum ligt in de toekomst.', true)
  if (day < '1990-01-01') return app.say('bank-old', 'Kies een datum vanaf 1990.', true)
  const n = parseBalance(draft(app, 'bank.old.value'))
  if (n.error) return app.say('bank-old', `Saldo: ${n.error}`, true)
  if (await app.save(setBalances(app.data, new Map([[account.id, n.value]]), day))) {
    forget(app, 'bank.old.value')
    app.say('bank-old', `Saldo van ${account.name} op ${date(day)} bewaard.`)
  }
}

async function saveInterest(app, savings) {
  const account = savings.find(a => a.id === draft(app, 'bank.int.id')) ?? savings[0], year = Number(draft(app, 'bank.int.year')), now = Number(app.today().slice(0, 4))
  if (!Number.isInteger(year) || year < 1990 || year >= now) return app.say('bank-int', `Kies een afgelopen jaar, tot en met ${now - 1}.`, true)
  const n = parseAmount(draft(app, 'bank.int.value'))
  if (n.error) return app.say('bank-int', `Rente: ${n.error}`, true)
  if (await app.save(setInterest(app.data, account.id, year, n.value))) {
    forget(app, 'bank.int.value')
    app.say('bank-int', `Rente van ${account.name} over ${year} bewaard.`)
  }
}
function interestForm(app, accounts) {
  const savings = accounts.filter(a => a.type === 'spaar')
  if (!savings.length) return null
  return [h('h3', null, 'Ontvangen rente per jaar'),
    h('p', null, 'Neem dit over van het jaaroverzicht van je bank. Samen met een saldo uit die tijd berekent de app je rendement op het overzicht.'),
    form(() => saveInterest(app, savings),
      h('div', { class: 'field' }, h('label', { for: 'bank-int-id' }, 'Spaarrekening'),
        h('select', { id: 'bank-int-id', value: draft(app, 'bank.int.id', savings[0].id), onchange: e => { app.ui.drafts['bank.int.id'] = e.target.value } }, savings.map(a => h('option', { value: a.id }, a.name)))),
      field(app, 'bank.int.year', 'Over welk jaar', { decimal: true, maxlength: 4 }),
      field(app, 'bank.int.value', 'Ontvangen rente in dat jaar (euro)', { decimal: true, maxlength: 20 }),
      submit('Rente bewaren')),
    message(app, 'bank-int'),
    savings.some(a => a.interest?.length) && h('ul', { class: 'lines' }, savings.flatMap(a => (a.interest ?? []).map(i => h('li', null, h('span', null, `${a.name}, ${i.year}`), h('strong', null, app.money(i.amount)),
      button('Wis', () => app.save(setInterest(app.data, a.id, i.year, null)), '', { 'aria-label': `Wis rente van ${a.name} over ${i.year}` })))))]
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

/** Geld op een Saxo-rekening, uit het bestand; meetellen kan uit. */
function cashCard(app) {
  const brokers = app.data.sources.filter(s => s.broker === 'saxo')
  if (!brokers.length) return null
  return card('Geld op je beleggingsrekening', brokers.map(s => {
    if (!s.cash?.balances.length) return h('p', { class: 'msg' }, `Lees het bestand van ${s.name} opnieuw in. Dan telt het geld op die rekening ook mee.`)
    const last = s.cash.balances.at(-1), doubt = cashDoubt(app.data, s.cash.balances)
    return [h('ul', { class: 'lines' }, h('li', null, h('span', null, `${s.name}, ${date(last.date)}`), h('strong', null, app.money(last.value)))),
      h('label', { class: 'check' },
        h('input', { type: 'checkbox', id: 'cash-' + s.id, checked: s.cash.on, onchange: e => app.update(d => setCashOn(d, s.id, e.target.checked)) }), `Meetellen in je vermogen (${s.name})`),
      doubt === 'dubbel' && h('p', { class: 'msg' }, s.cash.on ? 'Je hebt ook een banksaldo met Saxo in de naam. Is dat hetzelfde geld, verwijder dat saldo dan; anders telt het dubbel.' : 'Je hebt al een banksaldo met Saxo in de naam. Is dat hetzelfde geld, verwijder dat saldo dan en zet dit vinkje aan.'),
      doubt === 'onvolledig' && h('p', { class: 'msg bad' }, 'Dit bedrag kan niet kloppen. Waarschijnlijk begint het bestand na je eerste storting.')]
  }), h('p', { class: 'hint' }, 'Opgeteld uit alle boekingen in het bestand. Vergelijk het één keer met het saldo in Saxo.'))
}

export function wealthScreen(app) {
  const accounts = bankAccounts(app.data), hidden = app.state.meta.hide
  return [
    h('h1', null, 'Vermogen'),
    moneyAccounts(app.data).length > 0 && totalCard(app, wealth(app.data, app.today())),
    accounts.length > 0 && card('Je saldo\u2019s',
      h('p', null, 'Pas aan wat veranderd is en bewaar. Klopt alles nog, bewaar dan ook: de datum wordt vandaag.'),
      form(() => saveBalances(app, accounts),
        accounts.map(a => [field(app, 'bank.v.' + a.id, `${a.name} (euro)`, {
          fallback: hidden ? '' : toInput(latestBalance(a).value), placeholder: hidden ? 'verborgen' : null, maxlength: 20,
          hint: `${BANK_TYPES[a.type]}, saldo van ${date(latestBalance(a).date)}.`,
        }), a.type === 'spaar' && field(app, 'bank.r.' + a.id, `Rente ${a.name} (% per jaar)`, { decimal: true, maxlength: 8, fallback: toInput(a.rate) })]),
        submit('Saldo\u2019s bewaren')),
      message(app, 'bank'),
      h('details', { open: !!app.ui.open['bank.old'], ontoggle: e => { app.ui.open['bank.old'] = e.target.open } }, h('summary', null, 'Eerdere saldo\u2019s en verwijderen'),
        h('p', null, 'Voeg oudere saldo\u2019s toe om je vermogen in de tijd te zien. Bestond een rekening toen nog niet? Vul dan 0 in.'),
        form(() => saveOld(app, accounts),
          h('div', { class: 'field' }, h('label', { for: 'bank-old-id' }, 'Bankrekening'),
            h('select', { id: 'bank-old-id', value: draft(app, 'bank.old.id', accounts[0].id), onchange: e => { app.ui.drafts['bank.old.id'] = e.target.value } },
              accounts.map(a => h('option', { value: a.id }, a.name)))),
          field(app, 'bank.old.date', 'Datum van het saldo', { type: 'date', max: app.today() }),
          field(app, 'bank.old.value', 'Saldo op die datum (euro)', { maxlength: 20 }),
          submit('Ouder saldo bewaren')),
        message(app, 'bank-old'),
        interestForm(app, accounts),
        accounts.map(a => h('div', { class: 'group' },
        h('h3', null, a.name),
        h('ul', { class: 'lines' }, [...a.balances].reverse().map(b => h('li', null, h('span', null, date(b.date)), h('strong', null, app.money(b.value)),
          a.balances.length > 1 && button('Wis', () => confirm(`Saldo van ${a.name} op ${date(b.date)} verwijderen?`) && app.save(removeBalance(app.data, a.id, b.date)), '', { 'aria-label': `Wis saldo van ${a.name} op ${date(b.date)}` })))),
        button('Verwijder', () => confirm(`Rekening "${a.name}" met alle saldo\u2019s verwijderen? Dit kan niet ongedaan worden gemaakt.`) && app.save(removeBank(app.data, a.id)), 'danger', { 'aria-label': `Verwijder bankrekening ${a.name}` }))))),
    cashCard(app),
    wealthChart(app),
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
      h('p', { class: 'hint' }, 'Geld dat nog bij DEGIRO op je rekening staat, telt niet mee bij je beleggingen. Wil je het meetellen, voeg het dan hier toe. Bij Auréus en Saxo gaat dat vanzelf.')),
    h('p', { class: 'hint' }, 'De app haalt niets op bij je bank. Saldo\u2019s blijven op dit apparaat en tellen niet mee in je rendement of volgende aankoop. In de projectie tellen ze wel mee.'),
    button('Naar overzicht', () => app.go('overview'), 'link'),
  ]
}
