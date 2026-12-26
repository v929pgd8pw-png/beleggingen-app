/** Volgende aankoop > Bedrijven: in welke bedrijven zit je geld, rechtstreeks en via fondsen. */
import { h, card, button } from '../dom.js'
import { pct, num, date } from '../format.js'
import { field, draft } from '../ui.js'
import { companyView, aureusSources } from '../model.js'
import { normalise, UNKNOWN } from '../../engine/companies.js'

const SHOWN = 30

export function companiesView(app) {
  const view = companyView(app.data, app.today(), app.holdings())
  if (!view.total) return card(null, h('p', null, 'Er is nog geen waarde bekend. Haal koersen op of vul ze in.'), button('Bijwerken', () => app.go('update'), 'primary'))
  const share = v => pct(v / view.total)
  const nameOf = key => view.names.get(key) ?? key
  const origin = c => h('ul', { class: 'facts' },
    c.direct > 0 && h('li', null, `Rechtstreeks: ${app.money(c.direct)}`),
    Object.entries(c.via).map(([key, v]) => h('li', null, `Via ${nameOf(key)}: ${app.money(v)}`)))
  const row = c => h('li', null, h('details', null,
    h('summary', null, `${c.name} · ${share(c.total)}`),
    h('p', null, app.money(c.total)), origin(c)))
  const query = normalise(draft(app, 'company.q'))
  const found = query ? view.companies.filter(c => normalise(c.name).includes(query)) : view.companies
  const types = view.positions.filter(p => p.direct)
  const groups = (list, title) => {
    const known = list.filter(x => x.name !== UNKNOWN)
    return known.length > 0 && card(title, h('ul', { class: 'lines' }, list.map(x => h('li', null,
      h('span', null, x.name === UNKNOWN ? 'Onbekend' : x.name), h('strong', null, pct(x.share))))))
  }
  const list = h('ul', { class: 'facts companies' })
  const fill = items => list.replaceChildren(...(items.length ? items.slice(0, SHOWN).map(row) : [h('li', null, 'Niets gevonden.')]))
  fill(found)
  return [
    card('Grootste vijf',
      view.top.length ? [
        h('p', null, `Samen ${pct(view.top5Share)} van je beleggingen.`),
        h('ul', { class: 'facts' }, view.top.map(row)),
      ] : h('p', null, 'Nog geen bedrijven bekend.'),
      h('p', { class: 'hint' }, `Niet te herleiden tot een bedrijf: ${pct(view.unknownShare)}. Dat zijn onder meer fondsen zonder bekende inhoud, obligaties en geld op de rekening.`),
      view.positions.some(p => !Number.isFinite(p.value)) && h('p', { class: 'msg' }, 'Van sommige fondsen is geen actuele koers; die tellen hier niet mee.')),
    card('Zoek een bedrijf',
      field(app, 'company.q', 'Naam van het bedrijf', { oninput: v => fill(view.companies.filter(c => normalise(c.name).includes(normalise(v)))) }),
      list,
      view.companies.length > SHOWN && h('p', { class: 'hint' }, `Je ziet er hooguit ${SHOWN}; zoek om de rest te vinden.`)),
    card('Wat weten we per fonds',
      h('ul', { class: 'positions' }, view.coverage.map(f => h('li', null,
        h('div', null, h('strong', null, nameOf(f.isin)), h('p', { class: 'hint' },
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
    groups(view.sectors, 'Sectoren'),
    groups(view.countries, 'Landen'),
    aureusSources(app.data).filter(s => s.regions.length).map(s => card(`Regio's van de aandelen: ${s.name}`,
      h('p', { class: 'hint' }, `Volgens het rapport van ${date(s.asOf)}.`),
      h('ul', { class: 'lines' }, s.regions.map(r => h('li', null, h('span', null, r.name), h('strong', null, `${num(Math.round(r.weight * 1000) / 10)}%`)))))),
  ]
}
