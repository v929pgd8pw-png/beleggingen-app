import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { serve, securityHeaders, ALLOWED } from '../scripts/serve.mjs'

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const read = f => readFileSync(path.join(ROOT, f), 'utf8')
const sources = readdirSync(path.join(ROOT, 'src'), { recursive: true }).filter(f => f.endsWith('.js')).map(f => 'src/' + f.replaceAll('\\', '/'))
const precache = [...read('sw.js').match(/const FILES = \[([\s\S]*?)\]/)[1].matchAll(/'([^']+)'/g)].map(m => m[1])

test('precachelijst klopt met de bestanden en alle imports', () => {
  for (const f of precache) assert.ok(f === './' || (existsSync(path.join(ROOT, f)) && ALLOWED.test(f)), f)
  const seen = new Set()
  const visit = f => {
    if (seen.has(f)) return
    seen.add(f)
    for (const [, spec] of read(f).matchAll(/(?:^|\n)\s*(?:import|export)\s[^'"\n]*?from\s*'([^']+)'|(?:^|\n)\s*import\s*'([^']+)'/g).map(m => [m[0], m[1] ?? m[2]]))
      visit(path.posix.join(path.posix.dirname(f), spec))
  }
  visit('src/app/main.js')
  for (const f of [...seen, ...sources]) assert.ok(precache.includes(f), `ontbreekt in sw.js: ${f}`)
  const html = [...read('index.html').matchAll(/(?:src|href)="([^"]+)"/g)].map(m => m[1])
  const icons = JSON.parse(read('manifest.webmanifest')).icons.map(i => i.src)
  assert.ok(precache.includes('./') && !precache.includes('index.html'), 'index.html wordt door de hosting omgeleid')
  for (const f of [...html, ...icons]) assert.ok(precache.includes(f), `ontbreekt in sw.js: ${f}`)
})

test('CSP in pagina en headers, zonder unsafe', () => {
  const meta = read('index.html').match(/Content-Security-Policy" content="([^"]+)"/)[1]
  const headers = securityHeaders(), csp = headers['Content-Security-Policy']
  for (const rule of ["default-src 'none'", "script-src 'self'", "style-src 'self'", "img-src 'self' data: blob:", "connect-src 'self' https://www.alphavantage.co https://api.twelvedata.com https://api.frankfurter.dev https://raw.githubusercontent.com", "manifest-src 'self'", "worker-src 'self'", "form-action 'none'", "base-uri 'none'"]) {
    assert.ok(meta.split('; ').includes(rule), rule)
    assert.ok(csp.split('; ').includes(rule), rule)
  }
  assert.ok(csp.includes("frame-ancestors 'none'") && !/unsafe/.test(meta + csp))
  assert.equal(headers['Referrer-Policy'], 'no-referrer')
  assert.equal(headers['X-Content-Type-Options'], 'nosniff')
  for (const word of ['camera=()', 'microphone=()', 'geolocation=()']) assert.ok(headers['Permissions-Policy'].includes(word))
  assert.ok(headers['Strict-Transport-Security'])
  assert.ok(!/<script(?![^>]*\ssrc=)|<style|\sstyle=|\son\w+=/.test(read('index.html')))
})

const URLS = {
  'src/app/quotes.js': ['https://finance.yahoo.com/lookup/?s='],
  'src/prices/alphavantage.js': ['https://www.alphavantage.co/query', 'https://www.alphavantage.co/support/#api-key'],
  'src/prices/symbols.js': ['https://api.twelvedata.com/symbol_search'],
  'src/prices/pack.js': ['https://raw.githubusercontent.com/v929pgd8pw-png/beleggingen-app/koersen/prices.json'],
  'src/prices/fx.js': ['https://api.frankfurter.dev/v1/'],
}

test('geen HTML uit tekst, geen eval, geen logregels, geen andere sites', () => {
  for (const f of [...sources, 'sw.js']) {
    const code = read(f)
    assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\s*\(|new Function|DOMParser|createContextualFragment/.test(code), f)
    assert.ok(!/console\./.test(code), `${f}: console`)
    assert.ok(!/setAttribute\(\s*'style'|style:\s*(`|'(?!currency'|percent'))/.test(code), `${f}: style-attribuut`)
    // elke externe host alleen in zijn eigen bestand
    const urls = [...new Set((code.match(/https?:\/\/[^'\s`]+/g) ?? []).filter(u => u !== 'http://www.w3.org/2000/svg'))]
    assert.deepEqual(urls, URLS[f] ?? [], `${f}: externe url`)
    assert.ok(!/XMLHttpRequest|sendBeacon|WebSocket|EventSource/.test(code), f)
    if (f !== 'sw.js' && !f.startsWith('src/prices/')) assert.ok(!/\bfetch\s*\(/.test(code), `${f}: fetch`)
  }
})

test('ontwikkelserver geeft alleen de app, met headers', async () => {
  const server = await serve(0)
  const base = `http://127.0.0.1:${server.address().port}/`
  try {
    const [index, ...hidden] = await Promise.all(['', 'package.json', 'tests/app.test.js', '.git/config', '_headers', 'src/../package.json', 'scripts/serve.mjs'].map(f => fetch(base + f)))
    assert.equal(index.status, 200)
    assert.ok(index.headers.get('content-security-policy').includes("frame-ancestors 'none'"))
    assert.deepEqual(hidden.map(r => r.status), hidden.map(() => 404))
    assert.equal(server.address().address, '127.0.0.1')
  } finally { server.close() }
})
