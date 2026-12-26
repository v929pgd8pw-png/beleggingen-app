/** Maakt dist/ met uitsluitend de bestanden die gepubliceerd mogen worden. */
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { ALLOWED } from './serve.mjs'
import { stamp } from './stamp.mjs'

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url))), OUT = path.join(ROOT, 'dist')
const EXTRA = ['_headers', '404.html']
const list = dir => readdirSync(path.join(ROOT, dir), { recursive: true, withFileTypes: true })
  .filter(e => e.isFile()).map(e => path.relative(ROOT, path.join(e.parentPath, e.name)).replaceAll('\\', '/'))

const files = [...EXTRA, 'index.html', 'styles.css', 'sw.js', 'manifest.webmanifest', ...list('icons'), ...list('src')]
const unexpected = files.filter(f => !EXTRA.includes(f) && !ALLOWED.test(f))
if (unexpected.length) throw new Error('Onverwacht bestand, niet gepubliceerd: ' + unexpected.join(', '))
rmSync(OUT, { recursive: true, force: true })
for (const f of files) {
  mkdirSync(path.dirname(path.join(OUT, f)), { recursive: true })
  cpSync(path.join(ROOT, f), path.join(OUT, f))
}
const sw = path.join(OUT, 'sw.js')
writeFileSync(sw, stamp(readFileSync(sw, 'utf8'), f => readFileSync(path.join(OUT, f))))
console.log(`dist/: ${files.length} bestanden, versie ${readFileSync(path.join(ROOT, 'src/app/version.js'), 'utf8').match(/'([^']+)'/)[1]}`)
