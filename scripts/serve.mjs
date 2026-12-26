/** Kleine server voor ontwikkeling: alleen de bestanden van de app, met de headers uit _headers, alleen op 127.0.0.1. */
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import path from 'node:path'

/** APP_ROOT=dist test precies wat gepubliceerd wordt. */
const ROOT = process.env.APP_ROOT ? path.resolve(process.env.APP_ROOT) : path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.webmanifest': 'application/manifest+json', '.png': 'image/png' }
export const ALLOWED = /^(index\.html|styles\.css|sw\.js|manifest\.webmanifest|icons\/[\w-]+\.png|src\/([\w-]+\/)+[\w-]+\.js)$/

export const securityHeaders = () => Object.fromEntries(readFileSync(path.join(ROOT, '_headers'), 'utf8')
  .split(/\r?\n/).filter(l => /^\s+[^\s!]/.test(l)).map(l => [l.slice(0, l.indexOf(':')).trim(), l.slice(l.indexOf(':') + 1).trim()]))

/** override: {bestand: inhoud}, alleen gebruikt door de browsertest om een nieuwe versie of (met null) een verbroken verbinding na te bootsen. */
export function serve(port = 4173, log = () => {}, override = {}) {
  const headers = securityHeaders()
  const server = createServer(async (req, res) => {
    const send = (status, body = '', type = 'text/plain') => { res.writeHead(status, { ...headers, 'Content-Type': type }); res.end(body) }
    log(req.method, req.url)
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(405)
    // net als Cloudflare Pages: .html-adressen worden omgeleid
    if (/^\/index\.html(\?|$)/.test(req.url)) { res.writeHead(308, { ...headers, Location: '/' }); return res.end() }
    const file = req.url.split('?')[0].slice(1) || 'index.html'
    if (!ALLOWED.test(file)) return send(404, 'Niet gevonden')
    if (override[file] === null) return req.socket.destroy()
    try { send(200, override[file] ?? await readFile(path.join(ROOT, file)), TYPES[path.extname(file)]) }
    catch { send(404, 'Niet gevonden') }
  })
  return new Promise((resolve, reject) => server.once('error', reject).listen(port, '127.0.0.1', () => resolve(server)))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const server = await serve(Number(process.argv[2]) || 4173)
  console.log(`http://127.0.0.1:${server.address().port}/`)
}
