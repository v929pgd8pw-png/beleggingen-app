import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import * as r from '../src/engine/returns.js'
import { act, random, addDays } from './helpers.js'

function portfolio(seed, start, days) {
  const rnd = random(seed), activities = [], points = [], end = addDays(start, days)
  let value = 0
  for (let d = start; ; d = addDays(d, 1 + Math.floor(rnd() * 9))) {
    if (d > end) d = end
    value *= 1 + (rnd() - 0.48) * 0.06
    const x = d === start ? 0 : rnd()
    const amount = Math.round((50 + rnd() * 900) * 100) / 100, fee = Math.round(rnd() * 300) / 100
    if (x < 0.25) { activities.push(act('BUY', d, amount, fee)); value += amount }
    else if (x < 0.32 && value > 100) { const v = Math.round(value * rnd() * 0.5 * 100) / 100; activities.push(act('SELL', d, v, fee)); value -= v }
    else if (x < 0.4) activities.push(act('DIVIDEND', d, Math.round(rnd() * 2000) / 100, Math.round(rnd() * 300) / 100))
    else if (x < 0.43) activities.push(act('INTEREST', d, Math.round((rnd() - 0.5) * 500) / 100))
    else if (x < 0.46) activities.push(act('FEE', d, 2.5))
    const missing = seed % 7 === 0 && rnd() < 0.01
    points.push({ date: d, value: missing ? null : Math.round(value * 100) / 100 })
    if (d === end) break
  }
  const cashflows = [[start, -1000], [addDays(start, 100), -250], [end, Math.round((900 + rnd() * 900) * 100) / 100]]
  return { activities, points, cashflows }
}

const shadow = (base, end) => Number(end.date.slice(5, 7)) % 5 === 0 ? null : end.value * 1.01

function js(c) {
  const flows = r.flowsFromActivities(c.activities)
  const index = r.buildIndex(c.points, flows)
  const months = r.monthlyReturns(index)
  return {
    flows: Object.fromEntries(flows), index, periods: r.periods(index), years: r.calendarYears(index), months,
    vol: r.volatility(months), deposits: r.netDeposits(c.points.map(p => p.date).sort(), flows), xirr: r.xirr(c.cashflows),
    mwr: r.moneyWeighted(c.points, flows), shadow: r.moneyWeighted(c.points, flows, shadow),
  }
}

let compared = 0
function same(a, b, path) {
  if (typeof b === 'number') {
    assert.ok(typeof a === 'number' && Math.abs(a - b) < 1e-6, `${path}: ${a} != ${b}`)
    compared++
  } else if (b && typeof b === 'object') {
    assert.ok(a && typeof a === 'object', path)
    assert.deepEqual(Object.keys(a).sort(), Object.keys(b).sort(), path)
    for (const k of Object.keys(b)) same(a[k], b[k], `${path}.${k}`)
  } else assert.equal(a, b, path)
}

test('rendementen zijn gelijk aan twr.py', () => {
  const cases = [
    portfolio(1, '2019-03-14', 2100), portfolio(2, '2024-05-06', 120), portfolio(3, '2023-02-28', 366), // eindigt 29-02-2024
    portfolio(4, '2020-02-29', 1461), portfolio(5, '2021-01-01', 800), portfolio(7, '2018-12-31', 2200), portfolio(14, '2022-11-15', 500),
    portfolio(8, '2023-01-01', 364),
  ]
  assert.equal(cases[2].points.at(-1).date, '2024-02-29')
  const types = new Set(cases.flatMap(c => c.activities.map(a => a.type)))
  assert.equal(types.size, 5)
  const out = execFileSync(process.env.PYTHON || 'python', ['-I', '-B', fileURLToPath(new URL('reference/run.py', import.meta.url))],
    { input: JSON.stringify(cases), maxBuffer: 1e8, encoding: 'utf8' })
  JSON.parse(out).forEach((expected, i) => same(js(cases[i]), expected, `geval ${i}`))
  assert.ok(compared > 2000, String(compared))
})
