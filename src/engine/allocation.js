/**
 * Streefgewichten en de volgende aankoop. Alleen kopen, nooit verkopen. Geld wordt in hele centen gerekend.
 * Groep: {id, naam, streef (%), isins: [], voorkeur: isin of ''}.
 * Positie: {isin, quantity, price (euro per stuk), priceDate}. Een positie met quantity 0 levert alleen een koers.
 * managed: true = beheerd door een vermogensbeheerder; telt mee maar wordt nooit als aankoop voorgesteld.
 */
import { dayNumber, MAX_AGE_DAYS } from './positions.js'

export function validateGroups(groups, exclude = []) {
  if (!Array.isArray(groups)) return ['De groepen ontbreken.']
  if (!groups.length) return []
  const errors = [], ids = new Set(), isins = new Set()
  if (groups.length > 20) errors.push('Maximaal 20 groepen.')
  for (const g of groups) {
    if (!g || typeof g !== 'object') { errors.push('Ongeldige groep.'); continue }
    const name = typeof g.naam === 'string' ? g.naam.trim() : ''
    const label = name || 'zonder naam'
    if (typeof g.id !== 'string' || !g.id || ids.has(g.id)) errors.push(`Groep ${label}: ontbrekend of dubbel id.`)
    ids.add(g.id)
    if (!name || name.length > 40) errors.push(`Groep ${label}: de naam moet 1 tot 40 tekens zijn.`)
    if (typeof g.streef !== 'number' || !Number.isFinite(g.streef) || g.streef < 0 || g.streef > 100) errors.push(`Groep ${label}: het streefgewicht moet tussen 0 en 100 liggen.`)
    if (!Array.isArray(g.isins)) { errors.push(`Groep ${label}: de lijst met fondsen ontbreekt.`); continue }
    for (const isin of g.isins) {
      if (isins.has(isin)) errors.push(`${isin} staat in meer dan één groep.`)
      if (exclude.includes(isin)) errors.push(`${isin} staat ook op "niet meetellen".`)
      isins.add(isin)
    }
    if (g.voorkeur && !g.isins.includes(g.voorkeur)) errors.push(`Groep ${label}: de voorkeur staat niet in de groep.`)
  }
  const total = groups.reduce((s, g) => s + (Number.isFinite(g?.streef) ? g.streef : 0), 0)
  if (Math.abs(total - 100) > 0.01 + 1e-9) errors.push(`De streefgewichten tellen op tot ${Math.round(total * 100) / 100}%, niet tot 100%.`)
  return errors
}

export function nextPurchase(positions, groups, { inleg = 0, minOrder = 0, today, exclude = [] } = {}) {
  const empty = (status, extra = {}) => ({ status, top: null, groups: [], leftover: inleg, unassigned: [], withoutPrice: [], ...extra })
  if (Array.isArray(groups) && !groups.length) return empty('niet ingesteld')
  const errors = validateGroups(groups, exclude)
  if (!Number.isFinite(inleg) || inleg < 0 || !Number.isFinite(minOrder) || minOrder < 0) errors.push('Inleg en minimumorder moeten 0 of hoger zijn.')
  if (errors.length) return empty('ongeldige instellingen', { errors })

  const budget = Math.floor(inleg * 100 + 1e-6), min = Math.ceil(minOrder * 100 - 1e-6)
  const now = dayNumber(today)
  const info = new Map(positions.map(p => [p.isin, {
    ...p, known: p.price > 0, fresh: p.price > 0 && !!p.priceDate && (p.managed ? !!p.current : now - dayNumber(p.priceDate) <= MAX_AGE_DAYS),
  }]))
  const included = [...info.values()].filter(p => !exclude.includes(p.isin))
  const held = included.filter(p => p.quantity > 0)
  const withoutPrice = held.filter(p => !p.fresh).map(p => p.isin)
  const unassigned = held.filter(p => !groups.some(g => g.isins.includes(p.isin))).map(p => p.isin)
  // zonder enige koers is de waarde onbekend; dan is elk advies gokwerk
  // niet ingedeelde posities tellen niet mee in de basis: anders lijken alle groepen te klein
  const assigned = held.filter(p => !unassigned.includes(p.isin))
  if (assigned.some(p => !p.known)) return empty('waarde onbekend', { unassigned, withoutPrice })

  const valueOf = p => Math.round(p.quantity * p.price * 100)
  const total = assigned.reduce((s, p) => s + valueOf(p), 0)
  const target = total + budget
  const list = groups.map(g => {
    const value = held.filter(p => g.isins.includes(p.isin)).reduce((s, p) => s + valueOf(p), 0)
    const buyable = g.isins.filter(x => !info.get(x)?.managed), managedOnly = g.isins.length > 0 && !buyable.length
    const isin = buyable.includes(g.voorkeur) ? g.voorkeur : buyable.length === 1 ? buyable[0] : null
    const price = isin ? info.get(isin) : null
    const goal = g.streef / 100 * target
    return {
      id: g.id, naam: g.naam, streef: g.streef, value, goal, gap: Math.max(0, goal - value), isin,
      needsChoice: !isin && buyable.length > 1, managedOnly, price: price?.fresh ? price.price * 100 : null,
      buy: 0, units: null, reason: '',
    }
  })

  // verdelen naar rato van het tekort; te kleine orders vallen af, kleinste eerst
  let open = list.filter(g => g.gap >= 1)
  const split = () => {
    for (const g of list) g.buy = 0
    const all = open.reduce((s, g) => s + g.gap, 0)
    for (const g of open) { g.exactShare = budget * g.gap / all; g.buy = Math.floor(g.exactShare) }
    let rest = budget - open.reduce((s, g) => s + g.buy, 0)
    for (const g of [...open].sort((a, b) => (b.exactShare - b.buy) - (a.exactShare - a.buy))) { if (rest <= 0) break; g.buy++; rest-- }
  }
  if (budget > 0) {
    while (open.length) {
      split()
      const small = open.filter(g => g.buy < min || g.buy <= 0).sort((a, b) => a.buy - b.buy)[0]
      if (!small) break
      small.reason = 'Het bedrag blijft onder de minimumorder.'
      small.buy = 0
      open = open.filter(g => g !== small)
    }
  }

  // hele stuks, naar beneden afgerond
  const cost = (units, price) => Math.round(units * price)
  for (const g of open) {
    if (g.needsChoice) { g.reason = 'Kies zelf welk fonds uit deze groep je koopt.'; continue }
    if (g.managedOnly) { g.reason = 'Deze groep heeft alleen fondsen van je vermogensbeheerder. Voeg zelf een fonds toe om te kopen.'; continue }
    if (!g.isin) { g.reason = 'Er is nog geen fonds aan deze groep gekoppeld.'; continue }
    if (g.price === null) { g.reason = info.get(g.isin)?.known ? `De koers is ouder dan ${MAX_AGE_DAYS} dagen.` : 'Er is geen koers bekend.'; continue }
    let units = Math.floor(g.buy / g.price + 1e-9)
    if (cost(units, g.price) > g.buy) units--
    const amount = cost(units, g.price)
    if (units < 1 || amount < min) {
      g.reason = units < 1 ? 'Het bedrag is te laag om 1 stuk te kopen.' : 'In hele stuks blijft de order onder de minimumorder.'
      g.units = 0; g.buy = 0
    } else { g.units = units; g.buy = amount }
  }

  // restant: telkens 1 stuk (een nieuwe order: genoeg stuks voor de minimumorder) waar dat de afstand
  // tot het streefgewicht het meest verkleint
  const nextUnits = g => g.units || !min ? (g.units || 0) + 1 : Math.max(1, Math.ceil(min / g.price - 1e-9))
  let leftover = budget - list.reduce((s, g) => s + g.buy, 0)
  for (;;) {
    let best = null, gain = 1e-6
    for (const g of list) {
      if (g.price === null || !(g.price >= 1) || g.needsChoice) continue
      const amount = cost(nextUnits(g), g.price)
      if (amount - g.buy > leftover || amount < min) continue
      const better = Math.abs(g.value + g.buy - g.goal) - Math.abs(g.value + amount - g.goal)
      if (better > gain) { gain = better; best = g }
    }
    if (!best) break
    const units = nextUnits(best), amount = cost(units, best.price)
    leftover -= amount - best.buy
    best.units = units
    best.buy = amount
    best.reason = ''
  }

  const after = budget - leftover + total
  const top = list.filter(g => g.buy > 0).sort((a, b) => b.gap - a.gap)[0]
  return {
    status: top ? 'ok' : 'niets te kopen',
    top: top?.id ?? null,
    groups: list.map(g => ({
      id: g.id, naam: g.naam, streef: g.streef,
      now: total ? g.value / total : null,
      target: g.streef / 100,
      after: after ? (g.value + g.buy) / after : null,
      buyAmount: g.buy / 100, units: g.units, isin: g.isin, needsChoice: g.needsChoice, reason: g.reason,
    })),
    leftover: leftover / 100,
    unassigned, withoutPrice,
  }
}
