/**
 * Pensioensimulatie: inkomen en uitgaven van een of twee personen, en hoe snel het vermogen daarbij slinkt.
 * Pure functies. Maanden zijn hele getallen: jaar * 12 + maand - 1. Rekent in bedragen van dat moment; de
 * uitkomsten zijn omgerekend naar koopkracht van nu.
 */
import { generator, percentile, resultTax } from './projection.js'
import { wealthTax } from './savings.js'
import { netIncome } from './rules.js'

export const INCOME_KINDS = { aow: 'AOW', pension: 'Pensioen of lijfrente', work: 'Loon', self: 'Winst uit eigen bedrijf', other: 'Ander inkomen (netto)' }
export const HOUSE_LIMITS = { incomes: 20, extras: 30, name: 30, amount: 1e7, untilMin: 70, untilMax: 110, margin: 50, index: 10 }
export const CERTAINTY = 0.8

export const emptyPerson = () => ({ name: '', born: '', incomes: [] })
export const defaultHousehold = () => ({
  people: [], fixed: null, living: null, extras: [], until: 95, margin: 10, pensionIndex: 1, rate: null,
})

export const monthIndex = text => Number(text.slice(0, 4)) * 12 + Number(text.slice(5, 7)) - 1
export const monthText = m => `${Math.floor(m / 12)}-${String(m % 12 + 1).padStart(2, '0')}`
/** "5-2029", "05/2029" of "2029-05" naar jjjj-mm. */
export function parseMonth(input) {
  const t = String(input ?? '').trim(), a = /^(\d{1,2})[-/. ](\d{4})$/.exec(t), b = /^(\d{4})[-/. ](\d{1,2})$/.exec(t)
  const month = Number(a?.[1] ?? b?.[2]), year = Number(a?.[2] ?? b?.[1])
  if (!(month >= 1 && month <= 12 && year >= 1900 && year <= 2150)) return { error: 'Vul maand en jaar in, bijvoorbeeld 5-2029.' }
  return { value: `${year}-${String(month).padStart(2, '0')}` }
}

/** AOW-leeftijd: 67 jaar, en 67 jaar en 3 maanden voor wie in 2028 of later 67 wordt. Voor jongeren een aanname. */
export const aowMonth = born => { const m = monthIndex(born); return m + 67 * 12 + (m >= 1961 * 12 ? 3 : 0) }
/** De eigen AOW-regel gaat voor; anders de wettelijke leeftijd. */
export const aowStart = p => {
  const own = p.incomes.filter(i => i.kind === 'aow')
  return own.length ? Math.min(...own.map(i => i.from ? monthIndex(i.from) : 0)) : aowMonth(p.born)
}
const active = (i, m) => (!i.from || m >= monthIndex(i.from)) && (!i.to || m < monthIndex(i.to))
const GROUP = { aow: 'pension', pension: 'pension', work: 'work', self: 'self', other: 'other' }

/** Tot wanneer iemand nog werkt: het eerste eigen pensioen of de AOW. null = al met pensioen. */
export function workUntil(p, first) {
  const starts = p.incomes.filter(i => i.kind === 'aow' || i.kind === 'pension').map(i => i.from ? monthIndex(i.from) : 0)
  const at = Math.min(...starts, aowStart(p))
  return at > first ? at : null
}
/** Heeft deze persoon nu een inkomen? */
export const earns = (p, first) => p.incomes.some(i => active(i, first))

/** Wat er nog ontbreekt om te kunnen rekenen. */
export function missing(h) {
  if (!h?.people.length) return 'people'
  if (!h.people.some(p => p.incomes.length)) return 'income'
  return h.fixed == null && h.living == null ? 'spend' : null
}
export const spending = h => (h.fixed ?? 0) + (h.living ?? 0)
/** Deel van de uitgaven dat geldt in maand m. h.alone = {from, share}: vanaf dan is er nog één persoon. */
const shareAt = (h, m) => h.alone && m >= h.alone.from ? h.alone.share : 1

/** Aantal maanden tot de jongste de gekozen leeftijd bereikt; minstens een jaar. */
export function duration(h, first) {
  const end = Math.max(...h.people.map(p => monthIndex(p.born))) + h.until * 12
  return Math.max(12, end - first)
}

const growth = (rate, years) => Math.pow(1 + rate / 100, years)

/** Netto-inkomen per maand in één jaar. at = maand waarvan de situatie het hele jaar geldt, of null voor het echte jaar. */
function yearIncome(h, year, startYear, inflation, at = null) {
  const months = new Float64Array(12), passed = year - startYear, scale = growth(inflation, Math.max(0, year - 2027))
  for (const p of h.people) {
    const sums = { pension: 0, work: 0, self: 0, other: 0 }, gross = new Float64Array(12), aow = aowStart(p)
    let share = 0
    for (let k = 0; k < 12; k++) {
      const m = at ?? year * 12 + k
      if (p.gone != null && m >= p.gone) continue
      if (m >= aow) share++
      for (const i of p.incomes) if (active(i, m)) {
        const v = i.amount / 12 * growth(i.kind === 'pension' ? h.pensionIndex : inflation, passed)
        sums[GROUP[i.kind]] += v
        gross[k] += v
      }
    }
    const total = gross.reduce((t, v) => t + v, 0)
    if (!total) continue
    const { net } = netIncome(sums, { aow: share / 12, aowAtEnd: (at ?? year * 12 + 11) >= aow, single: h.people.length === 1 || !!h.alone && (at ?? year * 12 + 11) >= h.alone.from, scale })
    // de belasting van het jaar naar verhouding over de maanden
    for (let k = 0; k < 12; k++) months[k] += gross[k] / total * net
  }
  return months
}

/** Inkomen, uitgaven en losse posten per maand, in bedragen van dat moment. */
export function cashflow(h, first, months, inflation) {
  const startYear = Math.floor(first / 12), income = new Float64Array(months), level = new Float64Array(months), extra = new Float64Array(months), part = new Float64Array(months)
  let year = null, net
  for (let n = 0; n < months; n++) {
    const m = first + n, y = Math.floor(m / 12)
    if (y !== year) { year = y; net = yearIncome(h, y, startYear, inflation) }
    income[n] = net[m % 12]
    level[n] = growth(inflation, y - startYear)
    part[n] = shareAt(h, m)
  }
  for (const e of h.extras) {
    // midden in het jaar, of zo snel mogelijk als dat al voorbij is
    const n = Math.max(e.year * 12 + 6 - first, Math.floor(first / 12) === e.year ? 0 : -1)
    if (n >= 0 && n < months) extra[n] += e.amount * level[n]
  }
  return { income, level, extra, part }
}

/** Perioden met een gelijk inkomen; bedragen per maand in koopkracht van nu, alsof de periode een heel jaar duurt. */
export function phases(h, first, months, inflation) {
  const startYear = Math.floor(first / 12), last = first + months, cuts = new Set([first])
  for (const p of h.people) {
    for (const m of [aowStart(p), ...p.incomes.flatMap(i => [i.from && monthIndex(i.from), i.to && monthIndex(i.to)])]) if (m > first && m < last) cuts.add(m)
  }
  if (h.alone && h.alone.from > first && h.alone.from < last) cuts.add(h.alone.from)
  const starts = [...cuts].sort((a, b) => a - b)
  const list = starts.map((from, i) => {
    const year = Math.floor(from / 12), income = yearIncome(h, year, startYear, inflation, from)[0] / growth(inflation, year - startYear), spend = spending(h) * shareAt(h, from)
    return { from, to: (starts[i + 1] ?? last) - 1, income, spend, gap: spend - income }
  })
  // een grens zonder gevolg voor het inkomen is geen nieuwe periode
  return list.reduce((out, p) => {
    const prev = out.at(-1)
    if (prev && Math.abs(prev.income - p.income) < 1 && prev.spend === p.spend) prev.to = p.to
    else out.push(p)
    return out
  }, [])
}

/**
 * Wat er na een jaar van aandelen (plus) of obligaties (min) omgezet moet worden om van deel x naar deel y te gaan.
 * Opnames van dat jaar gaan eerst van de soort die toch al minder moet worden. v = waarde na de opnames.
 */
export function switched(x, y, v, sold) {
  if (x > y) return Math.max(0, (x - y) * v - (1 - x) * sold)
  return y > x ? -Math.max(0, (y - x) * v - x * sold) : 0
}

/**
 * Eén verloop. Tekort gaat eerst van betaalgeld, dan van spaargeld, dan van beleggingen; wat overblijft gaat naar sparen.
 * wealth = {invest, saved, fixed}; o = {first, rate, saveRate, tax, sigma}; rand = toeval of null; visit = per maand meekijken.
 * o.death = {n, cost(vermogen), tax}: eenmalige kosten in maand n en andere belasting vanaf het jaar erna.
 * o.plan = {start, list: [{x, log, sigma}], cost}: verdeling per kalenderjaar (mix.js). In december wordt omgezet naar de verdeling van het volgende jaar.
 * Geeft de maand waarin er voor het eerst geld tekortkomt (of null).
 */
function run(flow, spend, wealth, o, rand, visit) {
  const months = flow.income.length, { death, plan } = o, drift = Math.log1p(o.rate / 100) / 12, saveFactor = Math.pow(1 + o.saveRate / 100, 1 / 12)
  const sigma = o.sigma / 100 / Math.sqrt(12), steady = Math.exp(drift)
  const partOf = year => plan.list[Math.max(0, Math.min(plan.list.length - 1, year - plan.start))]
  let { tax } = o, v = wealth.invest, s = wealth.saved, c = Math.max(0, wealth.fixed), basis = null, empty = null, spare = null
  // rood staan is een schuld die eerst wordt aangezuiverd
  let debt = Math.max(0, -wealth.fixed)
  let v0 = v, cash0 = s + c, sold = 0, gain = 0, interest = 0, inYear = 0, soldYear = 0
  const sell = amount => {
    const w = Math.min(v, amount)
    if (w > 0) {
      if (basis !== null) { const cost = basis * w / v; gain += w - cost; basis -= cost }
      v -= w; sold += w; soldYear += w
    }
    return amount - w
  }
  const pay = amount => {
    let left = amount, w = Math.min(c, left); c -= w; left -= w
    w = Math.min(s, left); s -= w; left -= w
    return left > 0 ? sell(left) : 0
  }
  for (let n = 0; n < months; n++) {
    const m = o.first + n, year = Math.floor(m / 12)
    if (death?.tax && year > Math.floor((o.first + death.n) / 12)) tax = death.tax
    if (tax && basis === null && year >= tax.start_nieuw) basis = v // aanname: waarde bij invoering is de kostprijs
    const now = plan ? partOf(year) : null, spread = now ? now.sigma : sigma
    let factor = now ? Math.exp(now.log) : steady
    if (rand && spread) {
      let z = spare
      if (z === null) { const r = Math.sqrt(-2 * Math.log(rand())), a = 2 * Math.PI * rand(); z = r * Math.cos(a); spare = r * Math.sin(a) } else spare = null
      factor = Math.exp((now ? now.log : drift) + spread * z)
    }
    const before = v, earned = s * (saveFactor - 1)
    v *= factor; s += earned; interest += earned; inYear++
    const once = death && n === death.n ? death.cost(v + s + c - debt) : 0
    const need = spend * flow.level[n] * (flow.part?.[n] ?? 1) + flow.extra[n] - flow.income[n] + debt + once
    debt = 0
    let short = 0
    if (need > 0) short = pay(need); else s -= need
    let paid = 0, moved = 0, fee = 0
    if (plan && m % 12 === 11) {
      moved = switched(now.x, partOf(year + 1).x, v, soldYear)
      const size = Math.min(v, Math.abs(moved))
      if (size > 0) {
        // omzetten is verkopen: de koerswinst op dat deel telt mee, daarna is de nieuwe kostprijs hoger
        if (basis !== null) { const won = size * (1 - basis / v); gain += won; basis += won }
        fee = size * plan.cost / 100
        if (basis !== null) basis *= 1 - fee / v
        v -= fee
      }
      soldYear = 0
    }
    if (tax && (m % 12 === 11 || n === months - 1)) {
      const part = inYear / 12, dividend = v0 * (tax.dividendrendement || 0) / 100 * part
      const due = year >= tax.start_nieuw ? resultTax(dividend + interest + gain, tax) : wealthTax(year, v0, v, -sold, cash0, interest, tax) * part
      if (basis !== null) basis = Math.min(v, basis + dividend) // herbelegd dividend is al belast
      gain = 0
      paid = due - pay(due)
      v0 = v; cash0 = s + c; sold = 0; interest = 0; inYear = 0
    }
    if (short > 0.005 && empty === null) empty = n
    visit?.(n, { total: v + s + c, once, result: before * (factor - 1) + earned, need, short, tax: paid, moved, fee })
  }
  return empty
}

/** Vast rendement: vermogen per maand (koopkracht van nu) en een overzicht per jaar. spend = uitgaven per maand. */
export function steadyPath(flow, spend, wealth, o) {
  const start = wealth.invest + wealth.saved + wealth.fixed, values = [start], years = []
  let paid = 0
  const empty = run(flow, spend, wealth, o, null, (n, r) => {
    const m = o.first + n, year = Math.floor(m / 12), d = flow.level[n]
    values.push(r.total / d)
    paid += r.tax / d
    if (years.at(-1)?.year !== year) years.push({ year, income: 0, spend: 0, once: 0, result: 0, tax: 0, short: 0, end: 0, moved: 0, fee: 0, level: d })
    const y = years.at(-1)
    y.income += flow.income[n] / d; y.spend += spend * (flow.part?.[n] ?? 1) + flow.extra[n] / d; y.once += r.once / d; y.result += r.result / d; y.tax += r.tax / d; y.short += r.short / d; y.moved += r.moved / d; y.fee += r.fee / d; y.end = r.total / d
  })
  return { values, years, empty, paid }
}

/** Toevalspaden: P10, P50 en P90 per jaar (koopkracht van nu) en de kans dat het geld tot het eind reikt. */
export function randomPaths(flow, spend, wealth, o, { seed = 0, n = 2000 } = {}) {
  const months = flow.income.length, count = Math.floor(months / 12), rand = generator(seed), at = Array.from({ length: count }, () => new Float64Array(n))
  let enough = 0
  for (let k = 0; k < n; k++) {
    if (run(flow, spend, wealth, o, rand, (i, r) => { if ((i + 1) % 12 === 0) at[(i + 1) / 12 - 1][k] = r.total / flow.level[i] }) === null) enough++
  }
  const start = wealth.invest + wealth.saved + wealth.fixed, paths = [.1, .5, .9].map(() => [start])
  for (const row of at) { row.sort(); [.1, .5, .9].forEach((q, j) => paths[j].push(percentile(row, q))) }
  return { paths, enough: enough / n }
}

/** Hoogste uitgaven per maand (koopkracht van nu) waarbij het geld in minstens `certainty` van de paden tot het eind reikt. */
export function affordable(flow, wealth, o, { seed = 0, n = 400, certainty = CERTAINTY } = {}) {
  const good = spend => {
    const rand = generator(seed), allowed = Math.floor(n * (1 - certainty) + 1e-9)
    let failed = 0
    for (let k = 0; k < n; k++) if (run(flow, spend, wealth, o, rand) !== null && ++failed > allowed) return false
    return true
  }
  if (!good(0)) return 0
  let low = 0, high = 1000
  while (good(high)) { low = high; high *= 2; if (high > 1e8) return null }
  while (high - low > 5) { const mid = (low + high) / 2; if (good(mid)) low = mid; else high = mid }
  return Math.floor(low / 10) * 10
}
