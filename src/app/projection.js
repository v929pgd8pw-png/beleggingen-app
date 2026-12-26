/**
 * Projectierekenwerk, een-op-een uit het dashboard (sim.js en model.js, zie tests/reference):
 * vaste groei, Monte Carlo (zelfde toevalsgenerator), box 3 en inflatie. Pure functies.
 */

/** Belastingregels met peildatum. Niet zelf aanpassen zonder bron. */
export const BOX3 = {
  peildatum: '24-12-2026',
  // t/m 2028: forfait over vermogen boven de vrijstelling, met tegenbewijs. Cijfers 2026 (secundaire bronnen);
  // voor 2027/2028 zijn bedragen en forfait nog niet bevestigd en worden de 2026-cijfers aangehouden.
  vrijstelling: 59357, forfait: 6.0, tarief: 36,
  // vanaf 2029 (Eerste Kamer 15-12-2026): aandelen en fondsen via vermogenswinstbelasting; dividend jaarlijks
  start_nieuw: 2029, heffingsvrij_resultaat: 1800, tarief_laag: 35.5, tarief_hoog: 38.5, grens: 60000,
}
export const HORIZONS = [5, 10, 20, 30]
export const RATE_MIN = -10, RATE_MAX = 30
export const MANUAL_SIGMA = 20

/** Bewaarde instellingen. null = standaard (huidige waarde, historisch rendement, schatting, BOX3-cijfer). */
export const defaultForecast = () => ({
  horizon: 10, method: 'mc', margin: 5, sigma: null, rate: null, basis: 'mwr', start: null, pay: null, ter: null,
  inflation: 2, index: false, real: true, box3: true,
  savings: true, savePay: null, saveRate: null, // spaargeld meerekenen; null = geen inleg, rente van de rekeningen
  tax: { partner: false, used: 0, start_nieuw: BOX3.start_nieuw, vrijstelling: null, forfait: null, tarief: null, dividend: null },
})

export function taxSettings({ tax }, estimatedDividend = 0) {
  return {
    ...BOX3, partner: tax.partner, vrijstelling_gebruikt: tax.used, start_nieuw: tax.start_nieuw,
    vrijstelling: tax.vrijstelling ?? BOX3.vrijstelling, forfait: tax.forfait ?? BOX3.forfait, tarief: tax.tarief ?? BOX3.tarief,
    dividendrendement: tax.dividend ?? estimatedDividend,
  }
}

/** Vaste groei: maandfactor (1+g)^(1/12), inleg aan het einde van elke maand. rate in procenten. draws = opnames per maand of null. */
export function pathOf(start, years, rate, payment, draws = null) {
  const factor = Math.pow(1 + rate / 100, 1 / 12), values = [start]
  for (let n = 1; n <= 12 * years; n++) { const v = values[n - 1] * factor + payment; values.push(draws?.[n] ? Math.max(0, v - draws[n]) : v) }
  return values
}

export function validate({ start, annual, vol, pay }) {
  for (const [k, v] of Object.entries({ start, annual, vol, pay }))
    if (!Number.isFinite(v)) throw new Error(k + ' is geen eindig getal')
  if (annual <= -100) throw new Error('groei moet groter zijn dan -100%')
  if (vol < 0) throw new Error('volatiliteit mag niet negatief zijn')
  if (pay < 0) throw new Error('inleg mag niet negatief zijn')
}

export const generator = run => {
  let seed = (47283 + run * 1973) >>> 0
  return () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return (seed + .5) / 4294967296 }
}
export const percentile = (ordered, q) => {
  const r = q * (ordered.length - 1), lo = Math.floor(r)
  return ordered[lo] + (r - lo) * ((ordered[lo + 1] ?? ordered[lo]) - ordered[lo])
}

/**
 * Monte Carlo met n paden. annual in procenten, vol als fractie.
 * paths per kwartaal: 0 P10, 1 P50, 2 P90, 3 start + inleg, 4 P25, 5 P75.
 * loss = aandeel paden met eindkapitaal onder start + totale inleg. cushion = zeker rendement ernaast (spaarrente).
 * draws = opnames per maand voor grote uitgaven; dan ook broke = aandeel paden waarin daar te weinig voor was.
 */
export function simulate({ start, years, pay, vol, annual, run = 0, n = 5000, cushion = 0, draws = null }) {
  validate({ start, annual, vol, pay })
  const rand = generator(run)
  const capital = new Float64Array(n).fill(start), drift = Math.log1p(annual / 100) / 12, sigma = vol / Math.sqrt(12)
  const paths = Array.from({ length: 6 }, () => [start]), failed = draws && new Uint8Array(n)
  let drawn = 0
  for (let month = 1; month <= years * 12; month++) {
    for (let k = 0; k < n; k += 2) {
      const radius = Math.sqrt(-2 * Math.log(rand())) * sigma, angle = 2 * Math.PI * rand()
      capital[k] = capital[k] * Math.exp(drift + radius * Math.cos(angle)) + pay
      if (k + 1 < n) capital[k + 1] = capital[k + 1] * Math.exp(drift + radius * Math.sin(angle)) + pay
    }
    if (draws?.[month]) {
      drawn += draws[month]
      for (let k = 0; k < n; k++) { if (capital[k] < draws[month] - 0.005) failed[k] = 1; capital[k] = Math.max(0, capital[k] - draws[month]) }
    }
    if (month % 3 === 0) {
      const ordered = capital.slice().sort()
      ;[.1, .5, .9, null, .25, .75].forEach((q, j) => paths[j].push(q === null ? start + pay * month - drawn : percentile(ordered, q)))
    }
  }
  let below = 0
  for (const v of capital) if (v + cushion < start + pay * years * 12 - drawn - .00001) below++
  return { paths, loss: below / n, ...draws && { broke: failed.reduce((t, v) => t + v, 0) / n } }
}

const persons = t => t.partner ? 2 : 1
export const allowance = t => Math.max(0, t.vrijstelling * persons(t) - (t.vrijstelling_gebruikt || 0))

/** Belasting over een resultaat in het nieuwe stelsel (na heffingsvrij resultaat, twee schijven). */
export function resultTax(result, t) {
  const taxable = Math.max(0, result - t.heffingsvrij_resultaat * persons(t)), edge = t.grens * persons(t)
  return Math.min(taxable, edge) * t.tarief_laag / 100 + Math.max(0, taxable - edge) * t.tarief_hoog / 100
}

/** Jaarbelasting. v0 = waarde op 1 januari, v1 = waarde op 31 december vóór belasting, added = inleg in het jaar. */
export function yearTax(year, v0, v1, added, t) {
  if (year >= t.start_nieuw) return resultTax(v0 * (t.dividendrendement || 0) / 100, t)
  const forfait = Math.max(0, v0 - allowance(t)) * t.forfait / 100
  return Math.min(forfait, Math.max(0, v1 - v0 - added)) * t.tarief / 100 // tegenbewijs: werkelijk rendement als dat lager is
}

const deflator = (inflation, month) => Math.pow(1 + (inflation || 0) / 100, month / 12)
const contribution = (pay, index, inflation, month) => index ? pay * Math.pow(1 + (inflation || 0) / 100, Math.floor((month - 1) / 12)) : pay

/**
 * Eén vast pad. tax (instellingen of null), inflation (% of 0 voor nominaal), index (inleg meegroeien).
 * values per maand, paid = betaalde belasting, latent = claim bij alles verkopen.
 */
export function netPath(start, years, rate, pay, opts = {}) {
  const { tax = null, startYear = 2027, inflation = 0, index = false, indexRate = inflation } = opts
  const factor = Math.pow(1 + rate / 100, 1 / 12), values = [start]
  let v = start, v0 = start, inYear = 0, paid = 0, added = 0, basis = null
  for (let n = 1; n <= 12 * years; n++) {
    const year = startYear + Math.floor((n - 1) / 12), c = contribution(pay, index, indexRate, n)
    if (tax && basis === null && year >= tax.start_nieuw) basis = v // aanname: waarde bij invoering is de kostprijs
    v = v * factor + c; inYear += c; added += c
    if (basis !== null) basis += c
    if (n % 12 === 0) {
      if (tax) {
        const due = Math.min(v, yearTax(year, v0, v, inYear, tax)); v -= due; paid += due
        if (basis !== null) basis += Math.max(0, v0 * (tax.dividendrendement || 0) / 100 - due) // herbelegd dividend
      }
      v0 = v; inYear = 0
    }
    values.push(v / deflator(inflation, n))
  }
  const latent = basis === null ? 0 : resultTax(v - basis, tax) / deflator(inflation, 12 * years)
  return { values, paid, latent, added }
}

/** Monte Carlo met belasting en inflatie; P10, P50, P90 per kwartaal. costs = grote uitgaven per maand (alleen samen met save): eerst van betaalgeld, dan spaargeld, dan beleggingen. */
export function netSimulate({ start, years, pay, vol, annual, run = 0, n = 5000, tax = null, startYear = 2027, inflation = 0, index = false, indexRate = inflation, save = null, taxOf = null, costs = null }) {
  const rand = generator(run)
  const capital = new Float64Array(n).fill(start), v0 = new Float64Array(n).fill(start), shock = new Float64Array(n)
  const drift = Math.log1p(annual / 100) / 12, sigma = vol / Math.sqrt(12), paths = [0, 1, 2].map(() => [start + (save ? save.start + save.fixed : 0)])
  // spaargeld verschilt alleen per pad als de belasting ervan betaald moet worden
  const saved = save && new Float64Array(n).fill(save.start), saved0 = save && saved.slice(), saveFactor = save && Math.pow(1 + save.rate / 100, 1 / 12)
  const interest = save && new Float64Array(n)
  const out = costs && new Float64Array(n), gain = costs && new Float64Array(n)
  let inYear = 0, fixed = save?.fixed ?? 0, fixed0 = fixed, basis = null
  for (let month = 1; month <= years * 12; month++) {
    const c = contribution(pay, index, indexRate, month), year = startYear + Math.floor((month - 1) / 12)
    inYear += c
    for (let k = 0; k < n; k += 2) {
      const radius = Math.sqrt(-2 * Math.log(rand())) * sigma, angle = 2 * Math.PI * rand()
      shock[k] = radius * Math.cos(angle)
      if (k + 1 < n) shock[k + 1] = radius * Math.sin(angle)
    }
    if (costs && tax && !basis && year >= tax.start_nieuw) basis = capital.slice() // aanname: waarde bij invoering is de kostprijs
    for (let k = 0; k < n; k++) capital[k] = capital[k] * Math.exp(drift + shock[k]) + c
    if (basis) for (let k = 0; k < n; k++) basis[k] += c
    if (save) {
      const d = contribution(save.pay, index, indexRate, month)
      for (let k = 0; k < n; k++) { interest[k] += saved[k] * (saveFactor - 1); saved[k] = saved[k] * saveFactor + d }
    }
    if (costs?.[month]) {
      const own = Math.min(Math.max(0, fixed), costs[month]), rest = costs[month] - own
      fixed -= own
      for (let k = 0; k < n; k++) {
        const s = Math.min(saved[k], rest), w = Math.min(capital[k], rest - s)
        saved[k] -= s
        if (basis && w > 0) { const cost = basis[k] * w / capital[k]; gain[k] += w - cost; basis[k] -= cost }
        capital[k] -= w; out[k] += w
      }
    }
    if (month % 12 === 0) {
      if (tax && save) for (let k = 0; k < n; k++) {
        const due = taxOf(year, v0[k], capital[k], costs ? inYear - out[k] : inYear, saved0[k] + Math.max(0, fixed0), interest[k], tax, costs ? gain[k] : 0), first = Math.min(capital[k], due)
        if (basis) basis[k] += Math.max(0, v0[k] * (tax.dividendrendement || 0) / 100 - first) // herbelegd dividend
        capital[k] -= first
        saved[k] -= Math.min(saved[k], due - first)
      }
      else if (tax) for (let k = 0; k < n; k++) capital[k] -= Math.min(capital[k], yearTax(year, v0[k], capital[k], inYear, tax))
      v0.set(capital); inYear = 0
      fixed0 = fixed
      if (save) { saved0.set(saved); interest.fill(0) }
      if (costs) { out.fill(0); gain.fill(0) }
    }
    if (month % 3 === 0) {
      const ordered = (save ? capital.map((v, k) => v + saved[k] + fixed) : capital.slice()).sort(), d = deflator(inflation, month)
      ;[.1, .5, .9].forEach((q, j) => paths[j].push(percentile(ordered, q) / d))
    }
  }
  return { paths }
}

/** Opbouw van het eindbedrag in het basisscenario: zonder kosten -> fondskosten -> belasting -> inflatie -> netto. */
export function buildUp({ start, years, pay, rate, ter, tax, startYear, inflation, index }) {
  const base = { startYear, index, indexRate: inflation }, end = r => r.values.at(-1)
  const gross = netPath(start, years, rate + ter, pay, base), afterCost = netPath(start, years, rate, pay, base)
  const taxed = netPath(start, years, rate, pay, { ...base, tax }), real = netPath(start, years, rate, pay, { ...base, tax, inflation })
  return {
    gross: end(gross), costs: end(gross) - end(afterCost), tax: end(afterCost) - end(taxed),
    inflation: end(taxed) - end(real), net: end(real), paid: taxed.paid, latent: real.latent, added: real.added,
  }
}
