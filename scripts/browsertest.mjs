/**
 * Echte browsertest via het DevTools-protocol (Edge of Chrome, zonder npm-pakketten).
 * node scripts/browsertest.mjs [map-voor-schermafbeeldingen]    (BROWSER=pad voor een andere browser)
 * Gebruikt een tijdelijk profiel en alleen verzonnen gegevens; stopt alleen wat hij zelf start.
 */
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync, readFileSync, writeFileSync, existsSync, readdirSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { serve } from './serve.mjs'
import { demoCsv, DEMO_FUNDS } from '../src/app/demo.js'
import { localDate, isinCheckDigit } from '../src/app/format.js'

const shots = process.argv[2]
if (shots) mkdirSync(shots, { recursive: true })
const exe = process.env.BROWSER || [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/usr/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].find(existsSync)
if (!exe) { console.error('Geen Edge of Chrome gevonden.'); process.exit(2) }

const sleep = ms => new Promise(r => setTimeout(r, ms))
const tmp = mkdtempSync(path.join(tmpdir(), 'beleg-browser-'))
const downloads = path.join(tmp, 'downloads')
mkdirSync(downloads)
const served = []
let server = await serve(0, (method, url) => served.push(`${method} ${url}`))
const port = server.address().port, origin = `http://127.0.0.1:${port}`
const stopServer = () => new Promise(r => { server.close(r); server.closeAllConnections() })

const browser = spawn(exe, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${path.join(tmp, 'profile')}`,
  '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--disable-component-update', '--disable-sync',
  '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', 'about:blank'], { stdio: 'ignore' })

const requests = [], problems = [], dialogs = []
let ws, session, nextId = 0
const waiting = new Map()
const send = (method, params = {}, sessionId = session) => new Promise((resolve, reject) => {
  const id = ++nextId
  waiting.set(id, { resolve, reject, method })
  ws.send(JSON.stringify({ id, method, params, sessionId }))
})

function onEvent({ method, params, sessionId }) {
  if (method === 'Target.attachedToTarget') {
    const s = params.sessionId
    // ook de service worker afluisteren; niet wachten: een gepauzeerd doel antwoordt pas na het hervatten
    for (const m of ['Network.enable', 'Runtime.enable', 'Log.enable', 'Runtime.runIfWaitingForDebugger']) send(m, {}, s).catch(() => {})
  }
  if (method === 'Network.requestWillBeSent') requests.push({ method: params.request.method, url: params.request.url, body: params.request.hasPostData })
  if (method === 'Runtime.exceptionThrown') problems.push(params.exceptionDetails.exception?.description || params.exceptionDetails.text)
  if (method === 'Runtime.consoleAPICalled') problems.push('console: ' + params.args.map(a => a.value ?? a.description).join(' '))
  if (method === 'Log.entryAdded' && ['error', 'warning'].includes(params.entry.level)) problems.push(`log: ${params.entry.text} ${params.entry.url ?? ''}`)
  if (method === 'Page.javascriptDialogOpening') {
    dialogs.push(params.message)
    send('Page.handleJavaScriptDialog', { accept: true }, sessionId)
  }
}

async function connect() {
  const portFile = path.join(tmp, 'profile', 'DevToolsActivePort')
  for (let i = 0; i < 100 && !(existsSync(portFile) && readFileSync(portFile, 'utf8').includes('\n')); i++) await sleep(100)
  const [debugPort, wsPath] = readFileSync(portFile, 'utf8').split('\n')
  ws = new WebSocket(`ws://127.0.0.1:${debugPort}${wsPath}`)
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject })
  ws.onmessage = e => {
    const m = JSON.parse(e.data)
    if (!m.id) return onEvent(m)
    const w = waiting.get(m.id)
    waiting.delete(m.id)
    m.error ? w.reject(new Error(`${w.method}: ${m.error.message}`)) : w.resolve(m.result)
  }
  const { targetInfos } = await send('Target.getTargets', {}, undefined)
  const page = targetInfos.find(t => t.type === 'page')
  session = (await send('Target.attachToTarget', { targetId: page.targetId, flatten: true }, undefined)).sessionId
  for (const d of ['Page', 'Runtime', 'Network', 'Log', 'DOM']) await send(d + '.enable')
  await send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }, undefined)
  await send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true })
  await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads }, undefined)
}

async function js(expression) {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text)
  return r.result.value
}
const q = JSON.stringify
const text = () => js('document.querySelector("#app").innerText')
async function until(expression, what) {
  for (let i = 0; i < 200; i++) { if (await js(expression).catch(() => false)) return; await sleep(50) }
  throw new Error(`Niet gezien: ${what ?? expression}\n${(await text()).slice(0, 1500)}`)
}
const see = fragment => until(`document.querySelector("#app").innerText.replace(/\\u00a0/g, " ").includes(${q(fragment)})`, fragment)
async function click(label) {
  const find = `[...document.querySelectorAll('button, summary')].find(b => !b.disabled && (b.getAttribute('aria-label') ?? b.textContent.trim()) === ${q(label)})`
  await until(`!!(${find})`, 'knop ' + label)
  await js(`(${find}).click()`)
}
async function type(label, value) {
  const find = `[...document.querySelectorAll('label')].find(l => l.textContent.trim().startsWith(${q(label)}))?.control`
  await until(`!!(${find})`, 'veld ' + label)
  await js(`(() => { const el = ${find}; el.value = ${q(value)}; el.dispatchEvent(new Event(el.tagName === 'SELECT' || el.type === 'checkbox' ? 'change' : 'input', { bubbles: true })) })()`)
}
async function upload(selector, file) {
  await until(`!!document.querySelector(${q(selector)})`, selector)
  const { result } = await send('Runtime.evaluate', { expression: `document.querySelector(${q(selector)})` })
  await send('DOM.setFileInputFiles', { files: [file], objectId: result.objectId })
}
const reload = async () => { await send('Page.reload'); await sleep(300); await until('document.querySelector("#app h1") !== null', 'herladen') }

async function widths(name) {
  for (const width of [320, 390, 1440]) {
    await send('Emulation.setDeviceMetricsOverride', { width, height: width === 1440 ? 900 : 760, deviceScaleFactor: 1, mobile: width < 500 })
    await sleep(60)
    const over = await js(`(() => {
      const w = document.documentElement.clientWidth
      const wide = [...document.querySelectorAll('#app *')].filter(e => !e.closest('svg') && e.getBoundingClientRect().right > w + 1)
      return { scroll: document.documentElement.scrollWidth, w, inner: innerWidth, wide: wide.slice(0, 3).map(e => e.tagName + '.' + e.className) }
    })()`)
    assert.ok(over.scroll <= over.w && over.inner === width && !over.wide.length, `${name} te breed bij ${width}px: ${q(over)}`)
    const small = await js(`[...document.querySelectorAll('button, input:not([type=checkbox]), select, summary, label.check')]
      .filter(e => e.offsetParent && (e.getBoundingClientRect().height < 43.5 || e.getBoundingClientRect().width < 43.5)).map(e => e.outerHTML.slice(0, 80))`)
    assert.deepEqual(small, [], `${name}: te kleine knoppen bij ${width}px`)
    if (shots) {
      const { data } = await send('Page.captureScreenshot', { captureBeyondViewport: false })
      writeFileSync(path.join(shots, `${name}-${width}.png`), Buffer.from(data, 'base64'))
    }
  }
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 760, deviceScaleFactor: 1, mobile: true })
}

const done = []
const step = name => { done.push(name); console.log('ok', name) }
const today = localDate()
const csvFile = path.join(tmp, 'verzonnen.csv'), evilFile = path.join(tmp, 'kwaad.csv'), wrongFile = path.join(tmp, 'fout.csv')
writeFileSync(csvFile, demoCsv(today))
const EVIL = '<img src=x onerror=alert(1)><script>alert(2)</script>'
writeFileSync(evilFile, demoCsv(today).replaceAll(DEMO_FUNDS[0].name, EVIL))
writeFileSync(wrongFile, 'dit,is,geen,export\n1,2,3,4')
const newFund = 'XFDEMONIEU0' + isinCheckDigit('XFDEMONIEU0')

try {
  await connect()
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 760, deviceScaleFactor: 1, mobile: true })
  await send('Page.navigate', { url: origin + '/' })
  await see('Je gegevens blijven op dit apparaat')
  await until('navigator.serviceWorker.controller !== null', 'service worker')
  await widths('welkom')
  assert.ok(!(await text()).includes('beginscherm'), 'geen installatiehint op een computer')
  const { userAgent } = await send('Browser.getVersion', {}, undefined)
  await send('Emulation.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile' })
  await reload()
  await see('Zet de app eerst op je beginscherm')
  await widths('welkom-iphone')
  await click('Verbergen')
  await until('!document.querySelector("#app").innerText.includes("Zet op beginscherm")', 'hint weg')
  await send('Emulation.setUserAgentOverride', { userAgent })
  step('eerste start en service worker')

  await click('Bekijk voorbeeld')
  await see('Voorbeeld met verzonnen gegevens')
  await see('Rendement per jaar')
  await widths('voorbeeld-overzicht')
  for (const [tab, expect] of [['Historie', 'Dividend per jaar'], ['Mijn verdeling', 'Volgende aankoop volgens jouw verdeling'], ['Projectie', 'Een rekenvoorbeeld'], ['Meer', 'Privacy']]) {
    await click(tab)
    await see(expect)
    await widths('voorbeeld-' + tab.replace(' ', '-'))
  }
  await click('Mijn verdeling')
  await click('Verdeling aanpassen') // half ingevuld laten staan: mag niet meegaan naar eigen gegevens
  await see('Maak je groepen')
  assert.equal(await js(`document.querySelectorAll('a.lookup').length`), 0, 'geen opzoeklink bij verzonnen fondsen')
  await click('Stop voorbeeld')
  await see('Kies je DEGIRO-bestand')
  step('voorbeeld laat niets achter')

  await click('Kies je DEGIRO-bestand')
  await upload('#degiro-file', wrongFile)
  await see('geen DEGIRO-Rekeningoverzicht')
  await upload('#degiro-file', csvFile)
  await see('Dit staat in het bestand')
  await widths('import-controle')
  await click('Bewaren')
  await see('Wat je hebt')
  await see('Vul de waarde van vandaag in')
  const shown = await text()
  assert.ok(!/NaN|undefined|null|Infinity/.test(shown), shown)
  assert.ok(shown.includes('Waarde: nog niet bekend'), 'oude waarde mag niet als stand van nu verschijnen')
  await click('Projectie')
  assert.equal(await js(`document.getElementById('f-pro-start').value`), '', 'geen verouderd beginbedrag')
  await click('Mijn verdeling')
  await see('Verdeling instellen')
  assert.ok(!(await text()).includes('Maak je groepen'), 'groepen uit het voorbeeld mogen niet meekomen')
  await click('Overzicht')
  await widths('overzicht-zonder-waarde')
  step('import van verzonnen CSV, onbekende cijfers zonder NaN')

  await click('Vul de waarde van vandaag in')
  await type('Waarde in euro', '1.234')
  await click('Waarde bewaren')
  await see('onduidelijk')
  await type('Waarde in euro', '24.500,50')
  await click('Waarde bewaren')
  await see('bewaard.')
  await widths('bijwerken')
  await click('Overzicht')
  await see('€ 24.500,50')
  await see('Rendement per jaar')
  await click('Later')
  await until('!document.querySelector("#app").innerText.includes("Maak een back-up")', 'herinnering weg')
  await click('Waarden bijwerken')
  await type('Datum', today.slice(0, 4) - 1 + '-12-31')
  await type('Waarde in euro', '4000')
  await click('Waarde bewaren')
  await see('€ 4.000,00')
  await click(await js(`[...document.querySelectorAll('button')].map(b => b.getAttribute('aria-label')).find(l => l?.startsWith('Wis waarde van 31 dec'))`))
  await until('!document.querySelector("#app").innerText.includes("4.000,00")', 'oude waarde gewist')
  await click('Overzicht')
  step('totale waarde geeft rendement; herinnering en oude waarde te verwijderen')

  await click('Waarden bijwerken')
  const links = await js(`[...document.querySelectorAll('a.lookup')].map(a => [a.href, a.target, a.rel].join(' '))`)
  assert.deepEqual([...links].sort(), DEMO_FUNDS.map(f => `https://finance.yahoo.com/lookup/?s=${f.isin} _blank noopener noreferrer`).sort())
  await js(`document.querySelector('a.lookup').closest('.card').querySelector('details').open = true`)
  await js(`document.querySelector('a.lookup').closest('.card').scrollIntoView()`)
  await widths('koersen-opzoeken')
  for (const [i, f] of DEMO_FUNDS.entries()) await type(`Koers ${f.name}`, ['92,10', '31,5', '50.25'][i])
  await click('Koersen bewaren')
  await see('3 koersen bewaard')
  await click('Mijn verdeling')
  await click('Verdeling instellen')
  await click('Elke positie een eigen groep')
  await see('Hoeveel procent per groep?')
  await click('Verdeel gelijk')
  await see('Precies 100%.')
  for (const [i, f] of DEMO_FUNDS.entries()) await type(`${f.name} (%)`, ['50', '30', '10'][i])
  await see('Nog 10% te verdelen.')
  assert.ok(await js(`[...document.querySelectorAll('button')].find(b => b.textContent === 'Verdeling bewaren').disabled`))
  await click('2. Indelen')
  await type('ISIN-code', newFund.slice(0, 11) + ((Number(newFund[11]) + 1) % 10))
  await click('Fonds toevoegen')
  await see('ISIN-code klopt niet')
  await type('ISIN-code', newFund)
  await type('Naam', 'Nieuw Verzonnen Fonds')
  await type('Koers vandaag', '20')
  await click('Fonds toevoegen')
  await see('toegevoegd')
  await click('1. Groepen')
  await click('Groep toevoegen')
  await type('Naam van groep 4', 'Nieuw')
  await click('2. Indelen')
  const groupValue = await js(`[...document.querySelector('select').options].find(o => o.textContent === 'Nieuw').value`)
  await type('Nieuw Verzonnen Fonds', groupValue)
  await widths('indelen')
  await click('3. Percentages')
  await see('Nog 10% te verdelen.')
  await type('Nieuw (%)', '10')
  await widths('percentages')
  await click('Verdeling bewaren')
  await see('Bedrag dat je wilt beleggen')
  await type('Bedrag dat je wilt beleggen', '1.000,00')
  await type('Kleinste order', '50')
  await click('Bereken')
  await see('Volgende aankoop volgens jouw verdeling')
  await see('×')
  await see('Blijft over')
  await see('Het is geen beleggingsadvies')
  assert.ok(!(await text()).includes('Vul een getal in'), 'foutmelding na Bereken')
  await widths('aankoop')
  step('groepen, fonds toevoegen, percentages en volgende aankoop')

  await reload()
  await click('Mijn verdeling')
  await see('Volgende aankoop volgens jouw verdeling')
  await click('Overzicht')
  await see('Wat je hebt')
  step('gegevens blijven na herladen')

  await click('Meer')
  await type('Wachtwoord (minstens', 'proefwachtwoord-42')
  await type('Wachtwoord nog een keer', 'proefwachtwoord-43')
  await click('Maak back-up')
  await see('niet gelijk')
  await type('Wachtwoord nog een keer', 'proefwachtwoord-42')
  await click('Maak back-up')
  await click('Bewaar het bestand')
  await see('.json bewaard')
  let backup
  for (let i = 0; i < 100 && !backup; i++) { backup = readdirSync(downloads).find(f => /^beleggingen-backup-\d{4}-\d\d-\d\d\.json$/.test(f)); await sleep(50) }
  assert.ok(backup, 'geen download')
  const backupPath = path.join(downloads, backup)
  assert.ok(!readFileSync(backupPath, 'utf8').includes('XFDEMO'))
  await widths('meer')
  step('versleutelde back-up gedownload')

  await stopServer()
  await reload()
  await see('Wat je hebt')
  await click('Historie')
  await see('Waarde en inleg')
  await click('Als tabel')
  await widths('historie')
  step('werkt offline (server gestopt)')
  server = await serve(port, (method, url) => served.push(`${method} ${url}`))

  await click('Meer')
  await type('Typ WIS', 'nee')
  await click('Alles wissen')
  await see('Typ WIS om te bevestigen.')
  await type('Typ WIS', 'WIS')
  await click('Alles wissen')
  await see('Kies je DEGIRO-bestand')
  step('alles wissen')

  await click('Back-up terugzetten')
  await upload('#backup-file', wrongFile)
  await see('geen back-up van deze app')
  await upload('#backup-file', backupPath)
  await type('Wachtwoord van de back-up', 'verkeerd-wachtwoord')
  await click('Openen')
  await see('wachtwoord klopt niet')
  await type('Wachtwoord van de back-up', 'proefwachtwoord-42')
  await click('Openen')
  await see('4 groepen')
  await click('Zet deze back-up terug')
  await see('Wat je hebt')
  await see('€ 24.500,50')
  step('back-up terugzetten')

  await click('Meer')
  await click('Nieuw bestand inlezen')
  await upload('#degiro-file', evilFile)
  await see('Dit staat in het bestand')
  await click('Bewaren')
  await see(EVIL)
  assert.equal(await js('document.querySelectorAll("#app img, #app script").length'), 0)
  for (const tab of ['Mijn verdeling', 'Historie', 'Overzicht']) { await click(tab); await widths('kwaad-' + tab.replace(' ', '-')) }
  assert.deepEqual(dialogs.filter(d => /^[12]$/.test(d)), [])
  step('kwaadaardige tekst blijft tekst')

  await click('Meer')
  await js('document.querySelector("#hide").click()')
  await until('document.querySelector("#hide")?.checked === true', 'vinkje')
  await click('Overzicht')
  await see('€ •••')
  assert.ok(!(await text()).includes('24.500'), 'bedrag nog zichtbaar')
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] })
  await widths('donker-verborgen')
  step('bedragen verbergen en donker thema')

  const override = { 'src/app/version.js': "self.APP_VERSION = '9.9.9-test'\n" }
  await stopServer()
  server = await serve(port, (method, url) => served.push(`${method} ${url}`), override)
  await reload()
  await see('Nieuwe versie beschikbaar')
  assert.ok((await text()).includes('Versie 0.'), 'niet vanzelf bijgewerkt')
  await click('Nu bijwerken')
  await see('Versie 9.9.9-test')
  await see('Wat je hebt')
  step('nieuwe versie pas na een tik, gegevens blijven')

  assert.equal(await js('location.pathname + location.search + location.hash'), '/')
  assert.equal(await js('document.title'), 'Mijn beleggingen')
  const cached = await js(`caches.keys().then(ks => Promise.all(ks.map(k => caches.open(k).then(c => c.keys())))).then(l => l.flat().map(r => r.url))`)
  assert.ok(cached.length > 20 && cached.every(u => u.startsWith(origin) && !u.includes('?')), 'cache bevat iets anders dan de app')
  const foreign = requests.filter(r => !r.url.startsWith(origin + '/') && !/^(data|blob|about|chrome|edge):/.test(r.url) && !r.url.startsWith('blob:'))
  assert.deepEqual(foreign, [])
  assert.deepEqual(requests.filter(r => r.method !== 'GET' || r.body || r.url.includes('?')), [])
  assert.ok(served.every(s => /^GET \/[\w./-]*$/.test(s)), served.join('\n'))
  // de offline herlaad-stap mag geen fouten geven; alles hierboven ook niet
  assert.deepEqual(problems, [])
  step(`alleen eigen GET-verzoeken (${requests.length} in de browser, ${served.length} bij de server), geen console- of CSP-fouten`)
  console.log(`\n${done.length} stappen geslaagd in ${path.basename(exe)}.`)
} catch (e) {
  console.error('\nMISLUKT:', e.message)
  console.error('Meldingen:', problems.slice(0, 10))
  process.exitCode = 1
} finally {
  await send('Browser.close', {}, undefined).catch(() => {})
  ws?.close()
  await stopServer()
  await Promise.race([new Promise(r => browser.once('exit', r)), sleep(5000)])
  if (browser.exitCode === null) browser.kill()
  await sleep(500)
  try { rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }) } catch { console.error('Tijdelijke map niet verwijderd:', tmp) }
}
