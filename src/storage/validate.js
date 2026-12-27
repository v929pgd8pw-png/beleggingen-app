/** Strenge controle van herstelde gegevens. Geeft een schone kopie terug; onbekende velden of typen: fout. */
import { validateGroups } from '../engine/allocation.js'
import { isDate, validIsin } from '../app/format.js'
import { defaultForecast, HORIZONS, RATE_MIN, RATE_MAX } from '../app/projection.js'
import { emptyMarket, upgradeData } from './upgrade.js'
import { LIMITS } from '../app/accounts.js'
import { MAX_SUM, NONE, REGIONS, SECTORS } from '../app/spread.js'
import { BANK_LIMITS, BANK_TYPES } from '../app/bank.js'
import { INDEXES } from '../app/etf.js'
import { HOUSE_LIMITS, INCOME_KINDS } from '../app/household.js'
import { ESTATE_LIMITS, MARRIAGE, WILLS } from '../app/estate.js'
import { GIFT_LIMITS } from '../app/gift.js'
import { KINDS, MIX_LIMITS, defaultMix } from '../app/mix.js'
import { GOAL_LIMITS, METHODS, PURPOSES } from '../app/goals.js'

const fail = () => { throw new Error('ongeldige inhoud') }
const check = ok => v => ok(v) ? v : fail()
const str = (max = 500) => check(v => typeof v === 'string' && v.length <= max)
const oneOf = (...list) => check(v => list.includes(v))
const num = check(v => Number.isFinite(v) && Math.abs(v) <= 1e13)
const amount = check(v => Number.isFinite(v) && v >= 0 && v <= 1e13)
const positive = check(v => Number.isFinite(v) && v > 0 && v <= 1e13)
const int = check(v => Number.isSafeInteger(v) && v >= 0)
const date = check(isDate)
const list = (item, max) => v => Array.isArray(v) && v.length <= max ? v.map(item) : fail()
const plain = v => v !== null && typeof v === 'object' && !Array.isArray(v)
const obj = shape => v => {
  if (!plain(v) || Object.keys(v).some(k => !Object.hasOwn(shape, k))) fail()
  return Object.fromEntries(Object.entries(shape).map(([k, rule]) => [k, rule(v[k])]))
}
/** Object met vrije sleutels. */
const map = (key, item, max) => v => {
  if (!plain(v)) fail()
  const entries = Object.entries(v)
  if (entries.length > max || entries.some(([k]) => k === '__proto__')) fail()
  return Object.fromEntries(entries.map(([k, x]) => [key(k), item(x)]))
}

const range = (min, max) => check(v => Number.isFinite(v) && v >= min && v <= max)
const optional = rule => v => v === null ? null : rule(v)
const bool = check(v => typeof v === 'boolean')
const forecast = obj({
  horizon: oneOf(...HORIZONS), method: oneOf('mc', 'vast'), margin: range(0, 20), sigma: optional(range(0, 40)),
  rate: optional(range(RATE_MIN, RATE_MAX)), basis: oneOf('mwr', 'mwr5', 'twr'), start: optional(range(0, 1e12)),
  pay: optional(range(0, 1e6)), ter: optional(range(0, 5)), inflation: range(0, 15), index: bool, real: bool, box3: bool,
  // ontbreken in gegevens van vóór 0.8.0
  savings: v => v === undefined ? true : bool(v), savePay: v => optional(range(0, 1e6))(v ?? null), saveRate: v => optional(range(0, BANK_LIMITS.rate))(v ?? null),
  tax: obj({
    partner: bool, used: range(0, 1e8), start_nieuw: check(v => Number.isInteger(v) && v >= 2027 && v <= 2100),
    vrijstelling: optional(range(0, 1e7)), forfait: optional(range(0, 20)), tarief: optional(range(0, 60)), dividend: optional(range(0, 15)),
  }),
})

const isin = check(validIsin)
const activity = obj({
  type: oneOf('BUY', 'SELL', 'DIVIDEND', 'INTEREST', 'FEE'), date, time: str(), isin: str(), name: str(),
  quantity: amount, price: amount, currency: str(3), valueInBaseCurrency: num, feeInBaseCurrency: num, orderId: str(),
})
const issue = obj({
  severity: oneOf('blokkerend', 'waarschuwing'), code: str(40), message: str(), isin: str(), date: str(10),
  row: v => v === null ? null : int(v),
})
const counts = map(str(60), int, 20)
const imported = obj({
  activities: list(activity, LIMITS.activities), issues: list(issue, LIMITS.activities),
  report: obj({ total: int, processed: int, ignored: counts, ignoredTotal: int, issueRows: int }),
  first: str(10), last: str(10), at: str(40),
})

// ---- Auréus ----
const name = str(LIMITS.name)
const word = optional(str(LIMITS.name))
const month = check(v => typeof v === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(v))
const year = check(v => Number.isInteger(v) && v >= 1900 && v <= 2200)
const figures = { begin: num, deposits: num, withdrawals: num, result: num, end: num, twr: num, twrCumulative: num, asOf: date }
const line = obj({
  name, category: word, sub: word, group: word, quantity: optional(num), currency: optional(str(10)), price: optional(num),
  value: num, weight: optional(num), cash: bool,
})
const share = obj({ name, weight: num, indexWeight: optional(num) })
const course = obj({ name, start: num, end: num, performance: optional(num), startDate: optional(date), endDate: optional(date) })
const currency = obj({ name, code: optional(str(3)), start: num, end: num, performance: optional(num), startDate: optional(date), endDate: optional(date) })
const dated = obj({ period: check(v => typeof v === 'string' && /^\d{4}(-(0[1-9]|1[0-2]))?$/.test(v)), kind: oneOf('in', 'uit'), date, amount: positive })
const aureus = obj({
  id: str(60), kind: oneOf('aureus'), name: str(40), account: check(v => typeof v === 'string' && /^\d{0,3}$/.test(v)),
  asOf: date, periodStart: date, startMonth: optional(check(v => typeof v === 'string' && /^[a-z]{3}-\d{4}$/.test(v))), total: optional(num),
  months: list(obj({ month, ...figures }), LIMITS.months), years: list(obj({ year, ...figures }), LIMITS.years),
  costs: list(obj({ year, bank: optional(num), management: optional(num), interest: optional(num), asOf: date }), LIMITS.years),
  positions: list(line, LIMITS.positions),
  contents: list(obj({ name, asOf: date, total: optional(num), lines: list(line, LIMITS.lines) }), LIMITS.funds),
  regions: list(share, 50), sectors: list(share, 50), index: word, currencies: list(currency, 40), benchmarks: list(course, 40),
  issues: list(obj({ severity: oneOf('blokkerend', 'waarschuwing'), code: str(40), message: str() }), 200),
  flows: list(dated, 1000),
  // ontbreekt in gegevens van vóór 0.11.0
  results: v => v === undefined ? undefined : list(obj({ year, name, from: date, asOf: date, begin: num, result: num, income: num, end: num }), LIMITS.positions * 20)(v),
})
const transactions = { id: str(60), kind: oneOf('degiro'), name: str(40), import: imported }
// cash ontbreekt bij een Saxo-bestand dat vóór 0.13.0 is ingelezen
const cash = obj({ on: bool, balances: v => list(obj({ date, value: num }), LIMITS.activities)(v) })
const saxo = obj({ ...transactions, broker: oneOf('saxo'), cash: v => v === undefined ? undefined : cash(v) })
const withBroker = v => { const s = saxo(v); if (s.cash === undefined) delete s.cash; return s }
const withoutBroker = obj(transactions)
const degiro = v => plain(v) && Object.hasOwn(v, 'broker') ? withBroker(v) : withoutBroker(v)
const source = v => plain(v) && v.kind === 'aureus' ? aureus(v) : degiro(v)

const price = v => plain(v) && Object.hasOwn(v, 'source')
  ? obj({ isin, date, price: positive, source: oneOf('koersdienst'), currency: check(c => typeof c === 'string' && /^[A-Z]{3}$/.test(c)), rate: positive })(v)
  : obj({ isin: str(), date, price: positive })(v)

const balances = list(obj({ date, value: range(-BANK_LIMITS.value, BANK_LIMITS.value) }), BANK_LIMITS.balances)
const interest = v => { const l = list(obj({ year, amount: range(0, BANK_LIMITS.value) }), 100)(v); return new Set(l.map(i => i.year)).size === l.length ? l : fail() }
const bank = obj({ id: str(60), name: str(40), type: oneOf(...Object.keys(BANK_TYPES)), rate: v => optional(range(0, BANK_LIMITS.rate))(v ?? null), interest: v => v === undefined ? [] : interest(v), balances: v => v?.length ? balances(v) : fail() })

const weights = kinds => v => {
  const clean = map(oneOf(...kinds.map(k => k.id), NONE.id), range(0, 100), 20)(v)
  return Object.values(clean).reduce((t, x) => t + x, 0) <= MAX_SUM + 1e-6 ? clean : fail()
}

const holding = v => Array.isArray(v) && v.length === 3 ? [str(120)(v[0]), range(0, 1)(v[1]), str(10)(v[2])] : fail()
const profile = obj({ at: date, asOf: date, lines: list(holding, 6000), sectors: map(oneOf(...SECTORS.map(s => s.id)), range(0, 1.05), 20) })
const etf = obj({ picks: map(isin, oneOf('', ...INDEXES.map(i => i.id)), 1000), profiles: map(oneOf(...INDEXES.flatMap(i => i.symbols)), profile, 20) })

const income = obj({ id: str(60), kind: oneOf(...Object.keys(INCOME_KINDS)), amount: range(0, HOUSE_LIMITS.amount), from: optional(month), to: optional(month) })
const household = obj({
  people: list(obj({ name: str(HOUSE_LIMITS.name), born: month, incomes: list(income, HOUSE_LIMITS.incomes) }), 2),
  fixed: optional(range(0, 1e6)), living: optional(range(0, 1e6)),
  extras: list(obj({ id: str(60), name: str(HOUSE_LIMITS.name), amount: range(0, HOUSE_LIMITS.amount), year }), HOUSE_LIMITS.extras),
  until: check(v => Number.isInteger(v) && v >= HOUSE_LIMITS.untilMin && v <= HOUSE_LIMITS.untilMax), margin: range(0, HOUSE_LIMITS.margin),
  pensionIndex: range(0, HOUSE_LIMITS.index), rate: optional(range(RATE_MIN, RATE_MAX)),
})

const pair = v => Array.isArray(v) && v.length === 2 ? v.map(range(0, ESTATE_LIMITS.pension)) : fail()
const estate = obj({
  marriage: oneOf(...Object.keys(MARRIAGE)), own: range(0, 100), will: oneOf(...Object.keys(WILLS)), kidsShare: range(0, 100),
  kids: optional(check(v => Number.isInteger(v) && v >= 0 && v <= ESTATE_LIMITS.kids)), home: range(0, ESTATE_LIMITS.amount), mortgage: range(0, ESTATE_LIMITS.amount),
  funeral: range(0, 1e6), share: range(ESTATE_LIMITS.shareMin, 100), interest: oneOf(0, 6), who: oneOf(0, 1), year: optional(year),
  pensions: v => Array.isArray(v) && v.length === 2 ? v.map(optional(obj({ before: pair, after: pair }))) : fail(),
})

const gift = obj({
  yearly: optional(range(0, GIFT_LIMITS.amount)), from: optional(year), to: optional(year), once: optional(range(0, GIFT_LIMITS.amount)), onceYear: optional(year),
  big: check(v => Number.isInteger(v) && v >= 0 && v <= ESTATE_LIMITS.kids), grow: bool,
})

const goal = obj({
  id: str(60), name: str(GOAL_LIMITS.name), child: check(v => Number.isInteger(v) && v >= 0 && v < ESTATE_LIMITS.kids), amount: range(0, GIFT_LIMITS.amount), year,
  purpose: oneOf(...Object.keys(PURPOSES)), born: optional(year), used: bool, method: optional(oneOf(...METHODS)),
})

const mixRate = optional(range(MIX_LIMITS.rateMin, MIX_LIMITS.rateMax)), mixSigma = optional(range(0, MIX_LIMITS.sigma))
const mix = obj({
  shares: optional(range(0, 100)), stockRate: mixRate, stockSigma: mixSigma, bondRate: mixRate, bondSigma: mixSigma, link: optional(range(0, 1)), pension: optional(bool), growth: bool,
  later: optional(range(0, 100)), from: optional(year), until: optional(year), cost: optional(range(0, MIX_LIMITS.cost)),
})

const shape = obj({
  sources: list(source, LIMITS.sources),
  prices: list(price, 100000),
  totals: list(obj({ source: str(60), date, value: amount }), 10000),
  groups: list(obj({ id: str(60), naam: str(40), streef: amount, isins: list(str(), 200), voorkeur: str() }), 20),
  exclude: list(str(), 1000),
  funds: list(obj({ isin, name: str(100) }), 200),
  invest: obj({ inleg: str(20), minOrder: str(20) }),
  // ontbreekt in gegevens van versie 1: dan de standaardinstellingen
  forecast: v => v === undefined ? defaultForecast() : forecast(v),
  symbols: map(isin, obj({ symbol: check(s => typeof s === 'string' && /^[A-Z0-9][A-Z0-9.-]{0,19}$/.test(s)), currency: str(3), name: str(120), type: str(60), confirmed: bool }), 500),
  benchmark: list(obj({ date, value: positive }), 5000),
  quotes: obj({
    auto: bool, day: check(v => v === '' || isDate(v)), lastRun: map(str(20), date, 500),
    splits: list(obj({ isin, date, factor: positive }), 500),
  }),
  types: map(isin, oneOf('aandeel', 'fonds'), 1000),
  // ontbreekt in gegevens van vóór 0.10.0; procenten per fonds, samen hooguit 100 (plus afronding)
  splits: v => v === undefined ? {} : map(isin, obj({ regions: weights(REGIONS), sectors: weights(SECTORS) }), 500)(v),
  // ontbreekt in gegevens van vóór 0.13.0
  etf: v => v === undefined ? { picks: {}, profiles: {} } : etf(v),
  // ontbreekt in gegevens van vóór 0.14.0
  household: v => v == null ? null : household(v),
  // ontbreekt in gegevens van vóór 0.16.0
  estate: v => v == null ? null : estate(v),
  // ontbreekt in gegevens van vóór 0.17.0
  gift: v => v == null ? null : gift(v),
  // ontbreekt in gegevens van vóór 0.18.0
  goals: v => v === undefined ? [] : list(goal, GOAL_LIMITS.goals)(v),
  // ontbreken in gegevens van vóór 0.19.0
  kinds: v => v === undefined ? {} : map(str(300), oneOf(...Object.keys(KINDS)), MIX_LIMITS.kinds)(v),
  // later, from, until en cost ontbreken in gegevens van vóór 0.20.0
  mix: v => v == null ? null : plain(v) ? mix({ ...defaultMix(), ...v }) : fail(),
  // ontbreekt in gegevens van vóór 0.21.0
  market: v => v === undefined ? emptyMarket() : obj({
    auto: bool, day: check(v => v === '' || isDate(v)), at: check(v => v === '' || isDate(v)),
    prices: list(obj({ isin, date, price: positive, currency: check(c => typeof c === 'string' && /^[A-Z]{3}$/.test(c)), rate: positive }), 50000),
  })(v),
  // ontbreekt in gegevens van vóór 0.7.0
  bank: v => v === undefined ? [] : list(bank, BANK_LIMITS.accounts)(v),
})

export function validateData(data) {
  const clean = shape(upgradeData(data))
  if (clean.groups.length && validateGroups(clean.groups, clean.exclude).length) fail()
  const ids = new Set(clean.sources.map(s => s.id))
  if (ids.size !== clean.sources.length || clean.totals.some(t => !ids.has(t.source))) fail()
  if (new Set(clean.bank.map(a => a.id)).size !== clean.bank.length) fail()
  for (const a of clean.bank) a.balances.sort((x, y) => x.date.localeCompare(y.date))
  return clean
}
