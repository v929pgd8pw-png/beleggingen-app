import test from 'node:test'
import assert from 'node:assert/strict'
import { nextPurchase, validateGroups } from '../src/engine/allocation.js'
import { A, B, C, D, random } from './helpers.js'

const today = '2024-06-10'
const pos = (isin, quantity, price, priceDate = today) => ({ isin, quantity, price, priceDate })
const group = (id, streef, isins, voorkeur = '') => ({ id, naam: id, streef, isins, voorkeur })
const two = [group('a', 60, [A]), group('b', 40, [B])]

test('alleen het tekort krijgt de inleg', () => {
  const r = nextPurchase([pos(A, 60, 10), pos(B, 4, 50)], [group('a', 50, [A]), group('b', 50, [B])], { inleg: 200, today })
  assert.deepEqual(r.groups.map(g => [g.buyAmount, g.units]), [[0, null], [200, 4]])
  assert.deepEqual([r.status, r.top, r.leftover], ['ok', 'b', 0])
  assert.equal(r.groups[1].after, 0.4)
})

test('hele stuks en restant', () => {
  const r = nextPurchase([pos(A, 100 / 30, 30), pos(B, 100 / 7, 7)], two, { inleg: 100, today })
  assert.deepEqual(r.groups.map(g => [g.units, g.buyAmount]), [[2, 60], [3, 21]])
  assert.equal(r.leftover, 19)
  near(r.groups[0].after, 160 / 281)
})
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`)

test('kleine orders vallen af', () => {
  const r = nextPurchase([pos(A, 10, 10), pos(B, 10, 10)], two, { inleg: 100, minOrder: 30, today })
  assert.deepEqual(r.groups.map(g => g.buyAmount), [100, 0])
  assert.match(r.groups[1].reason, /minimumorder/)
  const none = nextPurchase([pos(A, 10, 10), pos(B, 10, 10)], two, { inleg: 20, minOrder: 30, today })
  assert.deepEqual([none.status, none.leftover], ['niets te kopen', 20])
})

test('keuze nodig, voorkeur, lege groep met fonds', () => {
  const groups = [group('a', 50, [A, B]), group('c', 50, [C])]
  const positions = [pos(A, 1, 10), pos(C, 0, 20)]
  const r = nextPurchase(positions, groups, { inleg: 100, today })
  const [a, c] = r.groups
  assert.deepEqual([a.needsChoice, a.isin, a.units], [true, null, null])
  assert.equal(a.buyAmount, 45)
  assert.deepEqual([c.isin, c.units, c.buyAmount], [C, 2, 40])
  const chosen = nextPurchase([...positions, pos(B, 0, 5)], [group('a', 50, [A, B], B), groups[1]], { inleg: 100, today })
  assert.deepEqual([chosen.groups[0].needsChoice, chosen.groups[0].isin, chosen.groups[0].units], [false, B, 9])
})

test('oude of ontbrekende koers: bedrag zonder stuks met reden', () => {
  const stale = nextPurchase([pos(A, 1, 10, '2024-05-25')], [group('a', 100, [A])], { inleg: 50, today })
  assert.deepEqual([stale.groups[0].buyAmount, stale.groups[0].units, stale.withoutPrice], [50, null, [A]])
  assert.match(stale.groups[0].reason, /ouder/)
  const empty = nextPurchase([], [group('a', 100, [A])], { inleg: 50, today })
  assert.match(empty.groups[0].reason, /geen koers/)
  const unlinked = nextPurchase([], [group('a', 100, [])], { inleg: 50, today })
  assert.match(unlinked.groups[0].reason, /geen fonds/)
  const unknown = nextPurchase([pos(A, 1, null)], [group('a', 100, [A])], { inleg: 50, today })
  assert.deepEqual([unknown.status, unknown.groups, unknown.leftover], ['waarde onbekend', [], 50])
})

test('1 stuk is te duur', () => {
  const r = nextPurchase([pos(A, 1, 500)], [group('a', 100, [A])], { inleg: 100, today })
  assert.deepEqual([r.status, r.groups[0].units, r.leftover], ['niets te kopen', 0, 100])
  assert.match(r.groups[0].reason, /1 stuk/)
})

test('niet meetellen en niet ingedeeld', () => {
  const r = nextPurchase([pos(A, 10, 10), pos(B, 10, 10), pos(C, 100, 10), pos(D, 10, 10)], two, { inleg: 100, today, exclude: [C] })
  assert.deepEqual(r.unassigned, [D])
  near(r.groups[0].now, 1 / 2)
  // dezelfde aankoop als zonder de niet-ingedeelde positie, ook als die geen koers heeft
  const base = nextPurchase([pos(A, 10, 10), pos(B, 10, 10)], two, { inleg: 100, today })
  const unknown = nextPurchase([pos(A, 10, 10), pos(B, 10, 10), pos(D, 10, null)], two, { inleg: 100, today })
  assert.deepEqual(r.groups, base.groups)
  assert.deepEqual(unknown.groups, base.groups)
  assert.deepEqual([unknown.status, unknown.unassigned], ['ok', [D]])
})

test('instellingen controleren', () => {
  assert.deepEqual(validateGroups([]), [])
  assert.equal(nextPurchase([], [], { inleg: 10, today }).status, 'niet ingesteld')
  assert.deepEqual(validateGroups([group('a', 33.33, []), group('b', 33.33, []), group('c', 33.335, [])]), [])
  assert.ok(validateGroups([group('a', 99.9, [])]).length)
  assert.ok(validateGroups([group('a', 101, []), group('b', -1, [])]).length >= 2)
  assert.ok(validateGroups([group('a', NaN, [])]).length)
  assert.ok(validateGroups([group('a', 50, [A]), group('b', 50, [A])]).length)
  assert.ok(validateGroups([group('a', 100, [A])], [A]).length)
  assert.ok(validateGroups([group('a', 100, [A], B)]).length)
  assert.ok(validateGroups([{ ...group('a', 100, []), naam: 'x'.repeat(41) }]).length)
  assert.ok(validateGroups(Array.from({ length: 21 }, (_, i) => group('g' + i, 100 / 21, []))).length)
  assert.equal(nextPurchase([], [group('a', 90, [])], { inleg: 10, today }).status, 'ongeldige instellingen')
})

test('eigenschappen: nooit meer dan de inleg, nooit verkopen, nooit onder het minimum', () => {
  const rnd = random(42), int = n => Math.floor(rnd() * n)
  let bought = 0
  for (let run = 0; run < 5000; run++) {
    const n = 1 + int(6)
    const cuts = Array.from({ length: n - 1 }, () => int(101)).sort((a, b) => a - b)
    const weights = [...cuts, 100].map((c, i) => c - (i ? cuts[i - 1] : 0))
    const isins = Array.from({ length: n * 2 }, (_, i) => `I${i}`)
    const groups = weights.map((w, i) => group('g' + i, w, rnd() < 0.2 ? [isins[2 * i], isins[2 * i + 1]] : rnd() < 0.1 ? [] : [isins[2 * i]]))
    const positions = isins.filter(() => rnd() < 0.8).map(i =>
      pos(i, rnd() < 0.3 ? 0 : rnd() * 50, 0.5 + rnd() * (rnd() < 0.2 ? 900 : 90), rnd() < 0.1 ? '2024-01-01' : today))
    const inleg = int(200000) / 100, minOrder = rnd() < 0.3 ? 0 : int(30000) / 100
    const r = nextPurchase(positions, groups, { inleg, minOrder, today })
    const spent = r.groups.reduce((s, g) => s + Math.round(g.buyAmount * 100), 0)
    const ctx = `run ${run}`
    assert.ok(spent <= Math.round(inleg * 100), ctx)
    assert.equal(Math.round(r.leftover * 100), Math.round(inleg * 100) - spent, ctx)
    for (const g of r.groups) {
      assert.ok(g.buyAmount >= 0 && (g.units === null || (g.units >= 0 && Number.isInteger(g.units))), ctx)
      assert.ok(g.buyAmount === 0 || Math.round(g.buyAmount * 100) >= Math.round(minOrder * 100), ctx)
      if (g.units > 0) {
        const p = positions.find(x => x.isin === g.isin).price
        assert.ok(Math.abs(g.units * p - g.buyAmount) <= 0.0051, ctx)
        bought++
      }
    }
  }
  assert.ok(bought > 1000, String(bought))
})

test('restant opent een nieuwe order met genoeg stuks voor het minimum', () => {
  // a kan niets kopen (1 stuk te duur); b viel af onder het minimum en krijgt nu 2 x 60
  const r = nextPurchase([pos(A, 1, 1000), pos(B, 0, 60)], [group('a', 90, [A]), group('b', 10, [B])], { inleg: 300, minOrder: 100, today })
  assert.deepEqual(r.groups.map(g => g.units), [0, 2])
  assert.deepEqual([r.groups[1].buyAmount, r.leftover], [120, 180])
})
