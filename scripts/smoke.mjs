/**
 * Rooktest op een echte export. Drukt uitsluitend aantallen en ja/nee af.
 * Gebruik: node scripts/smoke.mjs <Account.csv> [Transactions.csv]
 */
import { readFileSync } from 'node:fs'
import { parseCsv, parseNumber } from '../src/import/csv.js'
import { importAccount, ImportError } from '../src/import/degiro.js'
import { computePositions, valuations } from '../src/engine/positions.js'
import { build } from '../src/engine/snapshot.js'

const [accountPath, transactionsPath] = process.argv.slice(2)
if (!accountPath) { console.error('Gebruik: node scripts/smoke.mjs <Account.csv> [Transactions.csv]'); process.exit(2) }

const tally = list => list.reduce((m, k) => ({ ...m, [k]: (m[k] || 0) + 1 }), {})
let result
try {
  result = importAccount(readFileSync(accountPath, 'utf8'))
} catch (e) {
  console.error(e instanceof ImportError ? `Importfout: ${e.code}` : 'Onverwachte fout bij het lezen')
  process.exit(1)
}
const { activities, issues, report } = result
console.log('rijen:', report.total, '| verwerkt:', report.processed, '| genegeerd:', report.ignoredTotal, '| met melding:', report.issueRows)
console.log('invariant:', report.total === report.processed + report.ignoredTotal + report.issueRows ? 'klopt' : 'FOUT')
console.log('genegeerd per categorie:', report.ignored)
console.log('meldingen per soort:', tally(issues.map(i => `${i.severity}/${i.code}`)))
console.log('activiteiten per type:', tally(activities.map(a => a.type)))
console.log('open posities:', computePositions(activities).positions.length)
const points = valuations(activities)
console.log('waarderingspunten:', points.length, '| exact:', points.filter(p => p.exact).length)
const snap = build({ activities, issues })
console.log('momentopname: grafiekrijen', snap.chart.length, '| posities', snap.positions.length,
  '| TWR beschikbaar:', snap.twr.periods.max.value != null, '| MWR beschikbaar:', snap.mwr.periods.max.value != null)

if (transactionsPath) {
  const [header, ...rows] = parseCsv(readFileSync(transactionsPath, 'utf8'))
  const col = name => header.indexOf(name)
  const [isin, qty, total, id] = ['ISIN', 'Aantal', 'Totaal EUR', 'Order ID'].map(col)
  if ([isin, qty, total, id].includes(-1)) { console.log('Transactions.csv: onverwachte kolommen'); process.exit(1) }
  const add = (m, k, v) => m.set(k, (m.get(k) || 0) + v)
  const deviations = (a, b) => [...new Set([...a.keys(), ...b.keys()])].filter(k => a.get(k) !== b.get(k)).length
  const theirQty = new Map(), theirTotal = new Map(), ourQty = new Map(), ourTotal = new Map()
  for (const r of rows) {
    add(theirQty, r[isin], Math.round(parseNumber(r[qty]) * 1e6))
    add(theirTotal, r[id], Math.round(parseNumber(r[total]) * 100))
  }
  for (const a of activities) {
    if (a.type !== 'BUY' && a.type !== 'SELL') continue
    const sign = a.type === 'BUY' ? 1 : -1
    add(ourQty, a.isin, sign * Math.round(a.quantity * 1e6))
    add(ourTotal, a.orderId, -sign * Math.round(a.valueInBaseCurrency * 100) - Math.round(a.feeInBaseCurrency * 100))
  }
  const q = deviations(ourQty, theirQty), t = deviations(ourTotal, theirTotal)
  console.log('Transactions.csv: regels', rows.length, '| ISINs', theirQty.size, '| orders', theirTotal.size)
  console.log('netto aantallen per ISIN exact gelijk:', q ? 'nee' : 'ja', '| afwijkingen:', q)
  console.log('ordertotalen incl. kosten op de cent gelijk:', t ? 'nee' : 'ja', '| afwijkingen:', t)
}
