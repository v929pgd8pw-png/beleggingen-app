/**
 * Projectie over het hele vermogen: beleggingen plus spaargeld en geld op betaalrekeningen. Pure functies.
 * Bouwt voort op projection.js; zonder spaargeld zijn de uitkomsten daaraan gelijk.
 * save = {start, rate, pay, fixed}: spaargeld nu, rente in % per jaar, inleg per maand, saldo zonder rente en inleg.
 */
import { allowance, pathOf, resultTax } from './projection.js'
import { moneyAccounts, latestBalance } from './bank.js'

/** Forfait banktegoeden 2026, voorlopig (definitief begin 2027); ook gebruikt voor 2027 en 2028. */
export const SAVINGS_FORFAIT = 1.28
export const NO_SAVINGS = { start: 0, rate: 0, pay: 0, fixed: 0 }

/** Stand van nu. rate is het gemiddelde, gewogen naar saldo; zonder rente telt een rekening als 0%. */
export function savingsNow(data) {
  const accounts = moneyAccounts(data).map(a => ({ ...a, value: latestBalance(a).value }))
  const saving = accounts.filter(a => a.type === 'spaar' && a.value >= 0), rest = accounts.filter(a => !saving.includes(a))
  const sum = list => list.reduce((t, a) => t + a.value, 0), start = sum(saving)
  return {
    start, fixed: sum(rest), count: accounts.length, cash: accounts.some(a => a.type === 'geld'),
    rate: start > 0 ? saving.reduce((t, a) => t + a.value * (a.rate ?? 0), 0) / start : saving.length ? saving.reduce((t, a) => t + (a.rate ?? 0), 0) / saving.length : 0,
    noRate: saving.filter(a => a.rate == null).map(a => a.name),
  }
}

/** Instellingen van de projectie toegepast op de stand van nu. */
export function savingsInput(data) {
  const now = savingsNow(data), f = data.forecast, pay = f.savePay ?? 0
  const save = { start: now.start, rate: f.saveRate ?? now.rate, pay, fixed: now.fixed }
  return { now, save, any: now.count > 0 || pay > 0, on: f.savings !== false && (now.count > 0 || pay > 0) }
}

/** Spaargeld per maand, zonder belasting: inleg aan het einde van elke maand, rente op rente. */
export const savingsPath = (save, years) => pathOf(save.start, years, save.rate, save.pay)
/** Verdiende rente over de hele looptijd. */
export const interestOf = (save, years) => savingsPath(save, years).at(-1) - save.start - save.pay * 12 * years

/** Tel spaargeld op bij een pad van beleggingen met een punt per `step` maanden. */
export const addSavings = (path, save, years, step) => {
  const saved = savingsPath(save, years)
  return path.map((v, i) => v + saved[i * step] + save.fixed)
}

/**
 * Grote eenmalige uitgaven per maand vanaf asOf (jjjj-mm-dd), midden in het gekozen jaar of zo snel mogelijk.
 * Bedragen zijn in prijzen van nu en stijgen mee met de inflatie. null = geen uitgaven binnen de looptijd.
 */
export function costsByMonth(extras, asOf, years, inflation) {
  const from = Number(asOf.slice(0, 4)) * 12 + Number(asOf.slice(5, 7)) - 1, costs = new Float64Array(12 * years + 1)
  for (const e of extras) {
    if (e.year < Math.floor(from / 12)) continue
    const n = Math.max(1, e.year * 12 + 6 - from)
    if (n <= 12 * years) costs[n] += e.amount * Math.pow(1 + inflation / 100, n / 12)
  }
  return costs.some(v => v > 0) ? costs : null
}

/** Beleggingen, spaargeld en betaalgeld per maand bij vast rendement, zonder belasting. draws = wat de beleggingen moeten bijdragen aan costs. */
export function splitPath({ start, years, rate, pay, save = NO_SAVINGS, costs = null }) {
  const factor = Math.pow(1 + save.rate / 100, 1 / 12), saved = [save.start], fixed = [save.fixed], draws = costs && new Float64Array(12 * years + 1)
  for (let n = 1; n <= 12 * years; n++) {
    let s = saved[n - 1] * factor + save.pay, c = fixed[n - 1], left = costs?.[n] ?? 0
    if (left > 0) {
      const own = Math.min(Math.max(0, c), left), w = Math.min(s, left - own)
      c -= own; s -= w; draws[n] = left - own - w
    }
    saved.push(s); fixed.push(c)
  }
  const invest = pathOf(start, years, rate, pay, draws)
  return { invest, saved, fixed, draws, total: invest.map((v, i) => v + saved[i] + fixed[i]) }
}

/**
 * Jaarbelasting over alles samen. Beleggingen: v0 op 1 januari, v1 op 31 december, added = inleg.
 * s0 = spaargeld en betaalrekeningen op 1 januari, interest = rente in het jaar. De vrijstelling geldt voor het geheel.
 * gain = koerswinst bij verkoop in het jaar (alleen nieuw stelsel).
 */
export function wealthTax(year, v0, v1, added, s0, interest, t, gain = 0) {
  if (year >= t.start_nieuw) return resultTax(v0 * (t.dividendrendement || 0) / 100 + interest + gain, t)
  const total = v0 + s0
  if (total <= 0) return 0
  const forfait = Math.max(0, total - allowance(t)) * ((v0 * t.forfait + s0 * SAVINGS_FORFAIT) / total) / 100
  return Math.min(forfait, Math.max(0, v1 - v0 - added + interest)) * t.tarief / 100
}

const deflator = (inflation, month) => Math.pow(1 + inflation / 100, month / 12)
const grow = (index, rate, month) => index ? Math.pow(1 + rate / 100, Math.floor((month - 1) / 12)) : 1

/** Als netPath, met spaargeld. Belasting gaat van de beleggingen af en pas als die op zijn van het spaargeld. */
export function wealthPath(start, years, rate, pay, save = NO_SAVINGS, opts = {}) {
  const { tax = null, startYear = 2027, inflation = 0, index = false, indexRate = inflation, costs = null } = opts
  const factor = Math.pow(1 + rate / 100, 1 / 12), saveFactor = Math.pow(1 + save.rate / 100, 1 / 12), values = [start + save.start + save.fixed]
  let v = start, s = save.start, v0 = v, s0 = s, inYear = 0, interest = 0, paid = 0, added = 0, basis = null, fixed = save.fixed, fixed0 = fixed, gain = 0, short = 0
  for (let n = 1; n <= 12 * years; n++) {
    const year = startYear + Math.floor((n - 1) / 12), g = grow(index, indexRate, n), c = pay * g, d = save.pay * g
    if (tax && basis === null && year >= tax.start_nieuw) basis = v // aanname: waarde bij invoering is de kostprijs
    interest += s * (saveFactor - 1)
    v = v * factor + c; s = s * saveFactor + d; inYear += c; added += c + d
    if (basis !== null) basis += c
    if (costs?.[n]) {
      const own = Math.min(Math.max(0, fixed), costs[n]), w = Math.min(s, costs[n] - own), sell = Math.min(v, costs[n] - own - w)
      fixed -= own; s -= w; short += (costs[n] - own - w - sell) / deflator(inflation, n)
      if (basis !== null && sell > 0) { const cost = basis * sell / v; gain += sell - cost; basis -= cost }
      v -= sell; inYear -= sell
    }
    if (n % 12 === 0) {
      if (tax) {
        const due = wealthTax(year, v0, v, inYear, s0 + Math.max(0, fixed0), interest, tax, gain)
        const first = Math.min(v, due), second = Math.min(s, due - first)
        v -= first; s -= second; paid += first + second
        if (basis !== null) basis += Math.max(0, v0 * (tax.dividendrendement || 0) / 100 - first) // herbelegd dividend
      }
      v0 = v; s0 = s; fixed0 = fixed; inYear = 0; interest = 0; gain = 0
    }
    values.push((v + s + fixed) / deflator(inflation, n))
  }
  const latent = basis === null ? 0 : resultTax(v - basis, tax) / deflator(inflation, 12 * years)
  return { values, paid, latent, added, short }
}

/** Als buildUp, met spaargeld. */
export function wealthBuildUp({ start, years, pay, rate, ter, tax, startYear, inflation, index, save, costs = null }) {
  const base = { startYear, index, indexRate: inflation, costs }, end = r => r.values.at(-1)
  const run = (r, more) => wealthPath(start, years, r, pay, save, { ...base, ...more })
  const gross = run(rate + ter), afterCost = run(rate), taxed = run(rate, { tax }), real = run(rate, { tax, inflation })
  return {
    gross: end(gross), costs: end(gross) - end(afterCost), tax: end(afterCost) - end(taxed),
    inflation: end(taxed) - end(real), net: end(real), paid: taxed.paid, latent: real.latent, added: real.added, short: real.short,
  }
}
