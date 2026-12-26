import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { readFileSync } from 'node:fs'
import { install, DELAYS } from '../src/app/offline.js'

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
