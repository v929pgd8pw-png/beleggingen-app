/** Overzicht van meerdere rekeningen, de cijfers die Auréus zelf meldt en de datums van stortingen. */
import { credit } from '../quotes.js'
import { h, button, card } from '../dom.js'
import { date, pct, num, parseAmount, isDate, toInput } from '../format.js'
import { field, form, submit, message, draft, forget } from '../ui.js'
import { aureusSources, brokerNames, reportedFlows } from '../model.js'
import { yieldCards } from './yields.js'
import { addAccountCard } from './start.js'
import { wealthSummary, wealthOffer } from './wealth.js'
import { MONTHS, checkDates } from '../../engine/portfolio.js'

const UNKNOWN = 'nog niet bekend'
const stat = (label, value, note) => h('div', { class: 'stat' }, h('dt', null, label), h('dd', null, value), note && h('p', { class: 'hint' }, note))
const periodName = p => p.length === 4 ? p : `${MONTHS[Number(p.slice(5)) - 1]} ${p.slice(0, 4)}`

const undated = data => aureusSources(data).flatMap(s => reportedFlows(s).filter(f => f.status === 'onbekend').map(f => ({ ...f, source: s })))

export function combinedOverview(app, o) {
  const c = o.combined, t = c.total, r = o.returns
  const money = x => x == null ? UNKNOWN : app.money(x)
  const without = t.missing.length ? `zonder ${t.missing.join(' en ')}` : ''
  const open = undated(app.data)
  const hasAureus = c.parts.some(p => p.kind === 'aureus'), hasDegiro = c.parts.some(p => p.kind === 'degiro')
  return [
    h('h1', null, 'Overzicht'),
    app.ui.persistNote && h('p', { class: 'msg' }, app.ui.persistNote),
    wealthSummary(app),
    h('section', { class: 'card hero' },
      h('p', { class: 'label' }, without ? `Totaal ${without}` : 'Totaal van je beleggingen'),
      h('p', { class: 'big' }, money(t.value)),
      t.value != null && h('p', { class: 'hint' }, t.differ ? `Peildatum per rekening verschilt; de oudste is van ${date(t.oldest)}.` : `Op ${date(t.oldest)}.`),
      without && h('p', { class: 'msg' }, `Dit is niet je hele vermogen: van ${t.missing.join(' en ')} is er geen actuele waarde.`),
      h('p', { class: 'label' }, r.kind === 'periode' ? 'Rendement op je inleg over deze periode' : 'Rendement op je inleg per jaar'),
      h('p', { class: 'big' }, r.value == null ? UNKNOWN : pct(r.value)),
      r.value != null && c.from && h('p', { class: 'msg' }, `Gerekend vanaf ${date(c.from)}. Van eerdere stortingen is de datum niet bekend.`),
      r.value != null && h('p', { class: 'hint' }, `Cijfer t/m ${date(c.end)}.${c.assumed ? ' Stortingen bij Auréus zonder datum: aanname halverwege de maand.' : ''}`),
      r.value == null && c.reason && h('p', { class: 'hint' }, c.reason)),
    o.blocked && card('Cijfers ontbreken', h('p', null, 'Een bestand heeft regels die de app niet betrouwbaar kan verwerken.'), button('Bestand opnieuw inlezen', () => app.go('import'))),
    open.length > 0 && card('Datums van stortingen',
      h('p', null, `Van ${open.length} ${open.length === 1 ? 'storting of opname' : 'stortingen of opnames'} bij Auréus staat alleen het jaartotaal in het rapport. Met de datum kan de app je rendement vanaf het begin uitrekenen.`),
      button('Datums invullen', () => app.go('dates'), 'primary')),
    yieldCards(app),
    card('Per rekening',
      h('ul', { class: 'positions' }, c.parts.map(p => h('li', null,
        h('div', null, h('strong', null, p.name), h('p', { class: 'hint' },
          p.blocked ? 'Onzeker door een melding in het bestand'
            : p.value == null ? 'Geen actuele waarde'
              : `Waarde op ${date(p.asOf)}${p.old ? ' · verouderd, telt niet mee in het totaal' : ''}`)),
        h('div', { class: 'right' }, h('strong', null, money(p.value)), h('p', { class: 'hint' }, `resultaat ${money(p.result)}`))))),
      hasAureus && hasDegiro && h('p', { class: 'hint' }, `In dit totaal telt bij Auréus het geld op de rekening mee, bij ${brokerNames(app.data)} niet.`),
      c.parts.some(p => p.kind === 'degiro' && !p.current) && h('div', { class: 'row' },
        button('Koersen ophalen', () => app.go('quotes')), button('Waarden bijwerken', () => app.go('update')))),
    h('dl', { class: 'stats' },
      stat('Winst of verlies', money(t.result), without ? `Na kosten, ${without}` : 'Na alle kosten, met dividend'),
      stat('Zelf ingelegd', money(o.deposits), 'Stortingen min opnames'),
      hasDegiro && stat(`Dividend bij ${brokerNames(app.data)}`, money(o.dividend), hasAureus ? 'Bij Auréus zit het in het resultaat' : 'Na dividendbelasting'),
      stat('Kosten betaald', money(o.costs), hasAureus ? 'De kosten van Auréus zitten al in het resultaat' : null)),
    card('Wat je hebt',
      h('ul', { class: 'positions' }, o.positions.map(p => h('li', null,
        h('div', null, h('strong', null, p.name || p.key), h('p', { class: 'hint' },
          [p.account, p.quantity != null && `${num(p.quantity)} stuks`, p.price_date && date(p.price_date)].filter(Boolean).join(' · '))),
        h('div', { class: 'right' }, h('strong', null, money(p.value)), p.share != null && h('p', { class: 'hint' }, pct(p.share)))))),
      h('div', { class: 'row' }, button('Waarden bijwerken', () => app.go('update')), button('Bestanden inlezen', () => app.go('import'))),
      credit(app)),
    addAccountCard(app),
    wealthOffer(app),
  ]
}

/** Wat Auréus zelf meldt, ongewijzigd: rendement per jaar en per maand, en de kosten. */
export function reportedCards(app) {
  const flows = r => [r.deposits && `Gestort ${app.money(r.deposits)}`, r.withdrawals && `Opgenomen ${app.money(Math.abs(r.withdrawals))}`].filter(Boolean).join(' · ')
  const table = (first, rows) => h('table', null,
    h('thead', null, h('tr', null, [first, 'Rendement', 'Eindwaarde'].map(t => h('th', { scope: 'col' }, t)))),
    h('tbody', null, rows.map(([name, r]) => [
      h('tr', { class: flows(r) ? 'has-flows' : '' }, h('th', { scope: 'row' }, name), h('td', null, pct(r.twr, 2)), h('td', null, app.money(r.end))),
      flows(r) && h('tr', { class: 'flows' }, h('td', { colspan: 3 }, `${name}: ${flows(r).toLowerCase()}`)),
    ])))
  return aureusSources(app.data).map(s => card(`Volgens Auréus: ${s.name}`,
    h('p', { class: 'hint' }, `Zoals in het rapport, t/m ${date(s.asOf)}. Door stortingen en opnames kan de eindwaarde sterk veranderen.`),
    s.years.length > 0 && table('Jaar', [...s.years].reverse().map(y => [String(y.year), y])),
    s.months.length > 0 && h('details', null, h('summary', null, 'Per maand'), table('Maand', [...s.months].reverse().map(m => [periodName(m.month), m]))),
    s.costs.length > 0 && [h('h3', null, 'Kosten'),
      h('ul', { class: 'lines' }, [...s.costs].reverse().map(k => h('li', null, h('span', null, `${k.year}: beheer en bank`),
        h('strong', null, app.money((k.management ?? 0) + (k.bank ?? 0)))))),
      h('p', { class: 'hint' }, 'Deze kosten zitten al in het resultaat hierboven.')],
    h('button', { type: 'button', onclick: () => app.go('dates') }, 'Datums van stortingen')))
}

const rowCount = (app, key) => app.ui.open['rows:' + key] ?? 1

async function saveDates(app, source, flow, key) {
  const rows = []
  for (let i = 0; i < rowCount(app, key); i++) {
    const day = draft(app, `${key}.d${i}`, ''), text = draft(app, `${key}.a${i}`, i === 0 ? toInput(flow.amount) : '')
    if (!day && !text.trim()) continue
    const amount = parseAmount(text)
    if (!isDate(day)) return app.say(key, 'Kies een datum.', true)
    if (amount.error) return app.say(key, amount.error, true)
    rows.push({ date: day, amount: amount.value })
  }
  const problem = checkDates(flow, rows)
  if (problem) return app.say(key, problem, true)
  const flows = [...source.flows.filter(f => f.period !== flow.period || f.kind !== flow.kind), ...rows.map(r => ({ period: flow.period, kind: flow.kind, ...r }))]
  if (await app.save({ ...app.data, sources: app.data.sources.map(s => s.id === source.id ? { ...s, flows } : s) })) {
    forget(app, key + '.')
    app.say(key, 'Datum bewaard.')
  }
}

function flowForm(app, source, flow) {
  const key = `flow.${source.id}.${flow.period}.${flow.kind}`
  const given = source.flows.filter(f => f.period === flow.period && f.kind === flow.kind)
  if (flow.status === 'bekend') given.forEach((g, i) => {
    app.ui.drafts[`${key}.d${i}`] ??= g.date
    app.ui.drafts[`${key}.a${i}`] ??= toInput(g.amount)
    app.ui.open['rows:' + key] ??= given.length
  })
  const n = rowCount(app, key)
  const what = flow.kind === 'in' ? 'Storting' : 'Opname'
  return h('div', { class: 'buy' },
    h('h3', null, `${what} ${periodName(flow.period)}: ${app.money(flow.amount)}`),
    h('p', { class: 'hint' }, flow.status === 'bekend' ? 'Datum ingevuld.' : flow.status === 'aanname' ? 'Zonder datum: aanname halverwege de maand.' : 'Datum onbekend.'),
    form(() => saveDates(app, source, flow, key),
      Array.from({ length: n }, (_, i) => [
        field(app, `${key}.d${i}`, `Datum van ${what.toLowerCase()} ${periodName(flow.period)}${i ? ` (${i + 1})` : ''}`, { type: 'date', min: flow.from, max: flow.to }),
        (n > 1 || i > 0) && field(app, `${key}.a${i}`, `Bedrag ${i + 1} in euro`, { decimal: true, fallback: i === 0 ? toInput(flow.amount) : '' }),
      ]),
      h('div', { class: 'row' }, submit('Bewaar datum'),
        n < 10 && button('In delen', () => { app.ui.open['rows:' + key] = n + 1; app.refresh() }, 'link'))),
    message(app, key))
}

export function datesScreen(app) {
  return [
    h('h1', null, 'Datums van stortingen'),
    h('p', null, 'Invullen mag, hoeft niet. Bij meerdere keren in een periode: kies "In delen"; samen moeten de bedragen kloppen met het rapport.'),
    aureusSources(app.data).map(s => {
      const flows = reportedFlows(s), years = flows.filter(f => f.period.length === 4), months = flows.filter(f => f.period.length === 7)
      return card(s.name,
        s.startMonth && h('p', { class: 'hint' }, `Volgens het rapport begon deze rekening rond ${s.startMonth.replace('-', ' ')}.`),
        !flows.length && h('p', null, 'Er zijn geen stortingen of opnames.'),
        years.map(f => flowForm(app, s, f)),
        months.length > 0 && h('details', { open: !!app.ui.open['months:' + s.id], ontoggle: e => { app.ui.open['months:' + s.id] = e.target.open } },
          h('summary', null, 'Per maand'), months.map(f => flowForm(app, s, f))))
    }),
    button('Naar overzicht', () => app.go('overview'), 'link'),
  ]
}
