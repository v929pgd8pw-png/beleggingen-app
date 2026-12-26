/** Spreiding: in welke regio's, sectoren en bedrijven zit je geld? */
import { h, svg, card, button } from '../dom.js'
import { pct, parseAmount, toInput } from '../format.js'
import { field, draft, forget, form, submit, message } from '../ui.js'
import { WORLD } from '../worldmap.js'
import { spreadView, setSplit, treemap, isKnown, REGIONS, SECTORS, NONE, UNKNOWN, MAX_SUM } from '../spread.js'
import { companyCards, fundCards } from './companies.js'
import { etfCard } from './etf.js'

const pick = (app, kind, id) => { app.ui.spread = { ...app.ui.spread, [kind]: app.ui.spread?.[kind] === id ? null : id }; app.refresh() }

/** Knop per rij met een balk; dezelfde keuze als een tik op de kaart of het vlak. */
const rows = (app, kind, list) => {
  const max = Math.max(...list.map(r => r.share))
  return h('ul', { class: 'spread-list' }, list.map(r => {
    const fill = h('span', { class: isKnown(r) ? 'fill after' : 'fill' })
    fill.style.width = `${max ? r.share / max * 100 : 0}%`
    const open = app.ui.spread?.[kind] === r.id
    return h('li', null,
      h('button', { type: 'button', id: `${kind}-${r.id.replace(/[^\w-]/g, '-')}`, class: 'pick', 'aria-expanded': String(open), onclick: () => pick(app, kind, r.id) },
        h('span', { class: 'pick-name' }, r.name), h('strong', null, pct(r.share)), h('span', { class: 'track', 'aria-hidden': 'true' }, fill)),
      open && h('div', { class: 'msg' }, h('p', null, app.money(r.value)), h('ul', { class: 'facts' }, r.from.slice(0, 12).map(([name, v]) => h('li', null, `${name}: ${app.money(v)}`)))))
  }))
}

function worldMap(app, list) {
  const share = new Map(list.map(r => [r.id, r.share])), max = Math.max(...REGIONS.map(r => share.get(r.id) ?? 0))
  const root = svg('svg', { viewBox: `-1 -1 ${WORLD[0].length + 1} ${WORLD.length + 1}`, class: 'world', role: 'img', 'aria-label': 'Wereldkaart: hoe donkerder een regio, hoe meer van je geld daar is belegd. De cijfers staan in de lijst hieronder.' })
  for (const r of REGIONS) {
    const s = share.get(r.id) ?? 0
    const d = WORLD.flatMap((row, y) => [...row].map((c, x) => c === r.dot ? `M${x} ${y}h0` : '')).join('')
    const chosen = app.ui.spread?.regions === r.id
    const g = svg('g', { class: `region${s ? '' : ' empty'}${chosen ? ' chosen' : ''}`, 'data-region': r.id },
      svg('title', null, `${r.name}: ${pct(s)}`),
      svg('path', { d, class: 'hit' }),
      svg('path', { d, class: 'dots', ...(s ? { 'stroke-opacity': (0.3 + 0.7 * s / max).toFixed(2) } : {}) }))
    if (s) g.addEventListener('click', () => pick(app, 'regions', r.id))
    root.append(g)
  }
  return root
}

const W = 640, H = 420, GAP = 3, FONT = 25
/** Kort een naam in tot hij in een vlak past; te weinig ruimte: geen tekst (de lijst eronder heeft alles). */
function fit(name, width) {
  const n = Math.floor((width - 20) / (FONT * 0.58))
  return name.length <= n ? name : n >= 6 ? name.slice(0, n - 1) + '…' : ''
}
function tiles(app, list) {
  const max = list[0].share
  const root = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart tiles', role: 'img', 'aria-label': 'Vlakken per sector: hoe groter het vlak, hoe meer van je geld erin zit. De cijfers staan in de lijst hieronder.' })
  for (const { item, x, y, w, h: high } of treemap(list, W, H)) {
    const g = svg('g', { class: `tile${app.ui.spread?.sectors === item.id ? ' chosen' : ''}` }, svg('title', null, `${item.name}: ${pct(item.share)}`),
      svg('rect', { x: x + GAP / 2, y: y + GAP / 2, width: Math.max(1, w - GAP), height: Math.max(1, high - GAP), rx: 6, 'fill-opacity': (0.14 + 0.34 * item.share / max).toFixed(2) }))
    const label = high > 40 ? fit(item.name, w) : ''
    if (label) g.append(svg('text', { x: x + 12, y: y + 32 }, label))
    if (label && high > 74) g.append(svg('text', { x: x + 12, y: y + 64, class: 'strong' }, pct(item.share)))
    g.addEventListener('click', () => pick(app, 'sectors', item.id))
    root.append(g)
  }
  return root
}

/** Eigen verdeling van een fonds, overgenomen van de factsheet. */
const fieldsOf = isin => ({ regions: REGIONS, sectors: SECTORS, key: (part, id) => `split.${isin}.${part}.${id}` })
async function saveSplit(app, isin) {
  const { key, ...kinds } = fieldsOf(isin), saved = app.data.splits?.[isin], out = { regions: {}, sectors: {} }
  for (const [part, label] of [['regions', 'Regio\u2019s'], ['sectors', 'Sectoren']]) {
    let sum = 0
    for (const k of [...kinds[part], NONE]) {
      const text = draft(app, key(part, k.id), toInput(saved?.[part]?.[k.id]))
      if (!text.trim()) continue
      const n = parseAmount(text)
      if (n.error) return app.say('split', `${k.name}: ${n.error}`, true)
      if (n.value) out[part][k.id] = n.value
      sum += n.value
    }
    if (sum > MAX_SUM) return app.say('split', `${label} tellen op tot ${toInput(Math.round(sum * 10) / 10)}%. Dat mag hooguit 100% zijn.`, true)
  }
  if (await app.update(d => setSplit(d, isin, out))) {
    forget(app, `split.${isin}.`)
    app.ui.spread = { ...app.ui.spread, edit: null }
    app.say('split', 'Verdeling bewaard.')
  }
}
function splitCard(app, view) {
  const own = view.positions.filter(p => p.direct)
  if (!own.length) return null
  const saved = app.data.splits ?? {}, edit = own.find(p => p.isin === app.ui.spread?.edit)
  const open = isin => { app.ui.spread = { ...app.ui.spread, edit: isin }; app.ui.messages = {}; app.refresh(); document.getElementById('split')?.scrollIntoView() }
  const { key, regions, sectors } = fieldsOf(edit?.isin)
  const group = (title, part, kinds) => h('fieldset', null, h('legend', null, title), h('div', { class: 'percents' }, [...kinds, NONE].map(k =>
    field(app, key(part, k.id), k.name, { decimal: true, maxlength: 8, fallback: toInput(saved[edit.isin]?.[part]?.[k.id]) }))))
  return h('div', { id: 'split' }, card('Verdeling per fonds invullen',
    h('p', null, 'Een bestand van DEGIRO of Saxo vertelt niet waarin een fonds belegt. Neem de percentages één keer over van de factsheet op de site van de aanbieder.'),
    message(app, 'split'),
    edit ? form(() => saveSplit(app, edit.isin),
      h('h3', null, edit.name),
      h('p', { class: 'hint' }, 'In procenten. Wat je leeg laat, telt als niet bekend.'),
      group('Regio\u2019s', 'regions', regions), group('Sectoren', 'sectors', sectors),
      h('div', { class: 'row' }, submit('Verdeling bewaren'), button('Annuleren', () => { forget(app, 'split.'); open(null) })))
      : h('ul', { class: 'positions' }, own.map(p => {
        const has = saved[p.isin], parts = [has && Object.keys(has.regions).length && 'regio\u2019s', has && Object.keys(has.sectors).length && 'sectoren'].filter(Boolean)
        return h('li', null, h('div', null, h('strong', null, p.name), h('p', { class: 'hint' }, parts.length ? `Ingevuld: ${parts.join(' en ')}` : Object.keys(view.contents.get(p.isin)?.sectors ?? {}).length ? 'Sectoren opgehaald; regio\u2019s kun je hier aanvullen' : 'Nog niet ingevuld')),
          button(parts.length ? 'Aanpassen' : 'Invullen', () => open(p.isin), '', { 'aria-label': `Verdeling ${parts.length ? 'aanpassen' : 'invullen'} van ${p.name}` }))
      }))))
}

export function spreadScreen(app) {
  const view = spreadView(app.data, app.today(), app.holdings()), title = h('h1', null, 'Spreiding')
  if (!view.total) return [title, card(null, h('p', null, 'Er is nog geen waarde bekend. Haal koersen op of vul ze in.'), button('Bijwerken', () => app.go('update'), 'primary'))]
  const regions = view.regions.filter(isKnown), sectors = view.sectors.filter(isKnown)
  const stat = (label, value, note) => h('div', { class: 'stat' }, h('dt', null, label), h('dd', null, value), note && h('dd', { class: 'note' }, note))
  // alleen eigen fondsen zijn aan te vullen, die van een beheerder niet
  const own = new Set(view.positions.filter(p => p.direct).map(p => p.name))
  const gap = (rows, what) => {
    const r = rows.find(x => x.id === UNKNOWN.id)
    return r && r.share >= 0.005 && h('p', { class: 'hint' }, `Van ${pct(r.share)} van je beleggingen is de ${what} nog niet bekend.${r.from.some(([name, v]) => own.has(name) && v / view.total >= 0.005) ? ' Vul dit onderaan per fonds aan.' : ''}`)
  }
  const fetched = view.positions.some(p => p.direct && view.contents.has(p.isin)), offer = etfCard(app)
  const none = what => h('p', null, `Er is nog geen ${what} bekend. ${view.positions.some(p => p.direct) ? 'Vul onderaan de verdeling van je fondsen in.' : 'Je rapport bevat deze verdeling niet.'}`)
  return [
    title,
    h('dl', { class: 'stats tight' },
      regions.length > 0 && stat('Grootste regio', regions[0].name, pct(regions[0].share)),
      sectors.length > 0 && stat('Grootste sector', sectors[0].name, pct(sectors[0].share)),
      view.companies.length > 0 && stat('Grootste bedrijf', view.companies[0].name, pct(view.companies[0].total / view.total))),
    view.positions.some(p => !Number.isFinite(p.value)) && h('p', { class: 'msg' }, 'Van sommige fondsen is geen actuele koers; die tellen hier niet mee.'),
    !fetched && offer,
    card('Regio\u2019s',
      regions.length ? [worldMap(app, regions), h('p', { class: 'hint' }, 'Donkerder = meer van je geld. Tik op een regio voor de herkomst.')] : none('regio'),
      view.regions.length > 0 && rows(app, 'regions', view.regions), gap(view.regions, 'regio')),
    card('Sectoren',
      sectors.length ? [tiles(app, sectors), h('p', { class: 'hint' }, 'Groter vlak = meer van je geld. Tik op een vlak voor de herkomst.')] : none('sector'),
      view.sectors.length > 0 && rows(app, 'sectors', view.sectors), gap(view.sectors, 'sector')),
    companyCards(app, view),
    fetched && offer,
    splitCard(app, view),
    fundCards(app, view),
    h('p', { class: 'hint' }, 'Percentages gaan over al je beleggingen, zonder banksaldo\u2019s. Van opgehaalde ETF\u2019s zijn sectoren en bedrijven een benadering; landen geeft de dienst niet. Bij losse aandelen volgt de regio uit de ISIN-code: het land waar het bedrijf is geregistreerd.'),
  ]
}
