// Netto projectie: box 3 en inflatie bovenop dezelfde generator als sim.js. Pure functies.
// Regels met bron en peildatum (gecontroleerd 24-12-2026). Alles is in de kaart aanpasbaar.
export const BOX3 = {
  peildatum: '24-12-2026',
  // t/m 2028: forfait over vermogen boven de vrijstelling, met tegenbewijs. Cijfers 2026 (secundaire bronnen);
  // voor 2027/2028 zijn bedragen en forfait nog niet bevestigd en worden de 2026-cijfers aangehouden.
  vrijstelling: 59357, forfait: 6.0, tarief: 36,
  // vanaf 2029 (Eerste Kamer 15-12-2026): aandelen en fondsen via vermogenswinstbelasting; dividend jaarlijks
  start_nieuw: 2029, heffingsvrij_resultaat: 1800, tarief_laag: 35.5, tarief_hoog: 38.5, grens: 60000,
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
 * Eén vast pad. opts: tax (instellingen of null), startYear, inflation (% of 0 voor nominaal), index (inleg meegroeien),
 * indexRate (inflatie voor de indexatie, ook als er niet gedefleerd wordt).
 * Geeft values (per maand, eventueel in koopkracht van nu), paid (betaalde belasting), latent (claim bij alles verkopen), added.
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

/** Monte Carlo met belasting en inflatie; zonder opties identiek aan simulate() uit sim.js (P10, P50, P90 per kwartaal). */
export function netSimulate({ start, years, pay, vol, annual, run = 0, n = 5000, tax = null, startYear = 2027, inflation = 0, index = false, indexRate = inflation }) {
  let seed = (47283 + run * 1973) >>> 0
  const rand = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return (seed + .5) / 4294967296 }
  const capital = new Float64Array(n).fill(start), v0 = new Float64Array(n).fill(start), shock = new Float64Array(n)
  const drift = Math.log1p(annual / 100) / 12, sigma = vol / Math.sqrt(12), paths = [[start], [start], [start]]
  let inYear = 0
  for (let month = 1; month <= years * 12; month++) {
    const c = contribution(pay, index, indexRate, month), year = startYear + Math.floor((month - 1) / 12)
    inYear += c
    for (let k = 0; k < n; k += 2) {
      const radius = Math.sqrt(-2 * Math.log(rand())) * sigma, angle = 2 * Math.PI * rand()
      shock[k] = radius * Math.cos(angle)
      if (k + 1 < n) shock[k + 1] = radius * Math.sin(angle)
    }
    for (let k = 0; k < n; k++) capital[k] = capital[k] * Math.exp(drift + shock[k]) + c
    if (month % 12 === 0) {
      if (tax) for (let k = 0; k < n; k++) capital[k] -= Math.min(capital[k], yearTax(year, v0[k], capital[k], inYear, tax))
      v0.set(capital); inYear = 0
    }
    if (month % 3 === 0) {
      const ordered = capital.slice().sort(), d = deflator(inflation, month)
      ;[.1, .5, .9].forEach((q, j) => {
        const r = q * (n - 1), lo = Math.floor(r)
        paths[j].push((ordered[lo] + (r - lo) * ((ordered[lo + 1] ?? ordered[lo]) - ordered[lo])) / d)
      })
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
