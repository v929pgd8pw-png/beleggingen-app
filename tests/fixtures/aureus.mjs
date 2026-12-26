/**
 * Maakt een volledig verzonnen rapport in de opmaak van Auréus. Alle namen en bedragen zijn bedacht.
 */
import { deflateSync } from 'node:zlib'

const HEIGHT = 595
const SPECIAL = { '€': 0x80, '£': 0xa3, '¥': 0xa5 }
const winAnsi = s => Buffer.from([...s].map(c => SPECIAL[c] ?? c.charCodeAt(0)))
const escape = s => winAnsi(s).toString('latin1').replace(/[\\()]/g, '\\$&').replace(/[\x80-\xff]/g, c => '\\' + c.charCodeAt(0).toString(8))

/** Alle tekens zijn 500 eenheden breed: bij 8 punten dus 4 punten per teken. */
export const text = (x, y, s) => `BT /F1 8 Tf ${x} ${HEIGHT - y} Td (${escape(s)}) Tj ET`
const right = (edge, y, s) => text(edge - 4 * s.length, y, s)

/**
 * Bouwt een PDF uit inhoudsstromen. `tree` kan de paginaboom vervangen en `trailer` vult de trailer aan.
 */
export function buildPdf(contents, { compress = true, trailer = '', kids, raw = [] } = {}) {
  const objects = []
  const add = body => { objects.push(body); return objects.length }
  const catalog = add('<< /Type /Catalog /Pages 2 0 R >>')
  add('')
  const widths = add(`[${Array(224).fill(500).join(' ')}]`)
  const font = add(`<< /Type /Font /Subtype /TrueType /BaseFont /Proef /FirstChar 32 /LastChar 255 /Widths ${widths} 0 R /Encoding /WinAnsiEncoding >>`)
  const pages = contents.map(content => {
    const data = Buffer.from(content, 'latin1'), packed = compress ? deflateSync(data) : data
    const stream = add(Buffer.concat([
      Buffer.from(`<< ${compress ? '/Filter /FlateDecode ' : ''}/Length ${packed.length} >>\nstream\n`), packed, Buffer.from('\nendstream'),
    ]))
    return add(`<< /Type /Page /Parent 2 0 R /Contents ${stream} 0 R >>`)
  })
  objects[1] = `<< /Type /Pages /Count ${pages.length} /MediaBox [0 0 842 ${HEIGHT}] /Resources << /Font << /F1 ${font} 0 R >> >> /Kids [${kids ?? pages.map(p => `${p} 0 R`).join(' ')}] >>`
  for (const body of raw) add(body)
  const parts = [Buffer.from('%PDF-1.3\n')]
  objects.forEach((body, i) => parts.push(Buffer.from(`${i + 1} 0 obj\n`), Buffer.from(body), Buffer.from('\nendobj\n')))
  parts.push(Buffer.from(`trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R ${trailer}>>\n%%EOF\n`))
  return new Uint8Array(Buffer.concat(parts))
}

// ---- het verzonnen rapport ----
const nl = (n, decimals = 2) => n.toLocaleString('nl-NL', { minimumFractionDigits: decimals, maximumFractionDigits: decimals, useGrouping: 'always' })
const FUND_A = 'Proeffonds Aandelen (Demo)'
const FUND_B = 'Proeffonds Rente'

export function sample() {
  return {
    // [label, begin, stortingen, onttrekkingen, resultaat, eind, maand%, cumulatief%]
    months: [
      ['2031 januari', 10000, 0, 0, 150.25, 10150.25, 1.5, 1.5],
      ['2031 februari', 10150.25, 500, 200, -400.5, 10049.75, -3.9, -2.46],
      ['2031 maart', 10049.75, 0, 0, 75, 10124.75, 0.75, -1.73],
    ],
    years: [
      ['2029', 0, 9000, 0, 500, 9500, 5.56, 5.56],
      ['2030', 9500, 1000, 300, -200, 10000, -2, 3.45],
      ['2031', 10000, 500, 200, -175.25, 10124.75, -1.73, 1.66],
    ],
    total: 10125,
    positions: [
      ['Aandelen', 'Actief', [{ name: FUND_A, quantity: 512.345, price: 11.71, value: 6000, weight: 59.3 }]],
      ['Obligaties', 'Staats / Supranationaal', [{ name: FUND_B, quantity: 300.5, price: 10.03, value: 3000, weight: 29.6 }]],
      ['Alternatieve beleggingen', 'Direct Vastgoed', [{ name: 'Los Fonds 2', quantity: 10.125, price: 98.77, value: 1000, weight: 9.9 }]],
      ['Liquiditeiten', null, [{ name: 'Effectenrekening  99999999EUR', value: 125, weight: 1.2, cash: true }]],
    ],
    fundTotals: { a: 6000, b: 3000 },
    regions: [['Europa', 40, 30], ['Noord Amerika', 55.5, 65], ['Overige', 4.5, 5]],
    sectors: [['IT', 60, 30], ['Gezondheidszorg', 40, 70]],
  }
}

function monthPage(title, label, rows, asOf) {
  const out = [text(20, 40, title), text(20, 54, `Rapportagedatum: ${asOf}`), text(20, 85, label)]
  rows.forEach(([name, ...v], i) => {
    const y = 100 + 12 * i
    out.push(text(20, y, name), ...v.map((n, j) => right(210 + 95 * j, y, nl(n))))
  })
  return out
}

const EDGES = [264, 295, 351, 422, 502, 573, 629, 694, 765, 816]
const HEADERS = ['Aantal', 'Valuta', 'Koers', 'Portefeuille', 'Koersresultaat', 'Rente / Dividend', 'Resultaat in', 'Koers', 'Portefeuille', 'in % van']

function tablePage(title, asOf, rows, extra = []) {
  const out = [
    text(20, 40, title), text(20, 54, `Rapportagedatum: ${asOf}`),
    text(20, 96, 'Categorie/Effect'), ...HEADERS.map((h, i) => right(EDGES[i], 96, h)),
    right(422, 108, 'in EUR'), right(765, 108, 'in EUR'),
  ]
  rows.forEach((row, i) => {
    const y = 130 + 12 * i
    out.push(text(20, y, row[0]), ...Object.entries(row[1] ?? {}).map(([col, s]) => right(EDGES[col], y, s)))
  })
  return [...out, ...extra, text(20, 561, '99999999 - T. Testpersoon'), text(419, 570, '1'), text(20, 574, 'Productiedatum 09 april 2031')]
}

// kolomnummers: 0 aantal, 1 valuta, 4 koersresultaat, 5 rente, 7 koers, 8 waarde, 9 weging
const line = p => ['  ' + p.name, p.cash ? { 1: '€', 8: nl(p.value, 0), 9: nl(p.weight, 1) }
  : { 0: nl(p.quantity, 3), 1: p.currency ?? '€', 2: nl(p.price), 3: nl(p.begin ?? p.value - (p.result ?? -12), 0), 4: nl(p.result ?? -12, 0), ...(p.income ? { 5: nl(p.income, 0) } : {}), 7: nl(p.price), 8: nl(p.value, 0), 9: nl(p.weight, 1) }]
const subtotal = (name, value) => [`Subtotaal ${name}`, { 4: '-12', 8: nl(value, 0) }]
const totalRow = value => ['Totale actuele waarde portefeuille', { 8: nl(value, 0), 9: '100,0' }]

/**
 * `edit(data)` past de cijfers aan; `without` laat onderdelen weg:
 * 'months', 'history', 'allocations', 'fundA', 'fundB', 'currencies', 'mutations', 'benchmarks'.
 */
export function aureusReport({ edit, without = [], asOf = '31 maart 2031', periodStart = '01 januari 2031', axis = ['mrt-2029', 'mrt-2031'], ...pdf } = {}) {
  const data = sample()
  edit?.(data)
  const has = part => !without.includes(part)
  const pages = [[
    text(91, 144, 'De heer T. Testpersoon'), text(91, 158, 'Voorbeeldstraat 1'), text(91, 172, '0000 AA NERGENSHUIZEN'),
    text(91, 345, `Betreft: Rapportage over de periode ${periodStart} t/m ${asOf}`), text(91, 549, 'Auréus Group BV'),
  ]]
  if (has('months')) pages.push(monthPage('Beleggingsresultaat lopend jaar', 'Maand', data.months, asOf))
  if (has('allocations')) {
    const out = [text(20, 40, 'Allocaties aandelen'), text(20, 54, `Rapportagedatum: ${asOf}`)]
    const tables = [[57, 'Regio', data.regions, [250, 310, 370]], [476, 'Beleggingssector', data.sectors, [668, 730, 790]]]
    for (const [x, label, rows, edges] of tables) {
      out.push(text(x, 306, label), ...['Portefeuille (%)', 'Index (%)', 'Verschil (%)'].map((h, i) => right(edges[i], 306, h)))
      const all = [...rows, ['Totaal', 100, 100]]
      all.forEach(([name, a, b], i) => out.push(text(x, 320 + 12 * i, name), right(edges[0], 320 + 12 * i, nl(a)), right(edges[1], 320 + 12 * i, nl(b)), right(edges[2], 320 + 12 * i, nl(a - b))))
    }
    out.push(text(57, 422, 'Gehanteerde index voor aandelen: Proefindex Wereld ETF'))
    pages.push(out)
  }
  if (has('history')) {
    pages.push([
      ...monthPage('Historisch rendement vanaf aanvang portefeuille', 'Jaar', data.years, asOf),
      // schuine aslabels, zoals in de grafiek
      ...axis.map((label, i) => `q 0.707 -0.707 0.707 0.707 ${50 + 300 * i} 90 cm BT /F1 8 Tf 0 0 Td (${label}) Tj ET Q`),
    ])
  }

  const rows = []
  for (const [category, sub, lines] of data.positions) {
    rows.push([category], ...(sub ? [[sub]] : []), ...lines.map(line), subtotal(sub ?? category, lines.reduce((s, p) => s + p.value, 0)))
  }
  rows.push(totalRow(data.total))
  const benchmarks = [
    text(20, 414, 'Index-vergelijking'), right(260, 414, '01-01-2031'), right(340, 414, '31-03-2031'), right(420, 414, 'Perf in %'),
    text(20, 426, 'Proefindex Wereld ETF'), right(260, 426, '10,00'), right(340, 426, '11,00'), right(420, 426, '10,00'),
    text(20, 438, 'Proefindex Obligaties'), right(260, 438, '100,00'), right(340, 438, '98,50'), right(420, 438, '-1,50'),
  ]
  pages.push(tablePage('Portefeuilleoverzicht', asOf, rows, has('benchmarks') ? benchmarks : []))

  if (has('fundA')) {
    const title = `Portefeuilleoverzicht ${FUND_A}`
    // de tabel loopt over twee pagina's, midden in een sector
    pages.push(tablePage(title, asOf, [
      ['Aandelen'], ['Individuele aandelen'], ['IT'],
      line({ name: 'Voorbeeld Chips (A)', quantity: 6.1234, price: 345.6, value: 2000, weight: 33.3, currency: '$', result: -150, income: 8 }),
    ]))
    pages.push(tablePage(title, asOf, [
      line({ name: 'Testbedrijf 3D Ltd', quantity: 54.3216, price: 6.37, value: 1500, weight: 25, currency: '£', result: 47 }),
      subtotal('IT', 3500), ['Gezondheidszorg'],
      line({ name: 'Proefpharma', quantity: 31.4072, price: 7318.46, value: 1000, weight: 16.7, currency: '¥', result: -1024 }),
      subtotal('Gezondheidszorg', 1000), subtotal('Individuele aandelen', 4500), ['Markt'],
      line({ name: 'Index 500 ETF', quantity: 12.6093, price: 88.15, value: 1400, weight: 23.3 }),
      subtotal('Markt', 1400), ['Liquiditeiten'],
      line({ name: 'Effectenrekening  88888888001EUR', value: 100, weight: 1.7, cash: true }),
      subtotal('Liquiditeiten', 100), totalRow(data.fundTotals.a),
    ]))
  }
  if (has('fundB')) {
    pages.push(tablePage(`Portefeuilleoverzicht ${FUND_B}`, asOf, [
      ['Obligaties'], ['Staats / Supranationaal'],
      line({ name: 'Obligatie ETF C$', quantity: 100.25, price: 28.93, value: 2900, weight: 96.7, currency: 'C$' }),
      subtotal('Staats / Supranationaal', 2900), ['Liquiditeiten'],
      line({ name: 'Effectenrekening  88888888002EUR', value: 100, weight: 3.3, cash: true }),
      subtotal('Liquiditeiten', 100), totalRow(data.fundTotals.b),
    ]))
  }
  if (has('currencies')) {
    pages[pages.length - 1].push(
      text(20, 300, 'Valuta'), right(200, 300, '01-01-2031'), right(270, 300, '31-03-2031'), right(340, 300, 'Performance'),
      text(20, 312, 'Amerikaanse dollar'), right(200, 312, '1,2000'), right(270, 312, '1,1000'), right(340, 312, '9,09'),
      text(20, 324, 'Japanse yen'), right(200, 324, '150,0000'), right(270, 324, '153,0000'), right(340, 324, '-1,96'),
    )
  }
  if (has('mutations')) {
    pages.push([
      text(20, 40, 'Overzicht mutaties'), text(20, 54, `Verslagperiode 1 januari 2031 tot en met ${asOf}`),
      text(20, 85, 'Periode'), right(710, 85, 'Debet'), right(790, 85, 'Credit'),
      text(530, 100, 'Totaal Rente'), right(790, 100, '1,25'),
      text(530, 112, 'Totaal Bankkosten'), right(710, 112, '37,50'),
      text(530, 124, 'Totaal Beheervergoeding'), right(710, 124, '1.075,63'),
    ])
  }
  return buildPdf(pages.map(p => p.join('\n')), pdf)
}
