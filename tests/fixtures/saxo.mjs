/** Maakt een volledig verzonnen Saxo-export (xlsx). Namen, nummers en bedragen zijn bedacht. */
import { deflateRawSync } from 'node:zlib'
import { isinCheckDigit } from '../../src/app/format.js'

const isin = body => body + isinCheckDigit(body)
export const FUNDS = { world: isin('XFSAXOWERE0'), split: isin('XFSAXOSPLI0'), dollar: isin('XFSAXODOLL0'), moved: isin('XFSAXOMOVE0') }
const NAMES = { [FUNDS.world]: 'Proef Wereld & Co <ETF>', [FUNDS.split]: 'Proef Splitsing ETF', [FUNDS.dollar]: '*Delisted 209912 (Proef Dollar Inc.)', [FUNDS.moved]: 'Proef Overboeking' }

const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const col = i => (i >= 26 ? String.fromCharCode(64 + Math.floor(i / 26)) : '') + String.fromCharCode(65 + i % 26)
export const serial = (iso, fraction = 0) => (Date.parse(iso + 'T00:00:00Z') - Date.UTC(1899, 11, 30)) / 864e5 + fraction

/** files: {naam: tekst}. method 8 = gecomprimeerd, 0 = opgeslagen. */
export function zip(files, method = 8) {
  const local = [], central = []
  let at = 0
  for (const [name, text] of Object.entries(files)) {
    const raw = Buffer.from(text), data = method === 8 ? deflateRawSync(raw) : raw, n = Buffer.from(name)
    const head = Buffer.alloc(30); head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(method, 8); head.writeUInt32LE(data.length, 18); head.writeUInt32LE(raw.length, 22); head.writeUInt16LE(n.length, 26)
    const dir = Buffer.alloc(46); dir.writeUInt32LE(0x02014b50, 0); dir.writeUInt16LE(method, 10); dir.writeUInt32LE(data.length, 20); dir.writeUInt32LE(raw.length, 24); dir.writeUInt16LE(n.length, 28); dir.writeUInt32LE(at, 42)
    local.push(head, n, data); central.push(dir, n); at += 30 + n.length + data.length
  }
  const size = central.reduce((s, b) => s + b.length, 0), end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 8); end.writeUInt16LE(Object.keys(files).length, 10); end.writeUInt32LE(size, 12); end.writeUInt32LE(at, 16)
  return new Uint8Array(Buffer.concat([...local, ...central, end]))
}

export function workbook(sheets, method) {
  const strings = [], index = new Map()
  const shared = s => index.get(s) ?? (index.set(s, strings.push(s) - 1), strings.length - 1)
  const names = Object.keys(sheets), files = {}
  names.forEach((name, k) => {
    files[`xl/worksheets/sheet${k + 1}.xml`] = `\ufeff<?xml version="1.0"?><x:worksheet xmlns:x="m"><x:sheetData>${sheets[name].map((r, y) => `<x:row r="${y + 1}">${r.map((v, i) =>
      typeof v === 'number' ? `<x:c r="${col(i)}${y + 1}" s="1"><x:v>${v}</x:v></x:c>` : `<x:c r="${col(i)}${y + 1}" t="s"><x:v>${shared(v ?? '')}</x:v></x:c>`).join('')}</x:row>`).join('')}</x:sheetData></x:worksheet>`
  })
  files['xl/sharedStrings.xml'] = `<x:sst>${strings.map(s => s ? `<x:si><x:t xml:space="preserve">${esc(s)}</x:t></x:si>` : '<x:si><x:t /></x:si>').join('')}</x:sst>`
  files['xl/workbook.xml'] = `<x:workbook xmlns:r="r"><x:sheets>${names.map((n, k) => `<x:sheet name="${esc(n)}" sheetId="${k + 1}" r:id="rId${k + 2}" />`).join('')}</x:sheets></x:workbook>`
  files['xl/_rels/workbook.xml.rels'] = `<Relationships>${names.map((_, k) => `<Relationship Type="t" Target="/xl/worksheets/sheet${k + 1}.xml" Id="rId${k + 2}" />`).join('')}</Relationships>`
  return zip(files, method)
}

const T = ['Klant-id', 'Transactiedatum', 'Valutadatum', 'Rekening-ID', 'Transactie-ID', ' Positie-ID', 'Corporate action-Id', 'Bk\u00a0Record\u00a0Id', 'Booking\u00a0Id', 'Transactietype', 'Acties', 'Boekingsbedrag', 'Valuta', 'Omrekeningskoers', 'Omwisselkosten', 'Totale kosten', 'Gerealiseerd rendement', 'IBAN', 'Naam IBAN-eigenaar', 'Opmerking', 'Reden van correctie', 'Instrument', 'Instrumentsymbool', 'Instrument ISIN', 'Instrumentvaluta', 'Type', 'Uitwisselingsbeschrijving', 'Van derivaat', 'Onderliggend instrumenttype']
const X = ['Rekening-ID', 'Transactie-ID', 'Bk\u00a0Record\u00a0Id', 'Booking\u00a0Id', 'Corporate action-Id', 'Acties', 'Order-ID', 'Aangepaste transactiedatum', 'Uitvoeringsdatum transactie', 'Trade\u00a0Event\u00a0Type', 'Trade Type', 'Openen/sluiten', 'Traded\u00a0Quantity', 'Prijs', 'Verhandelde waarde', 'Spreadkosten', 'Van derivaat', 'Onderliggend instrumenttype', 'Instrument', 'Instrumentsymbool', 'Instrument ISIN', 'Instrumentvaluta', 'Type']

/** edit(regels) past de gebeurtenissen aan. Elke regel: {kind, action, date, settled?, amount, isin?, currency?, quantity?, price?, local?, ...}. */
export function saxoReport({ edit, method, sheets, year = 2030 } = {}) {
  const { world, split, dollar, moved } = FUNDS
  let n = 1000
  const trade = (date, id, quantity, price, amount, more = {}) => ({ kind: 'Transactie', action: `${quantity > 0 ? 'Koop' : 'Verkoop'} ${quantity} @ ${price} ${more.currency ?? 'EUR'}`, date, isin: id, quantity, price, local: -quantity * price, amount, tid: String(++n), ...more })
  let lines = [
    { kind: 'Geldoverboeking', action: 'Storting', date: '2030-01-02', amount: 20000 },
    trade('2030-01-03', world, 100, 50, -5000),
    trade('2030-02-01', split, 10, 200, -2000),
    // 1.000 dollar tegen 0,9 plus 1 euro wisselkosten
    trade('2030-03-01', dollar, 10, 100, -901, { currency: 'USD', rate: 0.9, costs: -1 }),
    // overgeboekt: geboekt op 1 juni, gekocht op 10 maart; euro en dollar
    trade('2030-06-01', moved, 20, 30, 0, { settled: '2030-03-10' }),
    trade('2030-06-01', dollar, 5, 120, 0, { currency: 'USD', settled: '2030-03-10' }),
    { kind: 'Corporate action', action: 'Dividend', date: '2030-07-01', amount: 40, isin: world, event: '77' },
    { kind: 'Corporate action', action: 'Dividend - Terugboeking', date: '2030-07-03', amount: -10, isin: world, event: '77' },
    { kind: 'Corporate action', action: 'Stock split', date: '2030-08-01', amount: 0, isin: split, event: '88', split: [[-10, 210], [250, 8.4]] },
    { kind: 'Geldoverboeking', action: 'Client All-In Fee Not VAT Liable', date: '2030-09-01', amount: -12.5, note: 'Fee rekening 99999999' },
    { kind: 'Geldoverboeking', action: 'Rente', date: '2030-09-02', amount: 1.25 },
    // alles verkocht: 15 stuks a 130 dollar tegen 0,92, 2 euro kosten; kostprijs 901 + 552 (600 dollar tegen 0,92)
    trade('2030-10-01', dollar, -15, 130, 1792, { currency: 'USD', rate: 0.92, costs: -2, realised: 339 }),
    trade('2030-11-01', world, -40, 60, 2400, { realised: 400 }),
  ]
  lines = (edit?.(lines) ?? lines).map(l => ({ ...l, date: l.date.replace('2030', year), settled: l.settled?.replace('2030', year) }))
  const main = lines.map(l => ({
    'Klant-id': '99999999', Transactiedatum: serial(l.date), Valutadatum: serial(l.settled ?? l.date), 'Rekening-ID': '99999/9999999EUR', 'Transactie-ID': l.tid ?? '', 'Corporate action-Id': l.event ?? '', Transactietype: l.kind, Acties: l.action,
    Boekingsbedrag: l.amount, Valuta: 'EUR', Omrekeningskoers: l.rate ?? 1, Omwisselkosten: l.costs ?? 0, 'Totale kosten': l.costs ?? 0, 'Gerealiseerd rendement': l.realised ?? '', Opmerking: l.note ?? '', Instrument: NAMES[l.isin] ?? '',
    'Instrument ISIN': l.isin ?? '', Instrumentvaluta: l.currency ?? 'EUR', 'Van derivaat': 'No',
  }))
  const detail = lines.flatMap(l => l.split ? l.split.map(([q, p]) => ({ ...l, tid: String(++n), quantity: q, price: p, local: -q * p })) : l.quantity ? [l] : []).map((l, i) => ({
    'Rekening-ID': '99999/9999999EUR', 'Transactie-ID': l.tid, 'Corporate action-Id': l.event ?? '', Acties: l.action, 'Uitvoeringsdatum transactie': serial(l.date, 0.4 + i / 1000), 'Traded\u00a0Quantity': l.quantity, Prijs: l.price, 'Verhandelde waarde': l.local, 'Instrument ISIN': l.isin,
  }))
  const grid = (head, rows) => [head, ...rows.reverse().map(r => head.map(k => r[k] ?? ''))]
  return workbook(sheets ?? { Transacties: grid(T, main), _Transacties: grid(X, detail), Bookings: [['x']] }, method)
}
