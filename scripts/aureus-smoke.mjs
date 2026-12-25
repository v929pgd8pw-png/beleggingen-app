/**
 * Rooktest op een echt rapport: node scripts/aureus-smoke.mjs <rapport.pdf>
 * Drukt alleen aantallen en ja/nee af, nooit bedragen of namen.
 */
import { readFileSync } from 'node:fs'
import { importAureus } from '../src/import/aureus.js'

const path = process.argv[2]
if (!path) { console.error('Gebruik: node scripts/aureus-smoke.mjs <rapport.pdf>'); process.exit(2) }

let r
try { r = await importAureus(new Uint8Array(readFileSync(path))) }
catch (e) { console.error(`Import mislukt: ${e.code || e.name}`); process.exit(1) }

const count = s => r.issues.filter(i => i.severity === s).length
const funds = Object.values(r.contents)
const rows = {
  maanden: r.months.length, jaren: r.years.length, posities: r.positions.length, fondsen: funds.length,
  'regels in fondsen': funds.reduce((n, f) => n + f.lines.length, 0),
  regio: r.regions.length, sectoren: r.sectors.length, 'valuta’s': r.currencies.length, indexen: r.benchmarks.length,
  blokkerend: count('blokkerend'), waarschuwing: count('waarschuwing'),
}
for (const [k, v] of Object.entries(rows)) console.log(`${k}: ${v}`)
const has = codes => !r.issues.some(i => i.severity === 'blokkerend' && codes.includes(i.code))
const checks = {
  'begin + stortingen - onttrekkingen + resultaat = eind': has(['aansluiting', 'regel']),
  'maanden en jaren sluiten op elkaar aan': has(['keten']),
  'subtotalen kloppen': has(['subtotaal']),
  'totalen kloppen': has(['totaal']),
  'fondsinhoud sluit aan': has(['fonds']),
  'wegingen samen 100%': has(['weging']),
  'rekeningnummer gevonden': !!r.account,
  'startmaand gevonden': !!r.startMonth,
  'alle kosten gevonden': Object.values(r.costs).every(v => v !== null),
}
for (const [k, v] of Object.entries(checks)) console.log(`${k}: ${v ? 'ja' : 'nee'}`)
for (const code of new Set(r.issues.map(i => `${i.severity} ${i.code}`))) console.log(`melding: ${code}`)
process.exit(count('blokkerend') ? 1 : 0)
