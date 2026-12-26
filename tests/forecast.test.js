import test from 'node:test'
import assert from 'node:assert/strict'
import * as app from '../src/app/projection.js'
import * as sim from './reference/sim.js'
import * as netto from './reference/netto.js'
import * as model from '../src/app/model.js'
import { demoState } from '../src/app/demo.js'
import { createStore, memoryBackend, SCHEMA } from '../src/storage/db.js'
import { upgradeData } from '../src/storage/upgrade.js'
import { validateData } from '../src/storage/validate.js'
import { createBackup, readBackup } from '../src/storage/backup.js'

const TODAY = '2026-06-15'

test('projectie en Monte Carlo zijn gelijk aan het dashboard', () => {
  assert.deepEqual(app.BOX3, netto.BOX3)
  assert.deepEqual(app.pathOf(1000, 7, -3, 50), sim.pathOf(1000, 7, -3, 50))
  for (const input of [{ start: 25000, years: 5, pay: 100, vol: 0.18, annual: 6 }, { start: 0, years: 3, pay: 250, vol: 0, annual: -2, run: 3 },
    { start: 80000, years: 2, pay: 0, vol: 0.3, annual: 9, run: 1, n: 101 }]) {
    assert.deepEqual(app.simulate(input), sim.simulate(input))
    for (const tax of [null, { ...netto.BOX3, partner: true, vrijstelling_gebruikt: 1000, dividendrendement: 1.5 }]) {
      const opts = { ...input, tax, startYear: 2027, inflation: 2, index: true }
      assert.deepEqual(app.netSimulate(opts), netto.netSimulate(opts))
    }
  }
  const tax = { ...netto.BOX3, partner: false, vrijstelling_gebruikt: 0, dividendrendement: 2 }
  const input = { start: 150000, years: 20, pay: 500, rate: 6, ter: 0.3, tax, startYear: 2027, inflation: 2.5, index: true }
  assert.deepEqual(app.buildUp(input), netto.buildUp(input))
  const u = app.buildUp(input)
  assert.ok(Math.abs(u.gross - u.costs - u.tax - u.inflation - u.net) < 1e-6 && u.tax > 0 && u.latent > 0)
  assert.throws(() => app.simulate({ start: 1, years: 1, pay: 0, vol: 0.1, annual: -100 }))
  assert.equal(app.simulate({ start: 1000, years: 1, pay: 0, vol: 0, annual: 5 }).loss, 0)
})

test('belastinginstellingen: standaard uit BOX3, eigen waarden gaan voor', () => {
  const f = app.defaultForecast()
  assert.deepEqual(app.taxSettings(f, 1.2), { ...app.BOX3, partner: false, vrijstelling_gebruikt: 0, dividendrendement: 1.2 })
  Object.assign(f.tax, { forfait: 5, dividend: 0, partner: true })
  const t = app.taxSettings(f, 1.2)
  assert.deepEqual([t.forfait, t.dividendrendement, app.allowance(t)], [5, 0, 2 * app.BOX3.vrijstelling])
})

test('historie als basis: MWR uit eigen cijfers, niets bij een lege of geblokkeerde portefeuille', () => {
  const data = demoState(TODAY).data
  const h = model.history(data, TODAY), o = model.overview(data, TODAY)
  assert.ok(Math.abs(h.mwr - o.returns.value * 100) < 1e-9)
  assert.ok(h.dividendYield >= 0 && h.asOf === o.asOf)
  assert.deepEqual(model.history(model.emptyData(), TODAY), { asOf: null, value: null, mwr: null, mwr5: null, twr: null, vol: null, short: false, dividendYield: 0 })
  const blocked = { ...data, sources: [{ ...data.sources[0], import: { ...data.sources[0].import, issues: [{ severity: 'blokkerend', code: 'corporate_action' }] } }] }
  assert.equal(model.history(blocked, TODAY).mwr, null)
})

/** Gegevens zoals versie 0.4.0 ze bewaarde: schema 1, zonder forecast. */
const old = () => {
  const state = demoState(TODAY), { groups, invest } = state.data
  const imported = state.data.sources[0].import
  const data = { import: imported, prices: state.data.prices.slice(0, 3), totals: [{ date: TODAY, value: 5 }], groups: groups.map(g => ({ ...g, isins: [g.voorkeur] })), exclude: [], funds: [], invest }
  return { ...state, data, schema: 1, revision: 'r1' }
}

test('schema 1 wordt 3 zonder iets te verliezen', async () => {
  assert.equal(SCHEMA, 3)
  const record = old()
  const store = createStore(memoryBackend(record))
  const loaded = await store.load()
  assert.equal(loaded.schema, 3)
  assert.deepEqual(loaded.data, upgradeData({ ...record.data, forecast: app.defaultForecast() }))
  checkUpgraded(loaded.data, record.data)
  assert.deepEqual(validateData(structuredClone(loaded.data)), loaded.data)
  assert.deepEqual(loaded.meta, record.meta)
  const saved = await store.save(loaded)
  assert.deepEqual(await store.load(), saved)
})

const checkUpgraded = (data, was) => {
  assert.deepEqual(data.sources, [{ id: 'degiro-1', kind: 'degiro', name: 'DEGIRO', import: was.import }])
  assert.deepEqual(data.totals, [{ source: 'degiro-1', date: TODAY, value: 5 }])
  assert.deepEqual([data.prices, data.groups, data.invest, data.import], [was.prices, was.groups, was.invest, undefined])
}

test('schema 2 (versie 0.5.0) wordt 3, ook zonder ingelezen bestand', async () => {
  const record = old()
  const two = { ...record, schema: 2, data: { ...record.data, forecast: { ...app.defaultForecast(), rate: 6 } } }
  const loaded = await createStore(memoryBackend(two)).load()
  checkUpgraded(loaded.data, two.data)
  assert.equal(loaded.data.forecast.rate, 6)
  const empty = await createStore(memoryBackend({ ...two, data: { ...two.data, import: null, totals: [] } })).load()
  assert.deepEqual([empty.data.sources, empty.data.totals], [[], []])
  const restored = await readBackup(await createBackup(two.data, 'proef-wachtwoord-1'), 'proef-wachtwoord-1')
  assert.deepEqual(restored, loaded.data)
})

test('back-up van versie 1 wordt geaccepteerd en aangevuld; ongeldige instellingen niet', async () => {
  const { data } = old()
  const restored = await readBackup(await createBackup(data, 'proef-wachtwoord-1'), 'proef-wachtwoord-1')
  assert.deepEqual(restored, upgradeData({ ...data, forecast: app.defaultForecast() }))
  checkUpgraded(restored, data)
  const forecast = { ...app.defaultForecast(), rate: 7, pay: 300, ter: 0.2, tax: { ...app.defaultForecast().tax, partner: true } }
  assert.deepEqual(validateData({ ...data, forecast }).forecast, forecast)
  for (const bad of [null, {}, { ...forecast, horizon: 7 }, { ...forecast, rate: 99 }, { ...forecast, pay: -1 }, { ...forecast, method: 'x' },
    { ...forecast, extra: 1 }, { ...forecast, tax: { ...forecast.tax, start_nieuw: 2000 } }, { ...forecast, sigma: '10' }, { ...forecast, inflation: null }])
    assert.throws(() => validateData({ ...data, forecast: bad }), JSON.stringify(bad))
})
