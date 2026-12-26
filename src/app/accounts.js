/** Rekeningen: bestanden herkennen, een Auréus-rapport opschonen en rapporten samenvoegen. Geen DOM, geen opslag. */
import { importAccount, ImportError, MAX_BYTES } from '../import/degiro.js'
import { importAureus } from '../import/aureus.js'
import { importSaxo } from '../import/saxo.js'
import { isZip } from '../import/xlsx.js'
import { MONTHS, monthEnd } from '../engine/portfolio.js'

export const LIMITS = { sources: 12, activities: 100000, name: 200, months: 600, years: 100, positions: 300, funds: 60, lines: 1000 }
export const KIND_NAMES = { degiro: 'DEGIRO', saxo: 'Saxo', aureus: 'Auréus' }
/**
 * Aanbieder van een rekening. Saxo is net als DEGIRO een rekening met transacties: kind 'degiro' met broker 'saxo'. Zo rekent alles
 * hetzelfde en kan een oudere versie van de app de gegevens blijven lezen.
 */
export const providerOf = s => s.broker ?? s.kind
export const CASH_NAME = 'Liquiditeiten'

const cut = s => String(s ?? '').slice(0, 500)
/** Rekeningnummers (6 of meer cijfers) komen nergens in terecht. */
const clean = s => s == null ? null : String(s).replace(/\d{6,}/g, '…').slice(0, LIMITS.name)

/** Resultaat van importAccount naar wat we bewaren (nooit de ruwe CSV). */
export function makeImport({ activities, issues, report }, at) {
  return {
    activities: activities.map(a => ({ ...a, name: cut(a.name), time: cut(a.time), isin: cut(a.isin), orderId: cut(a.orderId) })),
    issues: issues.map(i => ({ ...i, message: cut(i.message), isin: cut(i.isin), date: i.date || '' })),
    report,
    first: activities[0]?.date ?? '',
    last: activities.at(-1)?.date ?? '',
    at,
  }
}

const named = (list, max) => list.slice(0, max).map(x => ({ ...x, name: clean(x.name) }))
const line = p => ({
  name: p.cash ? CASH_NAME : clean(p.name), category: p.cash ? CASH_NAME : clean(p.category), sub: p.cash ? null : clean(p.sub), group: p.cash ? null : clean(p.group),
  quantity: p.cash ? null : p.quantity ?? null, currency: p.currency == null ? null : String(p.currency).slice(0, 10), price: p.cash ? null : p.price ?? null,
  value: p.value, weight: p.weight ?? null, cash: !!p.cash,
})

/** Resultaat per fonds over het rapportjaar; alleen als het rapport op 1 januari begint. Dubbele namen tellen op. */
function resultsOf(r) {
  const year = Number(r.asOf.slice(0, 4)), out = new Map()
  if (r.periodStart !== `${year}-01-01`) return []
  for (const p of r.positions) {
    if (p.cash || p.begin == null || p.gain == null) continue
    const name = clean(p.name), have = out.get(name) ?? { year, name, from: r.periodStart, asOf: r.asOf, begin: 0, result: 0, income: 0, end: 0 }
    out.set(name, { ...have, begin: have.begin + p.begin, result: have.result + p.gain, income: have.income + (p.income ?? 0), end: have.end + p.value })
  }
  return [...out.values()]
}

/** Uitkomst van importAureus naar een rekening zonder id en naam. Alleen de laatste 3 cijfers van het nummer blijven. */
export function fromReport(r) {
  const asOf = r.asOf, rows = list => list.map(x => ({ ...x, asOf }))
  return {
    kind: 'aureus', account: (r.account ?? '').slice(-3), asOf, periodStart: r.periodStart, startMonth: r.startMonth, total: r.total,
    months: rows(r.months), years: rows(r.years),
    costs: Object.values(r.costs).every(v => v === null) ? [] : [{ year: Number(asOf.slice(0, 4)), ...r.costs, asOf }],
    positions: r.positions.map(line),
    contents: Object.entries(r.contents).map(([name, f]) => ({ name: clean(name), asOf: f.asOf, total: f.total, lines: f.lines.map(line) })),
    regions: named(r.regions, 50), sectors: named(r.sectors, 50),
    index: clean(r.index), currencies: named(r.currencies, 40), benchmarks: named(r.benchmarks, 40),
    issues: r.issues.slice(0, 200).map(i => ({ severity: i.severity, code: i.code, message: clean(i.message) })),
    flows: [], results: resultsOf(r),
  }
}

const tooMany = a => a.months.length > LIMITS.months || a.years.length > LIMITS.years || a.positions.length > LIMITS.positions || (a.results?.length ?? 0) > LIMITS.positions * 20
  || a.contents.length > LIMITS.funds || a.contents.some(f => f.lines.length > LIMITS.lines)

function checkSize(data) {
  if (!data.activities.length) throw new ImportError('leeg', 'In dit bestand staan geen aankopen, verkopen of dividenden. Kies als begindatum een dag vóór je eerste storting.')
  if (data.activities.length > LIMITS.activities) throw new ImportError('te_groot', 'Dit bestand heeft te veel regels.')
}

/** Bytes van een bestand -> {kind, data}. De soort volgt uit de inhoud, niet uit de naam. */
export async function readFile(bytes, at) {
  if (bytes.length > MAX_BYTES) throw new ImportError('te_groot', 'Het bestand is groter dan 10 MB.')
  if (new TextDecoder('latin1').decode(bytes.subarray(0, 1024)).includes('%PDF-')) {
    const data = fromReport(await importAureus(bytes))
    if (tooMany(data)) throw new ImportError('te_groot', 'Dit rapport is groter dan de app aankan.')
    return { kind: 'aureus', data }
  }
  if (isZip(bytes)) {
    const read = await importSaxo(bytes), data = makeImport(read, at)
    checkSize(data)
    return { kind: 'saxo', data, cash: read.cash.slice(-LIMITS.activities) }
  }
  const data = makeImport(importAccount(new TextDecoder('utf-8').decode(bytes)), at)
  checkSize(data)
  return { kind: 'degiro', data }
}

/** Waarde van een rij in een maand of jaar is pas definitief als het rapport na het einde ervan is gemaakt. */
const FIGURES = ['begin', 'deposits', 'withdrawals', 'result', 'end']
const differs = (a, b) => FIGURES.some(k => Math.abs(a[k] - b[k]) > 0.005)

function mergeRows(old, next, key, end, conflicts) {
  const out = new Map(old.map(r => [r[key], r]))
  for (const row of next) {
    const have = out.get(row[key])
    if (have && have.asOf >= end(row[key]) && row.asOf >= end(row[key]) && differs(have, row)) conflicts.push(row[key])
    if (!have || row.asOf >= have.asOf) out.set(row[key], row)
  }
  return [...out.values()].sort((a, b) => String(a[key]).localeCompare(String(b[key])))
}

/**
 * Voegt een rapport bij een rekening. Het nieuwste rapport levert posities en inhoud; maanden en jaren vullen aan.
 * -> {source} of {error} als dezelfde maand of hetzelfde jaar twee verschillende cijfers heeft.
 */
export function mergeAureus(old, next) {
  if (!old) return { source: next }
  if (old.account && next.account && old.account !== next.account) return { error: 'Het rekeningnummer in dit rapport eindigt anders dan dat van deze rekening. Kies "Nieuwe rekening".' }
  const conflicts = []
  const months = mergeRows(old.months, next.months, 'month', m => monthEnd(m), conflicts)
  const years = mergeRows(old.years, next.years, 'year', y => `${y}-12-31`, conflicts)
  if (conflicts.length) {
    const label = c => typeof c === 'number' ? String(c) : `${MONTHS[Number(c.slice(5)) - 1]} ${c.slice(0, 4)}`
    return { error: `Dit rapport heeft andere cijfers dan wat al is ingelezen voor ${conflicts.map(label).join(', ')}. Hoort het bij een andere rekening, kies dan "Nieuwe rekening".` }
  }
  const newer = next.asOf >= old.asOf ? next : old, older = newer === next ? old : next
  const costs = new Map(older.costs.map(c => [c.year, c]))
  for (const c of newer.costs) costs.set(c.year, c)
  // per jaar het nieuwste rapport
  const results = new Map()
  for (const x of [...(older.results ?? []), ...(newer.results ?? [])]) {
    const have = results.get(x.year)
    if (!have || x.asOf > have[0].asOf) results.set(x.year, [x])
    else if (x.asOf === have[0].asOf && !have.some(y => y.name === x.name)) have.push(x)
  }
  const source = {
    ...newer, results: [...results.values()].flat(), id: old.id, name: old.name, account: old.account || next.account, months, years,
    costs: [...costs.values()].sort((a, b) => a.year - b.year), startMonth: newer.startMonth ?? older.startMonth, flows: old.flows,
  }
  return tooMany(source) ? { error: 'Samen zijn deze rapporten groter dan de app aankan.' } : { source }
}

const signature = a => `${a.date}|${a.isin}|${a.orderId}|${a.type}`

/** Voorstel welke rekening dit bestand bijwerkt; '' = nieuwe rekening. */
export function suggestTarget(sources, file) {
  const same = sources.filter(s => providerOf(s) === file.kind)
  if (file.kind === 'aureus') return same.find(s => file.data.account && s.account === file.data.account)?.id ?? ''
  const mine = new Set(file.data.activities.map(signature))
  let best = '', most = 0
  for (const s of same) {
    const n = s.import.activities.reduce((t, a) => t + mine.has(signature(a)), 0)
    if (n > most) { most = n; best = s.id }
  }
  return best
}

export function defaultName(sources, file) {
  const base = KIND_NAMES[file.kind] + (file.kind === 'aureus' && file.data.account ? ` …${file.data.account}` : '')
  let name = base
  for (let i = 2; sources.some(s => s.name === name); i++) name = `${base} ${i}`
  return name
}

/**
 * Waarom geld op de rekening niet vanzelf meetelt: 'dubbel' (al ingevuld als banksaldo) of 'onvolledig' (lang of aan het einde negatief,
 * dus het bestand begint niet bij de eerste storting). null = telt mee.
 */
export function cashDoubt(data, balances) {
  if ((data.bank ?? []).some(a => /saxo/i.test(a.name))) return 'dubbel'
  const span = (a, b) => (Date.parse(b) - Date.parse(a)) / 864e5
  // een dag of wat negatief hoort bij een aankoop vlak voor een verkoop
  return balances.some((b, i) => b.value < -1 && (!balances[i + 1] || span(b.date, balances[i + 1].date) > 14)) ? 'onvolledig' : null
}
export const setCashOn = (data, id, on) => ({ ...data, sources: data.sources.map(s => s.id === id && s.cash ? { ...s, cash: { ...s.cash, on } } : s) })

/** target = id van een bestaande rekening, of '' voor een nieuwe. -> {data} of {error}. */
export function addFile(data, file, target, name, newId = () => crypto.randomUUID()) {
  const old = data.sources.find(s => s.id === target && providerOf(s) === file.kind)
  if (!old && data.sources.length >= LIMITS.sources) return { error: `Je kunt hooguit ${LIMITS.sources} rekeningen bewaren.` }
  const id = old?.id ?? newId(), label = old?.name ?? (String(name ?? '').trim().slice(0, 40) || defaultName(data.sources, file))
  let source
  if (file.kind === 'aureus') {
    const merged = mergeAureus(old ?? null, { id, name: label, ...file.data })
    if (merged.error) return merged
    source = { ...merged.source, id, name: label }
  } else source = {
    id, kind: 'degiro', ...(file.kind === 'degiro' ? {} : { broker: file.kind, ...(file.cash ? { cash: { on: old?.cash?.on ?? cashDoubt(data, file.cash) === null, balances: file.cash } } : {}) }),
    name: label, import: file.data,
  }
  const sources = old ? data.sources.map(s => s.id === id ? source : s) : [...data.sources, source]
  return { data: { ...data, sources }, id }
}

export const renameSource = (data, id, name) => ({ ...data, sources: data.sources.map(s => s.id === id ? { ...s, name: name.trim().slice(0, 40) || s.name } : s) })

export function removeSource(data, id) {
  const own = x => x.startsWith(`a:${id}:`)
  return {
    ...data,
    sources: data.sources.filter(s => s.id !== id),
    totals: data.totals.filter(t => t.source !== id),
    groups: data.groups.map(g => ({ ...g, isins: g.isins.filter(x => !own(x)), voorkeur: own(g.voorkeur) ? '' : g.voorkeur })),
    exclude: data.exclude.filter(x => !own(x)),
  }
}
