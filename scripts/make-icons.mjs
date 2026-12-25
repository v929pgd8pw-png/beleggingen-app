/** Maakt de eigen, eenvoudige pictogrammen (drie staven) als PNG. Eenmalig: node scripts/make-icons.mjs */
import { deflateSync, crc32 } from 'node:zlib'
import { writeFileSync } from 'node:fs'

const BG = [23, 89, 74], BARS = [[246, 242, 234], [232, 173, 92], [246, 242, 234]]
const chunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type), data]), out = Buffer.alloc(body.length + 8)
  out.writeUInt32BE(data.length); body.copy(out, 4); out.writeUInt32BE(crc32(body), body.length + 4)
  return out
}
function png(size, pad) {
  const raw = Buffer.alloc((size * 3 + 1) * size)
  const inner = size * (1 - 2 * pad), left = size * pad, bottom = size - left
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const u = (x - left) / inner, v = (bottom - y) / inner
    const i = Math.floor(u * 3)
    const bar = i >= 0 && i < 3 && (u * 3 - i) > 0.15 && (u * 3 - i) < 0.85 && v >= 0 && v < [0.45, 0.7, 1][i]
    raw.set(bar ? BARS[i] : BG, y * (size * 3 + 1) + 1 + x * 3)
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(size, 0); head.writeUInt32BE(size, 4); head.set([8, 2], 8)
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}
for (const [name, size, pad] of [['icon-192', 192, 0.18], ['icon-512', 512, 0.18], ['maskable-512', 512, 0.27], ['apple-touch-icon', 180, 0.2]])
  writeFileSync(new URL(`../icons/${name}.png`, import.meta.url), png(size, pad))
