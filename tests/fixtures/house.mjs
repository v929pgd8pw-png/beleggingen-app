/** Verzonnen pensioenoverzicht (PDF met tekens van twee bytes, letter voor letter geplaatst) en verzonnen bankexport. */
import { deflateSync } from 'node:zlib'

const hex = (n, l = 4) => n.toString(16).padStart(l, '0')
/** Tekencode = plek in deze lijst + 1; zo komt de code nooit overeen met de letter zelf. */
const ALPHABET = [...new Set('ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789 .,:;-\'()/€<>=&')]
const code = c => { const i = ALPHABET.indexOf(c); if (i < 0) throw new Error('teken ontbreekt: ' + c); return hex(i + 1) }

/** pages = [[x, y, tekst]…] per pagina, y vanaf boven. */
export function unicodePdf(pages, { encoding = 'Identity-H', cmap } = {}) {
  const objects = [], add = body => objects.push(body)
  const stream = data => { const d = deflateSync(Buffer.from(data, 'latin1')); return Buffer.concat([Buffer.from(`<< /Filter /FlateDecode /Length ${d.length} >>\nstream\n`), d, Buffer.from('\nendstream')]) }
  add('<< /Type /Catalog /Pages 2 0 R >>')
  add('')
  const table = cmap ?? `1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n1 beginbfrange\n<0001> <001a> <0041>\nendbfrange\n${ALPHABET.length - 26} beginbfchar\n${ALPHABET.slice(26).map((c, i) => `<${hex(i + 27)}> <${hex(c.charCodeAt(0))}>`).join('\n')}\nendbfchar\n`
  const unicode = add(stream(table))
  const child = add(`<< /Type /Font /Subtype /CIDFontType2 /DW 500 /W [1 [${ALPHABET.map(() => 500).join(' ')}]] >>`)
  const font = add(`<< /Type /Font /Subtype /Type0 /Encoding /${encoding} /DescendantFonts [${child} 0 R] /ToUnicode ${unicode} 0 R >>`)
  const kids = pages.map(items => {
    const body = items.map(([x, y, s]) => `BT /F1 8 Tf ${[...s].map((c, i) => `1 0 0 1 ${x + 4 * i} ${842 - y} Tm <${code(c)}> Tj`).join(' ')} ET`).join('\n')
    return add(`<< /Type /Page /Parent 2 0 R /Contents ${add(stream(body))} 0 R >>`)
  })
  objects[1] = `<< /Type /Pages /Count ${kids.length} /MediaBox [0 0 595 842] /Resources << /Font << /F1 ${font} 0 R >> >> /Kids [${kids.map(k => k + ' 0 R').join(' ')}] >>`
  return new Uint8Array(Buffer.concat([Buffer.from('%PDF-1.4\n'), ...objects.flatMap((b, i) => [Buffer.from(`${i + 1} 0 obj\n`), Buffer.from(b), Buffer.from('\nendobj\n')]), Buffer.from('trailer\n<< /Root 1 0 R >>\n%%EOF\n')]))
}

const COLUMNS = y => [[153, y, 'Te bereiken'], [223, y, 'Opgebouwd'], [293, y, 'Voor ex-partner'], [381, y, 'Herkenningsnummer'], [490, y, 'Stand per']]
export const PEOPLE = {
  a: { name: 'P. Proef', born: '14-09-1958', lines: [['Uw AOW', ['Sociale', 'Verzekeringsbank'], '14.000', '14.000'], ['Pensioen', ['Proeffonds'], '2.500', '2.400', 'Onbekend'], ['Indicatief pensioen', ['Proefverzekeraar'], '6.000', '6.000', '1.000']],
    death: [['voor', [['partner ontvangt', '800']]], ['na', [['partner ontvangt', '900']]]] },
  b: { name: 'T. Test', born: '03-02-1962', lines: [['Uw AOW', ['Sociale', 'Verzekeringsbank'], '13.500', '12.000'], ['Pensioen', ['Stichting Pensioenfonds', 'Voorbeeld'], '30.000', '25.000']],
    death: [['voor', [['partner ontvangt tot 67 jaar', '11.000'], ['partner ontvangt vanaf 67 jaar', '10.000'], ['kinderen ontvangen tot 25 jaar', '2.222']]], ['na', [['partner ontvangt tot 67 jaar', '12.500'], ['partner ontvangt vanaf 67 jaar', '12.000']]]] },
}
/** periods = [[titel, [personen]]…]; elke periode op een eigen pagina. */
export function pensionPdf(people, periods, edit = pages => pages) {
  const pages = periods.map(([title, who], n) => {
    const out = []
    let y = 100
    if (!n) {
      for (const p of people) { out.push([35, y, p.name], [35, y + 17, 'Geboortedatum: ' + p.born]); y += 50 }
      out.push([35, y, 'Pensioen bij pensionering'])
      y += 40
    }
    out.push([51, y, title])
    for (const p of who) {
      if (people.length > 1) out.push([53, y += 20, p.name])
      for (const [label, provider, reach, built, ex] of p.lines) {
        out.push([53, y += 17, label], ...COLUMNS(y))
        y += 15
        out.push([153, y, '€ ' + reach], [223, y, '€ ' + built], [490, y, '01-12-2026'], [381, y, '123456'])
        if (ex) out.push([293, y, /\d/.test(ex) ? '€ ' + ex : ex])
        provider.forEach((t, i) => out.push([53, y + 13 * i, t]))
        y += 13 * (provider.length - 1)
      }
    }
    if (n === periods.length - 1) {
      out.push([35, y += 30, 'Pensioen bij overlijden'])
      for (const p of people) {
        if (people.length > 1) out.push([35, y += 16, p.name])
        for (const [moment, groups] of p.death ?? []) {
          out.push([37, y += 12, `Bij overlijden ${moment} pensionering:`], [298, y, `Bij overlijden ${moment} pensionering:`])
          for (const [who, amount] of groups) out.push([42, y += 12, `Uw ${who}`], [303, y, `Uw ${who}`], [46, y += 12, 'Pensioen'], [188, y, `€ ${amount} bruto per jaar`], [307, y, 'Pensioen'], [471, y, '€ 77 bruto per jaar'])
        }
      }
      out.push([35, y + 20, 'Opmerkingen'])
    }
    // tekst staat in het echte bestand ook niet op leesvolgorde
    return [...out, [35, 783, `Pagina ${n + 1} van ${periods.length}`], [462, 783, 'Printdatum: 05-12-2026']].reverse()
  })
  return unicodePdf(edit(pages))
}
export const togetherPdf = () => pensionPdf([PEOPLE.a, PEOPLE.b], [['Van september 2025 tot mei 2029', [PEOPLE.a]], ['Vanaf mei 2029', [PEOPLE.a, PEOPLE.b]]])
export const singlePdf = (who = 'b', title = 'Vanaf 67 jaar en 3 maanden') => pensionPdf([PEOPLE[who]], [[title, [PEOPLE[who]]]])

/** Rekeningnummers met een onmogelijk controlegetal. */
export const OWN = 'NL00PROE0000000001', SAVINGS = 'NL00PROE0000000002'
const HEAD = 'Datum;Naam / Omschrijving;Rekening;Tegenrekening;Code;Af Bij;Bedrag (EUR);Mutatiesoort;Mededelingen;Saldo na mutatie;Tag'
/** Een regel: [datum, naam, tegenrekening, code, af/bij, bedrag]. */
export function bankCsv(rows, { account = OWN, start = 5000, head = HEAD } = {}) {
  let balance = start
  const cents = n => n.toFixed(2).replace('.', ',')
  const lines = [...rows].sort((a, b) => a[0].localeCompare(b[0])).map(([d, name, other, kind, sign, amount]) => {
    balance += sign === 'Af' ? -amount : amount
    return [d.replaceAll('-', ''), name, account, other, kind, sign, cents(amount), 'Proef', 'Geheim kenmerk 98765', cents(balance), ''].map(v => `"${v}"`).join(';')
  })
  return '\ufeff' + [head, ...lines].join('\r\n') + '\r\n'
}
export function bankRows(year = 2025, { income = true } = {}) {
  const rows = []
  for (let m = 1; m <= 12; m++) {
    const d = day => `${year}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`
    rows.push([d(1), 'Proef Energie BV', 'NL00PROE0000000010', 'IC', 'Af', 150], [d(2), 'Verhuur Woningstichting Proef', 'NL00PROE0000000011', 'IC', 'Af', 650])
    rows.push([d(5), `WINKEL PROEF ${100 + m} DORP NLD`, '', 'BA', 'Af', 200], [d(19), `CCV*WINKEL PROEF ${m} STAD NLD`, '', 'BA', 'Af', 200])
    rows.push([d(28), 'Oranje Spaarrekening', SAVINGS, 'GT', 'Af', 300])
    if (income) rows.push([d(25), 'Werkgever Proef', 'NL00PROE0000000020', 'VZ', 'Bij', 2500])
  }
  rows.push([`${year}-06-10`, 'Proefgarage', '', 'BA', 'Af', 2400], [`${year}-07-10`, 'Mw Voorbeeld', 'NL00PROE0000000030', 'GT', 'Af', 1200], [`${year}-12-31`, 'WINKEL PROEF 9 DORP NLD', '', 'BA', 'Af', 0.01])
  return rows
}
