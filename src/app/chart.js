/**
 * Kleine grafiek in SVG met ronde aswaarden en een afleesregel. series: [{klasse, name, points: [[x, y|null, geschat, gat ervoor]]}],
 * bands: [{klasse, name, low, high}] met [x, y]. De laatste reeks is de hoofdreeks: daarop springt de afleeslijn.
 */
import { h, svg } from './dom.js'

const MONTH_NAMES = ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec']
const plain = new Intl.NumberFormat('nl-NL', { maximumFractionDigits: 2 })

/** Ronde waarden (1, 2, 2,5 of 5 maal een macht van tien) die low t/m high omvatten. */
export function niceTicks(low, high, count = 5) {
  const rough = (high - low) / count || 1, power = 10 ** Math.floor(Math.log10(rough))
  const step = [1, 2, 2.5, 5, 10].find(m => m * power >= rough * (1 - 1e-9)) * power
  const out = [], from = Math.floor(low / step + 1e-9), to = Math.ceil(high / step - 1e-9)
  for (let i = from; i <= Math.max(to, from + 1); i++) out.push(Number((i * step).toPrecision(12)))
  return out
}

/** Dagnummers met naam: jaren, of maanden als de periode kort is. Hooguit zes, bij maanden vier. */
export function dateTicks(first, last) {
  const a = new Date(first * 864e5), from = a.getUTCFullYear() * 12 + a.getUTCMonth()
  const b = new Date(last * 864e5), to = b.getUTCFullYear() * 12 + b.getUTCMonth()
  const step = [1, 2, 3, 6, 12, 24, 60, 120, 240].find(s => Math.floor((to - from) / s) <= (s < 12 ? 3 : 5)) ?? 480
  const out = []
  for (let m = Math.ceil(from / step) * step; m <= to; m += step) {
    const day = Date.UTC(Math.floor(m / 12), m % 12, 1) / 864e5
    if (day >= first && day <= last) out.push([day, step >= 12 ? String(Math.floor(m / 12)) : `${MONTH_NAMES[m % 12]} ’${String(Math.floor(m / 12)).slice(2)}`])
  }
  return out
}

/** Maanden vanaf nu, met het kalenderjaar als naam. */
export function yearTicks(months, startYear) {
  const years = months / 12, step = [1, 2, 5, 10].find(s => years / s <= 5) ?? 20
  return Array.from({ length: Math.floor(years / step) + 1 }, (_, i) => [i * step * 12, String(startYear + i * step)])
}

/** Bedrag op een as: € 7.500, € 12,5k of € 1,2 mln. top = hoogste aswaarde, zodat alle namen dezelfde vorm hebben. */
export const axisMoney = (v, top) => v === 0 ? '€ 0' : top >= 1e6 ? `€ ${plain.format(v / 1e6)} mln` : top >= 1e4 ? `€ ${plain.format(v / 1e3)}k` : `€ ${plain.format(v)}`

export function lineChart({ series, bands = [], label, yText, xTicks = dateTicks, xText, valueText, extra, left = 130 }) {
  const W = 640, H = 400, right = 38, top = 14, bottom = 40
  if (!yText) left = 14
  const all = [...series.flatMap(s => s.points), ...bands.flatMap(b => [...b.low, ...b.high])].filter(p => p[1] != null)
  if (all.length < 2) return null
  let x0 = Infinity, x1 = -Infinity, low = 0, high = -Infinity
  for (const [px, py] of all) { x0 = Math.min(x0, px); x1 = Math.max(x1, px); low = Math.min(low, py); high = Math.max(high, py) }
  const ticks = niceTicks(low, high), y0 = ticks[0], y1 = ticks.at(-1)
  const x = v => left + (x1 === x0 ? 0 : (v - x0) / (x1 - x0)) * (W - left - right)
  const y = v => H - bottom - (v - y0) / (y1 - y0) * (H - top - bottom)
  const root = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart', role: 'img', 'aria-label': label })
  for (const v of ticks) {
    root.append(svg('line', { x1: left, x2: W - right, y1: y(v), y2: y(v), class: v === 0 ? 'grid zero' : 'grid' }))
    if (yText) root.append(svg('text', { x: left - 8, y: y(v) + 7, 'text-anchor': 'end', class: 'y' }, yText(v, y1)))
  }
  for (const [v, name] of xTicks(x0, x1)) {
    const px = x(v)
    root.append(svg('line', { x1: px, x2: px, y1: top, y2: H - bottom + 6, class: 'grid up' }),
      svg('text', { x: px, y: H - 8, 'text-anchor': px + name.length * 8 > W ? 'end' : px < name.length * 8 ? 'start' : 'middle', class: 'x' }, name))
  }
  const at = p => `${x(p[0])} ${y(p[1])}`
  for (const b of bands) root.append(svg('path', { d: `M${[...b.high, ...[...b.low].reverse()].map(at).join('L')}Z`, class: `band ${b.klasse}` }))
  for (const s of series) {
    let solid = '', dashed = '', prev = null
    for (const p of s.points) {
      if (p[1] == null) { prev = null; continue }
      if (prev) {
        const part = `M${at(prev)}L${at(p)}`
        if (prev[2] || p[2] || p[3]) dashed += part; else solid += part
      }
      prev = p
    }
    if (solid) root.append(svg('path', { d: solid, class: `line ${s.klasse}` }))
    if (dashed) root.append(svg('path', { d: dashed, class: `line estimate ${s.klasse}` }))
  }
  return valueText ? readable(root, { series, bands, x, y, W, H, top, bottom, xText, valueText, extra }) : root
}

/** Afleesregel boven de grafiek: aanraken, aanwijzen of pijltjestoetsen. Begint bij het laatste punt. */
function readable(root, { series, bands, x, y, W, H, top, bottom, xText, valueText, extra }) {
  const lists = series.map(s => new Map(s.points.filter(p => p[1] != null).map(p => [p[0], p])))
  const edges = bands.map(b => [new Map(b.low), new Map(b.high)])
  const stops = [...(lists.findLast(l => l.size) ?? new Map()).keys()]
  if (!stops.length) return root
  const cursor = svg('line', { y1: top, y2: H - bottom, class: 'cursor' }), dots = series.map(s => svg('circle', { r: 7, class: `dot ${s.klasse}` }))
  root.append(cursor, ...dots)
  const out = h('div', { class: 'readout', 'aria-live': 'polite' })
  let index = stops.length - 1
  const show = i => {
    index = Math.max(0, Math.min(stops.length - 1, i))
    const v = stops[index], points = lists.map(l => l.get(v))
    cursor.setAttribute('x1', x(v)); cursor.setAttribute('x2', x(v))
    dots.forEach((dot, k) => {
      dot.setAttribute('visibility', points[k] ? 'visible' : 'hidden')
      if (points[k]) { dot.setAttribute('cx', x(v)); dot.setAttribute('cy', y(points[k][1])) }
    })
    const item = (klasse, name, text) => h('span', { class: 'item' }, klasse && h('span', { class: `key ${klasse}` }), name + ' ', h('strong', null, text))
    const more = extra?.(points.map(p => p?.[1] ?? null))
    out.replaceChildren(h('strong', { class: 'when' }, xText(v)),
      ...series.map((s, k) => points[k] && item(s.klasse, s.name, valueText(points[k][1]) + (points[k][2] ? ' (schatting)' : ''))).filter(Boolean).reverse(),
      ...bands.map((b, k) => edges[k][0].has(v) && b.name && item(`band ${b.klasse}`, b.name, `${valueText(edges[k][0].get(v))} tot ${valueText(edges[k][1].get(v))}`)).filter(Boolean),
      ...(more ? [item('', ...more)] : []))
  }
  const point = e => {
    const box = root.getBoundingClientRect(), px = (e.clientX - box.left) / box.width * W
    let best = 0
    stops.forEach((v, i) => { if (Math.abs(x(v) - px) < Math.abs(x(stops[best]) - px)) best = i })
    show(best)
  }
  root.addEventListener('pointermove', point)
  root.addEventListener('pointerdown', point)
  root.setAttribute('tabindex', '0')
  root.addEventListener('keydown', e => {
    const to = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: stops.length - 1 }[e.key]
    if (to === undefined) return
    e.preventDefault()
    show(to)
  })
  show(index)
  return h('div', { class: 'chart-box' }, out, root)
}
