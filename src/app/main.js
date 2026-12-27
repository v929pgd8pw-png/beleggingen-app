/** Opstarten, navigatie en de ene plek waar toestand wordt gewijzigd. */
import { etfContents } from './etf.js'
import { h, icon, button } from './dom.js'
import { forget } from './ui.js'
import { money, localDate } from './format.js'
import { needsBackupReminder, emptyState } from './model.js'
import { demoState } from './demo.js'
import { install } from './offline.js'
import { createStore, idbBackend, memoryBackend } from '../storage/db.js'
import { welcome, importScreen, firstFile } from './screens/start.js'
import { overviewScreen, historyScreen } from './screens/overview.js'
import { updateScreen } from './screens/update.js'
import { groupsScreen } from './screens/groups.js'
import { spreadScreen } from './screens/spread.js'
import { projectionScreen } from './screens/projection.js'
import { moreScreen, restoreScreen } from './screens/more.js'
import { datesScreen } from './screens/accounts.js'
import { wealthScreen } from './screens/wealth.js'
import { quotesScreen, fetchMarket, fetchQuotes } from './screens/prices.js'

const TABS = [
  ['overview', 'Overzicht', 'home', overviewScreen], ['history', 'Historie', 'history', historyScreen],
  ['spread', 'Spreiding', 'world', spreadScreen], ['groups', 'Volgende aankoop', 'split', groupsScreen], ['projection', 'Projectie', 'future', projectionScreen],
  ['more', 'Meer', 'more', moreScreen],
]
const PAGES = { import: importScreen, update: updateScreen, restore: restoreScreen, quotes: quotesScreen, dates: datesScreen, wealth: wealthScreen }
/** Alleen banksaldo's: deze schermen hebben eerst een beleggingsbestand nodig. */
const NEED_FILE = ['history', 'spread', 'groups']

const real = createStore(idbBackend())
let store = real, queue = Promise.resolve()
const channel = 'BroadcastChannel' in self ? new BroadcastChannel('beleggingen') : null

export const app = {
  version: self.APP_VERSION,
  offline: false,
  state: emptyState(),
  demo: false,
  ui: { route: 'overview', drafts: {}, messages: {}, open: {}, run: 0 },
  get data() { return this.state.data },
  today: () => localDate(),
  /** Koersreeks [{date, value}] van de benchmark in euro, als die is opgehaald. */
  benchmarkSeries: () => app.data.benchmark.length ? app.data.benchmark : null,
  /** Opgehaalde inhoud van gewone ETF's, bij benadering; null als er niets is. */
  holdings: () => etfContents(app.data),
  /** De sleutel staat los van de gegevens; in het voorbeeld is er geen. */
  getKey: () => store.getKey(),
  async setKey(key) { await store.setKey(key); this.ui.hasKey = !!key },
  autoQuotes: (fresh = false) => Promise.all([fetchMarket(app, { auto: true, fresh }), fetchQuotes(app, { auto: true })]).catch(() => {}),
  refresh: () => render(),
  money(x) { return money(x, this.state.meta.hide) },

  go(route) {
    if (route !== this.ui.route) history.pushState({ route }, '')
    this.ui.route = route
    this.ui.messages = {}
    forget(this, 'pro.') // een niet aangenomen invoer blijft niet staan zonder melding
    render()
    window.scrollTo(0, 0)
  },
  announce(text) { document.getElementById('announce').textContent = text },
  /** Melding bij een onderdeel; blijft staan tot de volgende navigatie. */
  say(key, text, bad = false) { this.ui.messages[key] = { text, bad }; this.announce(text); render() },

  /** Bewaar nieuwe gegevens (atomair, met revisiecontrole). Geeft false als het niet lukte. */
  save(data, meta = {}) {
    return write(s => ({ ...s, data, meta: { ...s.meta, changedAt: new Date().toISOString(), ...meta } }))
  },
  /** Wijziging op de nieuwste gegevens, ook als er nog een bewaaractie loopt. */
  update(change) {
    return write(s => ({ ...s, data: change(s.data), meta: { ...s.meta, changedAt: new Date().toISOString() } }))
  },
  /** Door de app zelf opgehaalde gegevens: geen reden om opnieuw om een back-up te vragen. */
  quietly(change) { return write(s => ({ ...s, data: change(s.data) })) },
  saveMeta(meta) { return write(s => ({ ...s, meta: { ...s.meta, ...meta } })) },

  /** Half ingevulde schermen mogen niet meegaan van of naar het voorbeeld. */
  resetUi() {
    this.ui.drafts = {}
    this.ui.open = {}
    this.ui.sim = this.ui.last = null
    this.ui.run = 0
    this.ui.editor = this.ui.pending = this.ui.restore = this.ui.backupFile = this.ui.failed = this.ui.quoteResult = null
    this.ui.fetching?.abort.abort()
    this.ui.spread = this.ui.yearsBack = this.ui.part = this.ui.income = this.ui.intake = null
    this.ui.hasKey = undefined
  },
  async startDemo() {
    const state = demoState()
    store = createStore(memoryBackend(state))
    Object.assign(this, { demo: true, state })
    this.resetUi()
    this.go('overview')
  },
  async leaveDemo(route = 'overview') {
    store = real
    this.demo = false
    this.resetUi()
    this.state = await load()
    this.go(route)
  },
  async wipe() {
    await real.wipe()
    channel?.postMessage('changed')
    for (const key of await (self.caches?.keys() ?? [])) await caches.delete(key)
    for (const reg of await (navigator.serviceWorker?.getRegistrations() ?? [])) await reg.unregister()
    location.reload()
  },
}

function write(change) {
  const job = queue.then(async () => {
    try {
      app.state = await store.save(change(app.state))
      if (!app.demo) channel?.postMessage('changed')
      app.ui.problem = ''
      render()
      return true
    } catch (e) {
      if (e.code === 'conflict') app.state = await load()
      app.ui.problem = e.name === 'StorageError' ? e.message : 'Bewaren is niet gelukt.'
      app.announce(app.ui.problem)
      render()
      return false
    }
  })
  queue = job
  return job
}

async function load() {
  try { return await store.load() }
  catch (e) {
    app.ui.problem = e.name === 'StorageError' ? e.message : 'Je gegevens konden niet worden gelezen.'
    return emptyState()
  }
}

const banner = (kind, text, ...actions) => h('div', { class: `banner ${kind}` }, h('p', null, text), h('div', { class: 'row' }, actions))

function banners() {
  return [
    app.demo && banner('demo', 'Voorbeeld met verzonnen gegevens. Er wordt niets bewaard.', button('Stop voorbeeld', () => app.leaveDemo())),
    app.ui.problem && banner('bad', app.ui.problem),
    app.ui.update && banner('info', 'Nieuwe versie beschikbaar.', button('Nu bijwerken', () => { app.ui.reload = true; app.ui.update.postMessage('skip') })),
    !app.demo && app.ui.route !== 'more' && needsBackupReminder(app.state) && banner('info', 'Maak een back-up, dan raak je niets kwijt.',
      button('Back-up maken', () => app.go('more')), button('Later', () => app.saveMeta({ dismissedAt: new Date().toISOString() }), 'link')),
  ]
}

export function render() {
  const route = app.ui.route, hasFile = app.data.sources.length > 0, hasData = hasFile || app.data.bank?.length > 0
  const tab = TABS.find(t => t[0] === route)
  const screen = PAGES[route] ?? (hasData && !hasFile && NEED_FILE.includes(route) ? firstFile : hasData ? (tab ?? TABS[0])[3] : welcome)
  const root = document.getElementById('app')
  const active = document.activeElement, focused = active?.id, caret = [active?.selectionStart, active?.selectionEnd]
  root.className = hasData ? 'with-nav' : ''
  root.replaceChildren(
    hasData ? h('nav', { 'aria-label': 'Hoofdmenu' }, h('p', { class: 'brand' }, h('img', { src: 'icons/icon-192.png', alt: '', width: 40, height: 40 }), 'Vermogens\u00adbeheer'), TABS.map(([key, label, pic]) =>
      h('button', { type: 'button', 'aria-current': key === route ? 'page' : null, onclick: () => app.go(key) }, icon(pic), h('span', null, label)))) : '',
    h('main', null, banners(), screen(app)),
    h('footer', null, `Versie ${app.version}`),
  )
  const again = focused && document.getElementById(focused)
  if (again) {
    again.focus({ preventScroll: true })
    if (caret[0] != null && again.type === 'text') again.setSelectionRange(...caret)
  }
}

async function registerWorker() {
  if (!('serviceWorker' in navigator)) return
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (app.ui.reload) location.reload() })
  const known = new Set()
  app.offline = await install(navigator.serviceWorker, reg => {
    const offer = () => { if (reg.waiting && navigator.serviceWorker.controller) { app.ui.update = reg.waiting; render() } }
    if (!known.has(reg)) reg.addEventListener('updatefound', () => reg.installing?.addEventListener('statechange', offer))
    known.add(reg)
    offer()
  })
  if (app.ui.route === 'more') render()
}

addEventListener('popstate', e => { app.ui.route = e.state?.route ?? 'overview'; app.ui.messages = {}; render() })
channel?.addEventListener('message', async () => { if (!app.demo) { app.state = await load(); render() } })
// een bestand naast het vak laten vallen mag de pagina niet vervangen
for (const type of ['dragover', 'drop']) addEventListener(type, e => e.preventDefault())

app.state = await load()
render()
registerWorker().catch(() => {})
app.autoQuotes()
