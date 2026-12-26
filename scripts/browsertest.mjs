/**
 * Echte browsertest via het DevTools-protocol (Edge of Chrome, zonder npm-pakketten).
 * node scripts/browsertest.mjs [map-voor-schermafbeeldingen]    (BROWSER=pad voor een andere browser)
 * PART=pensioen of PART=basis draait één helft; samen tegelijk is sneller. Zonder PART alles.
 * Gebruikt een tijdelijk profiel en alleen verzonnen gegevens; stopt alleen wat hij zelf start.
 */
import { saxoReport } from '../tests/fixtures/saxo.mjs'
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync, readFileSync, writeFileSync, existsSync, readdirSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { serve } from './serve.mjs'
import { demoCsv, DEMO_FUNDS } from '../src/app/demo.js'
import { aureusReport } from '../tests/fixtures/aureus.mjs'
import { MONTHS, monthEnd } from '../src/engine/portfolio.js'
import { localDate, isinCheckDigit } from '../src/app/format.js'

const PART = process.env.PART ?? ''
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
  if (method === 'Fetch.requestPaused') {
    send('Fetch.fulfillRequest', {
      requestId: params.requestId, responseCode: 200, body: Buffer.from(JSON.stringify(stub(new URL(params.request.url)))).toString('base64'),
      responseHeaders: [{ name: 'Access-Control-Allow-Origin', value: '*' }, { name: 'Content-Type', value: 'application/json' }],
    }, sessionId).catch(() => {})
  }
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
  // de koersdiensten worden in de browser zelf beantwoord; echte verzoeken kunnen niet (geen DNS)
  await send('Fetch.enable', { patterns: SERVICES.map(host => ({ urlPattern: `https://${host}/*` })) })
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
async function upload(selector, ...files) {
  await until(`!!document.querySelector(${q(selector)})`, selector)
  const { result } = await send('Runtime.evaluate', { expression: `document.querySelector(${q(selector)})` })
  await send('DOM.setFileInputFiles', { files, objectId: result.objectId })
}
/** Invullen en verlaten: zo bewaart de projectie een veld. */
async function commit(label, value) {
  await type(label, value)
  await js(`[...document.querySelectorAll('label')].find(l => l.textContent.trim().startsWith(${q(label)})).control.dispatchEvent(new Event('change', { bubbles: true }))`)
}
async function slide(id, value) {
  await js(`(() => { const el = document.getElementById(${q(id)}); el.value = ${q(value)}; for (const t of ['input', 'change']) el.dispatchEvent(new Event(t, { bubbles: true })) })()`)
}
const calculated = () => until('!!document.querySelector("#pro-result .big") && !document.querySelector("#pro-result.busy")', 'uitkomst')
const hero = () => js('document.querySelector("#pro-result").innerText')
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
      const { data } = await send('Page.captureScreenshot', { captureBeyondViewport: /^(projectie|pensioen|vergelijking|twee|bedrijven|datums|koersen|voorbeeld|aankoop-samen|meer|vermogen|kwaad-Spreiding)/.test(name) })
      writeFileSync(path.join(shots, `${name}-${width}.png`), Buffer.from(data, 'base64'))
    }
  }
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 760, deviceScaleFactor: 1, mobile: true })
}

// ---- verzonnen koersdiensten ----
const SERVICES = ['www.alphavantage.co', 'api.twelvedata.com', 'api.frankfurter.dev']
const KEY = 'PROEFSLEUTEL123'
const PRICES = [88, 33, 55]
function weeks(close) {
  const rows = {}
  for (let i = 0; i < 260; i++) {
    const day = new Date(Date.now() - i * 6048e5).toISOString().slice(0, 10), v = typeof close === 'function' ? close(260 - i) : close
    rows[day] = { '4. close': v.toFixed(4), '5. adjusted close': v.toFixed(4), '7. dividend amount': '0.0000' }
  }
  return rows
}
function stub(u) {
  if (u.hostname === 'api.twelvedata.com') {
    const i = DEMO_FUNDS.findIndex(f => f.isin === u.searchParams.get('symbol'))
    return { data: i < 0 ? [] : [{ symbol: `DEMO${i}`, instrument_name: DEMO_FUNDS[i].name, mic_code: 'XETR', currency: 'EUR', instrument_type: 'ETF' }] }
  }
  if (u.hostname === 'api.frankfurter.dev') return { base: 'EUR', rates: {} }
  const symbol = u.searchParams.get('symbol')
  if (u.searchParams.get('function') === 'ETF_PROFILE') return {
    last_updated: new Date().toISOString().slice(0, 10), sectors: [{ sector: 'INFORMATION TECHNOLOGY', weight: '0.55' }, { sector: 'FINANCIALS', weight: '0.35' }],
    holdings: [['PCH', 'PROEFCHIPS INC CLASS A', '0.6'], ['n/a', 'PROEFVERZEKERAAR NV', '0.3'], ['n/a', 'CASH', '0.1']].map(([symbol, description, weight]) => ({ symbol, description, weight })),
  }
  return { 'Meta Data': { '2. Symbol': symbol }, 'Weekly Adjusted Time Series': weeks(symbol === 'VWCE.DEX' ? i => 100 + i * 0.2 : PRICES[Number(symbol[4])]) }
}

const done = []
const step = name => { done.push(name); console.log('ok', name) }
const today = localDate()
const csvFile = path.join(tmp, 'verzonnen.csv'), evilFile = path.join(tmp, 'kwaad.csv'), wrongFile = path.join(tmp, 'fout.csv')
writeFileSync(csvFile, demoCsv(today))
const EVIL = '<img src=x onerror=alert(1)><script>alert(2)</script>'
writeFileSync(evilFile, demoCsv(today).replaceAll(DEMO_FUNDS[0].name, EVIL))
writeFileSync(wrongFile, 'dit,is,geen,export\n1,2,3,4')
/** Verzonnen Auréus-rapport over de vorige maand. */
function recentReport() {
  const now = new Date(), previous = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1))
  const year = previous.getUTCFullYear(), month = previous.getUTCMonth(), end = monthEnd(previous.toISOString().slice(0, 7))
  return aureusReport({
    asOf: `${Number(end.slice(8))} ${MONTHS[month]} ${year}`, periodStart: `01 januari ${year}`, axis: [`jan-${year - 2}`, `mrt-${year}`],
    edit: d => {
      d.months = [[`${year} ${MONTHS[month]}`, 10000, 500, 200, -175.25, 10124.75, -1.73, -1.73]]
      d.years = d.years.map((r, i) => [String(year - 2 + i), ...r.slice(1)])
    },
  })
}
const pdfFile = path.join(tmp, 'verzonnen-rapport.pdf')
writeFileSync(pdfFile, recentReport())
const xlsxFile = path.join(tmp, 'verzonnen-saxo.xlsx')
writeFileSync(xlsxFile, saxoReport({ year: 2024 }))
const newFund = 'XFDEMONIEU0' + isinCheckDigit('XFDEMONIEU0')

/** Pensioensimulatie: voorbeeld bekijken en aanpassen, daarna zelf invullen en bewaren. */
async function pension() {
  const open = async () => { await click('Projectie'); await click('Pensioen'); await until(`document.getElementById('part-pension')?.getAttribute('aria-pressed') === 'true'`, 'subtab') }
  const ready = () => until(`!!document.querySelector('#pen-result:not(.busy) .big')`, 'pensioenuitkomst')
  const result = () => js(`document.querySelector('#pen-result').innerText`)
  const clean = async () => assert.ok(!/NaN|undefined|null|Infinity/.test(await text()))
  await send('Page.navigate', { url: origin + '/' })
  await click('Bekijk voorbeeld')
  await see('Voorbeeld met verzonnen gegevens')
  await open()
  await ready()
  await see('Interen op je vermogen')
  await see('Inkomen en uitgaven per periode')
  assert.equal(await js(`document.querySelectorAll('#pen-phases h3').length`), 2, 'twee perioden')
  assert.equal(await js(`document.querySelectorAll('#pen-margins tbody tr').length`), 3)
  await click('Toon de tabel per jaar')
  await click('Hoe is dit berekend?')
  assert.ok(await js(`document.querySelectorAll('#pen-years tbody tr').length > 25`))
  await clean()
  await widths('pensioen-voorbeeld')
  const before = await result()
  await commit('Overige uitgaven per maand', '2500')
  await ready()
  await see('Samen: € 3.600 per maand')
  assert.notEqual(await result(), before, 'meer uitgeven verandert de uitkomst')
  await slide('f-pro-pen-rate', '4')
  await see('4,00% rendement')
  await slide('f-pro-pen-until', '90')
  await see('Kans dat het reikt tot 90 jaar')
  await slide('f-pro-pen-margin', '0')
  await until(`!document.getElementById('pen-margins')`, 'geen onzekerheid')
  await click('Grote eenmalige uitgaven (1)')
  await type('Waarvoor', 'Dak')
  await type('Eenmalig bedrag', '12000')
  await type('In welk jaar', '1999')
  await click('Uitgave toevoegen')
  await see('Kies een jaar vanaf')
  await type('In welk jaar', String(Number(today.slice(0, 4)) + 3))
  await click('Uitgave toevoegen')
  await see('Grote eenmalige uitgaven (2)')
  await click('Wis Dak')
  await see('Grote eenmalige uitgaven (1)')
  await click('Groei')
  await calculated()
  await see('Middelste uitkomst van je hele vermogen')
  await click('Meer')
  await js('document.querySelector("#hide").click()')
  await until('document.querySelector("#hide")?.checked === true', 'verbergen aan')
  await open()
  await ready()
  assert.ok(!/€\s?\d/.test(await js(`document.querySelector('main').innerText.replaceAll('bedrag', '')`)), 'geen bedragen zichtbaar')
  await widths('pensioen-verborgen')
  await click('Stop voorbeeld')
  await see('Je bestanden blijven op dit apparaat')
  step('pensioen: voorbeeld, aanpassen, eenmalige uitgaven en verborgen bedragen')

  await click('Kies je bestanden')
  await upload('#import-file', csvFile)
  await click('Bewaren')
  await see('Rendement')
  await open()
  await see('Vul eerst in voor wie je rekent.')
  await widths('pensioen-leeg')
  await type('Geboortemaand persoon 1', '1960')
  await click('Personen bewaren')
  await see('Vul maand en jaar in')
  await type('Naam persoon 1', '<b>Proef</b>')
  await type('Geboortemaand persoon 1', '9-1960')
  await type('Naam persoon 2', 'Partner')
  await type('Geboortemaand persoon 2', '2-1962')
  await click('Personen bewaren')
  await see('Vul nu het inkomen in.')
  await see('krijgt AOW vanaf ongeveer 9-2027')
  await type('Van wie', '1')
  await see('Partner krijgt AOW vanaf ongeveer 5-2029')
  await type('Bedrag per jaar', '14.919')
  await click('Inkomen toevoegen')
  await see('onduidelijk')
  await type('Bedrag per jaar', '14919')
  await type('Vanaf', '5-2029')
  await type('Tot', '1-2029')
  await click('Inkomen toevoegen')
  await see('De einddatum moet na de begindatum liggen.')
  await type('Tot', '')
  await click('Inkomen toevoegen')
  await see('Inkomen bewaard.')
  await see('Vul nu de uitgaven in.')
  await commit('Vaste lasten per maand', '900')
  await commit('Overige uitgaven per maand', '600')
  await see('Vul bij Aannames de waarde van je beleggingen in.')
  await commit('Waarde van je beleggingen nu', '80000')
  await slide('f-pro-pen-rate', '4')
  await ready()
  await click('Wijzig AOW van Partner')
  await type('Bedrag per jaar', '12000')
  await widths('pensioen-wijzigen')
  await click('Wijziging bewaren')
  await see('AOW: € 12.000')
  assert.equal(await js(`document.querySelectorAll('.positions li').length`), 1, 'gewijzigd, niet dubbel')
  await see('<b>Proef</b>')
  await clean()
  await reload()
  await open()
  await ready()
  await see('AOW: € 12.000')
  await widths('pensioen-ingevuld')
  await click('Verwijder AOW van Partner')
  await see('Vul nu het inkomen in.')
  await click('Meer')
  await type('Typ WIS', 'WIS')
  await click('Alles wissen')
  await see('Kies je bestanden')
  await until(`navigator.serviceWorker.ready.then(() => caches.keys()).then(ks => Promise.all(ks.map(k => caches.open(k).then(c => c.keys())))).then(l => l.flat().length > 20)`, 'app weer offline klaar')
  step('pensioen: zelf invullen, foute invoer, wijzigen, bewaren na herladen en wissen')
}

try {
  await connect()
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 760, deviceScaleFactor: 1, mobile: true })
  if (PART !== 'basis') await pension()
  if (PART !== 'pensioen') {
  await send('Page.navigate', { url: origin + '/' })
  await see('Je bestanden blijven op dit apparaat')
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
  await click('Saldo’s bekijken en bijwerken')
  await see('Waarvan beleggingen')
  await click('Als tabel')
  // elke lijn loopt van het eerste tot het laatste bekende moment
  for (const k of ['value', 'deposit']) assert.ok(await js(`(() => {
    const xs = [...document.querySelectorAll('.chart .line.${k}')].flatMap(p => [...p.getAttribute('d').matchAll(/[ML]([\\d.]+)/g)].map(m => +m[1]))
    return Math.min(...xs) < 131 && Math.max(...xs) > 601
  })()`), `lijn ${k} dekt de hele periode`)
  await widths('vermogen-in-de-tijd')
  await click('Naar overzicht')
  await see('Rendement op je inleg per jaar')
  await see('Per rekening')
  await see('Auréus (voorbeeld)')
  await see('Peildatum per rekening verschilt')
  await see('Totaal vermogen')
  await see('Spaargeld (')
  await see('Rendement per bron')
  await see('Rendement per positie')
  assert.ok(await js(`document.querySelectorAll('#yields .yields tbody').length >= 6 && !/NaN|undefined|null/.test(document.querySelector('#yields').innerText)`), 'rendementstabellen')
  const shownYears = await js(`document.querySelector('.yields thead').innerText`)
  await js(`document.getElementById('bron-older').click()`)
  await until(`document.querySelector('.yields thead').innerText !== ${q(shownYears)}`, 'oudere jaren')
  await js(`document.getElementById('bron-newer').click()`)
  await until(`document.querySelector('.yields thead').innerText === ${q(shownYears)}`, 'nieuwere jaren')
  await widths('voorbeeld-overzicht')
  for (const [tab, expect] of [['Historie', 'Dividend per jaar'], ['Spreiding', 'Grootste regio'], ['Volgende aankoop', 'Volgende aankoop volgens jouw verdeling'], ['Projectie', 'Een rekenvoorbeeld'], ['Meer', 'Privacy']]) {
    await click(tab)
    await see(expect)
    if (tab === 'Historie') {
      const box = `[...document.querySelectorAll('.chart-box')].at(1)`
      assert.ok(await js(`${box}.querySelectorAll('text.y').length >= 5 && ${box}.querySelectorAll('text.x').length >= 3`), 'genoeg aswaarden')
      const before = await js(`${box}.querySelector('.readout').innerText`)
      await js(`(() => { const s = ${box}.querySelector('svg'), r = s.getBoundingClientRect(); s.dispatchEvent(new PointerEvent('pointerdown', { clientX: r.left + r.width / 2, clientY: r.top + 20, bubbles: true })) })()`)
      const after = await js(`${box}.querySelector('.readout').innerText`)
      assert.ok(before !== after && /Waarde.*€/s.test(after) && /Inleg/.test(after), 'aflezen door aanraken')
    }
    await widths('voorbeeld-' + tab.replace(' ', '-'))
  }
  await click('Spreiding')
  await see('Voorbeeld Chips NV')
  await see('Niet te herleiden tot een bedrijf')
  await widths('voorbeeld-bedrijven')
  // tik op de kaart en op een vlak geeft de herkomst
  await js(`document.querySelector('[data-region=eu]').dispatchEvent(new MouseEvent('click', { bubbles: true }))`)
  await until(`document.querySelector('#regions-eu').getAttribute('aria-expanded') === 'true' && document.querySelector('.region.chosen')`, 'regio gekozen')
  await js(`document.querySelector('.tile').dispatchEvent(new MouseEvent('click', { bubbles: true }))`)
  await until(`document.querySelector('.tile.chosen')`, 'sector gekozen')
  await widths('voorbeeld-spreiding-gekozen')
  await type('Zoek een bedrijf', 'proefpharma')
  await until(`document.querySelectorAll('ul.companies > li').length === 1`, 'zoeken')
  await js(`document.querySelector('[aria-label="Verdeling aanpassen van Voorbeeld Wereldfonds"]').click()`)
  await type('Technologie', '95')
  await click('Verdeling bewaren')
  await see('Dat mag hooguit 100% zijn')
  await widths('voorbeeld-verdeling-invullen')
  await type('Technologie', '20')
  await click('Verdeling bewaren')
  await see('Verdeling bewaard.')
  await click('Historie')
  await see('Volgens Auréus')
  assert.match((await text()).replace(/\u00a0/g, ' '), /\d{4}: gestort € 3\.000/, 'storting onder het jaar')
  await see('De benchmarkkoersen zijn nog niet geladen.')
  await click('Projectie')
  await calculated()
  await see('Middelste uitkomst van je hele vermogen na 10 jaar')
  await see('Spaargeld: 1,50% rente.')
  await see('rendement op je inleg sinds start, historisch')
  await see('P75')
  await see('Kans onder start + inleg')
  await widths('projectie-mc')
  const first = await hero()
  await click('Opnieuw simuleren')
  await see('reeks 2')
  await calculated()
  assert.notEqual(await hero(), first, 'nieuwe reeks geeft andere uitkomst')
  await click('30 jaar')
  await see('na 30 jaar')
  await calculated()
  await click("Vaste scenario's")
  await see('Basisscenario van je hele vermogen na 30 jaar')
  await see('Hoog · ')
  await click('4%')
  await see('Beleggingen: 4,00% per jaar (eigen aanname)')
  await click('7%')
  await see('Beleggingen: 7,00% per jaar (eigen aanname)')
  await slide('f-pro-rate', '5.5')
  await see('Beleggingen: 5,50% per jaar (eigen aanname)')
  await click('Herstel')
  await see('rendement op je inleg sinds start, historisch')
  await slide('f-pro-margin', '2.5')
  await see('± 2,5 procentpunt')
  await click('Belastinginstellingen')
  await click('Inflatie en inleg')
  await commit('Fondskosten per jaar', '0,25')
  await see('Fondskosten (0,25% per jaar)')
  await commit('Fondskosten per jaar', '9')
  await see('hooguit 5')
  assert.equal(await js(`document.getElementById('f-pro-ter').value`), '9', 'geweigerde invoer blijft staan met melding')
  await commit('Inleg per maand', '1.000')
  await see('onduidelijk')
  await commit('Inleg per maand', '1000')
  await see('€ 414.000') // 1.000 beleggen en 150 sparen per maand
  await commit('Inleg per maand sparen', '200')
  await see('€ 432.000')
  await slide('f-pro-saverate', '2')
  await see('Spaargeld: 2,00% rente.')
  await see('waarvan rente')
  await see('Wat doet een andere spaarrente?')
  assert.ok(await js(`/2,00% in plaats van/.test(document.querySelector('#pro-effect').innerText) && document.querySelectorAll('#pro-saverates tbody tr').length === 5`), 'effect van de spaarrente')
  await js(`document.getElementById('save-3').click()`)
  await see('Spaargeld: 3,00% rente.')
  await js(`document.getElementById('save-own').click()`)
  await until(`document.getElementById('save-own').getAttribute('aria-pressed') === 'true'`, 'eigen spaarrente')
  await slide('f-pro-saverate', '2')
  await see('Spaargeld: 2,00% rente.')
  await widths('projectie-sparen')
  await js('document.getElementById("pro-savings").click()')
  await see('Basisscenario na 30 jaar')
  await see('€ 360.000')
  await js('document.getElementById("pro-savings").click()')
  await see('€ 432.000')
  await commit('Beginbedrag', '150000')
  await see('€ 159.450')
  const taxed = await js('document.querySelector("#pro-net").innerText')
  await click('Ja')
  await until(`document.getElementById('partner-1')?.getAttribute('aria-pressed') === 'true'`, 'partner')
  assert.notEqual(await js('document.querySelector("#pro-net").innerText'), taxed, 'partner verandert de belasting')
  await js('document.getElementById("pro-box3").click()')
  await see('Netto na 30 jaar, in koopkracht van nu')
  await js('document.getElementById("pro-real").click()')
  await see('Netto na 30 jaar, zonder belasting en inflatie')
  await js('document.getElementById("pro-box3").click()')
  await see('Netto na 30 jaar, na belasting')
  await js('document.getElementById("pro-real").click()')
  await see('na belasting, in koopkracht van nu')
  assert.ok(await js('document.querySelector("details[open]") !== null'), 'uitklappers blijven open')
  await widths('projectie-vast-open')
  await click('Monte Carlo')
  await see('Schommeling (volatiliteit)')
  await calculated()
  await click('Schommeling (volatiliteit)')
  await slide('f-pro-sigma', '25')
  await see('25,00%')
  await see('Je gebruikt nu een eigen aanname')
  await click('Gebruik mijn historie')
  await see('Dit is de standaard')
  await slide('f-pro-sigma', '25')
  await see('25,00%')
  await calculated()
  await widths('projectie-mc-open')
  assert.ok(!/NaN|undefined|null|Infinity/.test(await text()))
  step('projectie: looptijd, methode, rendement, volatiliteit, kosten, belasting en inflatie')

  await click('Volgende aankoop')
  await click('Verdeling aanpassen') // half ingevuld laten staan: mag niet meegaan naar eigen gegevens
  await see('Maak je groepen')
  assert.equal(await js(`document.querySelectorAll('a.lookup').length`), 0, 'geen opzoeklink bij verzonnen fondsen')
  await click('Stop voorbeeld')
  await see('Kies je bestanden')
  step('voorbeeld met DEGIRO en Auréus laat niets achter')

  await click('Kies je bestanden')
  await upload('#import-file', wrongFile)
  await see('geen DEGIRO-Rekeningoverzicht')
  await upload('#import-file', csvFile)
  await see('DEGIRO: verzonnen.csv')
  await widths('import-controle')
  await click('Bewaren')
  await see('Wat je hebt')
  await see('Vul de waarde van vandaag in')
  const shown = await text()
  assert.ok(!/NaN|undefined|null|Infinity/.test(shown), shown)
  assert.ok(shown.includes('Waarde: nog niet bekend'), 'oude waarde mag niet als stand van nu verschijnen')
  await see('Heb je ook ergens anders beleggingen?')
  await see('Saxo toevoegen')
  await widths('aureus-aanbod')
  await click('Auréus toevoegen')
  await see('Kies je Auréus-rapport (PDF)')
  assert.equal(await js(`[...document.querySelectorAll('#app h2')].map(x => x.textContent)[0]`), 'Auréus', 'wat ontbreekt staat bovenaan')
  await widths('aureus-toevoegen')
  await upload('#import-saxo', xlsxFile)
  await see('Saxo: verzonnen-saxo.xlsx')
  await see('3 fondsen of aandelen in bezit')
  await see('Geld op de rekening volgens dit bestand')
  await see('overgeboekt vanaf een andere rekening')
  await widths('twee-saxo')
  await click('Annuleren')
  await upload('#import-aureus', pdfFile)
  await see('Auréus: verzonnen-rapport.pdf')
  await click('Annuleren')
  await click('Terug')
  await see('Je hele vermogen zien?')
  await click('Banksaldo toevoegen')
  await widths('vermogen-leeg')
  await click('Rekening toevoegen')
  await see('Saldo: ')
  for (const [name, type_, value] of [['Mijn spaarpot', 'spaar', '1.500,50'], ['Huishouden', 'betaal', '-20']]) {
    await type('Naam', name)
    await js(`(() => { const el = document.getElementById('bank-type'); el.value = ${q(type_)}; el.dispatchEvent(new Event('change', { bubbles: true })) })()`)
    await type('Saldo vandaag', value)
    await click('Rekening toevoegen')
    await see(`${name} (euro)`)
  }
  await see('Totaal vermogen zonder DEGIRO')
  await see('€ 1.480,50')
  await type('Mijn spaarpot', '2.000')
  await click('Saldo’s bewaren')
  await see('Bewaard.')
  await see('€ 1.980,00')
  await see('Dan zie je hoeveel je spaargeld groeit.')
  await type('Rente Mijn spaarpot', '99')
  await click('Saldo’s bewaren')
  await see('De rente is hooguit 20%.')
  await type('Rente Mijn spaarpot', '2')
  await click('Saldo’s bewaren')
  await see('Rente in de komende 12 maanden: ongeveer € 40,00.')
  await see('Voor een grafiek zijn minstens twee momenten nodig')
  await widths('vermogen')
  await click('Eerdere saldo’s en verwijderen')
  await click('Ouder saldo bewaren')
  await see('Kies een datum.')
  for (const [name, value] of [['Mijn spaarpot', '500'], ['Huishouden', '0']]) {
    await js(`(() => { const el = document.getElementById('bank-old-id'); el.value = [...el.options].find(o => o.text === ${q(name)}).value; el.dispatchEvent(new Event('change', { bubbles: true })) })()`)
    await type('Datum van het saldo', '2020-01-01')
    await type('Saldo op die datum', value)
    await click('Ouder saldo bewaren')
    await see(`Saldo van ${name} op 1 jan 2020 bewaard.`)
  }
  await type('Over welk jaar', '2020')
  await type('Ontvangen rente in dat jaar', '7,50')
  await click('Rente bewaren')
  await see('over 2020 bewaard')
  await widths('vermogen-oud-saldo')
  await click('Overzicht')
  await see('Totaal vermogen zonder DEGIRO')
  step('banksaldo’s toevoegen en bijwerken; onbekende beleggingen niet als nul')
  await see('Wat je hebt')
  await click('Projectie')
  await see('Bereken je projectie')
  assert.equal(await js(`document.getElementById('f-calc-start').value`), '', 'geen verouderd beginbedrag')
  await widths('projectie-leeg')
  await click('Bereken projectie')
  await see('Vul een beginbedrag in, bijvoorbeeld')
  await type('Beginbedrag', '10000')
  await type('Rendement per jaar', '5')
  await type('Inleg per maand', '100')
  await click('Bereken projectie')
  await calculated()
  await see('Beleggingen: 5,00% per jaar (eigen aanname)')
  await see('Kans onder start + inleg')
  await click('Toon uitkomst')
  await widths('projectie-berekend')
  await click('20 jaar')
  await until(`document.getElementById('term-20')?.getAttribute('aria-pressed') === 'true'`, 'looptijd')
  await click('Volgende aankoop')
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
  await click('Volgende aankoop')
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
  await click('Projectie')
  assert.equal(await js(`document.getElementById('term-20').getAttribute('aria-pressed')`), 'true', 'instelling bewaard')
  await click('Volgende aankoop')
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
  await see('Beleggingen: waarde en inleg')
  await click('Als tabel')
  await widths('historie')
  step('werkt offline (server gestopt)')
  // na het wissen moet alles opnieuw worden opgehaald, maar een bestand is eerst onbereikbaar
  const broken = { 'icons/maskable-512.png': null }
  server = await serve(port, (method, url) => served.push(`${method} ${url}`), broken)

  await click('Meer')
  await type('Typ WIS', 'nee')
  await click('Alles wissen')
  await see('Typ WIS om te bevestigen.')
  await type('Typ WIS', 'WIS')
  await click('Alles wissen')
  await see('Kies je bestanden')
  step('alles wissen')

  const quiet = problems.length
  await sleep(4000)
  assert.equal(await js('navigator.serviceWorker.controller'), null, 'installatie hoort eerst te mislukken')
  delete broken['icons/maskable-512.png']
  // vijf seconden wachttijd plus een volledige installatie: ruim de tijd geven
  const since = Date.now()
  while (await js('navigator.serviceWorker.controller === null') && Date.now() - since < 45000) await sleep(250)
  assert.ok(await js('navigator.serviceWorker.controller !== null'), 'tweede poging na een mislukte installatie')
  problems.splice(quiet, Infinity, ...problems.slice(quiet).filter(p => !/maskable-512|ERR_EMPTY_RESPONSE|ERR_CONNECTION|Failed to fetch.*at save \(.*sw\.js/.test(JSON.stringify(p))))
  step(`mislukte offline-installatie wordt vanzelf herhaald (${Math.round((Date.now() - since) / 1000)} s)`)

  await click('Back-up terugzetten')
  await upload('#backup-file', wrongFile)
  await see('geen back-up van deze app')
  await upload('#backup-file', backupPath)
  await type('Wachtwoord van de back-up', 'verkeerd-wachtwoord')
  await click('Openen')
  await see('wachtwoord klopt niet')
  await type('Wachtwoord van de back-up', 'proefwachtwoord-42')
  await click('Openen')
  await see('4 groepen, 2 bankrekeningen')
  await click('Zet deze back-up terug')
  await see('Wat je hebt')
  await see('€ 24.500,50')
  await see('€ 26.480,50')
  step('back-up terugzetten')

  await click('Meer')
  await click('Bestanden inlezen')
  await upload('#import-file', evilFile)
  await see('DEGIRO: kwaad.csv')
  await click('Bewaren')
  await see(EVIL)
  assert.equal(await js('[...document.querySelectorAll("#app img, #app script")].filter(e => e.getAttribute("src") !== "icons/icon-192.png").length'), 0)
  for (const tab of ['Volgende aankoop', 'Historie', 'Spreiding', 'Overzicht']) { await click(tab); await widths('kwaad-' + tab.replace(' ', '-')) }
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
  await click('Saldo’s bekijken en bijwerken')
  await see('Je saldo’s')
  assert.ok(!/1\.980|2\.000|2000/.test(await js('document.querySelector("#app").innerText + [...document.querySelectorAll("input")].map(i => i.value)')), 'saldo nog zichtbaar')
  step('bedragen verbergen en donker thema')

  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] })
  await click('Meer')
  await js('document.querySelector("#hide").click()')
  await until('document.querySelector("#hide")?.checked === false', 'vinkje uit')
  await js(`document.querySelector('[aria-label^="Verwijder rekening"]').click()`)
  await until(`!document.querySelector('[aria-label^="Verwijder rekening"]')`, 'rekening weg')
  for (const tab of ['Historie', 'Spreiding', 'Volgende aankoop', 'Overzicht']) { await click(tab); await see('Voeg je beleggingen toe') }
  await see('€ 1.980,00')
  await widths('alleen-bank')
  await click('Projectie')
  await calculated()
  await see('van je hele vermogen')
  await widths('projectie-alleen-bank')
  await click('Overzicht')
  await click('Saldo’s bekijken en bijwerken')
  await see('Sinds 1 jan 2020: + € 1.480,00')
  await widths('vermogen-alleen-bank')
  assert.ok(!/NaN|undefined|null|Infinity/.test(await text()))
  await click('Meer')
  await type('Typ WIS', 'WIS')
  await click('Alles wissen')
  await see('Kies je bestanden')
  await click('Kies je bestanden')
  await upload('#import-file', csvFile, pdfFile)
  await see('DEGIRO: verzonnen.csv')
  await see('Auréus: verzonnen-rapport.pdf')
  await widths('twee-bestanden')
  await click('Bewaren')
  await see('Bewaard. Controleer het volgende bestand.')
  await click('Bewaren')
  await see('Per rekening')
  await see('zonder DEGIRO')
  await see('Datums van stortingen')
  await widths('twee-rekeningen-zonder-koersen')
  assert.ok(!/NaN|undefined|null|Infinity|99999999|Testpersoon/.test(await text()))
  step('CSV en PDF tegelijk ingelezen; totaal zonder actuele waarde niet als volledig')

  assert.deepEqual(requests.filter(r => SERVICES.some(h => r.url.includes(h))), [], 'niets opgevraagd zonder sleutel')
  await click('Koersen ophalen')
  await see('Vraag een gratis sleutel aan')
  assert.equal(await js(`document.getElementById('f-quotes-key').type`), 'password')
  await widths('koersen-zonder-sleutel')
  await type('Je sleutel', KEY)
  await click('Sleutel bewaren en koersen ophalen')
  await see('Bezig')
  await widths('koersen-bezig')
  for (let i = 0; i < 1500 && !(await text()).includes('Vergelijkingsindex'); i++) await sleep(100)
  await see('Vergelijkingsindex')
  await see('De koersen tellen pas mee nadat je dit bevestigt.')
  assert.ok(!(await js('document.documentElement.outerHTML')).includes(KEY), 'sleutel in de pagina')
  await widths('koersen-kiezen')
  await click('Overzicht')
  await see('zonder DEGIRO')
  await click('Meer')
  await click('Koersen')
  for (const f of DEMO_FUNDS) {
    await click(`Bevestig symbool van ${f.name}`)
    await until(`![...document.querySelectorAll('button')].some(b => b.getAttribute('aria-label') === ${q('Bevestig symbool van ' + f.name)})`, 'bevestigd')
  }
  await click('Overzicht')
  await see('Totaal van je beleggingen')
  await see('Peildatum per rekening verschilt')
  await widths('twee-rekeningen')
  step('koersen met eigen sleutel, pas na bevestiging meegeteld')

  await click('Datums invullen')
  await widths('datums')
  const year = Number(await js(`document.querySelector('input[type=date]').min.slice(0, 4)`))
  await type(`Datum van storting ${year}`, `${year}-03-15`)
  await click('Bewaar datum')
  await see('Datum bewaard.')
  await widths('datums-ingevuld')
  await click('Historie')
  await see('Volgens Auréus')
  assert.match((await text()).replace(/\u00a0/g, ' '), /\d{4}: (gestort|opgenomen) € \d/)
  await widths('volgens-aureus')
  await see('Zelfde stortingen in VWCE')
  await click('Per maand')
  await widths('vergelijking-samen')
  assert.ok(!/NaN|undefined|null|Infinity/.test(await text()))
  await click('Spreiding')
  await see('Voorbeeld Chips')
  await see('Nog niet bekend')
  await widths('bedrijven')
  await js(`(() => { const el = document.getElementById(${q('etf-' + DEMO_FUNDS[0].isin)}); el.value = 'wereld'; el.dispatchEvent(new Event('change', { bubbles: true })) })()`)
  await click('Inhoud ophalen')
  await see('De inhoud is opgehaald.')
  await see('Via ACWI: 90% bekend')
  await see('PROEFCHIPS INC')
  await see('benadering via ACWI')
  assert.ok(!/NaN|undefined|null|Infinity/.test(await text()))
  await widths('bedrijven-etf')
  await click('Volgende aankoop')
  await click('Verdeling instellen')
  await click('Elke positie een eigen groep')
  await click('Verdeel gelijk')
  await click('Verdeling bewaren')
  await type('Bedrag dat je wilt beleggen', '1000')
  await click('Bereken')
  await see('niet als aankoop voorgesteld')
  await see('alleen fondsen van je vermogensbeheerder')
  await widths('aankoop-samen')
  await click('Meer')
  await see('Rekeningen')
  await widths('meer-rekeningen')
  step('datums, vergelijking, bedrijven, verdeling en rekeningbeheer')

  const calls = requests.filter(r => SERVICES.some(h => r.url.startsWith(`https://${h}/`)))
  const allowed = { 'www.alphavantage.co': 'apikey,function,symbol', 'api.twelvedata.com': 'symbol' }
  for (const { url, method, body } of calls) {
    const u = new URL(url), params = [...u.searchParams].filter(([k]) => k !== 'apikey')
    assert.ok(method === 'GET' && !body, url)
    assert.equal([...u.searchParams.keys()].sort().join(), allowed[u.hostname], u.hostname)
    for (const [k, v] of params) assert.ok(k === 'function' ? /^(TIME_SERIES_WEEKLY_ADJUSTED|ETF_PROFILE)$/.test(v) : /^(ACWI|XFDEMO[A-Z0-9]{6}|DEMO\d\.DEX|VWCE\.DEX)$/.test(v), `${k}=${v}`)
  }
  assert.equal(calls.filter(r => r.url.includes('alphavantage')).length, 5)
  await reload()
  await sleep(1500)
  assert.equal(requests.filter(r => SERVICES.some(h => r.url.startsWith(`https://${h}/`))).length, calls.length, 'hooguit een keer per dag')
  step(`koersdiensten: ${calls.length} verzoeken, zonder aantallen, bedragen of namen; niet nog eens op dezelfde dag`)

  await click('Bestanden inlezen')
  await upload('#import-saxo', xlsxFile)
  await see('Dit telt mee in je totale vermogen')
  await click('Bewaren')
  await see('Kasgeld')
  await click('Saldo\u2019s bekijken en bijwerken')
  await see('Geld op je beleggingsrekening')
  await see('Geld bij Saxo is meer dan 45 dagen oud')
  await widths('vermogen-saxo')
  await js(`document.querySelector('[id^="cash-"]').click()`)
  await until(`!document.querySelector('#app').innerText.includes('Kasgeld')`, 'kasgeld telt niet meer mee')
  await js(`document.querySelector('[id^="cash-"]').click()`)
  await see('Kasgeld')
  await click('Overzicht')
  step('Saxo toegevoegd: geld op de rekening telt mee en kan uit')

  const override = { 'src/app/version.js': "self.APP_VERSION = '9.9.9-test'\n" }
  await stopServer()
  server = await serve(port, (method, url) => served.push(`${method} ${url}`), override)
  await reload()
  await see('Nieuwe versie beschikbaar')
  assert.ok((await text()).includes('Versie 0.'), 'niet vanzelf bijgewerkt')
  await click('Nu bijwerken')
  await see('Versie 9.9.9-test')
  await see('Per rekening')
  step('nieuwe versie pas na een tik, gegevens blijven')

  }
  assert.equal(await js('location.pathname + location.search + location.hash'), '/')
  assert.equal(await js('document.title'), 'Vermogensbeheer')
  const cached = await js(`caches.keys().then(ks => Promise.all(ks.map(k => caches.open(k).then(c => c.keys())))).then(l => l.flat().map(r => r.url))`)
  assert.ok(cached.length > 20 && cached.every(u => u.startsWith(origin) && !u.includes('?')), 'cache bevat iets anders dan de app')
  const foreign = requests.filter(r => !r.url.startsWith(origin + '/') && !/^(data|blob|about|chrome|edge):/.test(r.url) && !SERVICES.some(h => r.url.startsWith(`https://${h}/`)))
  assert.deepEqual(foreign, [])
  assert.deepEqual(requests.filter(r => r.url.startsWith(origin) && (r.method !== 'GET' || r.body || r.url.includes('?'))), [])
  assert.ok(served.every(s => /^GET \/[\w./-]*$/.test(s)), served.join('\n'))
  // de offline herlaad-stap mag geen fouten geven; alles hierboven ook niet
  assert.deepEqual(problems, [])
  step(`verder alleen eigen GET-verzoeken (${requests.length} in de browser, ${served.length} bij de server), geen console- of CSP-fouten`)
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
