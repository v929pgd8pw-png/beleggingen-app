import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { readFileSync } from 'node:fs'
import { install, DELAYS } from '../src/app/offline.js'
import { stamp } from '../scripts/stamp.mjs'

/** Verzonnen service worker die na de start naar een eindtoestand gaat. */
function worker(end) {
  const w = { state: 'installing', addEventListener(_, f) { setImmediate(() => { w.state = end; f() }) } }
  return w
}
const container = (...steps) => ({ calls: 0, async register() { const s = steps[Math.min(this.calls++, steps.length - 1)]; if (s instanceof Error) throw s; return s() } })

test('offline: lukt meteen, of na een mislukte installatie of een onbereikbaar bestand', async () => {
  const waits = [], wait = async ms => { waits.push(ms) }, found = []
  let c = container(() => ({ installing: worker('installed') }))
  assert.equal(await install(c, r => found.push(r), wait), true)
  assert.deepEqual([c.calls, waits.length, found.length], [1, 0, 1])
  c = container(new TypeError('netwerk'), () => ({ installing: worker('redundant') }), () => ({}), () => ({ installing: worker('installed') }))
  assert.equal(await install(c, () => {}, wait), true)
  assert.deepEqual([c.calls, waits], [4, DELAYS.slice(0, 3)])
  c = container(() => ({ active: {} }))
  assert.equal(await install(c, () => {}, wait), true)
})

test('offline: stopt na een vast aantal pogingen', async () => {
  let n = 0
  const c = container(new TypeError('netwerk'))
  assert.equal(await install(c, () => {}, async () => { n++ }), false)
  assert.deepEqual([c.calls, n], [DELAYS.length + 1, DELAYS.length])
})

test('service worker: een haperend bestand krijgt drie kansen', async () => {
  const run = async failures => {
    const on = {}, tries = {}
    const cache = { async add({ url }) { tries[url] = (tries[url] ?? 0) + 1; if (url === 'styles.css' && tries[url] <= failures) throw new TypeError('netwerk') } }
    const self = { APP_VERSION: 'x', addEventListener: (k, f) => { on[k] = f }, location: { origin: 'https://proef.test' } }
    vm.runInNewContext(readFileSync(new URL('../sw.js', import.meta.url), 'utf8'), {
      self, importScripts() {}, caches: { open: async () => cache }, Request: class { constructor(url) { this.url = url } }, setTimeout: f => setImmediate(f), URL,
    })
    let job
    on.install({ waitUntil: p => { job = p } })
    return job.then(() => tries['styles.css'], () => 'mislukt')
  }
  assert.deepEqual([await run(0), await run(2), await run(3)], [1, 3, 'mislukt'])
})

test('gebouwde service worker: controlegetal per bestand, geen los versiebestand, eigen map per inhoud', async () => {
  const source = readFileSync(new URL('../sw.js', import.meta.url), 'utf8'), read = extra => f => f === 'src/app/version.js' ? "self.APP_VERSION = '1.2.3'" : f + (f === 'styles.css' ? extra : '')
  const run = async code => {
    const on = {}, added = [], names = []
    vm.runInNewContext(code, {
      self: { addEventListener: (k, f) => { on[k] = f } }, importScripts() { assert.fail('laadt een los bestand') }, setTimeout, URL,
      caches: { open: async n => { names.push(n); return { async add(r) { added.push(r) } } } }, Request: class { constructor(url, o) { Object.assign(this, { url }, o) } },
    })
    let job
    on.install({ waitUntil: p => { job = p } })
    await job
    return { name: names[0], added }
  }
  const a = await run(stamp(source, read(''))), b = await run(stamp(stamp(source, read('')), read(' ')))
  assert.ok(a.added.length > 60 && a.added.every(r => /^sha256-[\w+/]{43}=$/.test(r.integrity) && r.cache === 'reload'))
  assert.match(a.name, /^beleggingen-1\.2\.3-[0-9a-f]{12}$/)
  assert.notEqual(a.name, b.name)
  assert.equal(a.added.filter((r, i) => r.integrity !== b.added[i].integrity).length, 1)
  assert.throws(() => stamp('leeg', read('')), /BUILD/)
})
