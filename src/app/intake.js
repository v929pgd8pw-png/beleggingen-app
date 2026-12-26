/**
 * Pensioenoverzicht en bankexport: herkennen, samenvoegen en omzetten naar het huishouden. Pure functies.
 * Wat hier binnenkomt staat alleen in het geheugen; bewaard worden enkel inkomensregels en maandbedragen.
 */
import { extractPdf, PdfError } from '../import/pdf.js'
import { isPension, pensionRows, readPension } from '../import/pension.js'
import { isIng, readIng } from '../import/ing.js'
import { ImportError } from '../import/degiro.js'
import { HOUSE_LIMITS, emptyPerson } from './household.js'

export const INTAKE_BYTES = 10 * 1024 * 1024

/** Bytes -> {kind: 'pension' | 'bank', data}, of null als het een ander soort bestand is. */
export async function readHouse(bytes) {
  if (bytes.length > INTAKE_BYTES) throw new ImportError('te_groot', 'Het bestand is groter dan 10 MB.')
  if (new TextDecoder('latin1').decode(bytes.subarray(0, 1024)).includes('%PDF-')) {
    try {
      const rows = pensionRows(await extractPdf(bytes))
      return isPension(rows) ? { kind: 'pension', data: readPension(rows) } : null
    } catch (e) { throw e instanceof PdfError ? new ImportError(e.code, e.message) : e }
  }
  const text = new TextDecoder('utf-8').decode(bytes)
  return isIng(text) ? { kind: 'bank', data: readIng(text) } : null
}

/** Nieuw bestand erbij. Hetzelfde persoon in twee overzichten telt één keer: het nieuwste blijft. */
export function addHouse(intake, read) {
  const now = intake ?? { people: [], bank: [], choices: {}, use: 'reach' }
  if (read.kind === 'bank') return { ...now, bank: [...now.bank, read.data] }
  const people = [...now.people]
  for (const p of read.data.people) {
    const item = { ...p, date: read.data.date }, at = people.findIndex(x => x.born === p.born && x.name === p.name)
    if (at < 0) people.push(item)
    else if ((item.date ?? '') >= (people[at].date ?? '')) people[at] = item
  }
  if (people.length > 2) throw new ImportError('pensioen', 'Dit overzicht is van een derde persoon. De app rekent met een of twee personen.')
  return { ...now, people }
}

/** Een bedrag voor de ex-partner staat apart in het overzicht en moet er nog af. */
export const yearly = (line, use) => Math.max(0, line[use] - (typeof line.ex === 'number' ? line.ex : 0))

/** Huishouden met AOW en pensioen uit het overzicht. -> {people, replaced, partner} of {error}; partner = partnerpensioen per persoon.
 *  Namen worden niet overgenomen. */
export function withPension(house, found, use, newId) {
  const people = house.people.map(p => ({ ...p })), taken = new Set()
  let replaced = 0
  const partner = [null, null]
  for (const f of found) {
    let at = people.findIndex((p, i) => p.born === f.born && !taken.has(i))
    if (at < 0) {
      if (people.length >= 2) return { error: 'De geboortemaand in het overzicht past bij geen van de personen die je hebt ingevuld. Pas eerst "Voor wie?" aan.' }
      at = people.push({ ...emptyPerson(), born: f.born }) - 1
    }
    taken.add(at)
    partner[at] = f.partner ?? null
    const kinds = new Set(f.lines.map(l => l.kind)), rest = people[at].incomes.filter(x => !kinds.has(x.kind))
    replaced += people[at].incomes.length - rest.length
    const incomes = [...rest, ...f.lines.filter(l => yearly(l, use) > 0).map(l => ({ id: newId(), kind: l.kind, amount: yearly(l, use), from: l.from, to: l.to }))]
    if (incomes.length > HOUSE_LIMITS.incomes) return { error: `Er passen hooguit ${HOUSE_LIMITS.incomes} inkomensregels per persoon.` }
    people[at].incomes = incomes.sort((a, b) => (a.from ?? '').localeCompare(b.from ?? ''))
  }
  return { people, replaced, partner }
}
