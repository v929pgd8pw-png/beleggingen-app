import test from 'node:test'
import assert from 'node:assert/strict'
import { spreadView, setSplit, treemap, regionOfIsin, regionId, REGIONS, isKnown } from '../src/app/spread.js'
import { WORLD } from '../src/app/worldmap.js'
import { demoState, DEMO_FUNDS } from '../src/app/demo.js'
import { emptyData } from '../src/app/model.js'
import { validateData } from '../src/storage/validate.js'

const TODAY = '2026-06-15'
const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) <= e, `${a} is niet ${b}`)
const demo = () => demoState(TODAY).data
const get = (rows, id) => rows.find(r => r.id === id)?.value ?? 0
const only = (data, i) => ({ ...data, sources: [data.sources[i]] })

test('regio en sector tellen altijd op tot het totaal', () => {
  for (const data of [demo(), only(demo(), 0), only(demo(), 1), { ...demo(), splits: {} }]) {
    const v = spreadView(data, TODAY)
    for (const rows of [v.regions, v.sectors]) {
      near(rows.reduce((t, r) => t + r.value, 0), v.total, 1e-4)
      near(rows.reduce((t, r) => t + r.share, 0), 1)
      for (const r of rows) near(r.from.reduce((t, [, x]) => t + x, 0), r.value, 1e-4)
    }
  }
})

test('eigen invoer per fonds, met de hand nagerekend', () => {
  const data = only(demo(), 0), v = spreadView(data, TODAY), value = i => v.positions.find(p => p.isin === DEMO_FUNDS[i].isin).value
  near(get(v.regions, 'na'), value(0) * 0.65)
  near(get(v.regions, 'as'), value(0) * 0.13 + value(1) * 0.78)
  near(get(v.regions, 'geen'), value(2))
  near(get(v.regions, 'onbekend'), value(0) * 0.01)
  const none = spreadView({ ...data, splits: {} }, TODAY)
  assert.deepEqual([none.unknownRegion, none.unknownSector, none.regions.filter(isKnown).length], [1, 1, 0])
  const over = spreadView(setSplit(data, DEMO_FUNDS[0].isin, { regions: { na: 100.4 } }), TODAY)
  near(get(over.regions, 'na'), value(0))
})

test('Auréus: regio’s gelden alleen voor het aandelendeel; de rest heet geen aandelen', () => {
  const data = only(demo(), 1), src = data.sources[0], v = spreadView(data, TODAY)
  const base = src.positions[0].value, rest = src.positions.slice(1).reduce((t, p) => t + p.value, 0)
  near(get(v.regions, 'na'), base * 0.5); near(get(v.regions, 'rest'), base * 0.1); near(get(v.regions, 'geen'), rest)
  // zonder sectortabel uit de fondsinhoud: 22% + 7% IT, 20% ETF onbekend
  near(get(v.sectors, 'it'), base * 0.29); near(get(v.sectors, 'onbekend'), base * 0.2)
  assert.ok(v.sectors.some(s => s.name === 'Consument'))
  const table = structuredClone(data)
  table.sources[0].sectors = [{ name: 'IT', weight: 0.6, indexWeight: null }, { name: 'Niet-cyclische consumentengoederen', weight: 0.4, indexWeight: null }]
  const t = spreadView(table, TODAY)
  near(get(t.sectors, 'it'), base * 0.6); near(get(t.sectors, 'dagelijks'), base * 0.4)
})

test('landcode in ISIN alleen bij aandelen; paradijzen blijven onbekend', () => {
  assert.deepEqual(['US0378331005', 'NL0010273215', 'KYG875721634', 'JP3633400001', 'XS0000000000'].map(regionOfIsin), ['na', 'eu', null, 'as', null])
  assert.deepEqual(['Noord Amerika', 'Europa', 'Overige', 'Azië', 'Japan', 'Opkomende markten', 'Latijns-Amerika', 'Pacific', 'Australië'].map(regionId), ['na', 'eu', 'rest', 'as', 'as', 'rest', 'la', 'as', 'oc'])
})

test('kaart: elke regio heeft stippen, alle regels even lang', () => {
  assert.equal(new Set(WORLD.map(r => r.length)).size, 1)
  assert.deepEqual([...new Set(WORLD.join(''))].sort(), ['.', ...REGIONS.map(r => r.dot)].sort())
})

test('vlakken: oppervlak evenredig, binnen het kader, zonder overlap', () => {
  const items = [40, 25, 12, 9, 7, 4, 2, 1].map(value => ({ value })), tiles = treemap(items, 640, 420)
  tiles.forEach((t, i) => {
    near(t.w * t.h, items[i].value / 100 * 640 * 420, 1e-4)
    assert.ok(t.x >= -1e-6 && t.y >= -1e-6 && t.x + t.w <= 640.001 && t.y + t.h <= 420.001)
    for (const o of tiles.slice(i + 1)) assert.ok(t.x + t.w <= o.x + 1e-6 || o.x + o.w <= t.x + 1e-6 || t.y + t.h <= o.y + 1e-6 || o.y + o.h <= t.y + 1e-6)
  })
  assert.deepEqual(treemap([], 10, 10), [])
})

test('bewaren: oudere gegevens geldig, te veel of onbekend geweigerd', () => {
  const data = demo(), { splits, ...old } = data
  assert.deepEqual(validateData(old).splits, {})
  assert.deepEqual(validateData(data).splits, splits)
  const isin = DEMO_FUNDS[0].isin
  for (const bad of [{ regions: { na: 70, eu: 31 }, sectors: {} }, { regions: { mars: 1 }, sectors: {} }, { regions: { na: -1 }, sectors: {} }])
    assert.throws(() => validateData({ ...data, splits: { [isin]: bad } }))
  assert.deepEqual(setSplit(data, isin, {}).splits[isin], undefined)
  assert.equal(spreadView(emptyData(), TODAY).total, 0)
})
