/** Koersen: automatisch ophalen met een eigen sleutel. Zonder bewaarde sleutel wordt er niets opgevraagd. */
import { h, card, button } from '../dom.js'
import { date } from '../format.js'
import { dayNumber } from '../../engine/positions.js'
import { field, form, submit, message, draft, forget } from '../ui.js'
import { fundNames, quoteRequest, applyQuotes, setSymbol, priceProblems, degiroSources, applyPack, marketOf, marketFunds } from '../model.js'
import { updatePrices } from '../../prices/update.js'
import { fetchPack, STALE_DAYS } from '../../prices/pack.js'
import { credit } from '../quotes.js'
import { KEY_FORMAT, KEY_PAGE, SYMBOL } from '../../prices/alphavantage.js'

const STATUS = { ok: 'Bijgewerkt', 'al-bijgewerkt': 'Al bijgewerkt', kiezen: 'Kies het fonds', 'niet-gevonden': 'Niet gevonden', fout: 'Niet gelukt', wacht: 'Wacht' }
const CURRENCIES = ['EUR', 'USD', 'GBP', 'GBX', 'CHF', 'SEK', 'DKK', 'NOK']

/** Haalt koersen op en bewaart wat binnenkomt, ook na afbreken. Er loopt er hooguit een tegelijk. */
export async function fetchQuotes(app, { auto = false } = {}) {
  if (app.demo || app.ui.fetching || !app.data.sources.length) return
  const key = await app.getKey()
  if (!key) return
  const today = app.today()
  if (auto && (!app.data.quotes.auto || app.data.quotes.day === today)) return
  const abort = new AbortController()
  app.ui.fetching = { done: 0, total: 0, abort }
  app.ui.quoteResult = null
  await app.quietly(d => ({ ...d, quotes: { ...d.quotes, day: today } }))
  const before = app.data.symbols, request = quoteRequest(app.data, today)
  try {
    const out = await updatePrices({
      ...request, symbols: before, key, lastRun: app.data.quotes.lastRun, signal: abort.signal,
      onProgress: p => { Object.assign(app.ui.fetching, { done: p.done, total: p.total }); if (app.ui.route === 'quotes') app.refresh() },
    })
    if (!app.demo) await app.quietly(d => applyQuotes(d, out, before))
    app.ui.quoteResult = { results: out.results, benchmark: out.benchmarkStatus, stopped: out.stopped, at: today }
    app.announce('Koersen bijgewerkt.')
  } catch {
    // nooit de fouttekst tonen: die zou de sleutel kunnen bevatten
    app.ui.messages.quotes = { text: 'Koersen ophalen is niet gelukt.', bad: true }
  }
  app.ui.fetching = null
  app.refresh()
}

/** Haalt het koerspakket op: hetzelfde bestand voor iedereen. Vanzelf hooguit een keer per dag, en opnieuw na een nieuw bestand (fresh). */
export async function fetchMarket(app, { auto = false, fresh = false } = {}) {
  if (app.demo || app.ui.market || !app.data.sources.length) return
  const market = marketOf(app.data), today = app.today()
  if (auto && (!market.auto || market.day === today && !fresh)) return
  app.ui.market = true
  app.refresh()
  try {
    const file = await fetchPack()
    if (!app.demo) await app.quietly(d => applyPack(d, file, today))
    delete app.ui.messages.market
    app.announce('Koersen bijgewerkt.')
  } catch (e) {
    app.ui.messages.market = { text: e?.type === 'offline' ? 'Er is geen verbinding met de koersen. Je laatste koersen blijven staan.' : 'Koersen ophalen is niet gelukt. Je laatste koersen blijven staan.', bad: true }
  }
  app.ui.market = false
  app.refresh()
}

async function switchMarket(app, on) {
  if (await app.update(d => ({ ...d, market: { ...marketOf(d), auto: on } })) && on) await fetchMarket(app)
}

function marketCard(app, names) {
  const market = marketOf(app.data), today = app.today(), funds = marketFunds(app.data, today), have = new Map(market.prices.map(p => [p.isin, p]))
  const { wrongMarket } = priceProblems(app.data), missing = funds.filter(i => !have.has(i)), name = i => names.get(i) || i
  return card('Dagkoersen van Europese beurzen',
    h('p', null, 'De app haalt één bestand op met ruim 40.000 koersen, voor iedereen hetzelfde. Op dit apparaat zoekt hij daar je eigen fondsen in op. Zo ziet niemand welke fondsen je hebt, en je hebt geen sleutel nodig.'),
    market.auto ? [
      market.at && h('p', { id: 'market-found' }, `${funds.length - missing.length} van je ${funds.length} fondsen ${funds.length - missing.length === 1 ? 'heeft' : 'hebben'} een koers. Bestand van ${date(market.at)}.`),
      market.at && dayNumber(today) - dayNumber(market.at) > STALE_DAYS && h('p', { class: 'msg bad' }, 'Dit bestand is al een tijd niet vernieuwd. Vul belangrijke koersen zelf in.'),
      market.at && missing.length > 0 && h('details', { id: 'market-missing' }, h('summary', null, `Zonder koers (${missing.length})`),
        h('ul', { class: 'facts' }, missing.map(i => h('li', null, name(i)))),
        h('p', { class: 'hint' }, 'Beleggingsfondsen staan vaak niet op een beurs. Vul die koers zelf in bij Waarden bijwerken.'),
        button('Waarden bijwerken', () => app.go('update'))),
      wrongMarket.size > 0 && h('p', { class: 'msg bad' }, `Niet gebruikt, omdat de koers meer dan 40% afwijkt van je eigen aankoopprijs: ${[...wrongMarket].map(name).join(', ')}.`),
      h('div', { class: 'row' },
        button(app.ui.market ? 'Bezig…' : 'Nu ophalen', () => fetchMarket(app), '', { id: 'market-now', disabled: !!app.ui.market }),
        button('Uitzetten', () => switchMarket(app, false), '', { id: 'market-off', 'aria-label': 'Dagkoersen uitzetten' })),
      h('p', { class: 'hint' }, 'Vernieuwt elke dag als je de app opent. Een koers die je zelf invult, gaat op die dag voor.'),
    ] : h('div', { class: 'row' }, button('Dagkoersen aanzetten', () => switchMarket(app, true), 'primary', { id: 'market-on' })),
    message(app, 'market'),
    h('p', { class: 'hint' }, 'GitHub levert het bestand en ziet je IP-adres, niet je fondsen, aantallen of bedragen.'),
    credit(app))
}

async function saveKey(app) {
  const key = draft(app, 'quotes.key').trim()
  if (!KEY_FORMAT.test(key)) return app.say('key', 'Dit lijkt geen sleutel. Neem hem precies over.', true)
  try { await app.setKey(key) } catch { return app.say('key', 'Bewaren is niet gelukt.', true) }
  forget(app, 'quotes.')
  await app.update(d => ({ ...d, quotes: { ...d.quotes, auto: true, day: '' } }))
  app.say('key', 'Sleutel bewaard. De koersen worden nu opgehaald.')
  fetchQuotes(app)
}

async function removeKey(app) {
  if (!confirm('Sleutel verwijderen? Er worden dan geen koersen meer opgehaald.')) return
  app.ui.fetching?.abort.abort()
  await app.setKey('')
  app.say('key', 'Sleutel verwijderd.')
}

async function manualSymbol(app, isin) {
  const symbol = draft(app, `sym.${isin}.symbol`).trim().toUpperCase(), currency = draft(app, `sym.${isin}.currency`, app.data.symbols[isin]?.currency ?? 'EUR')
  if (!SYMBOL.test(symbol)) return app.say('sym.' + isin, 'Dit is geen geldig symbool. Bijvoorbeeld VWCE.DEX.', true)
  if (await app.update(d => setSymbol(d, isin, { symbol, currency, name: d.symbols[isin]?.name ?? '' }))) {
    forget(app, `sym.${isin}.`)
    app.say('sym.' + isin, `${symbol} gekozen. Haal de koersen opnieuw op.`)
  }
}

function fundCard(app, isin, name, result, problems) {
  const chosen = app.data.symbols[isin]
  const count = app.data.prices.filter(p => p.isin === isin && p.source).length
  const candidates = result?.status === 'kiezen' && !chosen ? result.candidates : []
  const splits = problems.splits.filter(s => s.isin === isin)
  const id = 'cur-' + isin
  return h('div', { class: 'buy' },
    h('h3', null, name),
    result && h('p', null, `${STATUS[result.status]}: ${result.message}`),
    chosen && h('p', { class: 'hint' }, `Symbool ${chosen.symbol} (${chosen.currency}${chosen.name ? `, ${chosen.name}` : ''}) · ${count} koersen`),
    chosen && !chosen.confirmed && h('p', { class: 'msg' }, 'Automatisch gekozen. De koersen tellen pas mee nadat je dit bevestigt.'),
    problems.wrong.has(isin) && h('p', { class: 'msg bad' }, 'Deze koersen wijken meer dan 40% af van je eigen aankoopprijs en worden niet gebruikt. Controleer het symbool.'),
    splits.length > 0 && h('p', { class: 'msg bad' }, `Waarschijnlijk een splitsing rond ${splits.map(s => date(s.date)).join(', ')} die niet in je bestand staat. ${splits.some(s => s.held) ? 'De opgehaalde koersen worden niet gebruikt.' : 'Koersen van vóór die datum worden niet gebruikt.'}`),
    candidates.length > 0 && h('div', { class: 'choice' }, candidates.slice(0, 6).map(c =>
      button(`${c.symbol} · ${c.name} (${c.currency})`, () => app.update(d => setSymbol(d, isin, c))))),
    h('div', { class: 'row' },
      chosen && !chosen.confirmed && button('Klopt', () => app.update(d => setSymbol(d, isin, chosen)), 'primary', { 'aria-label': `Bevestig symbool van ${name}` }),
      chosen && button('Wis symbool', () => app.update(d => setSymbol(d, isin, null)), '', { 'aria-label': `Wis symbool van ${name}` })),
    h('details', { open: !!app.ui.open['sym:' + isin], ontoggle: e => { app.ui.open['sym:' + isin] = e.target.open } },
      h('summary', null, chosen ? 'Ander symbool' : 'Zelf een symbool invullen'),
      form(() => manualSymbol(app, isin),
        field(app, `sym.${isin}.symbol`, `Symbool voor ${name}`, { autocapitalize: 'characters' }),
        h('div', { class: 'field' }, h('label', { for: id }, 'Valuta van de koers'),
          h('select', { id, value: draft(app, `sym.${isin}.currency`, chosen?.currency ?? 'EUR'), onchange: e => { app.ui.drafts[`sym.${isin}.currency`] = e.target.value } },
            CURRENCIES.map(c => h('option', { value: c }, c)))),
        submit('Gebruik symbool'))),
    message(app, 'sym.' + isin))
}

export function quotesScreen(app) {
  const head = [h('h1', null, 'Koersen')]
  if (app.demo) return [...head, card(null, h('p', null, 'In het voorbeeld worden geen koersen opgehaald.'), button('Terug', () => app.go('overview')))]
  if (app.ui.hasKey === undefined) {
    app.ui.hasKey = null
    app.getKey().then(k => { app.ui.hasKey = !!k; app.refresh() }).catch(() => { app.ui.hasKey = false; app.refresh() })
  }
  if (app.ui.hasKey === null) return [...head, h('p', null, 'Laden…')]
  const names = fundNames(app.data), problems = priceProblems(app.data)
  const results = new Map((app.ui.quoteResult?.results ?? []).map(r => [r.isin, r]))
  const funds = degiroSources(app.data).length ? [...new Set([...quoteRequest(app.data, app.today()).positions.map(p => p.isin), ...Object.keys(app.data.symbols)])] : []
  const running = app.ui.fetching
  return [
    ...head,
    funds.length > 0 && marketCard(app, names),
    card('Koersen van eerdere jaren',
      h('p', null, 'Voor rendement over eerdere jaren zijn oude koersen nodig. Met een eigen gratis sleutel haalt de app weekkoersen op. Zonder sleutel vraagt dit onderdeel niets op.'),
      h('p', { class: 'hint' }, 'Wie ziet wat: Alpha Vantage ziet welke fondsen je opvraagt en je IP-adres. Twelve Data ziet de ISIN-codes. Frankfurter ziet alleen valuta\'s. Nooit je aantallen of bedragen; de maker van de app ziet niets.'),
      h('p', { class: 'hint' }, 'De gratis dienst is alleen voor persoonlijk, niet-commercieel gebruik: 25 verzoeken per dag.'),
      h('p', null, h('a', { class: 'lookup', href: KEY_PAGE, target: '_blank', rel: 'noopener noreferrer' }, 'Vraag een gratis sleutel aan ↗')),
      app.ui.hasKey ? [
        h('p', null, 'Er is een sleutel bewaard op dit apparaat. Hij staat niet in je back-up.'),
        h('label', { class: 'check' },
          h('input', { type: 'checkbox', id: 'auto', checked: app.data.quotes.auto, onchange: e => app.update(d => ({ ...d, quotes: { ...d.quotes, auto: e.target.checked } })) }),
          'Elke dag bij openen ophalen'),
        h('div', { class: 'row' },
          !running && button('Koersen ophalen', () => fetchQuotes(app), 'primary'),
          button('Sleutel verwijderen', () => removeKey(app), 'danger')),
      ] : form(() => saveKey(app),
        field(app, 'quotes.key', 'Je sleutel van Alpha Vantage', { type: 'password', autocomplete: 'off' }),
        submit('Sleutel bewaren en koersen ophalen')),
      message(app, 'key'),
      running && h('div', { role: 'status' },
        h('p', null, running.total ? `Bezig: ${running.done} van ${running.total}. Dit duurt even (5 per minuut).` : 'Bezig…'),
        button('Afbreken', () => running.abort.abort())),
      app.ui.quoteResult?.stopped && h('p', { class: 'msg bad' }, 'Niet alles is opgehaald. ' + (app.ui.quoteResult.results.find(r => r.status === 'wacht')?.message ?? app.ui.quoteResult.benchmark?.message ?? '')),
      message(app, 'quotes')),
    funds.length > 0 && card('Per fonds', funds.map(isin => fundCard(app, isin, names.get(isin) || isin, results.get(isin), problems))),
    app.ui.quoteResult?.benchmark && h('p', { class: 'hint' }, `Vergelijkingsindex: ${app.ui.quoteResult.benchmark.message}`),
    button('Naar overzicht', () => app.go('overview'), 'link'),
  ]
}
