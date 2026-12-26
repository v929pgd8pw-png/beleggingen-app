import test from 'node:test'
import assert from 'node:assert/strict'
import { axisMoney, dateTicks, niceTicks, yearTicks } from '../src/app/chart.js'

const day = iso => Date.parse(iso + 'T00:00:00Z') / 864e5

test('grafiek: ronde aswaarden die alles omvatten', () => {
  assert.deepEqual(niceTicks(0, 48200), [0, 10000, 20000, 30000, 40000, 50000])
  assert.deepEqual(niceTicks(0, 0.23), [0, 0.05, 0.1, 0.15, 0.2, 0.25])
  for (const [low, high] of [[0, 1], [-0.13, 0.4], [-3000, 90], [0, 0], [0, 7.3e6], [0, 12345], [0, 10000]]) {
    const t = niceTicks(low, high)
    assert.ok(t[0] <= low && t.at(-1) >= high && t.length >= 2 && t.length <= 8 && t.includes(0), `${low} ${high}: ${t}`)
  }
})
test('grafiek: datums per jaar of maand, nooit te veel', () => {
  assert.deepEqual(dateTicks(day('2022-03-10'), day('2026-12-26')).map(t => t[1]), ['2023', '2024', '2025', '2026'])
  for (const from of ['2026-12-01', '2026-10-05', '2026-03-05', '2025-12-15', '2024-11-20', '2019-02-01', '1998-06-01'])
    assert.ok(dateTicks(day(from), day('2026-12-26')).length <= 6 && dateTicks(day(from), day('2026-12-26')).length >= 1, from)
  assert.ok(dateTicks(day('2026-01-01'), day('2026-12-26')).length >= 3)
  assert.deepEqual(yearTicks(120, 2027).map(t => t[1]), ['2027', '2029', '2031', '2033', '2035', '2037'])
  assert.deepEqual(yearTicks(360, 2027).at(-1), [360, '2057'])
})
test('grafiek: bedragen op de as zijn niet te grof afgerond', () => {
  assert.deepEqual([axisMoney(0, 50000), axisMoney(12500, 50000), axisMoney(2500, 10000), axisMoney(7500, 9000), axisMoney(1.25e6, 5e6)], ['€ 0', '€ 12,5k', '€ 2,5k', '€ 7.500', '€ 1,25 mln'])
})
