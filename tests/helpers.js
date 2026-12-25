export const A = 'XFFICTIEA005', B = 'XFFICTIEB003', C = 'XFFICTIEC001', D = 'XFFICTIED009'
export const HEAD = 'Datum,Tijd,Valutadatum,Product,ISIN,Omschrijving,FX,Mutatie,,Saldo,,Order Id'
const q = v => `"${String(v).replaceAll('"', '""')}"`
export const row = ({ date = '02-01-2024', time = '10:00', name = 'FICTIEF', isin = A, desc, fx = '', ccy = 'EUR', amount = '', order = '' }) =>
  [date, time, date, name, isin, desc, fx, amount === '' ? '' : ccy, amount, 'EUR', '0,00', order].map(q).join(',')
export const csv = (...rows) => [HEAD, ...rows].join('\n')
export const act = (type, date, value, fee = 0, extra = {}) =>
  ({ type, date, time: '10:00', isin: A, name: 'FICTIEF', quantity: 0, price: 0, currency: 'EUR', valueInBaseCurrency: value, feeInBaseCurrency: fee, orderId: '', ...extra })
export function random(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
export const addDays = (iso, n) => new Date(Date.parse(iso + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10)
