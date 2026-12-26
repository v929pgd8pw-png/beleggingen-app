/** Onderdelen van Spreiding over bedrijven: grootste tien, zoeken en wat er per fonds bekend is. */
import { h, card } from '../dom.js'
import { pct, date } from '../format.js'
import { field, draft } from '../ui.js'
import { normalise } from '../../engine/companies.js'

const SHOWN = 30, TOP = 10
const DIRECT = 'rechtstreeks'

export function companyCards(app, view) {
  const share = v => pct(v / view.total)
  const nameOf = key => view.names.get(key) ?? key
  const parts = c => [...(c.direct > 0 ? [[DIRECT, c.direct]] : []), ...Object.entries(c.via)]
  if (!view.companies.length) return card('Bedrijven',
    h('p', null, 'Nog geen bedrijven bekend. Losse aandelen verschijnen hier zodra ze hieronder als aandeel staan. Van je ETF\u2019s kun je op dit scherm de inhoud ophalen.'))
  const top = view.companies.slice(0, TOP), max = top[0].total
  // vaste kleur per herkomst: de drie grootste over alle bedrijven, de rest grijs
  const sums = new Map()
  for (const c of view.companies) for (const [key, v] of parts(c)) sums.set(key, (sums.get(key) ?? 0) + v)
  const origins = [...sums].sort((a, b) => b[1] - a[1]).map(([key]) => key), kind = key => { const i = origins.indexOf(key); return i < 3 ? 's' + (i + 1) : 's0' }
  const label = key => key === DIRECT ? 'Rechtstreeks' : nameOf(key)
  const bar = c => h('span', { class: 'stack', 'aria-hidden': 'true' }, parts(c).sort((a, b) => origins.indexOf(a[0]) - origins.indexOf(b[0])).map(([key, v]) => {
    const part = h('span', { class: kind(key), title: `${label(key)}: ${share(v)}` })
    part.style.width = `${v / max * 100}%`
    return part
  }))
  const origin = c => h('ul', { class: 'facts' }, parts(c).map(([key, v]) => h('li', null, `${key === DIRECT ? 'Rechtstreeks' : `Via ${nameOf(key)}`}: ${app.money(v)}`)))
  const row = c => h('li', null, h('details', null, h('summary', null, `${c.name} · ${share(c.total)}`), h('p', null, app.money(c.total)), origin(c)))
  const matching = q => view.companies.filter(c => normalise(c.name).includes(normalise(q)))
  const list = h('ul', { class: 'facts companies' })
  const fill = q => { const found = q.trim() ? matching(q) : []; list.replaceChildren(...(found.length ? found.slice(0, SHOWN).map(row) : q.trim() ? [h('li', null, 'Niets gevonden.')] : [])) }
  fill(draft(app, 'company.q'))
  return card('Bedrijven',
    h('p', null, `Je grootste vijf bedrijven zijn samen ${pct(view.top5Share)} van je beleggingen.`),
    h('p', { class: 'legend' }, origins.slice(0, 3).map((key, i) => h('span', { class: 'item' }, h('span', { class: `swatch s${i + 1}` }), label(key))),
      origins.length > 3 && h('span', { class: 'item' }, h('span', { class: 'swatch s0' }), 'Andere fondsen')),
    h('ol', { class: 'company-bars' }, top.map(c => h('li', null, h('details', null,
      h('summary', null, h('span', { class: 'pick-name' }, c.name), h('strong', null, share(c.total)), bar(c)), h('p', null, app.money(c.total)), origin(c))))),
    h('p', { class: 'hint' }, `Niet te herleiden tot een bedrijf: ${pct(view.unknownShare)}. Dat zijn onder meer fondsen zonder bekende inhoud, obligaties en geld op de rekening.`),
    field(app, 'company.q', 'Zoek een bedrijf', { oninput: fill }),
    list)
}

export function fundCards(app, view) {
  const types = view.positions.filter(p => p.direct)
  return [
    card('Wat weten we per fonds over bedrijven?',
      h('ul', { class: 'positions' }, view.coverage.map(f => h('li', null,
        h('div', null, h('strong', null, view.names.get(f.isin) ?? f.isin), h('p', { class: 'hint' },
          f.status === 'volledig' || f.status === 'gedeeltelijk'
            ? `${pct(Math.min(1, f.known))} bekend · ${f.proxyOf ? `benadering via ${f.proxyOf}` : f.source ?? 'bron onbekend'}${f.asOf ? `, ${date(f.asOf)}` : ''}`
            : f.status === 'geen koers' ? 'Geen actuele koers' : 'Inhoud onbekend')),
        h('div', { class: 'right' }, h('strong', null, app.money(f.value))))))),
    types.length > 0 && card('Aandeel of fonds?',
      h('p', { class: 'hint' }, 'Alleen aandelen tellen rechtstreeks als bedrijf. Klopt de soort niet, pas hem dan aan.'),
      types.map(p => h('div', { class: 'field' }, h('label', { for: 't-' + p.isin }, p.name),
        h('select', {
          id: 't-' + p.isin, value: p.type ?? '',
          onchange: e => app.update(d => {
            const next = { ...d.types }
            if (e.target.value) next[p.isin] = e.target.value
            else delete next[p.isin]
            return { ...d, types: next }
          }),
        }, h('option', { value: '' }, 'Onbekend'), h('option', { value: 'aandeel' }, 'Aandeel (een bedrijf)'), h('option', { value: 'fonds' }, 'Fonds of ETF'))))),
  ]
}
