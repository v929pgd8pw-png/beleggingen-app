/** Kleine lijngrafiek in SVG. series: [{klasse, points: [[x, y|null, geschat]]}]. */
import { svg } from './dom.js'

export function lineChart({ series, label, yText, xText }) {
  const W = 640, H = 300, left = yText ? 100 : 8, right = 8, top = 24, bottom = 28
  const all = series.flatMap(s => s.points).filter(p => p[1] != null)
  if (all.length < 2) return null
  const x0 = Math.min(...all.map(p => p[0])), x1 = Math.max(...all.map(p => p[0]))
  const y0 = Math.min(0, ...all.map(p => p[1])), y1 = Math.max(...all.map(p => p[1])) * 1.05 || 1
  const x = v => left + (x1 === x0 ? 0 : (v - x0) / (x1 - x0)) * (W - left - right)
  const y = v => H - bottom - (v - y0) / (y1 - y0) * (H - top - bottom)
  const root = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart', role: 'img', 'aria-label': label })
  for (let i = 0; i <= 3; i++) {
    const v = y0 + (y1 - y0) * i / 3
    root.append(svg('line', { x1: left, x2: W - right, y1: y(v), y2: y(v), class: 'grid' }))
    if (yText) root.append(svg('text', { x: left - 6, y: y(v) + 5, 'text-anchor': 'end' }, yText(v)))
  }
  root.append(svg('text', { x: left, y: H - 6 }, xText(x0)), svg('text', { x: W - right, y: H - 6, 'text-anchor': 'end' }, xText(x1)))
  for (const s of series) {
    let solid = '', dashed = '', prev = null
    for (const p of s.points) {
      if (p[1] == null) { prev = null; continue }
      if (prev) {
        const part = `M${x(prev[0])} ${y(prev[1])}L${x(p[0])} ${y(p[1])}`
        if (prev[2] || p[2]) dashed += part; else solid += part
      }
      prev = p
    }
    if (solid) root.append(svg('path', { d: solid, class: `line ${s.klasse}` }))
    if (dashed) root.append(svg('path', { d: dashed, class: `line estimate ${s.klasse}` }))
  }
  return root
}
