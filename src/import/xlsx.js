/**
 * Kleine lezer voor Excel-bestanden (xlsx): alleen celwaarden, geen formules, opmaak of macro's. Alles uit het bestand is onvertrouwd.
 * readXlsx(bytes) -> Map(bladnaam -> [[celwaarde als tekst of null, ...], ...]).
 */
export class XlsxError extends Error {
  constructor(code, message) { super(message); this.name = 'XlsxError'; this.code = code }
}
const MAX_UNPACKED = 80 * 1024 * 1024, MAX_COLUMNS = 200, MAX_ROWS = 200000
const broken = () => new XlsxError('beschadigd', 'Dit Excel-bestand is beschadigd of beveiligd. Download het opnieuw.')
const utf8 = bytes => new TextDecoder('utf-8').decode(bytes)

export const isZip = b => b.length > 22 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 3 && b[3] === 4

/** Inhoudsopgave van het zipbestand: Map(naam -> {method, packed}). */
function entries(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), out = new Map()
  let end = bytes.length - 22
  while (end >= 0 && end > bytes.length - 66000 && view.getUint32(end, true) !== 0x06054b50) end--
  if (end < 0 || view.getUint32(end, true) !== 0x06054b50) throw broken()
  let at = view.getUint32(end + 16, true)
  for (let n = view.getUint16(end + 10, true); n > 0; n--) {
    if (view.getUint32(at, true) !== 0x02014b50 || view.getUint16(at + 8, true) & 1) throw broken()
    const size = view.getUint32(at + 20, true), names = view.getUint16(at + 28, true), offset = view.getUint32(at + 42, true)
    if (view.getUint32(offset, true) !== 0x04034b50) throw broken()
    const start = offset + 30 + view.getUint16(offset + 26, true) + view.getUint16(offset + 28, true)
    if (start + size > bytes.length) throw broken()
    out.set(utf8(bytes.subarray(at + 46, at + 46 + names)), { method: view.getUint16(at + 10, true), packed: bytes.subarray(start, start + size) })
    at += 46 + names + view.getUint16(at + 30, true) + view.getUint16(at + 32, true)
  }
  return out
}

async function unpack(entry, budget) {
  if (!entry) return null
  if (entry.method !== 0 && entry.method !== 8) throw broken()
  let stream = new Blob([entry.packed]).stream()
  if (entry.method === 8) stream = stream.pipeThrough(new DecompressionStream('deflate-raw'))
  const reader = stream.getReader(), parts = []
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    budget.left -= value.length
    if (budget.left < 0) { await reader.cancel().catch(() => {}); throw new XlsxError('te_groot', 'Het Excel-bestand is uitgepakt te groot.') }
    parts.push(value)
  }
  return utf8(new Uint8Array(await new Blob(parts).arrayBuffer()))
}

const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
const decode = s => s.includes('&') ? s.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|(\w{2,4}));/gi, (all, d, x, name) => {
  if (name) return NAMED[name] ?? all
  const code = d ? Number(d) : parseInt(x, 16)
  return code <= 0x10ffff ? String.fromCodePoint(code) : ''
}) : s

/** Loopt lineair door de XML: open(naam, attributen), text(tekst), close(naam). Naamruimten vallen weg. */
function walk(xml, { open, text, close }) {
  let at = 0
  for (;;) {
    const from = xml.indexOf('<', at)
    if (from < 0) return
    if (from > at) text?.(xml.slice(at, from))
    const to = xml.indexOf('>', from)
    if (to < 0) throw broken()
    at = to + 1
    const first = xml[from + 1]
    if (first === '?' || first === '!') continue
    const closing = first === '/', empty = xml[to - 1] === '/', body = xml.slice(from + (closing ? 2 : 1), empty ? to - 1 : to)
    const space = body.search(/\s/), full = space < 0 ? body : body.slice(0, space), name = full.slice(full.indexOf(':') + 1)
    if (closing) { close?.(name); continue }
    open(name, space < 0 ? '' : body.slice(space))
    if (empty) close?.(name)
  }
}
const attribute = (attrs, name) => {
  const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(attrs)
  return m ? decode(m[1] ?? m[2]) : null
}
const column = ref => {
  let n = 0
  for (const c of /^[A-Z]{1,3}/.exec(ref ?? '')?.[0] ?? '') n = n * 26 + c.charCodeAt(0) - 64
  return n - 1
}

function strings(xml) {
  const out = []
  let current = null, inText = false
  if (xml) walk(xml, {
    open: name => { if (name === 'si') current = ''; else if (name === 't') inText = true },
    text: s => { if (inText && current !== null) current += s },
    close: name => { if (name === 't') inText = false; else if (name === 'si') { out.push(decode(current ?? '')); current = null } },
  })
  return out
}

function sheet(xml, shared) {
  const rows = []
  let row = null, cell = null, inValue = false
  walk(xml, {
    open: (name, attrs) => {
      if (name === 'row') { row = []; rows.push(row); if (rows.length > MAX_ROWS) throw new XlsxError('te_groot', 'Het Excel-bestand heeft te veel regels.') }
      else if (name === 'c' && row) { const at = column(attribute(attrs, 'r')); cell = { at: at < 0 ? row.length : at, type: attribute(attrs, 't'), value: null } }
      else if (cell && (name === 'v' || name === 't')) inValue = true
    },
    text: s => { if (inValue) cell.value = (cell.value ?? '') + s },
    close: name => {
      if (name === 'v' || name === 't') inValue = false
      else if (name === 'c' && cell) {
        if (cell.at >= MAX_COLUMNS) throw broken()
        while (row.length < cell.at) row.push(null)
        row[cell.at] = cell.value === null ? null : cell.type === 's' ? shared[Number(cell.value)] ?? null : decode(cell.value)
        cell = null
      } else if (name === 'row') row = null
    },
  })
  return rows
}

export async function readXlsx(bytes) {
  try {
    const files = entries(bytes), budget = { left: MAX_UNPACKED }, load = name => unpack(files.get(name), budget)
    const book = await load('xl/workbook.xml'), links = await load('xl/_rels/workbook.xml.rels')
    if (!book || !links) throw broken()
    const targets = new Map(), sheets = []
    walk(links, { open: (name, a) => { if (name === 'Relationship') targets.set(attribute(a, 'Id'), attribute(a, 'Target')) } })
    walk(book, { open: (name, a) => { if (name === 'sheet') sheets.push([attribute(a, 'name'), attribute(a, '[\\w]+:id')]) } })
    const shared = strings(await load('xl/sharedStrings.xml')), out = new Map()
    for (const [name, id] of sheets.slice(0, 20)) {
      const target = targets.get(id)
      const xml = target && await load(target.startsWith('/') ? target.slice(1) : 'xl/' + target)
      if (xml) out.set(name, sheet(xml, shared))
    }
    return out
  } catch (e) {
    throw e instanceof XlsxError ? e : broken()
  }
}
