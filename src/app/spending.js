/**
 * Van losse af- en bijschrijvingen naar uitgaven per maand. Pure functies; de invoer blijft in het geheugen en wordt nooit bewaard.
 * De app doet een voorstel per tegenpartij; grote of onduidelijke posten kiest de gebruiker zelf (guess = null).
 */
export const CHOICES = { fixed: 'Vaste last', living: 'Gewone uitgave', once: 'Eenmalig', skip: 'Telt niet mee' }
/** Vanaf dit bedrag per jaar vraagt de app het na; vanaf BIG ook bij één gewone betaling. */
export const ASK = 500, BIG = 1000, SHOW = 250
const DAY = 864e5, MONTH_DAYS = 365.25 / 12

const OWN = /spaarrekening|\bsparen\b|beleggingsrek|savings account/i
const FIXED = /verzeker|zorgverz|\bvgz\b|\bcz\b|menzis|zilveren kruis|energie|eneco|essent|vattenfall|greenchoice|waterschap|brabant water|vitens|evides|gemeente|belastingsamenwerking|hypothe|woningstichting|\bhuur\b|\bkpn\b|ziggo|odido|vodafone/i
const HOME = /hypothe|woningstichting|woningcorporatie|\bhuur\b|obvion|florius|\bmunt\b/i
const CARD = /int card services|international card|creditcard|\bics\b/i
/** Bij deze codes hoort het rekeningnummer bij de ontvanger zelf en niet bij een betaaldienst. */
const DIRECT = new Set(['IC', 'GT', 'OV', 'PO', 'VZ', 'ST'])

/** Dezelfde winkel heeft per filiaal of kassa een andere omschrijving; de eerste twee woorden volstaan. */
function keyOf(t) {
  if (t.other && DIRECT.has(t.code)) return 'r:' + t.other
  const name = t.name.toLowerCase().replace(/ via .*/, '').replace(/^(ccv|bck|zettle|sumup|sq|mollie|pay\.?nl)[*_ ]+/, '')
  return 'n:' + (name.replace(/[^\p{L}&]+/gu, ' ').trim().split(' ').slice(0, 2).join(' ') || name.trim())
}
const days = date => Date.parse(date) / DAY

/** Overlappende bestanden van dezelfde rekening: een regel telt zo vaak als hij in één bestand hooguit voorkomt. */
function merge(files) {
  const most = new Map()
  for (const rows of files) {
    const here = new Map()
    for (const t of rows) {
      const id = JSON.stringify([t.account, t.date, t.name, t.other, t.out, t.amount, t.balance, t.note])
      here.set(id, [...(here.get(id) ?? []), t])
    }
    for (const [id, list] of here) if (list.length > (most.get(id)?.length ?? 0)) most.set(id, list)
  }
  return [...most.values()].flat()
}

/** Sluit het saldo aan? null als dat niet te zeggen is. */
function balanced(rows) {
  if (rows.length < 2 || rows.some(t => t.balance === null) || rows[0].date === rows.at(-1).date) return null
  const list = rows[0].date > rows.at(-1).date ? [...rows].reverse() : rows
  const moved = list.slice(1).reduce((s, t) => s + (t.out ? -t.amount : t.amount), 0)
  return Math.abs(list[0].balance + moved - list.at(-1).balance) < 0.015
}

/** files = per bestand de regels van readIng (één rekening per bestand of meer). */
export function analyse(files) {
  const rows = merge(files), accounts = [...new Set(rows.map(t => t.account))], own = new Set(accounts), span = new Map()
  for (const a of accounts) {
    // aaneengesloten perioden; een gat tussen twee bestanden telt niet als maanden zonder uitgaven
    const parts = files.map(f => f.filter(t => t.account === a).map(t => t.date).sort()).filter(d => d.length).map(d => [days(d[0]), days(d.at(-1)) + 1]).sort((x, y) => x[0] - y[0])
    let total = 0, end = -Infinity
    for (const [from, to] of parts) {
      const start = from - end <= 5 ? end : Math.max(from, end)
      total += Math.max(0, to - start)
      end = Math.max(end, to)
    }
    const exact = total / MONTH_DAYS, whole = Math.round(exact)
    span.set(a, Math.max(1, Math.abs(exact - whole) < 0.2 ? whole : exact))
  }
  const groups = new Map()
  for (const t of rows) {
    const key = keyOf(t), g = groups.get(key) ?? { key, name: t.name.slice(0, 40), count: 0, total: 0, perMonth: 0, months: new Map(), largest: 0, codes: new Set(), internal: false }
    const value = t.out ? t.amount : -t.amount, month = t.date.slice(0, 7)
    g.count++
    g.total += value
    g.perMonth += value / span.get(t.account)
    g.months.set(month, (g.months.get(month) ?? 0) + value)
    g.largest = Math.max(g.largest, value)
    g.codes.add(t.code)
    if (own.has(t.other) || OWN.test(t.name)) g.internal = true
    g.card ||= CARD.test(t.name)
    groups.set(key, g)
  }
  const all = [...groups.values()].sort((a, b) => b.total - a.total), out = all.filter(g => g.total > 0.005)
  for (const g of out) Object.assign(g, guess(g))
  const dates = rows.map(t => t.date).sort()
  return {
    accounts: accounts.length, count: rows.length, from: dates[0], to: dates.at(-1), months: Math.min(...span.values()), groups: out,
    income: all.filter(g => g.total < -0.005 && !g.internal).reverse(),
    hasIncome: rows.some(t => !t.out), balanced: files.map(f => accounts.some(a => balanced(f.filter(t => t.account === a)) === false)).every(x => !x),
    cash: rows.filter(t => t.out && t.code === 'GM').reduce((s, t) => s + t.amount, 0), card: out.filter(g => g.card).reduce((s, g) => s + g.total, 0),
  }
}

/** Voorstel: {guess, why}. guess null = de gebruiker moet kiezen. */
function guess(g) {
  const yearly = g.perMonth * 12, transfer = g.codes.has('GT') || g.codes.has('OV')
  if (g.internal) return { guess: 'skip', why: 'eigen rekening of sparen' }
  if (yearly >= ASK && transfer && !FIXED.test(g.name)) return { guess: null, why: 'overboeking: naar jezelf, een ander of een bedrijf?' }
  if (g.largest >= BIG && g.months.size <= 2 && !FIXED.test(g.name)) return { guess: null, why: 'grote betaling: eenmalig of vaker?' }
  if (FIXED.test(g.name) || (g.codes.has('IC') && g.months.size >= 6 && !g.card)) return { guess: 'fixed', why: 'herkend als vaste last' }
  return { guess: 'living', why: g.card ? 'creditcard: wat erachter zit is niet te zien' : '' }
}

const median = list => { const s = [...list].sort((a, b) => a - b), k = s.length >> 1; return s.length % 2 ? s[k] : (s[k - 1] + s[k]) / 2 }

/** Tel op met de keuzes van de gebruiker ({key: keuze}); open = posten die nog gekozen moeten worden. */
export function summarise(model, choices = {}) {
  const sums = { fixed: 0, living: 0, once: 0, skip: 0 }, months = new Map(), open = []
  for (const g of model.groups) {
    const choice = choices[g.key] ?? g.guess
    if (!choice) { open.push(g); continue }
    sums[choice] += choice === 'once' || choice === 'skip' ? g.total : g.perMonth
    if (choice === 'fixed' || choice === 'living') for (const [m, v] of g.months) months.set(m, (months.get(m) ?? 0) + v)
  }
  const list = [...months.values()], mean = list.reduce((t, v) => t + v, 0) / (list.length || 1), middle = list.length ? median(list) : 0
  // scheve verdeling = een paar dure maanden bepalen het gemiddelde: grotere onzekerheid
  const margin = Math.min(30, Math.max(10, mean > 0 ? Math.round(100 * Math.abs(mean - middle) / mean) : 10))
  return { ...sums, open, openPerMonth: open.reduce((t, g) => t + g.perMonth, 0), margin, median: middle }
}

/** Waarop de uitkomst rust: [{bad, text}]. */
export function quality(model) {
  const out = [], add = (text, bad = true) => out.push({ text, bad })
  if (model.months < 11.5) add(`Het bestand beslaat ${Math.round(model.months)} ${Math.round(model.months) === 1 ? 'maand' : 'maanden'}. Vakanties en jaarrekeningen kunnen ontbreken; neem liefst een heel jaar.`)
  else if (model.months < 23.5) add('Er is ongeveer één jaar bekend. Een tweede jaar laat zien wat echt elk jaar terugkomt.', false)
  if (!model.hasIncome) add('Er staan alleen afschrijvingen in. Terugbetalingen en inkomsten ontbreken, dus de uitgaven kunnen te hoog zijn.')
  else if (!model.balanced) add('Het saldo sluit niet aan. Er ontbreken waarschijnlijk regels.')
  if (model.accounts === 1) add('Dit is één rekening. Betaal je ook van een andere rekening, lees die dan ook in.', false)
  const unknown = model.groups.filter(g => g.guess === 'living' && !g.card).reduce((t, g) => t + g.perMonth, 0), all = model.groups.filter(g => g.guess !== 'skip').reduce((t, g) => t + g.perMonth, 0)
  if (unknown > 0) add(`${Math.round(100 * unknown / all)}% van het bedrag telt als gewone uitgave omdat de app er geen vaste last in herkent. Kijk de grootste na.`, false)
  if (!model.groups.some(g => HOME.test(g.name))) add('Er is geen huur of hypotheek herkend. Betaal je die van een andere rekening, tel haar dan zelf op bij de vaste lasten.', false)
  if (model.card > 0) add('Betalingen met de creditcard zijn één bedrag. Wat je ermee kocht is niet te zien.', false)
  return out
}
