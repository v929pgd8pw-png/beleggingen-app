/**
 * Rooktest van het hele pad op echte bestanden: inlezen, bewaren, combineren. Drukt alleen aantallen en ja/nee af,
 * nooit bedragen, namen of nummers. Gebruik: node scripts/sources-smoke.mjs <bestand.csv|rapport.pdf> ...
 */
import { readFileSync } from 'node:fs'
import { readFile, addFile, suggestTarget } from '../src/app/accounts.js'
import { emptyData, overview, companyView, managedPositions, heldPositions } from '../src/app/model.js'
import { aureusFlows } from '../src/engine/portfolio.js'
import { validateData } from '../src/storage/validate.js'
import { localDate } from '../src/app/format.js'

const paths = process.argv.slice(2)
if (!paths.length) { console.error('Gebruik: node scripts/sources-smoke.mjs <bestand> ...'); process.exit(2) }
const yes = v => v ? 'ja' : 'nee'
const today = localDate()
let data = emptyData()
for (const [i, path] of paths.entries()) {
  let file
  try { file = await readFile(new Uint8Array(readFileSync(path)), new Date().toISOString()) }
  catch (e) { console.error(`bestand ${i + 1}: inlezen mislukt (${e.code || e.name})`); process.exit(1) }
  const target = suggestTarget(data.sources, file), added = addFile(data, file, target, '')
  console.log(`bestand ${i + 1}: soort ${file.kind} | werkt bestaande rekening bij: ${yes(target)} | botsing: ${yes(added.error)}`)
  if (added.data) data = added.data
}

let valid = true
try { validateData(structuredClone(data)) } catch { valid = false }
const reports = data.sources.filter(s => s.kind === 'aureus')
const flows = reports.flatMap(aureusFlows)
const o = overview(data, today), view = companyView(data, today)
const rows = {
  rekeningen: data.sources.length, 'gegevens geldig voor back-up': yes(valid),
  'alleen laatste 3 cijfers bewaard': yes(reports.every(s => s.account.length <= 3)),
  'geen lange nummers in de gegevens': yes(!/(?<![\d.])\d{8,}(?![\d.])/.test(JSON.stringify(reports.map(({ id, ...rest }) => rest)))),
  'DEGIRO-posities': heldPositions(data, today).length, 'beheerde posities': managedPositions(data).length,
  'maanden / jaren': `${reports.reduce((t, s) => t + s.months.length, 0)} / ${reports.reduce((t, s) => t + s.years.length, 0)}`,
  'stortingen en opnames zonder datum (jaar)': flows.filter(f => f.status === 'onbekend').length,
  'met aanname (maand)': flows.filter(f => f.status === 'aanname').length,
  'totaal bekend': yes(o.value != null), 'rendement bekend': yes(o.returns.value != null),
  'rendement pas vanaf latere datum': yes(o.combined?.from), geblokkeerd: yes(o.blocked),
  'bedrijven gevonden': view.companies.length, 'sectoren gevonden': view.sectors.filter(s => s.name !== 'onbekend').length,
}
for (const [k, v] of Object.entries(rows)) console.log(`${k}: ${v}`)
