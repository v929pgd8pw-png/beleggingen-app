/**
 * Minimale tekstuitlezer voor eenvoudige PDF-bestanden (klassieke objecten, FlateDecode, WinAnsi of
 * tekens van twee bytes met een vertaaltabel, zoals wkhtmltopdf maakt).
 * Alles in het bestand is onvertrouwd: grenzen op grootte, objecten, uitgepakte bytes en diepte.
 * Uitvoer per pagina: [{ x, y, w, text }], met y gemeten vanaf de bovenkant.
 */
export const LIMITS = { bytes: 10 * 1024 * 1024, objects: 20000, inflated: 50 * 1024 * 1024, pages: 500, items: 100000, depth: 32, chars: 70000 }

export class PdfError extends Error {
  constructor(code, message) { super(message); this.name = 'PdfError'; this.code = code }
}
const broken = () => new PdfError('beschadigd', 'Het PDF-bestand is beschadigd en kan niet worden gelezen.')
const unsupported = what => new PdfError('niet_ondersteund', `Dit soort PDF wordt niet ondersteund (${what}).`)

// ---- syntaxis ----
const SPACE = new Set(['\0', '\t', '\n', '\f', '\r', ' '])
const DELIM = new Set(['(', ')', '<', '>', '[', ']', '{', '}', '/', '%'])
const ESCAPES = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f' }
class Name { constructor(value) { this.value = value } }
class Ref { constructor(num) { this.num = num } }
class Op { constructor(value) { this.value = value } }
const END = Symbol('einde')

function skipSpace(s, i) {
  for (;;) {
    while (i < s.length && SPACE.has(s[i])) i++
    if (s[i] !== '%') return i
    while (i < s.length && s[i] !== '\n' && s[i] !== '\r') i++
  }
}
const wordEnd = (s, i) => {
  while (i < s.length && !SPACE.has(s[i]) && !DELIM.has(s[i])) i++
  return i
}

function literal(p) {
  const s = p.s
  let out = '', depth = 1, i = p.i + 1
  for (; i < s.length; i++) {
    let c = s[i]
    if (c === '\\') {
      c = s[++i]
      if (c === undefined) break
      if (c >= '0' && c <= '7') {
        let oct = c
        while (oct.length < 3 && s[i + 1] >= '0' && s[i + 1] <= '7') oct += s[++i]
        out += String.fromCharCode(parseInt(oct, 8) & 255)
      } else if (c === '\r') { if (s[i + 1] === '\n') i++ }
      else if (c !== '\n') out += ESCAPES[c] ?? c
      continue
    }
    if (c === '(') depth++
    else if (c === ')' && --depth === 0) { p.i = i + 1; return out }
    out += c
  }
  throw broken()
}

/** Leest een waarde vanaf p.i. Strings worden gewone strings (een teken per byte). */
function value(p, depth = 0) {
  if (depth > LIMITS.depth) throw broken()
  const s = p.s
  p.i = skipSpace(s, p.i)
  if (p.i >= s.length) return END
  const c = s[p.i]
  if (c === '(') return literal(p)
  if (c === '/') {
    const end = wordEnd(s, p.i + 1)
    const name = s.slice(p.i + 1, end).replace(/#([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
    p.i = end
    return new Name(name)
  }
  if (c === '<' && s[p.i + 1] === '<') {
    p.i += 2
    const dict = new Map()
    for (;;) {
      p.i = skipSpace(s, p.i)
      if (s.startsWith('>>', p.i)) { p.i += 2; return dict }
      const key = value(p, depth + 1)
      if (!(key instanceof Name)) throw broken()
      const v = value(p, depth + 1)
      if (v === END) throw broken()
      dict.set(key.value, v)
    }
  }
  if (c === '<') {
    const end = s.indexOf('>', p.i)
    if (end < 0) throw broken()
    let hex = s.slice(p.i + 1, end).replace(/[^0-9a-f]/gi, '')
    if (hex.length % 2) hex += '0'
    p.i = end + 1
    return hex.replace(/../g, h => String.fromCharCode(parseInt(h, 16)))
  }
  if (c === '[') {
    p.i++
    const list = []
    for (;;) {
      p.i = skipSpace(s, p.i)
      if (s[p.i] === ']') { p.i++; return list }
      const v = value(p, depth + 1)
      if (v === END) throw broken()
      list.push(v)
    }
  }
  if (DELIM.has(c)) { p.i++; return new Op(c) }
  const end = wordEnd(s, p.i)
  const word = s.slice(p.i, end)
  p.i = end
  if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(word)) {
    // "12 0 R" is een verwijzing
    if (p.refs && /^\d+$/.test(word)) {
      const ref = /[\0\t\n\f\r ]+\d{1,5}[\0\t\n\f\r ]+R(?![^\0\t\n\f\r ()<>[\]{}/%])/y
      ref.lastIndex = p.i
      if (ref.test(s)) { p.i = ref.lastIndex; return new Ref(Number(word)) }
    }
    return Number(word)
  }
  if (word === 'true') return true
  if (word === 'false') return false
  if (word === 'null') return null
  return new Op(word)
}

// ---- objecten ----
function readObjects(s) {
  const objects = new Map(), trailers = []
  const head = /(\d{1,10})[\0\t\n\f\r ]+\d{1,5}[\0\t\n\f\r ]+obj(?![A-Za-z0-9])|(?<![A-Za-z])trailer(?![A-Za-z])/g
  let m, count = 0
  while ((m = head.exec(s))) {
    const p = { s, i: head.lastIndex, refs: true }
    const v = value(p)
    if (v === END) throw broken()
    if (m[1] === undefined) { if (v instanceof Map) trailers.push(v); head.lastIndex = p.i; continue }
    if (++count > LIMITS.objects) throw new PdfError('te_groot', 'Het PDF-bestand bevat te veel onderdelen.')
    const object = { value: v, data: null }
    const at = skipSpace(s, p.i)
    if (v instanceof Map && s.startsWith('stream', at)) {
      let start = at + 6
      if (s[start] === '\r') start++
      if (s[start] === '\n') start++
      let length = v.get('Length')
      if (length instanceof Ref) length = objects.get(length.num)?.value
      let end = start + length
      if (!(Number.isInteger(length) && length >= 0 && /^[\0\t\n\f\r ]*endstream/.test(s.slice(end, end + 20)))) {
        end = s.indexOf('endstream', start)
        if (end < 0) throw broken()
        if (s[end - 1] === '\n') end--
        if (s[end - 1] === '\r') end--
      }
      object.data = [start, end]
      p.i = s.indexOf('endstream', end) + 9
    }
    objects.set(Number(m[1]), object)
    head.lastIndex = p.i
  }
  return { objects, trailers }
}

async function inflate(bytes, budget) {
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate')).getReader()
  const parts = []
  try {
    for (;;) {
      const { done, value: chunk } = await reader.read()
      if (done) break
      budget.left -= chunk.length
      if (budget.left < 0) {
        await reader.cancel().catch(() => {})
        throw new PdfError('te_groot', 'Het PDF-bestand is uitgepakt te groot.')
      }
      parts.push(chunk)
    }
  } catch (e) {
    throw e instanceof PdfError ? e : broken()
  }
  return new Uint8Array(await new Blob(parts).arrayBuffer())
}

function latin1(bytes) {
  let out = ''
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000))
  return out
}
const HIGH = '€\x81‚ƒ„…†‡ˆ‰Š‹Œ\x8dŽ\x8f\x90‘’“”•–—˜™š›œ\x9džŸ'
export const winAnsi = s => s.replace(/[\x80-\x9f]/g, c => HIGH[c.charCodeAt(0) - 0x80])

// ---- inhoud van een pagina ----
const mul = (a, b) => [
  a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3],
  a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3],
  a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5],
]
const IDENTITY = [1, 0, 0, 1, 0, 0]

function readContent(s, fonts, box, items, count) {
  const p = { s, i: 0, refs: false }
  let args = [], stack = []
  let g = { ctm: IDENTITY, font: null, size: 0, leading: 0, tc: 0, tw: 0, th: 1 }
  let tm = IDENTITY, line = IDENTITY
  const move = (x, y) => { line = mul([1, 0, 0, 1, x, y], line); tm = line }
  const num = i => (typeof args[i] === 'number' && Number.isFinite(args[i]) ? args[i] : 0)
  const matrix = () => [0, 1, 2, 3, 4, 5].map(num)

  const show = parts => {
    let text = '', advance = 0
    const at = mul(tm, g.ctm)
    for (const part of parts) {
      if (typeof part === 'number') {
        advance -= part / 1000 * g.size * g.th
        if (part < -200) text += ' '
      } else if (typeof part === 'string') {
        if (g.font?.unicode) {
          for (let i = 0; i + 1 < part.length; i += 2) {
            const code = part.charCodeAt(i) << 8 | part.charCodeAt(i + 1)
            advance += ((g.font.widths.get(code) ?? g.font.standard) / 1000 * g.size + g.tc) * g.th
            text += g.font.unicode.get(code) ?? '\ufffd'
          }
          continue
        }
        for (let i = 0; i < part.length; i++) {
          const code = part.charCodeAt(i)
          const width = g.font?.widths[code - g.font.first]
          advance += ((typeof width === 'number' ? width : 500) / 1000 * g.size + g.tc + (code === 32 ? g.tw : 0)) * g.th
        }
        text += winAnsi(part)
      }
    }
    tm = mul([1, 0, 0, 1, advance, 0], tm)
    if (!text.trim()) return
    if (++count.items > LIMITS.items) throw new PdfError('te_groot', 'Het PDF-bestand bevat te veel tekst.')
    const scale = Math.hypot(at[0], at[1])
    items.push({ x: at[4] - box[0], y: box[3] - at[5], w: advance * scale, text })
  }

  for (;;) {
    const v = value(p)
    if (v === END) return
    if (!(v instanceof Op)) {
      if (args.length > 64) args = []
      args.push(v)
      continue
    }
    switch (v.value) {
      case 'q': if (stack.length >= 256) throw broken(); stack.push({ ...g }); break
      case 'Q': g = stack.pop() || g; break
      case 'cm': g.ctm = mul(matrix(), g.ctm); break
      case 'BT': tm = line = IDENTITY; break
      case 'Tf': g.font = args[0] instanceof Name ? fonts.get(args[0].value) || null : null; g.size = num(1); break
      case 'TL': g.leading = num(0); break
      case 'Tc': g.tc = num(0); break
      case 'Tw': g.tw = num(0); break
      case 'Tz': g.th = num(0) / 100; break
      case 'Td': move(num(0), num(1)); break
      case 'TD': g.leading = -num(1); move(num(0), num(1)); break
      case 'T*': move(0, -g.leading); break
      case 'Tm': line = tm = matrix(); break
      case 'Tj': show([args[0]]); break
      case 'TJ': if (Array.isArray(args[0])) show(args[0]); break
      case "'": move(0, -g.leading); show([args[0]]); break
      case '"': g.tw = num(0); g.tc = num(1); move(0, -g.leading); show([args[2]]); break
      case 'BI': {
        // ingebedde afbeelding overslaan
        const end = /[\0\t\n\f\r ]EI(?![^\0\t\n\f\r ])/g
        end.lastIndex = p.i
        if (!end.exec(s)) throw broken()
        p.i = end.lastIndex
        break
      }
    }
    args = []
  }
}

// ---- lettertype met tekens van twee bytes ----
const codeOf = s => typeof s === 'string' && s.length === 2 ? s.charCodeAt(0) << 8 | s.charCodeAt(1) : null
const utf16 = s => { let out = ''; for (let i = 0; i + 1 < s.length; i += 2) out += String.fromCharCode(s.charCodeAt(i) << 8 | s.charCodeAt(i + 1)); return out }

/** ToUnicode-tabel: bfchar en bfrange. */
function readUnicode(s) {
  const map = new Map(), p = { s, i: 0, refs: false }
  let list = [], count = 0
  const put = (code, text) => { if (++count > LIMITS.chars) throw broken(); map.set(code, text) }
  for (;;) {
    const v = value(p)
    if (v === END) return map
    if (!(v instanceof Op)) { if (list.length < 1000) list.push(v); continue }
    if (v.value === 'endbfchar') for (let i = 0; i + 1 < list.length; i += 2) {
      const code = codeOf(list[i])
      if (code !== null && typeof list[i + 1] === 'string') put(code, utf16(list[i + 1]))
    }
    if (v.value === 'endbfrange') for (let i = 0; i + 2 < list.length; i += 3) {
      const from = codeOf(list[i]), to = codeOf(list[i + 1]), target = list[i + 2]
      if (from === null || to === null || to < from) continue
      for (let c = from; c <= to; c++) {
        if (Array.isArray(target)) { if (typeof target[c - from] === 'string') put(c, utf16(target[c - from])) }
        else if (typeof target === 'string' && target.length >= 2) {
          const text = utf16(target)
          put(c, text.slice(0, -1) + String.fromCharCode(text.charCodeAt(text.length - 1) + c - from))
        }
      }
    }
    list = []
  }
}

/** Breedtes: "begin [b b b]" of "begin eind b". */
function readWidths(list) {
  const out = new Map()
  let count = 0
  const put = (code, w) => { if (++count > LIMITS.chars) throw broken(); out.set(code, Number(w) || 0) }
  for (let i = 0; Array.isArray(list) && i < list.length;) {
    const from = list[i], next = list[i + 1]
    if (Array.isArray(next)) { next.forEach((w, k) => put(from + k, w)); i += 2 }
    else { for (let c = from; c <= Math.min(next, 65535); c++) put(c, list[i + 2]); i += 3 }
  }
  return out
}

// ---- document ----
export async function extractPdf(input) {
  const bytes = input instanceof ArrayBuffer ? new Uint8Array(input) : input
  if (!(bytes instanceof Uint8Array)) throw new PdfError('geen_pdf', 'Geen PDF-bestand.')
  if (bytes.length > LIMITS.bytes) throw new PdfError('te_groot', 'Het bestand is groter dan 10 MB.')
  const s = latin1(bytes)
  if (!s.slice(0, 1024).includes('%PDF-')) throw new PdfError('geen_pdf', 'Dit is geen PDF-bestand.')
  const { objects, trailers } = readObjects(s)

  const encrypted = () => new PdfError('versleuteld', 'Deze PDF is beveiligd met een wachtwoord. Sla een onbeveiligde kopie op en kies die.')
  const isType = (d, type) => d instanceof Map && d.get('Type')?.value === type
  const all = [...objects.values()].map(o => o.value)
  if (trailers.some(t => t.has('Encrypt')) || all.some(v => isType(v, 'XRef') && v.has('Encrypt'))) throw encrypted()
  if (all.some(v => isType(v, 'ObjStm'))) throw unsupported('gecomprimeerde objecten')

  const resolve = v => {
    for (let i = 0; v instanceof Ref; i++) {
      if (i > LIMITS.depth) throw broken()
      v = objects.get(v.num)?.value ?? null
    }
    return v
  }
  const dict = v => { const r = resolve(v); return r instanceof Map ? r : new Map() }
  const catalog = dict(trailers.findLast(t => t.has('Root'))?.get('Root') ?? all.find(v => isType(v, 'Catalog')))

  // paginaboom zonder recursie; elk knooppunt hoogstens een keer
  const pages = [], seen = new Set()
  const todo = [{ ref: catalog.get('Pages'), resources: null, box: null, depth: 0 }]
  while (todo.length) {
    const { ref, resources, box, depth } = todo.pop()
    const node = resolve(ref)
    if (!(node instanceof Map) || depth > LIMITS.depth || seen.has(node)) throw broken()
    seen.add(node)
    const inherited = { resources: node.get('Resources') ?? resources, box: node.get('MediaBox') ?? box }
    const kids = resolve(node.get('Kids'))
    if (Array.isArray(kids)) {
      if (kids.length + todo.length + pages.length > LIMITS.pages) throw new PdfError('te_groot', "Het PDF-bestand heeft te veel pagina's.")
      for (let i = kids.length - 1; i >= 0; i--) todo.push({ ref: kids[i], depth: depth + 1, ...inherited })
    } else pages.push({ node, ...inherited })
  }
  if (!pages.length) throw broken()

  const budget = { left: LIMITS.inflated }, count = { items: 0 }
  const streamOf = async ref => {
    const object = ref instanceof Ref ? objects.get(ref.num) : null
    if (!object?.data) throw broken()
    const filters = [resolve(object.value.get('Filter'))].flat().filter(Boolean).map(f => f.value)
    const raw = bytes.subarray(...object.data)
    if (!filters.length) {
      if ((budget.left -= raw.length) < 0) throw new PdfError('te_groot', 'Het PDF-bestand is uitgepakt te groot.')
      return latin1(raw)
    }
    if (filters.length !== 1 || filters[0] !== 'FlateDecode' || object.value.has('DecodeParms')) throw unsupported('onbekende compressie')
    return latin1(await inflate(raw, budget))
  }

  const fontCache = new Map()
  const fontOf = async ref => {
    const d = dict(ref)
    if (fontCache.has(d)) return fontCache.get(d)
    if (d.get('Subtype')?.value === 'Type0') {
      if (resolve(d.get('Encoding'))?.value !== 'Identity-H' || !(d.get('ToUnicode') instanceof Ref)) throw unsupported('lettertype zonder tekentabel')
      const child = dict(resolve(d.get('DescendantFonts'))?.[0]), standard = Number(resolve(child.get('DW')) ?? 1000)
      const wide = { unicode: readUnicode(await streamOf(d.get('ToUnicode'))), widths: readWidths(resolve(child.get('W'))?.map(resolve)), standard }
      fontCache.set(d, wide)
      return wide
    }
    const widths = resolve(d.get('Widths'))
    const font = { first: Number(resolve(d.get('FirstChar'))) || 0, widths: Array.isArray(widths) ? widths.map(resolve) : [] }
    fontCache.set(d, font)
    return font
  }

  const out = []
  for (const page of pages) {
    const fonts = new Map()
    for (const [name, ref] of dict(dict(page.resources).get('Font'))) fonts.set(name, await fontOf(ref))
    const box = resolve(page.box)
    const media = Array.isArray(box) && box.length === 4 ? box.map(v => Number(resolve(v)) || 0) : [0, 0, 595, 842]
    let contents = page.node.get('Contents')
    if (Array.isArray(resolve(contents))) contents = resolve(contents)
    const list = contents == null ? [] : [contents].flat()
    if (list.length > 100) throw unsupported('te veel inhoudsstromen per pagina')
    const chunks = []
    for (const ref of list) chunks.push(await streamOf(ref))
    const items = []
    readContent(chunks.join('\n'), fonts, media, items, count)
    out.push(items)
  }
  return out
}

/** Regels van boven naar beneden, cellen van links naar rechts. */
export function toRows(items, tolerance = 2.5) {
  const rows = []
  for (const item of [...items].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const row = rows[rows.length - 1]
    if (row && item.y - row.y <= tolerance) row.cells.push(item)
    else rows.push({ y: item.y, cells: [item] })
  }
  for (const row of rows) row.cells.sort((a, b) => a.x - b.x)
  return rows
}
