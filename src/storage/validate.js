/** Strenge controle van herstelde gegevens. Geeft een schone kopie terug; onbekende velden of typen: fout. */
import { validateGroups } from '../engine/allocation.js'
import { isDate, validIsin } from '../app/format.js'

const fail = () => { throw new Error('ongeldige inhoud') }
const check = ok => v => ok(v) ? v : fail()
const str = (max = 500) => check(v => typeof v === 'string' && v.length <= max)
const oneOf = (...list) => check(v => list.includes(v))
const num = check(v => Number.isFinite(v))
const amount = check(v => Number.isFinite(v) && v >= 0)
const int = check(v => Number.isSafeInteger(v) && v >= 0)
const date = check(isDate)
const list = (item, max) => v => Array.isArray(v) && v.length <= max ? v.map(item) : fail()
const plain = v => v !== null && typeof v === 'object' && !Array.isArray(v)
const obj = shape => v => {
  if (!plain(v) || Object.keys(v).some(k => !Object.hasOwn(shape, k))) fail()
  return Object.fromEntries(Object.entries(shape).map(([k, rule]) => [k, rule(v[k])]))
}

const activity = obj({
  type: oneOf('BUY', 'SELL', 'DIVIDEND', 'INTEREST', 'FEE'), date, time: str(), isin: str(), name: str(),
  quantity: amount, price: amount, currency: str(3), valueInBaseCurrency: num, feeInBaseCurrency: num, orderId: str(),
})
const issue = obj({
  severity: oneOf('blokkerend', 'waarschuwing'), code: str(40), message: str(), isin: str(), date: str(10),
  row: v => v === null ? null : int(v),
})
const counts = v => plain(v) && Object.keys(v).length <= 20 ? Object.fromEntries(Object.entries(v).map(([k, n]) => [str(60)(k), int(n)])) : fail()
const imported = obj({
  activities: list(activity, 200000), issues: list(issue, 200000),
  report: obj({ total: int, processed: int, ignored: counts, ignoredTotal: int, issueRows: int }),
  first: str(10), last: str(10), at: str(40),
})
const shape = obj({
  import: v => v === null ? null : imported(v),
  prices: list(obj({ isin: str(), date, price: check(v => Number.isFinite(v) && v > 0) }), 100000),
  totals: list(obj({ date, value: amount }), 10000),
  groups: list(obj({ id: str(60), naam: str(40), streef: amount, isins: list(str(), 200), voorkeur: str() }), 20),
  exclude: list(str(), 1000),
  funds: list(obj({ isin: check(validIsin), name: str(100) }), 200),
  invest: obj({ inleg: str(20), minOrder: str(20) }),
})

export function validateData(data) {
  const clean = shape(data)
  if (clean.groups.length && validateGroups(clean.groups, clean.exclude).length) fail()
  return clean
}
