/** Overzicht: rendement op je inleg per bron en per positie. */
import { h, card, button } from '../dom.js'
import { date, pct } from '../format.js'
import { yields } from '../yields.js'

const SHOWN = 3 // zoveel jaren passen naast elkaar op een telefoon
const show = c => c ? `${c.approx ? '≈ ' : ''}${pct(c.value)}` : '–'
const life = c => c ? show(c) + (c.kind === 'periode' ? '*' : '') : '–'

function table(rows, years, note) {
  return h('table', { class: 'yields' },
    h('thead', null, h('tr', null, h('th', { scope: 'col' }, 'Looptijd'), years.map(y => h('th', { scope: 'col' }, String(y))))),
    rows.map(r => h('tbody', null,
      h('tr', { class: 'yield-name' }, h('th', { colspan: years.length + 1, scope: 'rowgroup' }, h('strong', null, r.name), note(r) && h('span', { class: 'hint' }, note(r)))),
      h('tr', null, h('td', null, h('strong', null, life(r.life))), years.map(y => h('td', null, show(r.years.get(y))))))))
}

export function yieldCards(app) {
  const v = yields(app.data, app.today())
  if (!v.sources.length) return null
  const last = Math.max(0, v.years.length - SHOWN), at = Math.min(app.ui.yearsBack ?? 0, last), years = v.years.slice(at, at + SHOWN)
  const move = n => { app.ui.yearsBack = Math.max(0, Math.min(last, at + n)); app.refresh() }
  const pager = key => last > 0 && h('div', { class: 'row' },
    button('Oudere jaren', () => move(SHOWN), '', { id: `${key}-older`, disabled: at >= last }), button('Nieuwere jaren', () => move(-SHOWN), '', { id: `${key}-newer`, disabled: at <= 0 }))
  const rows = [...(v.total ? [v.total] : []), ...v.sources, ...v.held, ...v.sold]
  const legend = h('ul', { class: 'facts hint' },
    h('li', null, 'Looptijd is per jaar. Een los jaar is over dat jaar; het eerste en het lopende jaar over het deel dat je belegde.'),
    rows.some(r => r.life?.kind === 'periode') && h('li', null, '* Korter dan een jaar: over de hele periode, niet per jaar.'),
    rows.some(r => [r.life, ...r.years.values()].some(c => c?.approx)) && h('li', null, '≈ Benadering: niet van elke storting is de datum bekend.'),
    h('li', null, '– Niet te berekenen: een waarde of datum van toen ontbreekt.'))
  const sourceNote = r => r.kind === 'totaal' ? (r.from ? `vanaf ${date(r.from)}` : '')
    : r.note === 'blocked' ? 'onzeker door een melding in het bestand' : r.note === 'stale' ? 'vul de waarde van nu in'
    : r.note === 'dates' ? (r.from && r.life ? `vanaf ${date(r.from)}` : 'datums van stortingen ontbreken')
    : r.kind === 'bank' ? (r.rate == null ? 'rente niet ingevuld' : `rente nu ${pct(r.rate / 100, 2)}`) : ''
  const dates = v.sources.some(s => s.note === 'dates'), bank = v.sources.filter(s => s.kind === 'bank' && !s.life)
  const reread = v.held.some(p => p.missing)
  const positionNote = r => [v.sources.length > 1 && r.account, r.from && `vanaf ${date(r.from)}`].filter(Boolean).join(' · ')
  return h('div', { id: 'yields' },
    card('Rendement per bron',
      h('p', null, 'Rendement op je inleg (MWR), na kosten.'),
      table([...(v.total ? [v.total] : []), ...v.sources], years, sourceNote), pager('bron'),
      (dates || bank.length > 0) && h('p', { class: 'msg' }, [
        dates && 'Vul de datums van je stortingen bij Auréus in om verder terug te rekenen.',
        bank.length > 0 && 'Voor spaargeld heeft de app per jaar de ontvangen rente en een ouder saldo nodig.'].filter(Boolean).join(' ')),
      h('div', { class: 'row' }, dates && button('Datums invullen', () => app.go('dates')), bank.length > 0 && button('Rente en saldo invullen', () => { app.ui.open['bank.old'] = true; app.go('wealth') })),
      legend),
    v.held.length + v.sold.length > 0 && card('Rendement per positie',
      h('p', null, 'Met dividend en transactiekosten. Kosten die niet bij één fonds horen, zitten alleen in het rendement per bron.'),
      v.held.length > 0 && table(v.held, years, positionNote), pager('positie'),
      v.sold.length > 0 && h('details', null, h('summary', null, `Verkocht (${v.sold.length})`), table(v.sold, years, positionNote)),
      reread && h('p', { class: 'msg' }, 'Lees je laatste Auréus-rapport nog een keer in om ook daarvan het rendement per fonds te zien.'),
      reread && h('div', { class: 'row' }, button('Rapport opnieuw inlezen', () => app.go('import'))),
      v.held.some(p => p.managed) && h('p', { class: 'hint' }, 'Een Auréus-rapport geeft per fonds alleen het lopende jaar. Lees ook het eindrapport van eerdere jaren in om verder terug te zien.')))
}
