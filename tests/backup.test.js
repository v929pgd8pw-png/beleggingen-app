import test from 'node:test'
import assert from 'node:assert/strict'
import { createBackup, readBackup, readHeader, ITERATIONS } from '../src/storage/backup.js'
import { demoState } from '../src/app/demo.js'

const PASSWORD = 'proef-wachtwoord-1'
const data = demoState('2026-06-15').data
const file = await createBackup(data, PASSWORD)
const change = edit => { const f = JSON.parse(file); edit(f); return JSON.stringify(f) }
const flip = text => (text[0] === 'A' ? 'B' : 'A') + text.slice(1)

test('heen en terug, versleuteld en telkens anders', async () => {
  assert.deepEqual(await readBackup(file, PASSWORD), data)
  const head = JSON.parse(file)
  assert.equal(head.iterations, ITERATIONS)
  assert.ok(ITERATIONS >= 600000 && !file.includes('XFDEMO') && !file.includes(PASSWORD))
  const again = JSON.parse(await createBackup(data, PASSWORD))
  assert.ok(again.salt !== head.salt && again.iv !== head.iv)
  await assert.rejects(createBackup(data, 'kort'), { code: 'kort' })
})

test('verkeerd wachtwoord en geknoei', async () => {
  await assert.rejects(readBackup(file, PASSWORD + 'x'), { code: 'wachtwoord' })
  for (const edit of [f => { f.data = flip(f.data) }, f => { f.iv = flip(f.iv) }, f => { f.salt = flip(f.salt) }, f => { f.iterations += 1 }])
    await assert.rejects(readBackup(change(edit), PASSWORD), { code: 'wachtwoord' })
})

test('vijandige of vreemde bestanden worden geweigerd vóór er gerekend wordt', () => {
  const started = performance.now()
  for (const edit of [f => { f.iterations = 2000001 }, f => { f.iterations = 1e12 }, f => { f.iterations = 1 }, f => { f.iterations = '600000' },
    f => { f.format = 'iets anders' }, f => { f.salt = '***' }, f => { f.iv = 'AAAA' }, f => { delete f.data }])
    assert.throws(() => readHeader(change(edit)), { code: 'geen_backup' })
  for (const text of ['', 'geen json', 'null', '[]', '{}']) assert.throws(() => readHeader(text), { code: 'geen_backup' })
  assert.ok(performance.now() - started < 200)
})

test('goed versleuteld maar ongeldige inhoud', async () => {
  const bad = await createBackup({ ...data, prices: 'x' }, PASSWORD)
  await assert.rejects(readBackup(bad, PASSWORD), { code: 'inhoud' })
})
