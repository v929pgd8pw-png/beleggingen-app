/** Kleine grafiek in SVG. series: [{klasse, points: [[x, y|null, geschat, gat ervoor]]}], bands: [{klasse, low, high}] met [x, y]. */
import { svg } from './dom.js'

export function lineChart({ series, bands = [], label, yText, xText, left = 100, middle = false, height: H = 300, large = false }) {
  const W = 640, right = 8, top = 24, bottom = 28
  if (!yText) left = 8
  const all = [...series.flatMap(s => s.points), ...bands.flatMap(b => [...b.low, ...b.high])].filter(p => p[1] != null)
  if (all.length < 2) return null
  let x0 = Infinity, x1 = -Infinity, y0 = 0, y1 = -Infinity
  for (const [px, py] of all) { x0 = Math.min(x0, px); x1 = Math.max(x1, px); y0 = Math.min(y0, py); y1 = Math.max(y1, py) }
  y1 = y1 * 1.05 || 1
  const x = v => left + (x1 === x0 ? 0 : (v - x0) / (x1 - x0)) * (W - left - right)
  const y = v => H - bottom - (v - y0) / (y1 - y0) * (H - top - bottom)
  const root = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: large ? 'chart large' : 'chart', role: 'img', 'aria-label': label })
  for (let i = 0; i <= 3; i++) {
    const v = y0 + (y1 - y0) * i / 3
    root.append(svg('line', { x1: left, x2: W - right, y1: y(v), y2: y(v), class: 'grid' }))
    if (yText) root.append(svg('text', { x: left - 6, y: y(v) + 5, 'text-anchor': 'end' }, yText(v)))
  }
  root.append(svg('text', { x: left, y: H - 6 }, xText(x0)), svg('text', { x: W - right, y: H - 6, 'text-anchor': 'end' }, xText(x1)))
  if (middle) root.append(svg('text', { x: x((x0 + x1) / 2), y: H - 6, 'text-anchor': 'middle' }, xText((x0 + x1) / 2)))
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
  return root
}
