/** Onderdeel van Spreiding: per ETF een vergelijkbare index kiezen en de inhoud ophalen. */
import { h, card, button } from '../dom.js'
import { date, pct } from '../format.js'
import { draft, forget, form, submit, message } from '../ui.js'
import { INDEXES, addProfiles, etfFunds, setPicks, wantedProfiles, ENOUGH } from '../etf.js'
import { fetchProfiles } from '../../prices/profile.js'
import { PriceError } from '../../prices/alphavantage.js'

const chosen = (app, f) => draft(app, 'etf.' + f.isin, f.pick ?? f.suggestion ?? '')

async function load(app) {
  if (app.demo || app.ui.fetching) return
  const today = app.today(), picks = Object.fromEntries(etfFunds(app.data, today).map(f => [f.isin, chosen(app, f)]))
  if (!await app.update(d => addProfiles(setPicks(d, picks), {}))) return
  forget(app, 'etf.')
  const wanted = wantedProfiles(app.data, today)
  if (!wanted.length) return app.say('etf', Object.values(picks).some(Boolean) ? 'Bewaard. De inhoud is nog actueel.' : 'Bewaard. Kies bij minstens één fonds een index om de inhoud op te halen.')
  const key = await app.getKey()
  if (!key) return app.say('etf', 'Je keuze is bewaard. Stel eerst een sleutel in.', true)
  const abort = new AbortController()
  app.ui.fetching = { kind: 'etf', done: 0, total: wanted.length, abort }
  app.refresh()
  let text, bad = false
  try {
    const out = await fetchProfiles({ wanted, key, today, enough: ENOUGH, signal: abort.signal, onProgress: p => { Object.assign(app.ui.fetching, p); if (app.ui.route === 'spread') app.refresh() } })
    if (!app.demo && Object.keys(out.profiles).length) await app.quietly(d => addProfiles(d, out.profiles))
    const names = out.failed.map(s => INDEXES.find(i => i.symbols[0] === s).name)
    bad = !!out.stopped || names.length > 0
    text = out.stopped ? `Niet alles is opgehaald. ${new PriceError(out.stopped).message}` : names.length ? `Geen inhoud gevonden voor: ${names.join(', ')}.` : 'De inhoud is opgehaald.'
  } catch {
    // nooit de fouttekst tonen: die zou de sleutel kunnen bevatten
    text = 'Ophalen is niet gelukt.'; bad = true
  }
  app.ui.fetching = null
  app.say('etf', text, bad)
}

export function etfCard(app) {
  if (app.demo) return null
  const funds = etfFunds(app.data, app.today())
  if (!funds.length) return null
  if (app.ui.hasKey === undefined) {
    app.ui.hasKey = null
    app.getKey().then(k => { app.ui.hasKey = !!k; app.refresh() }).catch(() => { app.ui.hasKey = false; app.refresh() })
  }
  const running = app.ui.fetching
  const pickField = f => {
    const id = 'etf-' + f.isin, value = chosen(app, f), known = f.profile && value === f.pick && f.profile.lines.reduce((s, l) => s + l[1], 0)
    return h('div', { class: 'field' }, h('label', { for: id }, f.name),
      h('select', { id, value, onchange: e => { app.ui.drafts['etf.' + f.isin] = e.target.value; app.refresh() } },
        h('option', { value: '' }, 'Geen van deze (niet ophalen)'), INDEXES.map(i => h('option', { value: i.id }, i.name))),
      known ? h('p', { class: 'hint' }, `Via ${f.profile.symbol}: ${pct(Math.min(1, known))} bekend, ${date(f.profile.asOf)}`)
        : f.pick === null && value && value === f.suggestion && h('p', { class: 'hint' }, 'Voorstel op basis van de naam. Controleer of dit klopt.'))
  }
  // fondsen zonder keuze of voorstel staan ingeklapt: vaak zijn dat obligaties, sectoren of actieve fondsen
  const likely = funds.filter(f => f.pick || f.pick === null && f.suggestion), rest = funds.filter(f => !likely.includes(f))
  return h('div', { id: 'etf' }, card('Bedrijven en sectoren van je ETF\u2019s ophalen',
    h('p', null, 'Kies per ETF welke index het fonds volgt. De app haalt dan de inhoud op van een Amerikaanse ETF op dezelfde soort index. Dat is een benadering: je eigen fonds kan iets afwijken.'),
    form(() => load(app),
      likely.map(pickField),
      rest.length > 0 && (likely.length || rest.length > 4
        ? h('details', { open: !!app.ui.open.etf, ontoggle: e => { app.ui.open.etf = e.target.open } }, h('summary', null, `Andere fondsen (${rest.length})`),
          h('p', { class: 'hint' }, 'Voor deze fondsen is er geen voorstel. Volgt er een toch een van de indexen, kies die dan zelf.'), rest.map(pickField))
        : rest.map(pickField)),
      app.ui.hasKey === false && h('p', { class: 'msg' }, 'Hiervoor is een eigen gratis sleutel van Alpha Vantage nodig, dezelfde als voor de koersen.'),
      h('div', { class: 'row' },
        !running && app.ui.hasKey && submit('Inhoud ophalen'),
        app.ui.hasKey === false && [submit('Keuze bewaren'), button('Sleutel instellen', () => app.go('quotes'))])),
    running?.kind === 'etf' && h('div', { role: 'status' }, h('p', null, `Bezig: ${running.done} van ${running.total}. Dit duurt even.`), button('Afbreken', () => running.abort.abort())),
    running && running.kind !== 'etf' && h('p', { class: 'hint' }, 'De app haalt nu koersen op. Daarna kan dit ook.'),
    message(app, 'etf'),
    h('p', { class: 'hint' }, 'Kost één tot twee van je 25 verzoeken per dag per index; de inhoud blijft 30 dagen geldig. Alpha Vantage ziet welke index je opvraagt en je IP-adres, niet je fondsen, aantallen of bedragen. Een verdeling die je zelf invult, gaat altijd voor.')))
}
