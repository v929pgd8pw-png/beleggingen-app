/**
 * Import van de Auréus-rapportage (PDF). Puur: bytes erin, standen, historie en meldingen eruit.
 * Naam en adres uit het rapport komen nooit in het resultaat. Alle tekst is onvertrouwd.
 */
import { extractPdf, toRows, PdfError } from './pdf.js'
import { ImportError } from './degiro.js'

const HINT = 'Kies de PDF-rapportage die je van Auréus hebt ontvangen ("Rapportage over de periode …").'
const MONTHS = ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december']
const SHORT = ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec']
const CATEGORIES = /^(Aandelen|Obligaties|Alternatieve beleggingen|Liquiditeiten|Grondstoffen|Overige beleggingen|Derivaten)$/i
const SYMBOLS = { '€': 'EUR', '$': 'USD', '£': 'GBP', '¥': 'JPY', 'C$': 'CAD', 'CF': 'CHF', 'CHF': 'CHF', 'D': 'DKK', 'DK': 'DKK', 'DKK': 'DKK' }
const CODES = { 'amerikaanse dollar': 'USD', 'zwitserse frank': 'CHF', 'pond sterling': 'GBP', 'japanse yen': 'JPY', 'canadese dollar': 'CAD', 'deense kroon': 'DKK', 'zweedse kroon': 'SEK', 'noorse kroon': 'NOK', 'hongkong dollar': 'HKD', 'australische dollar': 'AUD' }

const norm = s => s.replace(/\s+/g, ' ').trim()
const texts = row => row.cells.map(c => norm(c.text))
const number = s => /^-?(\d{1,3}(\.\d{3})+|\d+)(,\d+)?$/.test(s = (s ?? '').trim()) ? Number(s.replaceAll('.', '').replace(',', '.')) : null
const percent = s => { const n = number((s ?? '').replace('%', '')); return n === null ? null : n / 100 }
const cents = x => Math.round(x * 100)
const sum = list => list.reduce((a, b) => a + b, 0)
const right = c => c.x + c.w
/** De kolom waarvan de rechterrand het dichtst bij die van de cel ligt (cijfers zijn rechts uitgelijnd). */
const nearest = (cell, columns) => columns.reduce((best, c) => Math.abs(right(cell) - c.right) < Math.abs(right(cell) - best.right) ? c : best)

function dutchDate(s) {
  const m = /(\d{1,2}) ([a-z]+) (\d{4})/i.exec(s || '')
  const month = m ? MONTHS.indexOf(m[2].toLowerCase()) + 1 : 0
  return month ? `${m[3]}-${String(month).padStart(2, '0')}-${m[1].padStart(2, '0')}` : null
}
const shortDate = s => {
  const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(s || '')
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null
}

/** Pagina's samennemen per titel, zonder kop en voettekst. */
function sectionsOf(pages) {
  const sections = new Map()
  for (const rows of pages) {
    if (!rows.length) continue
    const title = norm(rows[0].cells[0].text)
    const foot = rows.findIndex(r => r.cells.some(c => /^\d{6,12}\s*-\s|^Productiedatum/.test(c.text)))
    const body = rows.slice(1, foot < 0 ? rows.length : foot).filter(r => !/^(Rapportagedatum|Verslagperiode \d)/.test(r.cells[0].text))
    if (!sections.has(title)) sections.set(title, [])
    sections.get(title).push(body)
  }
  return sections
}

// ---- historie per maand en per jaar ----
function periods(rows, label, issue) {
  const out = []
  for (const row of rows) {
    const [first, ...rest] = texts(row)
    const key = label(first)
    if (!key || rest.length < 4) continue
    const v = rest.map(number)
    if (v.length !== 7 || v.includes(null)) { issue('blokkerend', 'regel', `Regel voor ${first} kan niet worden gelezen.`); continue }
    const [begin, deposits, withdrawals, result, end, twr, cumulative] = v
    out.push({ ...key, begin, deposits, withdrawals, result, end, twr: twr / 100, twrCumulative: cumulative / 100 })
  }
  return out
}
const monthKey = s => {
  const m = /^(\d{4}) ([a-z]+)$/i.exec(s)
  const month = m ? MONTHS.indexOf(m[2].toLowerCase()) + 1 : 0
  return month ? { month: `${m[1]}-${String(month).padStart(2, '0')}` } : null
}
const yearKey = s => /^\d{4}$/.test(s) ? { year: Number(s) } : null

function checkHistory(months, years, issue) {
  for (const p of [...months, ...years]) {
    if (cents(p.begin) + cents(p.deposits) - Math.abs(cents(p.withdrawals)) + cents(p.result) !== cents(p.end))
      issue('blokkerend', 'aansluiting', `Begin, stortingen, onttrekkingen en resultaat sluiten niet aan op de eindwaarde (${p.month || p.year}).`)
  }
  for (let i = 1; i < months.length; i++)
    if (cents(months[i].begin) !== cents(months[i - 1].end))
      issue('blokkerend', 'keten', `De beginwaarde van ${months[i].month} is niet de eindwaarde van de maand ervoor.`)
  const month = months.at(-1), year = years.at(-1)
  if (month && year && month.month.startsWith(String(year.year)) && cents(month.end) !== cents(year.end))
    issue('blokkerend', 'keten', 'De laatste maand en het laatste jaar eindigen niet op dezelfde waarde.')
}

// ---- portefeuilleoverzicht (hoofdoverzicht en per fonds) ----
const COLUMNS = ['quantity', 'currency', 'beginPrice', 'beginValue', 'priceResult', 'income', 'resultPct', 'price', 'value', 'weight']

function holdings(pages, where, issue, main = false) {
  const lines = [], stack = []
  let columns = null, total = null
  const rounding = (a, b, n) => Math.abs(a - b) <= 0.5 * (n + 1) + 1e-9
  scan: for (const rows of pages) {
    let body = false
    for (const row of rows) {
      const head = texts(row)
      if (head[0] === 'Categorie/Effect') {
        if (head.length !== COLUMNS.length + 1) issue('blokkerend', 'kolommen', `Onverwachte kolommen in ${where}.`)
        else { columns = row.cells.slice(1).map((c, i) => ({ key: COLUMNS[i], right: right(c) })); body = true }
        continue
      }
      const [first, ...rest] = row.cells
      if (!body || first.x > 100 || head[0].startsWith('in ')) continue
      const label = head[0], v = {}
      for (const cell of rest) v[nearest(cell, columns).key] = cell.text.trim()
      const value = number(v.value)
      if (/^Totale actuele waarde/i.test(label)) { total = value; break scan }
      if (/^Subtotaal /i.test(label)) {
        const name = label.slice(10).toLowerCase()
        const i = stack.findLastIndex(f => f.name.toLowerCase() === name)
        if (i < 0) { issue('waarschuwing', 'subtotaal', `Subtotaal zonder kop in ${where}: ${label}.`); continue }
        const part = lines.slice(stack[i].start)
        if (value !== null && !rounding(sum(part.map(l => l.value)), value, part.length))
          issue('blokkerend', 'subtotaal', `De posities tellen niet op tot "${label}" in ${where}.`)
        stack.length = i
      } else if (!rest.length) {
        if (CATEGORIES.test(label)) stack.length = 0
        stack.push({ name: label, start: lines.length })
      } else {
        const category = stack[0]?.name ?? null
        const cash = /^Liquiditeiten$/i.test(category) || /rekening/i.test(label)
        // een verkochte positie heeft alleen nog een beginwaarde
        if (value === null) continue
        const currency = (cash && /([A-Z]{3})$/.exec(label)?.[1]) || (Object.hasOwn(SYMBOLS, v.currency) ? SYMBOLS[v.currency] : v.currency ?? null)
        if (currency && !/^[A-Z]{3}$/.test(currency)) issue('waarschuwing', 'valuta', `Onbekende valuta bij ${label}.`)
        const quantity = number(v.quantity), price = number(v.price)
        if (!cash && (quantity === null || price === null)) issue('waarschuwing', 'regel', `Aantal of koers ontbreekt bij ${label}.`)
        lines.push({
          name: label, category, sub: stack.length > 1 ? stack.at(-1).name : null, group: stack.length > 1 ? stack[1].name : null,
          quantity, currency, price, value, weight: percent(v.weight), cash,
          ...(main && !cash ? { begin: number(v.beginValue), gain: number(v.priceResult), income: number(v.income) } : {}),
        })
      }
    }
  }
  if (total === null) issue('blokkerend', 'totaal', `Het totaal ontbreekt in ${where}.`)
  else if (!rounding(sum(lines.map(l => l.value)), total, lines.length))
    issue('blokkerend', 'totaal', `De posities tellen niet op tot het totaal in ${where}.`)
  checkWeights(lines, where, issue, 0.0005)
  return { lines, total }
}

function checkWeights(list, where, issue, step) {
  if (list.length && Math.abs(sum(list.map(l => l.weight ?? 0)) - 1) > step * list.length + 0.001)
    issue('blokkerend', 'weging', `De wegingen in ${where} tellen niet op tot 100%.`)
}

// ---- allocaties aandelen: twee tabellen naast elkaar ----
function allocations(pages, issue) {
  const regions = [], sectors = []
  let index = null
  for (const rows of pages) {
    let split = null, sides = []
    for (const row of rows) {
      for (const c of row.cells) index ??= /^Gehanteerde index voor aandelen:\s*(.+)$/.exec(norm(c.text))?.[1] ?? null
      const sector = row.cells.find(c => norm(c.text) === 'Beleggingssector')
      if (sector && row.cells.some(c => norm(c.text) === 'Regio')) {
        split = sector.x - 5
        sides = [[regions, row.cells.filter(c => c.x < split)], [sectors, row.cells.filter(c => c.x >= split)]]
          .map(([list, head]) => ({ list, done: false, columns: head.slice(1, 4).map((c, i) => ({ key: ['weight', 'indexWeight', 'difference'][i], right: right(c) })) }))
        continue
      }
      sides.forEach((side, i) => {
        const [first, ...rest] = row.cells.filter(c => (c.x < split) === (i === 0))
        if (side.done || !first || !rest.length || side.columns.length < 3) return
        const name = norm(first.text), v = {}
        for (const cell of rest) v[nearest(cell, side.columns).key] = percent(cell.text)
        if (name === 'Totaal') side.done = true
        else if ('weight' in v || 'indexWeight' in v) side.list.push({ name, weight: v.weight ?? 0, indexWeight: v.indexWeight ?? null })
      })
    }
  }
  checkWeights(regions, 'de regioverdeling', issue, 0.00005)
  checkWeights(sectors, 'de sectorverdeling', issue, 0.00005)
  return { regions, sectors, index }
}

/** Tabel met naam, twee waarden en performance, onder een kop met twee datums. */
function comparison(pages, title) {
  const out = []
  for (const rows of pages) {
    let dates = null
    for (const row of rows) {
      const t = texts(row)
      if (t[0] === title) dates = [shortDate(t[1]), shortDate(t[2])]
      else if (dates && t.length === 4) {
        const [start, end, performance] = [number(t[1]), number(t[2]), percent(t[3])]
        if (start !== null && end !== null) out.push({ name: t[0], start, end, performance, startDate: dates[0], endDate: dates[1] })
        else dates = null
      } else dates = null
    }
  }
  return out
}

// ---- kosten ----
function costsOf(mutations, contribution, issue) {
  const keys = { bank: 'Bankkosten', management: 'Beheervergoeding', interest: 'Rente' }
  const costs = { bank: null, management: null, interest: null }
  if (mutations) {
    let sides = null
    for (const row of mutations.flat()) {
      const debit = row.cells.find(c => norm(c.text) === 'Debet'), credit = row.cells.find(c => norm(c.text) === 'Credit')
      if (debit && credit) sides = [{ sign: 1, right: right(debit) }, { sign: -1, right: right(credit) }]
      for (const [key, name] of Object.entries(keys)) {
        const i = row.cells.findIndex(c => norm(c.text) === `Totaal ${name}`)
        const cell = i < 0 ? null : row.cells[i + 1]
        if (cell && sides && number(cell.text) !== null) costs[key] = nearest(cell, sides).sign * number(cell.text)
      }
    }
    for (const key in costs) costs[key] ??= 0
    return costs
  }
  // zonder mutatieoverzicht: de afgeronde bedragen uit "Bijdrage in het resultaat"
  const labels = { bank: 'Bankkosten', management: 'Beheervergoeding', interest: 'Rente (spaar)rekeningen' }
  for (const row of contribution?.flat() ?? []) {
    const t = texts(row)
    for (const [key, name] of Object.entries(labels)) {
      const n = t[0] === name && t.length > 1 ? number(t.at(-1)) : null
      if (n !== null) costs[key] = 0 - n
    }
  }
  if (Object.values(costs).includes(null)) issue('waarschuwing', 'ontbreekt', 'De kosten staan niet (volledig) in dit rapport.')
  return costs
}

export async function importAureus(bytes) {
  let pages
  try { pages = (await extractPdf(bytes)).map(items => toRows(items)) }
  catch (e) {
    if (e instanceof PdfError) throw new ImportError(e.code, e.message)
    throw e
  }
  const all = pages.flat().flatMap(r => r.cells.map(c => norm(c.text)))
  const find = re => { for (const t of all) { const m = re.exec(t); if (m) return m[1] } return null }
  const asOf = dutchDate(find(/(?:Rapportagedatum:|Rapportage per)\s*(.+)$/))
  if (!asOf || !all.some(t => /Aur[eé]us/i.test(t))) throw new ImportError('niet_aureus', `Dit is geen rapportage van Auréus. ${HINT}`)

  const issues = []
  const issue = (severity, code, message) => issues.push({ severity, code, message })
  const sections = sectionsOf(pages)
  const section = (title, what) => {
    const s = sections.get(title)
    if (!s && what) issue('waarschuwing', 'ontbreekt', `${what} ontbreekt in dit rapport.`)
    return s ?? null
  }

  const months = periods(section('Beleggingsresultaat lopend jaar', 'Het overzicht per maand')?.flat() ?? [], monthKey, issue)
  const history = section('Historisch rendement vanaf aanvang portefeuille', 'Het historisch rendement')?.flat() ?? []
  const years = periods(history, yearKey, issue)
  checkHistory(months, years, issue)
  const startMonth = history.flatMap(texts)
    .map(t => { const m = /^([a-z]{3})-(\d{4})$/.exec(t); return m && SHORT.includes(m[1]) ? { t, n: Number(m[2]) * 12 + SHORT.indexOf(m[1]) } : null })
    .filter(Boolean).sort((a, b) => a.n - b.n)[0]?.t ?? null

  const overview = section('Portefeuilleoverzicht', 'Het portefeuilleoverzicht')
  const main = overview ? holdings(overview, 'het portefeuilleoverzicht', issue, true) : { lines: [], total: null }
  if (!months.length && !main.lines.length) throw new ImportError('onleesbaar', `In dit Auréus-bestand zijn geen standen gevonden. ${HINT}`)

  const funds = []
  for (const [title, rows] of sections) {
    const fund = /^Portefeuilleoverzicht (.+)$/.exec(title)?.[1]
    if (!fund) continue
    const { lines, total } = holdings(rows, fund, issue)
    funds.push([fund, { asOf, total, lines }])
    const low = fund.toLowerCase()
    const same = main.lines.find(p => p.name.toLowerCase() === low) ?? main.lines.find(p => !p.cash && (p.name.toLowerCase().startsWith(low) || low.startsWith(p.name.toLowerCase())))
    if (!same) issue('waarschuwing', 'fonds', `${fund} staat niet in het portefeuilleoverzicht.`)
    else if (total !== null && Math.abs(total - same.value) > 1) issue('blokkerend', 'fonds', `De inhoud van ${fund} sluit niet aan op de waarde in het portefeuilleoverzicht.`)
  }

  const { regions, sectors, index } = allocations(section('Allocaties aandelen', 'De verdeling over regio’s en sectoren') ?? [], issue)
  const currencies = comparison([...sections.values()].flat(), 'Valuta')
    .map(({ name, ...c }) => ({ name, code: Object.hasOwn(CODES, name.toLowerCase()) ? CODES[name.toLowerCase()] : null, ...c }))
  const benchmarks = comparison(overview ?? [], 'Index-vergelijking')
  if (!benchmarks.length) issue('waarschuwing', 'ontbreekt', 'De indexvergelijking ontbreekt in dit rapport.')

  // het maandoverzicht heeft centen; het portefeuilleoverzicht alleen hele euro's
  const exact = months.at(-1)?.end ?? years.at(-1)?.end ?? null
  if (exact !== null && main.total !== null && Math.abs(exact - main.total) > 1)
    issue('blokkerend', 'totaal', 'Het totaal van het portefeuilleoverzicht wijkt af van de eindwaarde in de historie.')

  const period = find(/periode\s+(.+?)\s+(?:t\/m|tot en met)/i)
  return {
    kind: 'aureus',
    account: find(/^(\d{6,12})\s*-\s/) ?? find(/^(\d{6,12})$/),
    periodStart: dutchDate(period) ?? `${asOf.slice(0, 4)}-01-01`,
    asOf,
    total: exact ?? main.total,
    years, months, startMonth,
    positions: main.lines,
    contents: Object.fromEntries(funds),
    costs: costsOf(sections.get('Overzicht mutaties'), sections.get('Bijdrage in het resultaat'), issue),
    regions, sectors, index, currencies, benchmarks,
    issues,
  }
}
