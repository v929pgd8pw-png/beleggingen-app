/**
 * Spreiding over regio's en sectoren, over alle rekeningen. Pure functies.
 * Bronnen, in deze volgorde: eigen invoer per fonds (data.splits), opgehaalde ETF-inhoud (etf.js), het Auréus-rapport, en bij losse aandelen het land in de ISIN.
 * Wat niet bekend is blijft 'onbekend' en telt mee in het totaal; er wordt niets opgeschaald of geraden.
 */
import { companyView, aureusSources, managedPositions } from './model.js'

/** De regio's op de kaart; `dot` is de letter in worldmap.js. */
export const REGIONS = [
  { id: 'na', name: 'Noord-Amerika', dot: 'n' }, { id: 'eu', name: 'Europa', dot: 'e' }, { id: 'as', name: 'Azië', dot: 'z' },
  { id: 'la', name: 'Latijns-Amerika', dot: 'l' }, { id: 'af', name: 'Afrika en Midden-Oosten', dot: 'a' }, { id: 'oc', name: 'Australië en Oceanië', dot: 'o' },
]
export const SECTORS = [
  ['it', 'Technologie'], ['fin', 'Financieel'], ['zorg', 'Gezondheidszorg'], ['luxe', 'Luxe consumentengoederen'], ['dagelijks', 'Dagelijkse consumentengoederen'],
  ['industrie', 'Industrie'], ['com', 'Communicatie'], ['energie', 'Energie'], ['grond', 'Grondstoffen'], ['nuts', 'Nutsbedrijven'], ['vastgoed', 'Vastgoed'],
].map(([id, name]) => ({ id, name }))
export const NONE = { id: 'geen', name: 'Geen aandelen (obligaties, geld, overig)' }
export const REST = { id: 'rest', name: 'Overige landen' }
export const UNKNOWN = { id: 'onbekend', name: 'Nog niet bekend' }
/** Afronding op een factsheet mag iets boven 100% uitkomen. */
export const MAX_SUM = 100.5

const COUNTRIES = {
  na: 'US CA', la: 'MX BR AR CL CO PE UY CR PA', oc: 'AU NZ PG',
  eu: 'NL BE DE FR LU IE GB AT CH LI IT ES PT DK SE NO FI IS PL CZ SK HU RO BG GR CY MT SI HR EE LV LT RS UA RU MC',
  as: 'JP CN HK TW KR SG IN ID MY TH PH VN PK LK BD KZ MO', af: 'ZA EG MA NG KE TN IL TR SA AE QA KW BH OM JO MU',
}
const REGION_OF = new Map(Object.entries(COUNTRIES).flatMap(([id, list]) => list.split(' ').map(c => [c, id])))
/** Regio volgens de eerste twee letters van de ISIN; belastingparadijzen als KY en BM zeggen niets en blijven onbekend. */
export const regionOfIsin = isin => REGION_OF.get(isin.slice(0, 2)) ?? null

const plain = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z]+/g, ' ').trim()
const REGION_WORDS = [
  [/noord ?amerika|verenigde staten|^vs$|^usa?$|canada|north america/, 'na'], [/latijns|zuid ?amerika|latin/, 'la'], [/europa|europe|eurozone|verenigd koninkrijk/, 'eu'],
  [/australie|oceanie|nieuw zeeland/, 'oc'], [/midden oosten|afrika|africa/, 'af'], [/azie|asia|japan|china|pacific/, 'as'],
]
export const regionId = name => REGION_WORDS.find(([re]) => re.test(plain(name)))?.[1] ?? REST.id
const SECTOR_WORDS = [
  [/^it$|technologie|informatie/, 'it'], [/financ/, 'fin'], [/zorg|farma|health/, 'zorg'], [/luxe|duurzame cons|cyclische cons|discretionary/, 'luxe'], [/dagelijks|niet cyclische|staples/, 'dagelijks'],
  [/industri/, 'industrie'], [/communicatie|telecom/, 'com'], [/energie|energy/, 'energie'], [/grondstof|basismat|materia/, 'grond'], [/nuts|utilit/, 'nuts'], [/vastgoed|real estate/, 'vastgoed'],
]
/** Onbekende sectornamen uit een rapport blijven onder hun eigen naam staan. */
function sectorOf(name) {
  const p = plain(name)
  const id = /niet cyclische/.test(p) ? 'dagelijks' : SECTOR_WORDS.find(([re]) => re.test(p))?.[1]
  return SECTORS.find(s => s.id === id) ?? { id: 'eigen:' + p, name: name.trim() }
}

const isShares = p => /^aandelen$/i.test(p.category ?? '')

export function spreadView(data, today, dataset = null) {
  const view = companyView(data, today, dataset), splits = data.splits ?? {}
  const make = () => {
    const map = new Map()
    return { map, add(kind, value, from) {
      if (!value) return
      const row = map.get(kind.id) ?? map.set(kind.id, { ...kind, value: 0, from: new Map() }).get(kind.id)
      row.value += value
      row.from.set(from, (row.from.get(from) ?? 0) + value)
    } }
  }
  const regions = make(), sectors = make()
  /** Verdeel value volgens [kind, fractie]; wat overblijft is onbekend. */
  const divide = (to, value, parts, from) => {
    const sum = parts.reduce((t, [, w]) => t + w, 0), scale = sum > 1 ? 1 / sum : 1
    for (const [kind, w] of parts) to.add(kind, value * w * scale, from)
    const left = value * (1 - sum * scale)
    if (left > value * 1e-9) to.add(UNKNOWN, left, from)
  }
  const own = (weights, kinds) => Object.entries(weights ?? {}).map(([id, w]) => [[...kinds, NONE].find(k => k.id === id), w / 100]).filter(([k]) => k)

  for (const p of view.positions.filter(p => p.direct && Number.isFinite(p.value))) {
    const split = splits[p.isin], home = p.type === 'aandeel' ? REGIONS.find(r => r.id === regionOfIsin(p.isin)) : null
    const fund = p.isFund ? view.contents.get(p.isin) : null, area = home ?? REGIONS.find(r => r.id === fund?.region)
    const r = own(split?.regions, REGIONS), s = own(split?.sectors, SECTORS)
    divide(regions, p.value, r.length ? r : area ? [[area, 1]] : [], p.name)
    divide(sectors, p.value, s.length ? s : Object.entries(fund?.sectors ?? {}).map(([id, w]) => [SECTORS.find(k => k.id === id), w]).filter(([k]) => k), p.name)
  }
  for (const src of aureusSources(data)) {
    const parts = list => list.filter(x => x.weight > 0)
    const shares = src.positions.filter(p => !p.cash && isShares(p)), base = shares.reduce((t, p) => t + p.value, 0)
    // zonder categorie weten we niet of het aandelen zijn
    const vague = src.positions.filter(p => !p.cash && !p.category).reduce((t, p) => t + p.value, 0)
    const all = view.positions.filter(p => p.isin.startsWith(`a:${src.id}:`)).reduce((t, p) => t + p.value, 0)
    for (const to of [regions, sectors]) { to.add(NONE, all - base - vague, src.name); to.add(UNKNOWN, vague, src.name) }
    if (!base) continue
    divide(regions, base, parts(src.regions).map(x => [[...REGIONS, REST].find(r => r.id === regionId(x.name)), x.weight]), src.name)
    if (src.sectors.length) divide(sectors, base, parts(src.sectors).map(x => [sectorOf(x.name), x.weight]), src.name)
    else for (const p of managedPositions({ ...data, sources: [src] }).filter(p => shares.some(s => s.name === p.name))) {
      const lines = view.contents.get(p.isin)?.lines ?? []
      divide(sectors, p.value, lines.filter(l => l.sector && l.weight > 0).map(l => [sectorOf(l.sector), l.weight]), src.name)
    }
  }
  const finish = ({ map }) => {
    const rows = [...map.values()].map(r => ({ ...r, share: view.total ? r.value / view.total : 0, from: [...r.from].sort((a, b) => b[1] - a[1]) }))
    const last = r => [REST.id, NONE.id, UNKNOWN.id].indexOf(r.id)
    return rows.sort((a, b) => last(a) - last(b) || b.value - a.value)
  }
  const list = { regions: finish(regions), sectors: finish(sectors) }
  const unknown = rows => rows.find(r => r.id === UNKNOWN.id)?.share ?? 0
  return { ...view, ...list, unknownRegion: unknown(list.regions), unknownSector: unknown(list.sectors) }
}
/** Rijen die echt een regio of sector zijn. */
export const isKnown = r => ![REST.id, NONE.id, UNKNOWN.id].includes(r.id)

/** Eigen invoer bewaren; lege onderdelen verdwijnen. weights in procenten. */
export function setSplit(data, isin, { regions = {}, sectors = {} }) {
  const splits = { ...data.splits }
  if (Object.keys(regions).length || Object.keys(sectors).length) splits[isin] = { regions, sectors }
  else delete splits[isin]
  return { ...data, splits }
}

/** Vlakverdeling (squarified treemap): items met value > 0, aflopend. Geeft {item, x, y, w, h}; oppervlak is evenredig. */
export function treemap(items, W, H) {
  const total = items.reduce((t, i) => t + i.value, 0), out = []
  if (!total) return out
  let x = 0, y = 0, w = W, h = H, rest = items.map(item => ({ item, area: item.value / total * W * H }))
  const worst = (row, side) => { const s = row.reduce((t, r) => t + r.area, 0); return Math.max(...row.map(r => Math.max(side * side * r.area / (s * s), s * s / (side * side * r.area)))) }
  while (rest.length) {
    const side = Math.min(w, h), row = [rest[0]]
    let n = 1
    while (n < rest.length && worst([...row, rest[n]], side) <= worst(row, side)) row.push(rest[n++])
    rest = rest.slice(n)
    const depth = row.reduce((t, r) => t + r.area, 0) / side
    let at = 0
    for (const r of row) {
      const len = r.area / depth
      out.push(w >= h ? { item: r.item, x, y: y + at, w: depth, h: len } : { item: r.item, x: x + at, y, w: len, h: depth })
      at += len
    }
    if (w >= h) { x += depth; w -= depth } else { y += depth; h -= depth }
  }
  return out
}
