/** Zet versie en controlegetal per bestand in sw.js, zodat een half uitgerolde versie nooit bewaard wordt. */
import { createHash } from 'node:crypto'

const LINE = /^const BUILD = .*$/m
const sha = (data, form) => createHash('sha256').update(data).digest(form)

/** read(bestand) -> inhoud zoals die gepubliceerd wordt. */
export function stamp(sw, read) {
  if (!LINE.test(sw)) throw new Error('sw.js mist de regel BUILD')
  const files = [...sw.match(/const FILES = \[([\s\S]*?)\]/)[1].matchAll(/'([^']+)'/g)].map(m => m[1])
  const hashes = Object.fromEntries(files.map(f => [f, 'sha256-' + sha(read(f === './' ? 'index.html' : f), 'base64')]))
  const version = String(read('src/app/version.js')).match(/'([^']+)'/)[1]
  // ook de inhoud telt mee in de naam: een nieuwe installatie schrijft nooit in de map van de werkende versie
  const id = `${version}-${sha(JSON.stringify(hashes), 'hex').slice(0, 12)}`
  return sw.replace(LINE, () => 'const BUILD = ' + JSON.stringify({ id, hashes }))
}
