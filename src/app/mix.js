/**
 * Aandelen en obligaties apart. Pure functies.
 * Soort per belegging, in deze volgorde: eigen keuze, het Auréus-rapport, los aandeel, gevolgde index, eigen sectorverdeling, naam van het fonds.
 * Wat onbekend blijft telt als aandelen (de grootste schommeling) en wordt aan de gebruiker gevraagd.
 */
import { activities, fundNames, heldPositions, instrumentType, managedPositions, aureusSources, usablePrices } from './model.js'
import { CASH_NAME } from './accounts.js'
import { lastPrice, priceBook } from '../engine/positions.js'
import { etfFunds } from './etf.js'
import { NONE } from './spread.js'

export const KINDS = { stock: 'Aandelen (ook vastgoed, goud en overig)', bond: 'Obligaties of geld' }
export const FROM = { report: 'uit het rapport', share: 'los aandeel', index: 'volgt een aandelenindex', split: 'uit je sectorverdeling', name: 'op basis van de naam', none: 'nog niet bekend' }
export const MIX_LIMITS = { rateMin: -10, rateMax: 20, sigma: 40, kinds: 2000, cost: 5, yearMax: 2200 }
/**
 * Verwacht rendement (meetkundig, vóór kosten) en schommeling per jaar, in procenten.
 * Midden van de bandbreedte voor een belegger in euro's: wereldwijde aandelen 4,4-6,4% en 18,2%, obligaties 3,0-4,0% en 5,8%.
 * De samenhang is een eigen aanname; in 2022 daalden beide tegelijk.
 */
export const ASSUMED = { stockRate: 5.4, stockSigma: 18, bondRate: 3.5, bondSigma: 5.8, link: 0.2 }
export const ASSUMED_FROM = 'Vanguard, stand 31 maart 2026'
/** null = standaard. pension: null = met de verdeling, tenzij er bij Pensioen al een eigen rendement was gekozen. */
export const defaultMix = () => ({ shares: null, stockRate: null, stockSigma: null, bondRate: null, bondSigma: null, link: null, pension: null, growth: false, later: null, from: null, until: null, cost: null })
/** Kosten van omzetten in procenten van het bedrag, voor verkoop en aankoop samen. Eigen aanname. */
export const SWITCH_COST = 0.2

const BOND = /\b(bonds?|treasury|treasuries|gilts?|bunds?|govt|government|aggregate|fixed income|corporate|high yield|t bills?|overnight|money market|geldmarkt\w*|obligatie\w*|staatsobligatie\w*|staatslening\w*|bedrijfsobligatie\w*|rentefonds)\b/i
export const kindFromName = name => BOND.test(String(name ?? '').replace(/[-_/]+/g, ' ')) ? 'bond' : null
const fromReport = category => !category ? null : /^(obligaties|liquiditeiten)$/i.test(category) ? 'bond' : 'stock'

/** Zelf ingevuld percentage in aandelensectoren. */
const inSectors = s => Object.entries(s ?? {}).reduce((t, [id, w]) => id === NONE.id ? t : t + w, 0)

/** Alle beleggingen met soort. value = null als er nooit een koers was. */
export function holdings(data, today) {
  const own = data.kinds ?? {}, names = fundNames(data), book = priceBook(activities(data), usablePrices(data)), out = []
  const funds = new Map(etfFunds(data, today).map(f => [f.isin, f]))
  const add = (id, name, value, kind, from) => {
    const auto = kind ?? null, chosen = Object.hasOwn(own, id) ? own[id] : null
    out.push({ id, name, value, auto, autoFrom: auto ? from : 'none', chosen, kind: chosen ?? auto })
  }
  for (const p of heldPositions(data, today)) {
    const name = names.get(p.isin) || p.isin, price = lastPrice(book, p.isin, today), fund = funds.get(p.isin), value = price ? p.quantity * price.price : null
    const bond = kindFromName(name) ?? kindFromName(data.symbols[p.isin]?.name)
    if (instrumentType(data, p.isin) === 'aandeel') add(p.isin, name, value, 'stock', 'share')
    else if (fund?.pick || (fund?.pick === null && fund.suggestion)) add(p.isin, name, value, 'stock', 'index')
    else if (inSectors(data.splits?.[p.isin]?.sectors) > 50) add(p.isin, name, value, 'stock', 'split')
    else add(p.isin, name, value, bond, 'name')
  }
  for (const src of aureusSources(data)) {
    for (const p of managedPositions({ ...data, sources: [src] })) add(p.isin, names.get(p.isin) || p.name, p.value, fromReport(src.positions.find(x => !x.cash && x.name === p.name)?.category), 'report')
    const cash = src.positions.filter(p => p.cash).reduce((t, p) => t + p.value, 0)
    if (cash > 0) add(`a:${src.id}:cash`, `${CASH_NAME} (${src.name})`, cash, 'bond', 'report')
  }
  return out.sort((a, b) => (b.value ?? 0) - (a.value ?? 0))
}

/** Rendement en schommeling van een verdeling die steeds wordt bijgehouden. shares = 0 tot 1. */
export function blend(shares, a) {
  const x = shares, mean = (r, s) => r / 100 + (s / 100) ** 2 / 2, s1 = a.stockSigma / 100, s2 = a.bondSigma / 100
  const variance = (x * s1) ** 2 + ((1 - x) * s2) ** 2 + 2 * a.link * x * (1 - x) * s1 * s2
  // log-rendementen: gemiddelde per soort optellen, daarna de helft van de gezamenlijke variantie eraf
  const log = x * mean(Math.log1p(a.stockRate / 100) * 100, a.stockSigma) + (1 - x) * mean(Math.log1p(a.bondRate / 100) * 100, a.bondSigma) - variance / 2
  return { rate: Math.expm1(log) * 100, sigma: Math.sqrt(Math.max(0, variance)) * 100 }
}

export const settingsOf = data => ({ ...defaultMix(), ...data.mix })
export const assumptions = s => Object.fromEntries(Object.entries(ASSUMED).map(([k, v]) => [k, s[k] ?? v]))

/** Alles over de verdeling. shares = null als er niets te verdelen is en er niets is gekozen. */
export function mixView(data, today) {
  const settings = settingsOf(data), list = holdings(data, today), sum = l => l.reduce((t, p) => t + p.value, 0)
  const valued = list.filter(p => p.value > 0), total = sum(valued), unknown = valued.filter(p => !p.kind)
  const actual = total > 0 ? 1 - sum(valued.filter(p => p.kind === 'bond')) / total : null, shares = settings.shares !== null ? settings.shares / 100 : actual
  const used = assumptions(settings)
  return { settings, used, list, unknown, unknownShare: total ? sum(unknown) / total : 0, noPrice: list.filter(p => p.value === null), actual, shares, result: shares === null ? null : blend(shares, used) }
}

/**
 * Verdeling per kalenderjaar voor de rekenkern. a en b = deel in aandelen nu en later (0 tot 1).
 * Aan het eind van elk jaar van `from` t/m `until` wordt een gelijk deel omgezet; vanaf het jaar erna geldt b.
 */
export function glidePlan(a, b, { from, until, cost, used }) {
  const last = Math.max(from, until), steps = last - from + 1
  const list = Array.from({ length: steps + 1 }, (_, i) => {
    const x = a + (b - a) * i / steps, r = blend(x, used)
    return { x, log: Math.log1p(r.rate / 100) / 12, sigma: r.sigma / 100 / Math.sqrt(12) }
  })
  return { start: from, list, cost }
}
/** De gekozen afbouw (of opbouw), met de jaren waarin die loopt; plan = null als de verdeling gelijk blijft. */
export function glideOf(view, year) {
  const s = view.settings, from = Math.max(year, s.from ?? year), until = Math.max(from, s.until ?? from + 9), later = s.later === null ? null : s.later / 100
  const options = { from, until, cost: s.cost ?? SWITCH_COST, used: view.used }
  return { ...options, later, plan: later === null || view.shares === null || Math.abs(later - view.shares) < 0.005 ? null : glidePlan(view.shares, later, options) }
}

/** Rekent dit onderdeel met de verdeling? */
export const mixInPension = (view, houseRate) => view.shares !== null && (view.settings.pension ?? houseRate == null)
export const mixInGrowth = view => view.shares !== null && view.settings.growth
export const setKind = (data, id, kind) => {
  const { [id]: _, ...rest } = data.kinds ?? {}
  return { ...data, kinds: kind ? { ...rest, [id]: kind } : rest }
}
export const setMix = (data, patch) => ({ ...data, mix: { ...settingsOf(data), ...patch } })
