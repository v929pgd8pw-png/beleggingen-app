/** Overzicht en Historie. Onbekend is altijd "nog niet bekend" met een actie, nooit 0 of NaN. */
import { h, button, card } from '../dom.js'
import { date, pct, num } from '../format.js'
import { overview } from '../model.js'
import { axisMoney, lineChart } from '../chart.js'
import { dayNumber } from '../../engine/positions.js'
import { comparisonCard } from './compare.js'
import { combinedOverview, reportedCards } from './accounts.js'
import { yieldCards } from './yields.js'
import { addAccountCard, firstFile } from './start.js'
import { moneyAccounts } from '../bank.js'
import { credit } from '../quotes.js'
import { wealthSummary, wealthOffer, wealthChart } from './wealth.js'

const UNKNOWN = 'nog niet bekend'

/** Waarom er geen cijfer is en wat je eraan doet. */
function fix(app, o) {
  if (o.blocked) return card('Cijfers ontbreken',
    h('p', null, 'Je bestand heeft regels die de app niet betrouwbaar kan verwerken. Daarom tonen we geen waarde of rendement.'),
    button('Bestand opnieuw inlezen', () => app.go('import')))
  if (o.current) return null
  return card(null,
    h('p', null, o.asOf && !o.stale ? `De laatst bekende waarde is van ${date(o.asOf)}.` : 'Vul de waarde van vandaag in, dan rekent de app je rendement uit.'),
    button('Vul de waarde van vandaag in', () => app.go('update'), 'primary'),
    !app.demo && !app.data.market?.auto && button('Koersen ophalen', () => app.go('quotes')))
}

const stat = (label, value, note) => h('div', { class: 'stat' }, h('dt', null, label), h('dd', null, value), note && h('p', { class: 'hint' }, note))

export function overviewScreen(app) {
  if (!app.data.sources.length) return [h('h1', null, 'Overzicht'), wealthSummary(app), yieldCards(app), firstFile(app)]
  const o = overview(app.data, app.today())
  if (o.combined) return combinedOverview(app, o)
  const money = x => x == null ? UNKNOWN : app.money(x)
  const r = o.returns
  return [
    h('h1', null, 'Overzicht'),
    app.ui.persistNote && h('p', { class: 'msg' }, app.ui.persistNote),
    wealthSummary(app),
    h('section', { class: 'card hero' },
      h('p', { class: 'label' }, r.kind === 'periode' ? 'Rendement sinds je eerste storting' : 'Rendement per jaar'),
      h('p', { class: 'big' }, r.value == null ? UNKNOWN : pct(r.value)),
      h('p', { class: 'hint' }, r.kind === 'periode'
        ? 'Je belegt nog geen jaar. Daarom zie je het rendement over deze periode, niet per jaar.'
        : 'De rente die een spaarrekening had moeten geven om met dezelfde stortingen op hetzelfde uit te komen.'),
      h('p', null, o.value == null || o.stale ? `Waarde: ${UNKNOWN}` : `Waarde ${app.money(o.value)} op ${date(o.asOf)}`)),
    fix(app, o),
    yieldCards(app),
    h('dl', { class: 'stats' },
      stat('Winst of verlies', money(o.result), 'Na alle kosten, met dividend'),
      stat('Zelf ingelegd', money(o.deposits), 'Aankopen min wat je terugkreeg'),
      stat('Dividend ontvangen', money(o.dividend), 'Na dividendbelasting'),
      stat('Kosten betaald', money(o.costs))),
    card('Wat je hebt',
      o.positions.length ? h('ul', { class: 'positions' }, o.positions.map(p => h('li', null,
        h('div', null, h('strong', null, p.name || p.key), h('p', { class: 'hint' },
          p.blocked ? 'Aantal onzeker door een melding in je bestand' : `${num(p.quantity)} stuks` + (p.price_date ? ` · koers ${app.money(p.last_price)} op ${date(p.price_date)}` : ''))),
        h('div', { class: 'right' }, h('strong', null, money(p.value)), p.share != null && h('p', { class: 'hint' }, pct(p.share))))))
        : h('p', null, 'Je hebt nu niets in bezit.'),
      h('div', { class: 'row' }, button('Waarden bijwerken', () => app.go('update')), button('Bestanden inlezen', () => app.go('import'))),
      credit(app)),
    addAccountCard(app),
    wealthOffer(app),
  ]
}

export function historyScreen(app) {
  const o = overview(app.data, app.today(), app.benchmarkSeries)
  const rows = o.chart
  const perMonth = [...new Map(rows.map(r => [r[0].slice(0, 7), r])).values()].reverse()
  const hidden = app.state.meta.hide
  const chart = lineChart({
    label: 'Grafiek van de waarde en je inleg in de tijd. De cijfers staan in de tabel hieronder.',
    yText: hidden ? null : axisMoney, valueText: v => app.money(v),
    extra: ([paid, value]) => paid == null || value == null || hidden ? null : ['Verschil', `${value >= paid ? '+ ' : '− '}${app.money(Math.abs(value - paid))}`],
    xText: d => date(new Date(d * 864e5).toISOString().slice(0, 10)),
    series: [
      { klasse: 'deposit', name: 'Inleg', points: rows.map(r => [dayNumber(r[0]), r[3], false]) },
      { klasse: 'value', name: 'Waarde', points: rows.map(r => [dayNumber(r[0]), r[1], !r[4]]) },
    ],
  })
  const estimated = rows.some(r => r[1] != null && !r[4])
  return [
    h('h1', null, 'Historie'),
    !o.combined && fix(app, o),
    wealthChart(app, { link: true }),
    card(moneyAccounts(app.data).length ? 'Beleggingen: waarde en inleg' : 'Waarde en inleg',
      chart ?? h('p', null, 'Er zijn nog te weinig gegevens voor een grafiek.'),
      chart && h('p', { class: 'hint' }, 'Raak de grafiek aan of ga eroverheen om een datum af te lezen.'),
      estimated && h('p', { class: 'hint' }, 'Gestippeld = schatting met oudere koersen.'),
      o.combined && h('p', { class: 'hint' }, 'Alle rekeningen samen, op datums waarop van elke rekening de waarde bekend is (einde van een maand of jaar).'
        + (o.combined.limited ? ' Stortingen zonder datum staan in de grafiek aan het einde van hun periode.' : '')),
      h('details', null, h('summary', null, 'Als tabel'),
        h('table', null,
          h('thead', null, h('tr', null, ['Datum', 'Waarde', 'Inleg'].map(t => h('th', { scope: 'col' }, t)))),
          h('tbody', null, perMonth.map(r => h('tr', null,
            h('th', { scope: 'row' }, date(r[0])),
            h('td', null, r[1] == null ? 'onbekend' : app.money(r[1]) + (r[4] ? '' : ' (schatting)')),
            h('td', null, app.money(r[3])))))))),
    comparisonCard(app, o.benchmark),
    card('Rendement per jaar',
      o.years.length ? h('ul', { class: 'facts' }, o.years.map(y => h('li', null,
        `${y.year}${y.partial ? ' (deel van het jaar)' : ''}: ${y.value == null ? UNKNOWN : pct(y.value)}`)))
        : h('p', null, UNKNOWN),
      h('p', { class: 'hint' }, o.combined ? 'Rendement op je inleg, alle rekeningen samen.' : 'Voor een jaar is de waarde rond 31 december nodig.'),
      button('Waarde van een oud jaar invullen', () => app.go('update'))),
    reportedCards(app),
    card('Dividend per jaar',
      o.dividendYears.length ? h('ul', { class: 'facts' }, o.dividendYears.map(([y, v]) => h('li', null, `${y}: ${app.money(v)}`)))
        : h('p', null, 'Nog geen dividend ontvangen.')),
  ]
}
