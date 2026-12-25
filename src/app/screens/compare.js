/** Vergelijking met de benchmark (onderdeel van Historie). */
import { h, card, button } from '../dom.js'
import { date, pct, num } from '../format.js'
import { lineChart } from '../chart.js'
import { dayNumber } from '../../engine/positions.js'

const MWR_ROWS = [['ytd', 'Dit jaar'], ['1y', '1 jaar'], ['3y', '3 jaar p.j.'], ['5y', '5 jaar p.j.'], ['max', 'Per jaar sinds start']]
const TWR_ROWS = [['ytd', 'Dit jaar'], ['1y', '1 jaar'], ['3y', '3 jaar'], ['5y', '5 jaar'], ['max', 'Sinds start'], ['annualised', 'Per jaar']]

const cell = v => v == null ? '–' : pct(v)
const points = v => v == null ? '–' : (v > 0 ? '+' : '') + num(Math.round(v * 1000) / 10)
const table = (first, rows) => h('table', { class: 'compare' },
  h('thead', null, h('tr', null, [first, 'Jij', 'VWCE', 'Verschil'].map(t => h('th', { scope: 'col' }, t)))),
  h('tbody', null, rows.map(([name, own, bench]) => h('tr', null,
    h('th', { scope: 'row' }, name), h('td', null, cell(own)), h('td', null, cell(bench)),
    h('td', null, points(own == null || bench == null ? null : own - bench))))))

export function comparisonCard(app, b) {
  if (b.status !== 'ok') return card('Vergelijking', h('p', null, b.reden), h('p', { class: 'hint' }, `Benchmark: ${b.label}.`))
  const byTwr = app.ui.measure === 'twr' && b.twr
  const own = byTwr ? b.twr : b.mwr
  const pick = (key, label) => button(label, () => { app.ui.measure = key; app.refresh() }, '', { id: 'measure-' + key, 'aria-pressed': String((byTwr ? 'twr' : 'mwr') === key) })
  const series = k => b.series.map(r => [dayNumber(r[0]), r[k], false])
  const signed = x => (x > 0 && !app.state.meta.hide ? '+' : '') + app.money(x)
  return card('Vergelijking',
    h('p', { class: 'hint' }, `Benchmark: ${b.label}. Cijfers t/m ${date(b.asOf)}.`),
    b.twr && h('div', { class: 'choice' }, pick('mwr', 'Mijn rendement'), pick('twr', 'Zonder stortingen')),
    lineChart({
      label: 'Cumulatief koersrendement van de benchmark, met dat van jouw beleggingen als dat bekend is. De cijfers staan in de tabel hieronder.',
      yText: v => Math.round(v * 100) + '%', xText: d => date(new Date(Math.round(d) * 864e5).toISOString().slice(0, 10)),
      series: [{ klasse: 'deposit', points: series(2) }, { klasse: 'value', points: series(1) }],
    }),
    h('p', { class: 'legend' }, b.twr && [h('span', { class: 'key value' }), 'Jij '], h('span', { class: 'key deposit' }), 'VWCE'),
    h('p', { class: 'hint' }, byTwr ? 'Zonder stortingen: hoe je beleggingen zelf bewogen, los van wanneer je geld inlegde.' : 'Mijn rendement: rendement op je inleg, dus ook afhankelijk van wanneer je inlegde.'),
    table('Periode', (byTwr ? TWR_ROWS : MWR_ROWS).map(([k, name]) => [name, own.periods[k]?.own, own.periods[k]?.bench])),
    h('h3', null, 'Per kalenderjaar'),
    table('Jaar', own.years.map(y => [y.year + (y.partial ? '*' : ''), y.own, y.bench])),
    h('p', { class: 'hint' }, 'Verschil in procentpunten. * deel van het jaar. Een streepje: niet betrouwbaar te berekenen.'),
    h('h3', null, 'In euro\'s'),
    b.shadow == null || b.value == null ? h('p', null, 'Niet te berekenen: op een transactiedag ontbreekt een koers.')
      : h('ul', { class: 'lines' },
        h('li', null, h('span', null, 'Jouw waarde'), h('strong', null, app.money(b.value))),
        h('li', null, h('span', null, 'Zelfde stortingen in VWCE'), h('strong', null, app.money(b.shadow))),
        h('li', null, h('span', null, 'Verschil'), h('strong', null, signed(b.value - b.shadow)))),
    h('p', { class: 'hint' }, 'De benchmark is een herbeleggende wereldindex-ETF, na zijn eigen fondskosten.'))
}
