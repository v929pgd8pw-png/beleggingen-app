/**
 * Projectie: vaste scenario's of Monte Carlo, daaronder netto na kosten, box 3 en inflatie.
 * Instellingen staan in data.forecast. Simulaties rekenen na het tekenen en worden bewaard in het geheugen.
 */
import { h, card, button } from '../dom.js'
import { parseAmount, num, toInput, date } from '../format.js'
import { field, message, forget, form, submit, draft } from '../ui.js'
import { history, overview } from '../model.js'
import {
  pathOf, simulate, netSimulate, taxSettings, allowance, BOX3, HORIZONS, RATE_MIN, RATE_MAX, MANUAL_SIGMA,
} from '../projection.js'
import { addSavings, interestOf, savingsInput, savingsPath, wealthBuildUp, wealthPath, wealthTax, NO_SAVINGS, SAVINGS_FORFAIT } from '../savings.js'
import { axisMoney, lineChart, yearTicks } from '../chart.js'

const clampRate = v => Math.min(RATE_MAX, Math.max(RATE_MIN, Math.round(v * 10) / 10))
const percent = v => v.toFixed(2).replace('.', ',') + '%'
const NAMES = { mwr: 'rendement op je inleg sinds start', mwr5: 'rendement op je inleg over 5 jaar', twr: 'rendement zonder stortingen sinds start' }
const SHORT = { mwr: 'Mijn rendement', mwr5: 'Laatste 5 jaar', twr: 'Zonder stortingen' }

/** Uitkomst uit het geheugen, of null en straks rekenen: zo blijft typen en tikken soepel. */
function simulation(app, key, compute) {
  const cache = (app.ui.sim ??= new Map())
  if (cache.has(key)) return cache.get(key)
  cache.set(key, null)
  setTimeout(() => {
    if (app.ui.sim !== cache) return
    let result
    try { result = compute() } catch (e) { result = { error: e.message } }
    cache.set(key, result)
    while (cache.size > 8) cache.delete(cache.keys().next().value)
    if (app.ui.route === 'projection') app.refresh()
  }, 30)
  return null
}

/** Alles wat getekend wordt, uit instellingen en historie. */
function model(app) {
  const today = app.today(), f = app.data.forecast
  const o = overview(app.data, today), past = history(app.data, today)
  const known = !app.data.sources.length ? 0 : o.value == null || o.stale ? null : Math.round(o.value)
  const start = f.start ?? known
  const invest = parseAmount(app.data.invest.inleg).value
  const pay = f.pay ?? (invest <= 1e6 ? invest : 0)
  const options = { mwr: past.mwr, mwr5: past.mwr5, twr: past.twr }
  const basis = options[f.basis] != null ? f.basis : options.mwr != null ? 'mwr' : options.twr != null ? 'twr' : null
  // zonder beleggingen en zonder inleg daarin doet het rendement er niet toe
  const rate = f.rate ?? (basis ? options[basis] : start === 0 && !pay ? 0 : null)
  const estimate = past.vol?.sigma == null ? null : past.vol.sigma * 100
  const sigma = f.sigma ?? estimate ?? MANUAL_SIGMA
  const asOf = f.start == null && known != null ? o.asOf : today
  const source = f.rate != null ? 'eigen aanname' : basis ? `${NAMES[basis]}, historisch${basis === 'mwr' && past.short ? ', omgerekend naar een jaar' : ''}` : 'geen beleggingen'
  return { f, o, past, known, start, pay, options, basis, rate, source, estimate, sigma, asOf, years: f.horizon, savings: savingsInput(app.data) }
}

/** Eerste keer, of als waarde of rendement onbekend is: alleen vragen wat nodig is, met een knop. */
function startForm(app, m, save) {
  const { f, o, start, rate } = m, needStart = start == null, needRate = rate == null
  const calculate = () => {
    const patch = {}, bad = text => app.say('calc', text, true)
    if (needStart) {
      const n = parseAmount(draft(app, 'calc.start'))
      if (n.error || n.value > 1e12) return bad('Vul een beginbedrag in, bijvoorbeeld 10.000,00.')
      patch.start = n.value
    }
    if (needRate) {
      const n = parseAmount(draft(app, 'calc.rate'))
      if (n.error || n.value > RATE_MAX) return bad(`Vul een rendement in van 0 tot ${num(RATE_MAX)} procent, bijvoorbeeld 4 of 7.`)
      patch.rate = clampRate(n.value)
    }
    const text = draft(app, 'calc.pay', m.pay ? toInput(m.pay) : '').trim(), n = text ? parseAmount(text) : { value: 0 }
    if (n.error || n.value > 1e6) return bad('Vul bij de inleg een bedrag in, of laat het leeg.')
    if (n.value !== m.pay || f.pay != null) patch.pay = n.value
    forget(app, 'calc.')
    delete app.ui.messages.calc
    return save(patch)
  }
  const last = o.value != null && !app.state.meta.hide ? ` De laatst bekende waarde is ${app.money(o.value)} op ${date(o.asOf)}.` : ''
  return card('Bereken je projectie',
    h('p', null, 'Zie hoe je vermogen kan groeien. Niemand weet wat beleggen gaat opleveren.'),
    form(calculate,
      needStart && field(app, 'calc.start', 'Beginbedrag (euro)', { decimal: true, hint: `Je waarde van vandaag is niet volledig bekend; vul zelf een bedrag in.${last}` }),
      needRate && field(app, 'calc.rate', 'Rendement per jaar (%)', { decimal: true, hint: 'Je eigen rendement is nog niet bekend. Kies zelf een aanname, bijvoorbeeld 4 of 7.' }),
      field(app, 'calc.pay', 'Inleg per maand (euro, mag leeg)', { decimal: true, fallback: m.pay && !app.state.meta.hide ? toInput(m.pay) : '' }),
      message(app, 'calc'),
      submit('Bereken projectie')),
    h('p', { class: 'hint' }, 'Daarna zie je de uitkomst en kun je looptijd, methode, kosten en belasting aanpassen.'))
}

export function projectionScreen(app) {
  const m = model(app), { f, years, start, pay, rate, sigma } = m
  const hidden = app.state.meta.hide
  const whole = x => hidden ? app.money(x) : `€\u00a0${num(Math.round(x))}`
  const minus = v => v > 0.5 ? '− ' + whole(v) : whole(0)
  const save = patch => {
    return app.update(d => ({ ...d, forecast: { ...d.forecast, ...patch } }))
  }
  const saveTax = patch => save({ tax: { ...app.data.forecast.tax, ...patch } })

  const choice = (label, items) => h('div', { class: 'choice', role: 'group', 'aria-label': label },
    items.map(([id, text, on, act]) => button(text, act, '', { id, 'aria-pressed': String(on) })))
  const line = (label, value) => h('li', null, h('span', null, label), h('strong', null, value))
  const fold = (key, title, ...children) => h('details', { open: !!app.ui.open[key], ontoggle: e => { app.ui.open[key] = e.target.open } },
    h('summary', null, title), ...children)
  const tick = (id, label, checked, act) => h('label', { class: 'check', for: id },
    h('input', { type: 'checkbox', id, checked, onchange: e => act(e.target.checked) }), label)
  /** Getalveld dat bij verlaten bewaart; leeg = terug naar standaard. */
  const number = (key, label, value, max, apply, { hint, secret = false, placeholder } = {}) => [
    field(app, 'pro.' + key, label, {
      decimal: true, hint, placeholder, fallback: value == null || (secret && hidden) ? '' : toInput(value),
      onchange: e => {
        const text = e.target.value.trim()
        const n = text ? parseAmount(text) : { value: null }
        if (n.error || n.value > max) return app.say('pro.' + key, `${label}: ${n.error ?? `hooguit ${num(max)}.`}`, true)
        forget(app, 'pro.' + key)
        delete app.ui.messages['pro.' + key]
        apply(n.value)
      },
    }),
    message(app, 'pro.' + key),
  ]
  const slider = (key, label, shown, value, min, max, step, format, apply) => {
    const id = 'f-pro-' + key, out = h('span', null, shown)
    return [
      h('label', { class: 'slider', for: id }, label, out),
      h('input', {
        type: 'range', id, min, max, step, value,
        oninput: e => { out.textContent = format(Number(e.target.value)) }, onchange: e => apply(Number(e.target.value)),
      }),
    ]
  }

  // ---- uitkomsten ----
  const ready = start != null && rate != null
  const mc = f.method === 'mc'
  const all = m.savings.on, save_ = all ? m.savings.save : NO_SAVINGS, saved = savingsPath(save_, years).at(-1)
  const startYear = Number(m.asOf.slice(0, 4)) + (Number(m.asOf.slice(5, 7)) >= 7 ? 1 : 0)
  const tax = taxSettings(f, m.past.dividendYield)
  const netOptions = { tax: f.box3 ? tax : null, startYear, inflation: f.real ? f.inflation : 0, index: f.index, indexRate: f.inflation }
  let gross = null, net = null, error = null, busy = false
  if (ready) {
    try {
      if (mc) {
        const run = app.ui.run, input = { start, years, pay, vol: sigma / 100, annual: rate, run, cushion: interestOf(save_, years) }
        gross = simulation(app, JSON.stringify([input, save_]), () => {
          const r = simulate(input)
          return { ...r, paths: r.paths.map((p, i) => i === 3 ? p.map((v, q) => v + save_.start + save_.fixed + save_.pay * q * 3) : addSavings(p, save_, years, 3)) }
        })
        net = simulation(app, JSON.stringify([input, netOptions, save_]), () => netSimulate({ ...input, ...netOptions, save: save_, taxOf: wealthTax }))
        error = gross?.error ?? net?.error
        busy = !gross || !net
      } else {
        gross = { paths: [rate - f.margin, rate, rate + f.margin].map(r => addSavings(pathOf(start, years, r, pay), save_, years, 1))
          .concat([addSavings(pathOf(start, years, 0, pay), { ...save_, rate: 0 }, years, 1)]) }
        net = { values: wealthPath(start, years, rate, pay, save_, netOptions).values }
      }
    } catch (e) { error = e.message }
  }
  const fresh = ready && !error && !busy ? {
    f, mc, years, start, pay, rate, source: m.source, asOf: m.asOf, tax, gross, net, all, save: save_, saved,
    netUp: wealthBuildUp({ save: save_, start, years, pay, rate, ter: f.ter ?? 0, tax, startYear, inflation: f.inflation, index: f.index }),
  } : null
  if (fresh) app.ui.last = fresh
  // tijdens het rekenen blijft de vorige uitkomst (gedimd) staan, zodat de pagina niet verspringt
  const view = fresh ?? (ready && busy ? app.ui.last : null)
  const every = (path, step) => path.map((v, i) => [i * step, v])
  const yText = hidden ? null : axisMoney

  const setRate = v => save({ rate: clampRate(v) })
  const rateChoices = choice('Rendement kiezen', [
    ...['mwr', 'mwr5', 'twr'].filter(k => m.options[k] != null)
      .map(k => ['rate-' + k, SHORT[k], f.rate == null && m.basis === k, () => save({ rate: null, basis: k })]),
    ...[4, 7].map(r => [`rate-${r}`, `${r}%`, f.rate === r, () => setRate(r)]),
    ...(f.rate != null || f.basis !== 'mwr' ? [['rate-reset', 'Herstel', false, () => save({ rate: null, basis: 'mwr' })]] : []),
  ])
  const rateControl = [
    slider('rate', 'Beleggingen: rendement per jaar', rate == null ? 'nog niet gekozen' : percent(rate), rate == null ? 0 : clampRate(rate),
      RATE_MIN, RATE_MAX, 0.1, percent, setRate),
    rateChoices,
    h('p', { class: 'hint' }, f.rate != null ? 'Je eigen aanname.'
      : m.basis ? `Je ${NAMES[m.basis]} tot ${date(m.past.asOf)}. Dit is historisch en geen voorspelling.`
        : 'Je eigen historische rendement is nog niet bekend (minstens een jaar en een recente waarde nodig). Kies zelf een rendement.'),
  ]

  const axis = { yText, valueText: whole, xTicks: (_, end) => yearTicks(end, Number(view.asOf.slice(0, 4))), xText: m => m ? `Na ${Math.floor(m / 12)} jaar${m % 12 ? ` en ${m % 12} maanden` : ''} (${xText(m)})` : 'Nu' }
  const xText = month => String(Number(view.asOf.slice(0, 4)) + Math.round(month / 12))
  const netEnd = view && (view.mc ? view.net.paths[1] : view.net.values).at(-1)
  const netName = view && ([view.f.box3 && 'na belasting', view.f.real && 'in koopkracht van nu'].filter(Boolean).join(', ') || 'zonder belasting en inflatie')

  const hero = h('section', { class: busy ? 'card hero busy' : 'card hero', 'aria-live': 'polite', id: 'pro-result' },
    error ? h('p', { class: 'msg bad' }, 'Projectie niet mogelijk: ' + error)
      : !view ? h('p', { class: 'label' }, 'Bezig met rekenen…')
        : [
          h('p', { class: 'label' }, busy ? 'Bezig met rekenen…' : `${view.mc ? 'Middelste uitkomst' : 'Basisscenario'}${view.all ? ' van je hele vermogen' : ''} na ${view.years} jaar (${xText(view.years * 12)})`),
          h('p', { class: 'big' }, whole(view.gross.paths[1].at(-1))),
          h('p', { class: 'hint' }, `Beleggingen: ${percent(view.rate)} per jaar (${view.source}).${view.all ? ` Spaargeld: ${percent(view.save.rate)} rente.` : ''} Vóór belasting en inflatie. Geen voorspelling.`),
          h('p', null, `Netto (${netName}): `, h('strong', null, whole(netEnd))),
        ])

  const chart = () => {
    const { gross, years, start, pay, rate, mc, save: s } = view, margin = view.f.margin
    return [
      lineChart({
        label: mc ? 'Bandbreedte van 5.000 simulaties vergeleken met je inleg.' : 'Drie vaste scenario\'s vergeleken met je inleg.',
        ...axis,
        bands: mc ? [
          { klasse: 'outer', name: '80%', low: every(gross.paths[0], 3), high: every(gross.paths[2], 3) },
          { klasse: 'inner', name: 'Middelste 50%', low: every(gross.paths[4], 3), high: every(gross.paths[5], 3) },
        ] : [{ klasse: 'inner', name: 'Laag tot hoog', low: every(gross.paths[0], 1), high: every(gross.paths[2], 1) }],
        series: [
          { klasse: 'gross', name: 'Start + inleg', points: every(gross.paths[3], mc ? 3 : 1) },
          { klasse: 'value', name: mc ? 'Mediaan' : 'Basis', points: every(gross.paths[1], mc ? 3 : 1) },
        ],
      }),
      h('ul', { class: 'lines' },
        mc ? [
          line('P90 (1 op 10 hoger)', whole(gross.paths[2].at(-1))),
          line('P75', whole(gross.paths[5].at(-1))),
          line('P50 (mediaan)', whole(gross.paths[1].at(-1))),
          line('P25', whole(gross.paths[4].at(-1))),
          line('P10 (1 op 10 lager)', whole(gross.paths[0].at(-1))),
          line('Kans onder start + inleg', percent(gross.loss * 100)),
        ] : [
          line(`Hoog · ${percent(rate + margin)}`, whole(gross.paths[2].at(-1))),
          line(`Basis · ${percent(rate)}`, whole(gross.paths[1].at(-1))),
          line(`Laag · ${percent(rate - margin)}`, whole(gross.paths[0].at(-1))),
        ],
        line(view.all ? 'Vermogen nu' : 'Beginbedrag', whole(start + s.start + s.fixed)),
        line('Nieuwe inleg', whole((pay + s.pay) * 12 * years))),
      view.all && [
        h('h3', null, `Waaruit bestaat de uitkomst na ${years} jaar?`),
        h('ul', { class: 'lines', id: 'pro-parts' },
          line('Beleggingen', whole(gross.paths[1].at(-1) - view.saved - s.fixed)),
          line('Spaargeld', whole(view.saved)),
          line('waarvan rente', whole(interestOf(s, years))),
          s.fixed !== 0 && line(`${m.savings.now.cash ? 'Ander geld' : 'Betaalrekeningen'} (blijft gelijk)`, whole(s.fixed))),
      ],
    ]
  }

  /** Spaarrente los instellen; standaard de rente van de eigen rekeningen. */
  const savingsRate = () => {
    const now = m.savings.now, shown = m.savings.save.rate, set = v => save({ saveRate: v, savings: true })
    if (!m.savings.any) return h('p', { class: 'hint' }, 'Vul een banksaldo in of een maandelijkse inleg op je spaarrekening, dan kun je ook de spaarrente veranderen.')
    return [
      slider('saverate', 'Spaargeld: rente per jaar', percent(shown), shown, 0, Math.max(6, Math.ceil(shown)), 0.05, percent, set),
      choice('Spaarrente kiezen', [['save-own', 'Mijn rente', f.saveRate == null, () => save({ saveRate: null })],
        ...[1, 2, 3].map(r => [`save-${r}`, `${r}%`, f.saveRate === r, () => set(r)])]),
      h('p', { class: 'hint' }, `Je rekeningen geven nu gemiddeld ${percent(now.rate)}.${now.noRate.length ? ` Van ${now.noRate.join(' en ')} is geen rente ingevuld; die telt als 0%.` : ''}${f.savings === false ? ' Spaargeld telt nu niet mee; een andere rente zet dat weer aan.' : ''}`),
    ]
  }

  /** Wat het rendement op elk deel doet, bij gelijkblijvend rendement: lijn per deel, verschil met de eigen cijfers en een rij spaarrentes. */
  const compareRates = () => {
    const { years, start, pay, rate, save: s } = view
    if (!view.all) return null
    const ownRate = past ?? rate, ownSave = m.savings.now.rate, end = r => savingsPath({ ...s, rate: r }, years).at(-1)
    const signed = v => hidden ? app.money(v) : `${v > 0.5 ? '+ ' : v < -0.5 ? '− ' : ''}${whole(Math.abs(v))}`
    const invested = pathOf(start, years, rate, pay), effect = invested.at(-1) - pathOf(start, years, ownRate, pay).at(-1), saveEffect = end(s.rate) - end(ownSave)
    const changed = Math.abs(rate - ownRate) > 0.004 || Math.abs(s.rate - ownSave) > 0.004
    const rates = [...new Set([0, 1, 2, 3, 4, Math.round(s.rate * 100) / 100])].sort((a, b) => a - b), here = Math.round(s.rate * 100) / 100
    return h('div', { id: 'pro-split' },
      h('h3', null, 'Groei van elk deel'),
      lineChart({
        label: 'Groei van beleggingen en spaargeld apart, bij een gelijkblijvend rendement.', ...axis,
        series: [{ klasse: 'deposit', name: 'Spaargeld', points: every(savingsPath(s, years), 1) }, { klasse: 'value', name: 'Beleggingen', points: every(invested, 1) }],
      }),
      changed && h('ul', { class: 'lines', id: 'pro-effect' },
        line(`Beleggingen: ${percent(rate)} in plaats van ${percent(ownRate)}`, signed(effect)),
        line(`Spaargeld: ${percent(s.rate)} in plaats van ${percent(ownSave)}`, signed(saveEffect)),
        line(`Samen na ${years} jaar`, signed(effect + saveEffect))),
      h('h3', null, 'Wat doet een andere spaarrente?'),
      h('table', { class: 'compare', id: 'pro-saverates' },
        h('thead', null, h('tr', null, ['Rente', 'Spaargeld', 'Verschil'].map(t => h('th', { scope: 'col' }, t)))),
        h('tbody', null, rates.map(r => h('tr', { class: r === here ? 'now' : '' }, h('th', { scope: 'row' }, percent(r) + (r === here ? ' (gekozen)' : '')),
          h('td', null, whole(end(r))), h('td', null, r === here ? '–' : signed(end(r) - end(s.rate))))))),
      h('p', { class: 'hint' }, `Je spaargeld na ${years} jaar, vóór belasting en inflatie. Het verschil is ten opzichte van de gekozen rente.`))
  }

  const netChart = () => {
    const { net, years, start, pay, rate, mc } = view
    return [
      h('p', { class: 'label' }, `Netto na ${years} jaar, ${netName}`),
      h('p', { class: 'big', id: 'pro-net' }, whole(netEnd)),
      lineChart({
        label: 'Netto vermogen vergeleken met hetzelfde zonder belasting en inflatie.', ...axis,
        bands: mc ? [{ klasse: 'outer', name: '80%', low: every(net.paths[0], 3), high: every(net.paths[2], 3) }] : [],
        series: [
          { klasse: 'gross', name: 'Zonder belasting en inflatie', points: every(addSavings(pathOf(start, years, rate, pay), view.save, years, 1), 1) },
          { klasse: 'value', name: mc ? 'Netto mediaan' : 'Netto', points: every(mc ? net.paths[1] : net.values, mc ? 3 : 1) },
        ],
      }),
    ]
  }

  const buildUpList = () => {
    const { netUp, tax } = view
    return [
      h('h3', null, 'Opbouw basisscenario'),
      h('ul', { class: 'lines', id: 'pro-buildup' },
        line('Zonder kosten, belasting en inflatie', whole(netUp.gross)),
        line(`Fondskosten (${num(view.f.ter ?? 0)}% per jaar)`, minus(netUp.costs)),
        line('Box 3-belasting', minus(netUp.tax)),
        line('Inflatie', minus(netUp.inflation)),
        line('Wat je overhoudt', whole(netUp.net)),
        line('Latente belasting bij alles verkopen', minus(netUp.latent))),
      h('p', { class: 'hint' }, `De opbouw rekent altijd met belasting en inflatie, ook als je die hierboven uitzet. Vanaf ${tax.start_nieuw} betaal je over koerswinst pas bij verkoop. De latente belasting is wat je zou betalen als je aan het eind alles in één jaar verkoopt; die zit niet in het eindbedrag.`),
    ]
  }

  const volatility = m.estimate == null
    ? `Geen betrouwbare schatting uit je eigen maandrendementen. ${f.sigma == null ? `${MANUAL_SIGMA}% is` : 'Dit is'} een handmatige aanname.`
    : `Uit je eigen ${m.past.vol.months} maandrendementen (${m.past.vol.from} t/m ${m.past.vol.to}): ${percent(m.estimate)}.${m.past.vol.months < 36 ? ' Dat is een korte periode, dus een ruwe schatting.' : ''}${m.past.vol.partial ? ` In ${m.past.vol.partial} maanden was niet van elke rekening de waarde bekend.` : ''}`

  // standaard je eigen historie; een eigen keuze blijft staan tot je hem terugzet
  const past = m.options[m.f.basis] ?? m.options.mwr ?? m.options.twr
  const own = (f.rate != null && past != null) || (f.sigma != null && m.estimate != null)
  const defaults = (past != null || m.estimate != null) && h('div', { id: 'pro-history' },
    h('p', { class: 'hint' }, `Uit je historie: ${[past != null && `rendement ${percent(past)}`, m.estimate != null && `volatiliteit ${percent(m.estimate)}`].filter(Boolean).join(' en ')}. ${own ? 'Je gebruikt nu een eigen aanname.' : 'Dit is de standaard.'}${m.past.short && past === m.options.mwr ? ' Het rendement gaat over minder dan een jaar en is omgerekend; dat is onzeker.' : ''}`),
    own && h('div', { class: 'row' }, button('Gebruik mijn historie', () => save({ rate: past != null ? null : f.rate, sigma: m.estimate != null ? null : f.sigma }), '', { id: 'pro-use-history' })))

  if (!ready) return [h('h1', null, 'Projectie'), startForm(app, m, save)]

  const showResult = () => document.getElementById('pro-result')?.scrollIntoView({ block: 'start' })
  return [
    h('h1', null, 'Projectie'),
    hero,
    card(null,
      h('p', { class: 'hint' }, 'Een rekenvoorbeeld van hoe je vermogen kan groeien. Niemand weet wat beleggen gaat opleveren.'),
      h('div', { class: 'choice four', role: 'group', 'aria-label': 'Looptijd' }, HORIZONS.map(n =>
        button(`${n} jr`, () => save({ horizon: n }), '', { id: `term-${n}`, 'aria-label': `${n} jaar`, 'aria-pressed': String(years === n) }))),
      choice('Methode', [['method-vast', 'Vaste scenario\'s', !mc, () => save({ method: 'vast' })], ['method-mc', 'Monte Carlo', mc, () => save({ method: 'mc' })]]),
      view && chart(),
      view?.mc && h('div', { class: 'row' }, button('Opnieuw simuleren', () => { app.ui.run++; app.refresh() }, '', { id: 'pro-rerun' }),
        h('span', { class: 'hint' }, `5.000 paden, reeks ${app.ui.run + 1}`))),
    card('Rendement: beleggen en sparen apart',
      h('p', null, 'Verschuif ze los van elkaar en zie wat het met je vermogen doet.'),
      rateControl, savingsRate(), defaults,
      view && compareRates()),
    card('Uitgangspunten beleggen',
      number('pay', 'Inleg per maand beleggen (euro)', f.pay ?? pay, 1e6, v => save({ pay: v }), { secret: true, hint: 'Aan het einde van elke maand.' }),
      number('start', 'Beginbedrag (euro)', start, 1e12, v => save({ start: v }), {
        secret: true, placeholder: hidden ? 'verborgen' : null,
        hint: m.known == null ? 'Je huidige waarde is niet bekend; vul zelf een bedrag in.' : 'Leeg = je huidige waarde.',
      }),
      mc ? fold('vol', 'Schommeling (volatiliteit)',
        slider('sigma', 'Schommeling per jaar', percent(sigma), Math.min(40, sigma), 0, 40, 0.01, percent, v => save({ sigma: v })),
        h('p', { class: 'hint' }, volatility),
        f.sigma != null && h('div', { class: 'row' }, button(m.estimate == null ? 'Herstel aanname' : 'Herstel schatting', () => save({ sigma: null }), '', { id: 'pro-sigma-reset' })))
        : slider('margin', 'Afwijking per jaar', `± ${num(f.margin)} procentpunt`, f.margin, 0, 20, 0.5, v => `± ${num(v)} procentpunt`, v => save({ margin: v })),
      fold('how', 'Hoe werkt dit?',
        h('p', { class: 'hint' }, mc
          ? 'Maandrendementen zijn normaal verdeeld met gemiddelde ln(1+g)/12 en standaardafwijking gelijk aan de jaarschommeling gedeeld door √12. Extreme koersbewegingen kunnen onderschat zijn. Dezelfde toevalsreeks blijft actief tot je opnieuw simuleert.'
          : 'De band toont twee vaste jaarrendementen rond het basisrendement. Er is geen kans aan gekoppeld; de uitkomst kan ook buiten de band vallen.'),
        h('p', { class: 'hint' }, 'MWR is je eigen rendement, met het moment van storten erin; TWR meet alleen de keuze van beleggingen.')),
      h('div', { class: 'row' }, button('Toon uitkomst', showResult, 'primary', { id: 'pro-show' })),
      h('p', { class: 'hint' }, 'Elke wijziging wordt meteen doorgerekend.')),
    card('Uitgangspunten sparen',
      m.savings.any && tick('pro-savings', 'Spaargeld en betaalrekeningen meerekenen', f.savings !== false, v => save({ savings: v })),
      number('savepay', 'Inleg per maand sparen (euro)', f.savePay ?? null, 1e6, v => save({ savePay: v, ...(v ? { savings: true } : {}) }), { secret: true, hint: 'Wat je elke maand op je spaarrekening zet. Leeg = niets.' }),
      m.savings.now.count > 0
        ? h('p', { class: 'hint' }, `Spaargeld nu: ${whole(m.savings.now.start)}. ${m.savings.now.cash ? 'Betaalrekeningen en geld op je beleggingsrekening' : 'Betaalrekeningen'}: ${whole(m.savings.now.fixed)}; die blijven gelijk.`)
        : h('p', null, 'Je hebt nog geen banksaldo ingevuld. Doe dat om je hele vermogen in de projectie te zien.'),
      h('div', { class: 'row' }, button(m.savings.now.count ? 'Saldo\u2019s en rente bijwerken' : 'Banksaldo toevoegen', () => app.go('wealth')))),
    card('Netto: wat je overhoudt',
      view && netChart(),
      tick('pro-real', 'Koopkracht van nu', f.real, v => save({ real: v })),
      tick('pro-box3', 'Na belasting (box 3)', f.box3, v => save({ box3: v })),
      number('ter', 'Fondskosten per jaar (%)', f.ter, 5, v => save({ ter: v }), { hint: 'Gewogen lopende kosten (TER) van je fondsen. Leeg = 0. Ze zitten al in je rendement en gaan er niet nog eens af.' }),
      view && buildUpList(),
      h('p', { class: 'hint' }, `Belastingregels met peildatum ${BOX3.peildatum} (secundaire bronnen). Voor 2027 en 2028 zijn de bedragen nog niet bevestigd en gelden de cijfers van 2026. De koerswinst tot invoering telt als onbelast (aanname). Controleer dit zelf; dit is geen belastingadvies.${all ? ` Spaargeld: forfait ${num(SAVINGS_FORFAIT)}% (voorlopig cijfer 2026); in het nieuwe stelsel is de rente elk jaar belast (aanname). De belasting gaat van je beleggingen af, en als die op zijn van je spaargeld.` : ''}`),
      fold('inflation', 'Inflatie en inleg',
        number('inflation', 'Inflatie per jaar (%)', f.inflation, 15, v => save({ inflation: v ?? 2 })),
        tick('pro-index', 'Inleg groeit mee met inflatie', f.index, v => save({ index: v }))),
      fold('tax', 'Belastinginstellingen',
        h('p', { class: 'label' }, 'Fiscale partner'),
        choice('Fiscale partner', [['partner-0', 'Nee', !f.tax.partner, () => saveTax({ partner: false })], ['partner-1', 'Ja', f.tax.partner, () => saveTax({ partner: true })]]),
        h('p', { class: 'label' }, 'Nieuw stelsel vanaf'),
        choice('Nieuw stelsel vanaf', [2028, 2029, 2031].map(y => [`start-${y}`, String(y), f.tax.start_nieuw === y, () => saveTax({ start_nieuw: y })])),
        all && f.tax.used > 0 && h('p', { class: 'msg' }, 'Je spaargeld telt nu vanzelf mee voor de vrijstelling. Haal het hieronder weg als je het daar had ingevuld.'),
        number('used', all ? 'Vrijstelling al gebruikt (ander bezit)' : 'Vrijstelling al gebruikt (spaargeld e.d.)', f.tax.used, 1e8, v => saveTax({ used: v ?? 0 })),
        number('vrijstelling', 'Heffingsvrij vermogen p.p.', tax.vrijstelling, 1e7, v => saveTax({ vrijstelling: v })),
        number('forfait', 'Forfait beleggingen (%)', tax.forfait, 20, v => saveTax({ forfait: v })),
        number('tarief', `Tarief tot en met ${tax.start_nieuw - 1} (%)`, tax.tarief, 60, v => saveTax({ tarief: v })),
        number('dividend', `Dividendrendement (%)${f.tax.dividend == null ? ' · geschat' : ''}`, tax.dividendrendement, 15, v => saveTax({ dividend: v })),
        h('p', { class: 'hint' }, `Vrij vermogen nu: ${whole(allowance(tax))}. Vanaf ${tax.start_nieuw}: heffingsvrij resultaat ${whole(tax.heffingsvrij_resultaat)} p.p., ${num(tax.tarief_laag)}% tot ${whole(tax.grens)}, daarboven ${num(tax.tarief_hoog)}%. Het geschatte dividendrendement is je dividend van de laatste twaalf maanden gedeeld door je waarde.`))),
  ]
}
