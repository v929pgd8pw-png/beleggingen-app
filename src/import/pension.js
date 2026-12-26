/**
 * Pensioenoverzicht van mijnpensioenoverzicht.nl (PDF), voor één persoon of samen met een partner.
 * Leest AOW en pensioen bij pensionering, en het partnerpensioen "als ik nu overlijd". Herkenningsnummers worden nooit teruggegeven.
 */
import { toRows } from './pdf.js'
import { ImportError } from './degiro.js'
import { parseNumber } from './csv.js'

const MONTHS = ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december']
const LIMIT = { people: 2, lines: 200, amount: 1e7 }

/** Tekens op één hoogte samenvoegen tot cellen: [{x, text}]. */
function cellsOf(row) {
  const cells = []
  for (const c of row.cells) {
    const last = cells.at(-1), gap = last ? c.x - last.end : Infinity
    if (gap < 7) { last.text += (gap > 1.2 ? ' ' : '') + c.text; last.end = c.x + c.w }
    else cells.push({ x: c.x, end: c.x + c.w, text: c.text })
  }
  return cells.map(c => ({ x: c.x, text: c.text.replace(/\s+/g, ' ').trim() })).filter(c => c.text)
}
export const pensionRows = pages => pages.flatMap((items, page) => toRows(items, 1).map(r => ({ page, y: r.y, cells: cellsOf(r) })).filter(r => r.cells.length))
const has = (rows, text) => rows.some(r => r.cells.some(c => c.text === text))
export const isPension = rows => has(rows, 'Pensioen bij pensionering') && rows.some(r => /^Geboortedatum: /.test(r.cells[0].text))

const euro = text => { const m = /^€ ?([\d.]+)$/.exec(text ?? ''); return m ? parseNumber(m[1]) : NaN }
const addMonths = (month, n) => { const t = Number(month.slice(0, 4)) * 12 + Number(month.slice(5)) - 1 + n; return `${Math.floor(t / 12)}-${String(t % 12 + 1).padStart(2, '0')}` }

/** "april 2027" of "67 jaar en 3 maanden" -> jjjj-mm (null als het niet te lezen is). */
function moment(text, born) {
  const named = /^([a-z]+) (\d{4})$/.exec(text), age = /^(\d{2}) jaar(?: en (\d{1,2}) maand(?:en)?)?$/.exec(text)
  if (named && MONTHS.includes(named[1])) return `${named[2]}-${String(MONTHS.indexOf(named[1]) + 1).padStart(2, '0')}`
  return age && born ? addMonths(born, Number(age[1]) * 12 + Number(age[2] ?? 0)) : null
}

/** rows -> {date, people: [{name, born, lines: [{kind, provider, indicative, reach, built, ex, from, to}]}]}. ex: bedrag, 'onbekend' of null.
 *  Per persoon ook partner: {before: [jong, oud], after: [jong, oud]}, bruto per jaar voor de partner, of null. */
export function readPension(rows) {
  const fail = what => new ImportError('pensioen', `Dit pensioenoverzicht kon niet volledig worden gelezen (${what}). Vul het inkomen zelf in.`)
  const people = []
  rows.forEach((r, i) => {
    const m = /^Geboortedatum: (\d{2})-(\d{2})-(\d{4})$/.exec(r.cells[0].text)
    if (m) people.push({ name: rows[i - 1]?.cells[0].text.slice(0, 100) ?? '', born: `${m[3]}-${m[2]}`, lines: [] })
  })
  if (!people.length || people.length > LIMIT.people) throw fail('personen')
  const start = rows.findIndex(r => r.cells[0].text === 'Pensioen bij pensionering')
  let person = people.length === 1 ? people[0] : null, period = null, columns = null, label = '', last = null, total = 0
  for (const r of rows.slice(start + 1)) {
    const first = r.cells[0], text = first.text
    if (text === 'Pensioen bij overlijden' || /^Uw te bereiken pensioen/.test(text)) break
    if (/^Pagina \d+ van/.test(text)) continue
    const span = /^(?:Vanaf (.+)|Van (.+) tot (.+))$/.exec(text)
    if (span && r.cells.length === 1) {
      period = { from: span[1] ?? span[2], to: span[3] ?? null }
      columns = last = null
      if (people.length > 1) person = null
      continue
    }
    const known = people.length > 1 && r.cells.length === 1 && people.find(p => p.name === text)
    if (known) { person = known; columns = last = null; continue }
    if (r.cells.some(c => c.text === 'Te bereiken')) {
      columns = r.cells.slice(1).map(c => ({ x: c.x, name: c.text }))
      label = text
      last = null
      continue
    }
    if (columns && r.cells.length > 1) {
      if (!person || !period) throw fail('periode')
      const at = name => { const col = columns.find(c => c.name === name); return col && r.cells.find(c => Math.abs(c.x - col.x) < 8)?.text }
      const from = moment(period.from, person.born), to = period.to === null ? null : moment(period.to, person.born)
      const reach = euro(at('Te bereiken')), built = euro(at('Opgebouwd')), ex = at('Voor ex-partner')
      if (!from || (period.to !== null && !to)) throw fail('periode')
      if (!(reach >= 0 && reach <= LIMIT.amount) || ++total > LIMIT.lines) throw fail('bedragen')
      last = { y: r.y, page: r.page, line: {
        kind: /AOW/.test(label) ? 'aow' : 'pension', provider: text.slice(0, 60), indicative: /^Indicatief/.test(label),
        reach, built: Number.isFinite(built) ? built : reach, ex: ex == null ? null : Number.isFinite(euro(ex)) ? euro(ex) : 'onbekend', from, to,
      } }
      person.lines.push(last.line)
    } else if (last && r.page === last.page && r.y - last.y < 17 && Math.abs(first.x - columns[0].x) > 20) {
      // een lange naam loopt door op de volgende regel
      last.line.provider = `${last.line.provider} ${text}`.slice(0, 60)
      last.y = r.y
    }
  }
  for (const p of people) { p.lines = joined(p.lines); p.partner = null }
  readPartner(rows, people)
  if (!people.some(p => p.lines.length)) throw fail('geen bedragen')
  const printed = rows.flatMap(r => r.cells).map(c => /^Printdatum: (\d{2})-(\d{2})-(\d{4})$/.exec(c.text)).find(Boolean)
  return { date: printed ? `${printed[3]}-${printed[2]}-${printed[1]}` : null, people }
}

/** In een gezamenlijk overzicht staat hetzelfde pensioen in elke periode opnieuw; aansluitende perioden worden één regel. */
function joined(lines) {
  const out = []
  for (const l of lines) {
    const same = out.find(o => o.to !== null && o.to === l.from && ['kind', 'provider', 'indicative', 'reach', 'built', 'ex'].every(k => o[k] === l[k]))
    if (same) same.to = l.to
    else out.push({ ...l })
  }
  return out
}

/** Linkerkolom van "Pensioen bij overlijden": wat de partner krijgt, vóór en na 67 jaar. */
function readPartner(rows, people) {
  const start = rows.findIndex(r => r.cells[0].text === 'Pensioen bij overlijden')
  if (start < 0) return
  let person = people.length === 1 ? people[0] : null, moment = null, slots = []
  for (const r of rows.slice(start + 1)) {
    const cells = r.cells.filter(c => c.x < 290), text = cells[0]?.text
    if (!text) continue
    if (text === 'Opmerkingen' || text === 'Contact') return
    const known = people.length > 1 && r.cells.length === 1 && people.find(p => p.name === text)
    if (known) { person = known; moment = null; slots = []; continue }
    const when = /^Bij overlijden (voor|na) pensionering/.exec(text)
    if (when) { moment = when[1] === 'voor' ? 'before' : 'after'; slots = []; continue }
    if (/^Uw (partner|kind)/.test(text)) { slots = /^Uw kind/.test(text) ? [] : / tot \d/.test(text) ? [0] : / vanaf \d/.test(text) ? [1] : [0, 1]; continue }
    const amount = euro(cells.map(c => /^(€ ?[\d.]+) bruto per jaar$/.exec(c.text)?.[1]).find(Boolean))
    if (!person || !moment || !(amount >= 0 && amount <= LIMIT.amount)) continue
    if (slots.length) person.partner ??= { before: [0, 0], after: [0, 0] }
    for (const k of slots) person.partner[moment][k] += amount
  }
}
