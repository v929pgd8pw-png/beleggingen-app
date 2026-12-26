/**
 * Schenkdoelen: een kind houdt in een bepaald jaar een bedrag over; welke manier van schenken kost de minste belasting? Pure functies.
 * Bedragen in koopkracht van nu. Eén schenkmoment per kalenderjaar, zoals in gift.js. Alles wat een kind in een jaar krijgt telt samen.
 */
import { giftExemption, giftTax } from './gift.js'

export const GOAL_LIMITS = { goals: 20, name: 40 }
export const PURPOSES = { free: 'Vrij te besteden (huis, verbouwing, auto)', study: 'Dure studie (minstens € 20.000 per jaar)' }
/** lump = alles in het doeljaar, spread = elk jaar een deel; + raised = met de eenmalige hogere vrijstelling. */
export const METHODS = ['lump', 'lump-raised', 'spread', 'spread-raised']

/** Zeker 18 tot 40 jaar in januari van dit jaar. In het jaar van de 40e verjaardag hangt het van de datum af: dan niet meegeteld. */
export const mayRaise = (goal, year) => !goal.used && goal.born != null && year - goal.born >= 19 && year - goal.born <= 39

/** Verdeel `total` over de jaren: eerst alle vrijstellingen, de rest gelijk. c = {given, base, start, inflation}. */
function spreadOver(total, years, raisedYear, raised, c) {
  const level = y => Math.pow(1 + c.inflation / 100, y - c.start), kind = y => y === raisedYear ? raised : c.base(y)
  const room = years.map(y => Math.max(0, giftExemption(kind(y), y, c.inflation) / level(y) - c.given(y))), sum = room.reduce((t, v) => t + v, 0)
  const pays = years.map((year, i) => ({ year, amount: total <= sum ? total * room[i] / sum : room[i] + (total - sum) / years.length, raised: year === raisedYear ? raised : null }))
  const due = (y, amount, k) => giftTax(amount * level(y), k, y, c.inflation) / level(y)
  // alleen het verschil dat dit doel maakt, naast wat het kind dat jaar al krijgt
  const tax = pays.reduce((t, p) => t + due(p.year, c.given(p.year) + p.amount, kind(p.year)) - due(p.year, c.given(p.year), c.base(p.year)), 0)
  return { pays: pays.filter(p => p.amount > 0.005), tax, total }
}

/** Zoveel schenken dat het kind na belasting het doelbedrag overhoudt. */
function reach(goal, years, raisedYear, raised, c) {
  const at = total => spreadOver(total, years, raisedYear, raised, c), first = at(goal.amount)
  if (first.tax <= 0.005) return first
  let low = goal.amount, high = goal.amount * 2
  for (let i = 0; i < 60; i++) { const mid = (low + high) / 2, r = at(mid); if (r.total - r.tax < goal.amount) low = mid; else high = mid }
  return at(high)
}

/** Alle manieren die kunnen, de goedkoopste eerst. Bij gelijke belasting: zonder eenmalig recht, dan de minste schenkingen. */
export function goalOptions(goal, c) {
  if (goal.year < c.start || !(goal.amount > 0)) return []
  const years = Array.from({ length: goal.year - c.start + 1 }, (_, i) => c.start + i), raised = goal.purpose === 'study' ? 'study' : 'once'
  const able = c.raised ? [] : years.filter(y => mayRaise(goal, y) && !c.base(y)), list = [], add = (id, ys, y) => list.push({ id, ...reach(goal, ys, y, raised, c) })
  add('lump', [goal.year], null)
  if (able.includes(goal.year)) add('lump-raised', [goal.year], goal.year)
  if (years.length > 1) {
    add('spread', years, null)
    // geld voor een studie moet snel besteed worden: dan zo laat mogelijk
    if (able.length) add('spread-raised', years, raised === 'study' ? able.at(-1) : able[0])
  }
  const rank = x => [Math.round(x.tax), x.id.endsWith('raised') ? 1 : 0, x.pays.length]
  return list.sort((a, b) => { const p = rank(a), q = rank(b), i = p.findIndex((v, k) => v !== q[k]); return i < 0 ? 0 : p[i] - q[i] })
}

/** Eerste jaar waarin dit doel zonder schenkbelasting kan, of null. */
export function freeYear(goal, c) {
  for (let year = c.start; year <= c.start + 60; year++) if (goalOptions({ ...goal, year }, c)[0]?.tax < 0.5) return year
  return null
}

/** Werk de doelen op volgorde uit, naast de vaste schenkingen g. -> [{goal, options, chosen, free} of {goal, problem}] */
export function resolveGoals(goals, g, kids, start, inflation) {
  const extra = new Map(), rights = new Set(g.once > 0 ? Array.from({ length: Math.min(kids, g.big) }, (_, i) => i) : []), onceYear = g.onceYear ?? start
  return goals.map(goal => {
    const { child } = goal
    if (child >= kids) return { goal, problem: 'Dit kind staat niet meer bij Overlijden.' }
    if (goal.year < start) return { goal, problem: 'Dit jaar is voorbij; het doel telt niet mee.' }
    const key = y => `${child}:${y}`
    const c = {
      start, inflation, raised: rights.has(child),
      given: y => (y >= (g.from ?? start) && y <= (g.to ?? Infinity) ? g.yearly ?? 0 : 0) + (y === onceYear ? g.once ?? 0 : 0) + (extra.get(key(y))?.amount ?? 0),
      base: y => extra.get(key(y))?.raised || (g.once > 0 && y === onceYear && child < g.big),
    }
    const options = goalOptions(goal, c)
    if (!options.length) return { goal, problem: 'Vul een bedrag in.' }
    const chosen = options.find(x => x.id === goal.method) ?? options[0], free = options[0].tax < 0.5 ? null : freeYear(goal, c)
    for (const p of chosen.pays) { const old = extra.get(key(p.year)); extra.set(key(p.year), { amount: (old?.amount ?? 0) + p.amount, raised: p.raised ?? old?.raised ?? null }) }
    if (chosen.pays.some(p => p.raised)) rights.add(child)
    return { goal, options, chosen, free, blocked: c.raised }
  })
}
