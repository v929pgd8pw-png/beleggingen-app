/**
 * Overlijden en erven bij twee partners. Pure functies.
 * De partner houdt alles in handen; kinderen krijgen een vordering die pas na het tweede overlijden wordt uitbetaald.
 * De langstlevende betaalt hun erfbelasting voor; dat gaat van hun vordering af.
 */
import { AOW_2027, INHERITANCE, inheritanceTax, lifeFactor, partnerExemption } from './rules.js'
import { aowStart, cashflow, monthIndex, monthText, phases, randomPaths, spending, steadyPath } from './household.js'

export const MARRIAGE = { community: 'Getrouwd in gemeenschap van goederen', separate: 'Getrouwd met voorwaarden', living: 'Samenwonend' }
export const WILLS = { law: 'Geen testament (wettelijke verdeling)', partner: 'Testament: alles naar de partner', share: 'Testament: vast deel voor de kinderen' }
export const ESTATE_LIMITS = { amount: 1e9, kids: 20, pension: 1e7, shareMin: 40 }
/** partner = per persoon wat de ander krijgt als deze persoon overlijdt, bruto per jaar: [vóór AOW, daarna]; before = overleden vóór pensioen. */
export const noPension = () => ({ before: [0, 0], after: [0, 0] })
export const defaultEstate = () => ({
  marriage: 'community', own: 50, will: 'law', kidsShare: 50, kids: null, home: 0, mortgage: 0, funeral: 10000, share: 70, interest: 0,
  who: 0, year: null, pensions: [null, null],
})

/** Zonder huwelijk is er geen wettelijke verdeling: dan is een testament nodig. */
export const lacksWill = e => e.marriage === 'living' && e.will === 'law'

const together = AOW_2027.single / AOW_2027.together
const grow = (rate, years) => Math.pow(1 + rate / 100, years)
const pensionStart = p => { const own = p.incomes.filter(i => i.kind === 'pension').map(i => i.from ? monthIndex(i.from) : 0); return own.length ? Math.min(...own) : aowStart(p) }

/** Maand van overlijden: 1 juli van het gekozen jaar, of de eerstvolgende maand als dat al voorbij is. */
export const deathMonth = (year, first) => Math.max(first + 1, year * 12 + 6)

/** Partnerpensioen dat hoort bij overlijden van persoon `who` in maand `at`. */
export function partnerPension(house, e, who, at) {
  const p = e.pensions[who]
  return p ? (at < pensionStart(house.people[who]) ? p.before : p.after) : [0, 0]
}

/** Huishouden na overlijden: eigen inkomen stopt, AOW van de ander naar alleenstaand, partnerpensioen erbij, lagere uitgaven. */
export function afterDeath(house, e, who, at) {
  const [young, old] = partnerPension(house, e, who, at), date = monthText(at)
  const people = house.people.map((p, i) => {
    if (i === who) return { ...p, gone: at }
    const start = aowStart(p), incomes = p.incomes.flatMap(x => {
      if (x.kind !== 'aow' || (x.to && x.to <= date)) return [x]
      const higher = { ...x, amount: x.amount * together, from: x.from && x.from > date ? x.from : date }
      return x.from && x.from >= date ? [higher] : [{ ...x, to: date }, higher]
    })
    const line = (amount, from, to) => ({ id: 'partner', kind: 'pension', amount, from: monthText(from), to: to == null ? null : monthText(to) })
    if (young > 0 && at < start) incomes.push(line(young, at, start))
    if (old > 0) incomes.push(line(old, Math.max(at, start), null))
    return { ...p, incomes }
  })
  return { ...house, people, alone: { from: at, share: e.share / 100 } }
}

/**
 * Eerste overlijden. liquid = geld en beleggingen samen, in bedragen van dat jaar; level = prijspeil tegenover nu.
 * pension = partnerpensioen per jaar in bedragen van dat jaar. Alles in de uitkomst is nominaal.
 */
export function firstEstate(e, who, liquid, { year, level, age, pension, inflation }) {
  const all = liquid + e.home * level - e.mortgage, share = e.marriage === 'community' ? 0.5 : (who ? 100 - e.own : e.own) / 100
  const funeral = e.funeral * level, estate = Math.max(0, all * share - funeral), kids = e.kids ?? 0
  const portion = !kids || e.will === 'partner' ? 0 : e.will === 'share' ? e.kidsShare / 100 : kids / (kids + 1)
  const claims = estate * portion
  // een vordering zonder rente is nu minder waard; dat voordeel telt bij de partner
  const use = e.interest ? 0 : Math.min(1, INHERITANCE.interest / 100 * lifeFactor(age))
  const index = grow(inflation, Math.max(0, year - INHERITANCE.year)), exemption = partnerExemption(pension, age, year, inflation)
  const received = estate - claims + claims * use, partnerTax = inheritanceTax(received, exemption, year, inflation)
  const kidTax = kids ? kids * inheritanceTax(claims * (1 - use) / kids, INHERITANCE.child * index, year, inflation) : 0
  return { all, estate, funeral, claims: claims - kidTax, gross: claims, received, exemption, partnerTax, kidTax, cost: funeral + partnerTax + kidTax }
}

/** Tweede overlijden: eerst de vorderingen van de kinderen, de rest is de erfenis. years = tijd tussen beide. */
export function secondEstate(e, liquid, claims, { year, level, years, inflation }) {
  const kids = e.kids ?? 0, all = Math.max(0, liquid + e.home * level - e.mortgage), funeral = Math.min(all, e.funeral * level)
  const due = Math.min(all, claims * (e.interest ? grow(INHERITANCE.interest, years) : 1)), estate = Math.max(0, all - due - funeral)
  const tax = kids ? kids * inheritanceTax(estate / kids, INHERITANCE.child * grow(inflation, Math.max(0, year - INHERITANCE.year)), year, inflation) : 0
  return { all, funeral, claims: due, estate, tax, total: all - funeral - tax }
}

const ageAt = (p, m) => Math.floor((m - monthIndex(p.born)) / 12)
/** Alle bedragen in een uitkomst naar koopkracht van nu. */
const real = (o, level) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v / level]))

/** Eén volgorde: persoon `who` overlijdt in maand `at`, de ander bij leeftijd house.until. o = als bij steadyPath, met o.singleTax.
 *  gifts = schenkplan uit gift.js of null. */
export function scenario(house, e, who, at, wealth, o, inflation, gifts = null) {
  const other = 1 - who, months = monthIndex(house.people[other].born) + house.until * 12 - o.first, n = at - o.first
  if (months - n < 12) return { error: 'late' }
  const after = afterDeath(house, e, who, at), flow = cashflow(after, o.first, months, inflation), spend = spending(house), startYear = Math.floor(o.first / 12), year = Math.floor(at / 12)
  const plan = gifts?.({ first: o.first, months, deaths: [at, o.first + months], level: flow.level, inflation }) ?? null
  if (plan) flow.extra = flow.extra.map((x, k) => x + plan.flow[k])
  const pension = Math.max(...partnerPension(house, e, who, at)) * grow(house.pensionIndex, year - startYear)
  const facts = { year, level: flow.level[n], age: ageAt(house.people[other], at), pension, inflation }
  const estateAt = liquid => firstEstate(e, who, liquid, facts), options = { ...o, death: { n, cost: total => estateAt(total).cost, tax: o.singleTax } }
  let liquid = null
  const steady = steadyPath(flow, spend, wealth, { ...options, death: { ...options.death, cost: total => { liquid = total; return estateAt(total).cost } } })
  const first = estateAt(liquid), endLevel = flow.level.at(-1), endYear = Math.floor((o.first + months - 1) / 12)
  const second = secondEstate(e, steady.values.at(-1) * endLevel, first.claims, { year: endYear, level: endLevel, years: (months - n) / 12, inflation })
  const list = phases(after, o.first, months, inflation)
  return {
    who, at, months, steady, plan, level: flow.level, first: real(first, facts.level), second: real(second, endLevel), age: facts.age, endYear, phases: list,
    now: list.findLast(p => p.from <= at), before: list.findLast(p => p.from < at), last: list.at(-1), left: (liquid - first.cost) / facts.level,
    chances: (seed, n) => randomPaths(flow, spend, wealth, options, { seed, n }),
  }
}
