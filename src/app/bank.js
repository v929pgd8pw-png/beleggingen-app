/** Banksaldo's en totaal vermogen. Pure functies; saldo's tellen nooit mee in het rendement. */
import { parseAmount } from './format.js'
import { overview } from './model.js'
import { dayNumber } from '../engine/positions.js'

export const BANK_LIMITS = { accounts: 30, balances: 1000, value: 1e9, rate: 20 }
export const BANK_TYPES = { spaar: 'Spaarrekening', betaal: 'Betaalrekening' }
/** Na zoveel dagen vraagt de app of een saldo nog klopt. Het telt wel mee. */
export const OLD_DAYS = 45

/** Gegevens van vóór 0.7.0 hebben dit onderdeel nog niet. */
export const bankAccounts = data => data.bank ?? []
/** Geld op een beleggingsrekening, uit het bestand van de aanbieder; telt als saldo mee zolang dat aan staat. */
export const cashAccounts = data => data.sources.filter(s => s.cash?.on && s.cash.balances.length)
  .map(s => ({ id: 'geld:' + s.id, name: `Geld bij ${s.name}`, type: 'geld', rate: null, interest: [], balances: s.cash.balances }))
/** Alles wat als saldo in het vermogen meetelt. */
export const moneyAccounts = data => [...bankAccounts(data), ...cashAccounts(data)]
const PART_NAMES = { spaar: 'Spaargeld', betaal: 'Betaalrekeningen', geld: 'Kasgeld' }
export const latestBalance = account => account.balances.at(-1)

/** Als parseAmount, maar rood staan mag en "2.000" is tweeduizend: een saldo heeft geen drie decimalen. */
export function parseBalance(input) {
  const text = String(input ?? '').trim(), minus = /^[-−]/.test(text)
  const plain = (minus ? text.slice(1) : text).replace(/^\s*€\s*/, '').trim()
  const n = parseAmount(/^[1-9]\d{0,2}\.\d{3}$/.test(plain) ? plain.replace('.', '') : plain)
  if (n.error) return n
  if (n.value > BANK_LIMITS.value) return { error: 'Dit bedrag is te hoog.' }
  const value = Math.round(n.value * 100) / 100
  return { value: minus && value ? -value : value }
}

/** Rente in procenten per jaar; leeg = niet ingevuld (null). */
export function parseRate(input) {
  if (!String(input ?? '').trim()) return { value: null }
  const n = parseAmount(input)
  if (n.error) return n
  return n.value > BANK_LIMITS.rate ? { error: `De rente is hooguit ${BANK_LIMITS.rate}%.` } : n
}

const putBalance = (balances, date, value) =>
  [...balances.filter(b => b.date !== date), { date, value }].sort((a, b) => a.date.localeCompare(b.date)).slice(-BANK_LIMITS.balances)

export function addBank(data, { name, type, value, rate = null }, today, newId = () => crypto.randomUUID()) {
  const list = bankAccounts(data), label = String(name ?? '').trim().slice(0, 40)
  if (!label) return { error: 'Vul een naam in.' }
  if (!Object.hasOwn(BANK_TYPES, type)) return { error: 'Kies een soort rekening.' }
  if (list.some(a => a.name.toLowerCase() === label.toLowerCase())) return { error: `Er is al een rekening "${label}". Kies een andere naam of werk die bij.` }
  if (list.length >= BANK_LIMITS.accounts) return { error: `Je kunt hooguit ${BANK_LIMITS.accounts} bankrekeningen bewaren.` }
  return { data: { ...data, bank: [...list, { id: newId(), name: label, type, rate: type === 'spaar' ? rate : null, interest: [], balances: [{ date: today, value }] }] } }
}

/** values: Map van rekening-id naar nieuw saldo. */
export const setBalances = (data, values, today) => ({
  ...data, bank: bankAccounts(data).map(a => values.has(a.id) ? { ...a, balances: putBalance(a.balances, today, values.get(a.id)) } : a),
})
/** Eén saldo van een eerdere datum weghalen; het laatste saldo van een rekening blijft altijd staan. */
export const removeBalance = (data, id, date) => ({
  ...data, bank: bankAccounts(data).map(a => a.id === id && a.balances.length > 1 ? { ...a, balances: a.balances.filter(b => b.date !== date) } : a),
})
/** Ontvangen rente in een afgelopen jaar; null haalt hem weg. */
export const setInterest = (data, id, year, amount) => ({
  ...data, bank: bankAccounts(data).map(a => a.id !== id ? a : {
    ...a, interest: [...(a.interest ?? []).filter(i => i.year !== year), ...(amount === null ? [] : [{ year, amount }])].sort((x, y) => x.year - y.year),
  }),
})
/** rates: Map van rekening-id naar rente (of null). */
export const setRates = (data, rates) => ({ ...data, bank: bankAccounts(data).map(a => rates.has(a.id) ? { ...a, rate: rates.get(a.id) } : a) })
export const removeBank = (data, id) => ({ ...data, bank: bankAccounts(data).filter(a => a.id !== id) })

const total = list => Math.round(list.reduce((t, x) => t + x, 0) * 100) / 100

/** Beleggingen plus saldo's. Een onbekende waarde telt nooit als nul: dan staat de rekening in missing. */
export function wealth(data, today) {
  const accounts = moneyAccounts(data).map(a => ({ id: a.id, name: a.name, type: a.type, ...latestBalance(a) }))
  const sum = type => total(accounts.filter(a => a.type === type).map(a => a.value))
  let invest = null, missing = [], investDate = null
  if (data.sources.length) {
    const o = overview(data, today)
    if (o.combined) ({ value: invest, missing, oldest: investDate } = o.combined.total)
    else if (o.current && !o.blocked && o.value != null) [invest, investDate] = [o.value, o.asOf]
    else missing = [data.sources[0].name]
  }
  const parts = [
    invest != null && { id: 'beleggingen', name: 'Beleggingen', value: invest },
    ...Object.keys(PART_NAMES).filter(t => accounts.some(a => a.type === t)).map(t => ({ id: t, name: PART_NAMES[t], value: sum(t) })),
  ].filter(Boolean)
  const value = parts.length ? total(parts.map(p => p.value)) : null
  const aged = list => list.filter(a => dayNumber(today) - dayNumber(a.date) > OLD_DAYS).map(a => a.name)
  const positive = value > 0 && parts.every(p => p.value >= 0)
  return {
    value, missing, investDate, accounts,
    parts: parts.map(p => ({ ...p, share: positive ? p.value / value : null })),
    old: aged(accounts.filter(a => a.type !== 'geld')), oldCash: aged(accounts.filter(a => a.type === 'geld')),
  }
}

/** Laatste element met date <= dag, uit een op datum gesorteerde lijst. */
const lastUntil = (list, day) => list.findLast(x => x.date <= day) ?? null

/**
 * Vermogen per datum: [{date, invest, bank, total, exact}]. Onbekend is null, nooit 0. Een saldo of waarde geldt tot de
 * volgende; exact = false als er iets geschat of ouder dan OLD_DAYS bij zit. Van beleggingen telt niets ouders mee.
 */
export function wealthHistory(data, today) {
  const accounts = moneyAccounts(data), hasFile = data.sources.length > 0
  if (!accounts.length) return []
  const o = hasFile ? overview(data, today) : null
  const known = (o?.chart ?? []).filter(r => r[1] != null && r[0] <= today).map(r => ({ date: r[0], value: r[1], exact: r[4] }))
  const age = (day, date) => dayNumber(day) - dayNumber(date)
  const investAt = day => {
    if (!hasFile) return { value: 0, exact: true }
    // bij een DEGIRO-rekening begint de reeks bij de eerste transactie: daarvoor was er niets
    if (!o.combined && !o.blocked && o.first && day < o.first) return { value: 0, exact: true }
    const r = lastUntil(known, day)
    return r && age(day, r.date) <= OLD_DAYS ? { value: r.value, exact: r.exact && r.date === day } : null
  }
  const bankAt = day => {
    const list = accounts.map(a => {
      const b = lastUntil(a.balances, day)
      // geld uit een bestand is op elke dag bekend: vóór de eerste storting nul, en tussen twee boekingen gelijk
      if (a.type === 'geld') return { value: b?.value ?? 0, exact: day <= latestBalance(a).date || age(day, latestBalance(a).date) <= OLD_DAYS }
      return b && { value: b.value, exact: age(day, b.date) <= OLD_DAYS }
    })
    return list.includes(null) ? null : { value: total(list.map(b => b.value)), exact: list.every(b => b.exact) }
  }
  const days = [...new Set([...known.map(r => r.date), ...accounts.filter(a => a.type !== 'geld').flatMap(a => a.balances.map(b => b.date)), today])].filter(d => d <= today).sort()
  const rows = days.map(date => {
    const i = investAt(date), b = bankAt(date)
    return { date, invest: i?.value ?? null, bank: b?.value ?? null, total: i && b ? total([i.value, b.value]) : null, exact: !!(i?.exact && b?.exact) }
  })
  // de stand van vandaag is dezelfde als die bovenaan het scherm
  const now = wealth(data, today), last = rows.at(-1)
  if (last && now.value != null && !now.missing.length) Object.assign(last, { invest: total([now.value, -last.bank]), total: now.value, exact: !now.old.length && !now.oldCash.length })
  return rows.filter(r => r.invest != null || r.bank != null)
}

/**
 * Bekende punten voor de grafiek: [dagnummer, waarde, geschat, gat]. Onbekende datums vallen weg; de lijn loopt er
 * gestippeld overheen (gat = true) als er meer dan OLD_DAYS tussen twee bekende punten zit.
 */
export function chartPoints(rows, key, estimated = () => false) {
  const known = rows.filter(r => r[key] != null), day = r => dayNumber(r.date)
  return known.map((r, i) => [day(r), r[key], estimated(r), i > 0 && day(r) - day(known[i - 1]) > OLD_DAYS])
}
