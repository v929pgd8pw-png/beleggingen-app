/**
 * Schenken aan de kinderen, vergeleken met niet schenken. Pure functies; bouwt voort op het verloop in estate.js.
 * Schenkingen gebeuren in januari (dit jaar: zo snel mogelijk) en stijgen mee met de inflatie. Het kind betaalt de schenkbelasting.
 */
import { GIFT, inheritanceTax } from './rules.js'
import { scenario } from './estate.js'
import { CERTAINTY } from './household.js'

export const GIFT_LIMITS = { amount: 1e7 }
/** Bedragen per kind. from/to en onceYear zijn jaren; null = meteen, tot het laatst. big = kinderen met recht op de eenmalige vrijstelling. */
export const defaultGift = () => ({ yearly: null, from: null, to: null, once: null, onceYear: null, big: 0, grow: true })
export const givesNothing = g => !g.yearly && !g.once

/** Schenkbelasting over wat één kind in een jaar krijgt; ouders tellen samen als één schenker. */
export function giftTax(amount, raised, year = GIFT.year, inflation = 0) {
  const index = Math.pow(1 + inflation / 100, Math.max(0, year - GIFT.year))
  return inheritanceTax(amount, (raised ? GIFT.once : GIFT.yearly) * index, year, inflation)
}

/** Schenkingen per maand, voor `scenario`. Binnen 180 dagen voor een overlijden telt een schenking als erfenis: die blijft in het vermogen. */
export const giftPlan = (g, kids, stop = Infinity) => ({ first, months, deaths, level, inflation }) => {
  const flow = new Float64Array(months), list = [], startYear = Math.floor(first / 12), onceYear = g.onceYear ?? startYear
  let skipped = false
  for (let n = 0; n < months; n++) {
    const m = first + n, year = Math.floor(m / 12)
    if (n >= stop) break
    if (n && m % 12) continue
    const yearly = year >= (g.from ?? startYear) && year <= (g.to ?? Infinity) ? g.yearly ?? 0 : 0, once = year === onceYear ? g.once ?? 0 : 0
    if (!(yearly + once > 0)) continue
    if (deaths.some(d => d >= m && d - m < 6)) { if (once) skipped = true; continue }
    const each = (yearly + once) * level[n], raised = once ? Math.min(kids, g.big) : 0
    const tax = raised * giftTax(each, true, year, inflation) + (kids - raised) * giftTax(each, false, year, inflation)
    flow[n] = each * kids
    list.push({ n, year, amount: each * kids, tax, level: level[n] })
  }
  return { flow, list, skipped }
}

/** Uitkomst van één verloop voor ouders en kinderen, in koopkracht van nu. */
function outcome(r, rate, grow, inflation) {
  const list = r.plan?.list ?? [], sum = pick => list.reduce((t, x) => t + pick(x), 0)
  const endLevel = r.level.at(-1), factor = Math.pow(1 + rate / 100, 1 / 12)
  const given = sum(x => (x.amount - x.tax) * (grow ? Math.pow(factor, r.months - x.n) / endLevel : 1 / x.level)), giftDue = sum(x => x.tax / x.level)
  const estate = r.first.partnerTax + r.first.kidTax + r.second.tax
  return { gifts: sum(x => x.amount / x.level), given, giftTax: giftDue, estateTax: estate, box3: r.steady.paid, tax: giftDue + estate + r.steady.paid, kids: r.second.total + given, end: r.steady.values.at(-1), short: r.steady.years.reduce((t, y) => t + y.short, 0), list, skipped: !!r.plan?.skipped }
}

/** -> {without, with} met elk {run, sum}, of {error}. Is het geld op, dan gaan verdere schenkingen niet door (with.stopped = die maand).
 *  with.chances rekent wel met alle geplande schenkingen: reikt het geld voor het hele plan? */
export function compareGift(house, e, g, who, at, wealth, o, inflation) {
  const plain = scenario(house, e, who, at, wealth, o, inflation)
  if (plain.error) return plain
  const pack = (r, full = r) => ({ run: r, chances: full.chances, sum: outcome(r, o.rate, g.grow, inflation) })
  const full = scenario(house, e, who, at, wealth, o, inflation, giftPlan(g, e.kids)), empty = full.steady.empty, stopped = full.plan.list.some(x => x.n >= empty) && empty !== null ? empty : null
  const run = stopped === null ? full : scenario(house, e, who, at, wealth, o, inflation, giftPlan(g, e.kids, stopped))
  return { without: pack(plain), with: { ...pack(run, full), stopped } }
}

/** Hoogste jaarlijkse bedrag per kind waarbij het geld in beide volgordes met genoeg kans reikt; null = geen grens gevonden. */
export function safeYearly(house, e, g, at, wealth, o, inflation, { seed = 0, n = 400 } = {}) {
  const good = yearly => [0, 1].every(who => {
    const r = scenario(house, e, who, at, wealth, o, inflation, giftPlan({ ...g, yearly }, e.kids))
    return r.error || r.chances(seed, n).enough >= CERTAINTY
  })
  if (!good(0)) return 0
  let low = 0, high = 1000
  while (good(high)) { low = high; high *= 2; if (high > GIFT_LIMITS.amount) return null }
  while (high - low > Math.max(50, low / 50)) { const mid = (low + high) / 2; if (good(mid)) low = mid; else high = mid }
  return Math.floor(low / 100) * 100
}
