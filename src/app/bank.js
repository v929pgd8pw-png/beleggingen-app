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
  return { data: { ...data, bank: [...list, { id: newId(), name: label, type, rate: type === 'spaar' ? rate : null, balances: [{ date: today, value }] }] } }
}

/** values: Map van rekening-id naar nieuw saldo. */
export const setBalances = (data, values, today) => ({
  ...data, bank: bankAccounts(data).map(a => values.has(a.id) ? { ...a, balances: putBalance(a.balances, today, values.get(a.id)) } : a),
})
/** rates: Map van rekening-id naar rente (of null). */
export const setRates = (data, rates) => ({ ...data, bank: bankAccounts(data).map(a => rates.has(a.id) ? { ...a, rate: rates.get(a.id) } : a) })
export const removeBank = (data, id) => ({ ...data, bank: bankAccounts(data).filter(a => a.id !== id) })

const total = list => Math.round(list.reduce((t, x) => t + x, 0) * 100) / 100

/** Beleggingen plus saldo's. Een onbekende waarde telt nooit als nul: dan staat de rekening in missing. */
export function wealth(data, today) {
  const accounts = bankAccounts(data).map(a => ({ id: a.id, name: a.name, type: a.type, ...latestBalance(a) }))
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
    ...Object.keys(BANK_TYPES).filter(t => accounts.some(a => a.type === t)).map(t => ({ id: t, name: t === 'spaar' ? 'Spaargeld' : 'Betaalrekeningen', value: sum(t) })),
  ].filter(Boolean)
  const value = parts.length ? total(parts.map(p => p.value)) : null
  const positive = value > 0 && parts.every(p => p.value >= 0)
  return {
    value, missing, investDate, accounts,
    parts: parts.map(p => ({ ...p, share: positive ? p.value / value : null })),
    old: accounts.filter(a => dayNumber(today) - dayNumber(a.date) > OLD_DAYS).map(a => a.name),
  }
}
