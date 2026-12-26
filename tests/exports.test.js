import test from 'node:test'
import assert from 'node:assert/strict'
import { check, problem } from '../scripts/check-exports.mjs'

const bytes = s => new TextEncoder().encode(s)
const HEAD = 'Datum,Tijd,Valutadatum,Product,ISIN\n'

test('geen echte exports, back-ups of sleutelbestanden in de repository', () => {
  assert.deepEqual(check(), [])
})

test('weigert op naam', () => {
  for (const f of ['Account.csv', 'tests/fixtures/echt.csv', 'x/Transacties.XLSX', 'rapport.pdf', '.env', '.env.local', '.dev.vars', 'beleggingen-backup-2026-01-01.json'])
    assert.ok(problem(f, bytes('')), f)
  for (const f of ['src/app/main.js', 'package.json', 'tests/fixtures/account.csv', 'docs/environment.md']) assert.equal(problem(f, bytes('tekst')), null, f)
})

test('weigert op inhoud, ook met een andere naam', () => {
  assert.ok(problem('a.txt', bytes('%PDF-1.7')))
  assert.ok(problem('a.bin', new Uint8Array([0x50, 0x4b, 3, 4, 0])))
  assert.ok(problem('a.json', bytes('{ "format": "beleggingen-backup" }')))
  assert.ok(problem('a.txt', bytes('\ufeff' + HEAD + '01-01-2024,10:00,01-01-2024,X,' + 'IE00' + 'BK5BQT80')))
  assert.ok(problem('tests/fixtures/account.csv', bytes(HEAD + '01-01-2024,10:00,01-01-2024,X,' + 'IE00' + 'BK5BQT80')))
  assert.equal(problem('tests/fixtures/account.csv', bytes(HEAD + '01-01-2024,10:00,01-01-2024,X,XFFICTIED009')), null)
  // openbaar voorbeeldnummer, gesplitst zodat dit bestand zelf door de controle komt
  assert.ok(problem('a.md', bytes('NL91' + 'ABNA0417164300')))
  assert.equal(problem('a.md', bytes('NL00' + 'ABNA0417164300')), null)
})
