/**
 * Projectie, onderdeel Groei: vaste scenario's of Monte Carlo, daaronder netto na kosten, box 3 en inflatie.
 * Instellingen staan in data.forecast. Simulaties rekenen na het tekenen en worden bewaard in het geheugen.
 */
import { h, card, button } from '../dom.js'
import { parseAmount, num, toInput, date } from '../format.js'
import { field, message, forget, form, submit, draft } from '../ui.js'
import { controls, simulation } from './controls.js'
import { history, overview } from '../model.js'
import {
  simulate, netSimulate, taxSettings, allowance, BOX3, HORIZONS, RATE_MIN, RATE_MAX, MANUAL_SIGMA,
} from '../projection.js'
import { NO_SAVINGS, SAVINGS_FORFAIT, costsByMonth, savingsInput, splitPath, wealthBuildUp, wealthPath, wealthTax } from '../savings.js'
import { mixInGrowth, mixView, setMix } from '../mix.js'
import { mixCard } from './mix.js'
import { extrasEditor, extrasOf } from './extras.js'
import { axisMoney, lineChart, yearTicks } from '../chart.js'

const clampRate = v => Math.min(RATE_MAX, Math.max(RATE_MIN, Math.round(v * 10) / 10))
const percent = v => v.toFixed(2).replace('.', ',') + '%'
const NAMES = { mwr: 'rendement op je inleg sinds start', mwr5: 'rendement op je inleg over 5 jaar', twr: 'rendement zonder stortingen sinds start' }
const SHORT = { mwr: 'Mijn rendement', mwr5: 'Laatste 5 jaar', twr: 'Zonder stortingen' }

/** Alles wat getekend wordt, uit instellingen en historie. */
export function model(app) {
  const today = app.today(), f = app.data.forecast
  const o = overview(app.data, today), past = history(app.data, today)
  const known = !app.data.sources.length ? 0 : o.value == null || o.stale ? null : Math.round(o.value)
  const start = f.start ?? known
  const invest = parseAmount(app.data.invest.inleg).value
  const pay = f.pay ?? (invest <= 1e6 ? invest : 0)
  const options = { mwr: past.mwr, mwr5: past.mwr5, twr: past.twr }
  const basis = options[f.basis] != null ? f.basis : options.mwr != null ? 'mwr' : options.twr != null ? 'twr' : null
  // zonder beleggingen en zonder inleg daarin doet het rendement er niet toe
  const mix = mixView(app.data, today), mixed = mixInGrowth(mix)
  const rate = mixed ? mix.result.rate : f.rate ?? (basis ? options[basis] : start === 0 && !pay ? 0 : null)
  const estimate = past.vol?.sigma == null ? null : past.vol.sigma * 100
  const sigma = mixed ? mix.result.sigma : f.sigma ?? estimate ?? MANUAL_SIGMA
  const asOf = f.start == null && known != null ? o.asOf : today
  const source = mixed ? 'verwachting bij je verdeling' : f.rate != null ? 'eigen aanname' : basis ? `${NAMES[basis]}, historisch${basis === 'mwr' && past.short ? ', omgerekend naar een jaar' : ''}` : 'geen beleggingen'
  return { mix, mixed, f, o, past, known, start, pay, options, basis, rate, source, estimate, sigma, asOf, years: f.horizon, savings: savingsInput(app.data) }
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

export function growthScreen(app) {
  const m = model(app), { f, years, start, pay, rate, sigma } = m
  const ui = controls(app), { hidden, whole, choice, line, fold, tick, number, slider } = ui
  const minus = v => v > 0.5 ? '− ' + whole(v) : whole(0)
  const save = patch => {
    return app.update(d => ({ ...d, forecast: { ...d.forecast, ...patch } }))
  }
  const saveTax = patch => save({ tax: { ...app.data.forecast.tax, ...patch } })

  // ---- uitkomsten ----
  const ready = start != null && rate != null
  const mc = f.method === 'mc'
  const all = m.savings.on, save_ = all ? m.savings.save : NO_SAVINGS
  const startYear = Number(m.asOf.slice(0, 4)) + (Number(m.asOf.slice(5, 7)) >= 7 ? 1 : 0)
  const tax = taxSettings(f, m.past.dividendYield), extras = extrasOf(app.data), thisYear = Number(app.today().slice(0, 4)), costs = costsByMonth(extras, m.asOf, years, f.inflation)
  /** Alles bij vast rendement; zonder argumenten de gekozen instellingen. */
  const split = (r = rate, s = save_, c = costs) => splitPath({ start, years, rate: r, pay, save: s, costs: c })
  const netOptions = { tax: f.box3 ? tax : null, startYear, inflation: f.real ? f.inflation : 0, index: f.index, indexRate: f.inflation, costs }
  let parts = null, gross = null, net = null, error = null, busy = false
  if (ready) {
    try {
      parts = split()
      // spaargeld en betaalgeld zonder rente, na de uitgaven die daarvan betaald zijn; de rest is rente
      let cash = save_.start + save_.fixed
      parts.kept = parts.saved.map((_, n) => { if (n) cash += save_.pay - (costs ? costs[n] - parts.draws[n] : 0); return cash })
      parts.interest = parts.saved.at(-1) + parts.fixed.at(-1) - cash
      if (mc) {
        const run = app.ui.run, input = { start, years, pay, vol: sigma / 100, annual: rate, run, cushion: parts.interest, draws: parts.draws }
        gross = simulation(app, JSON.stringify([start, years, pay, sigma, rate, run, save_, extras, f.inflation, m.asOf]), () => {
          const r = simulate(input)
          return { ...r, paths: r.paths.map((p, i) => p.map((v, q) => v + (i === 3 ? parts.kept[q * 3] : parts.saved[q * 3] + parts.fixed[q * 3]))) }
        })
        net = simulation(app, JSON.stringify([start, years, pay, sigma, rate, run, { ...netOptions, costs: costs && [extras, m.asOf] }, save_]), () => netSimulate({ ...input, ...netOptions, save: save_, taxOf: wealthTax }))
        error = gross?.error ?? net?.error
        busy = !gross || !net
      } else {
        gross = { paths: [...[rate - f.margin, rate, rate + f.margin].map(r => split(r).total), split(0, { ...save_, rate: 0 }).total] }
        net = { values: wealthPath(start, years, rate, pay, save_, netOptions).values }
      }
    } catch (e) { error = e.message }
  }
  const fresh = ready && !error && !busy ? {
    f, mc, years, start, pay, rate, source: m.source, asOf: m.asOf, tax, gross, net, all, save: save_, parts, costs,
    spent: costs ? costs.reduce((t, v) => t + v, 0) : 0, costEffect: costs ? split(rate, save_, null).total.at(-1) - parts.total.at(-1) : 0,
    netUp: wealthBuildUp({ save: save_, start, years, pay, rate, ter: f.ter ?? 0, tax, startYear, inflation: f.inflation, index: f.index, costs }),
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
  const rateControl = m.mixed ? h('p', { class: 'hint' }, 'Rendement en schommeling volgen uit je verdeling, hieronder bij Aandelen en obligaties.') : [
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
          h('p', { class: 'hint', id: 'pro-counts' }, `Telt mee: ${view.pay + view.save.pay ? `inleg van ${whole(view.pay + view.save.pay)} per maand` : 'geen inleg'}${view.spent ? `, en ${whole(view.spent)} aan grote uitgaven` : ', geen grote uitgaven'}.`),
          (view.netUp.short > 0.5 || view.gross.broke > 0.005) && h('p', { class: 'msg bad' }, view.mc && view.netUp.short <= 0.5 ? `In ${percent(view.gross.broke * 100)} van de simulaties is er te weinig geld voor je grote uitgaven.` : 'Er is te weinig geld voor je grote uitgaven.'),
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
          { klasse: 'gross', name: view.costs ? 'Start + inleg − uitgaven' : 'Start + inleg', points: every(gross.paths[3], mc ? 3 : 1) },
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
          line(view.costs ? 'Kans onder start + inleg − uitgaven' : 'Kans onder start + inleg', percent(gross.loss * 100)),
        ] : [
          line(`Hoog · ${percent(rate + margin)}`, whole(gross.paths[2].at(-1))),
          line(`Basis · ${percent(rate)}`, whole(gross.paths[1].at(-1))),
          line(`Laag · ${percent(rate - margin)}`, whole(gross.paths[0].at(-1))),
        ],
        line(view.all ? 'Vermogen nu' : 'Beginbedrag', whole(start + s.start + s.fixed)),
        line('Nieuwe inleg', whole((pay + s.pay) * 12 * years)),
        view.costs && line('Grote uitgaven, met inflatie', minus(view.spent))),
      view.all && [
        h('h3', null, `Waaruit bestaat de uitkomst na ${years} jaar?`),
        h('ul', { class: 'lines', id: 'pro-parts' },
          line('Beleggingen', whole(gross.paths[1].at(-1) - view.parts.saved.at(-1) - view.parts.fixed.at(-1))),
          line('Spaargeld', whole(view.parts.saved.at(-1))),
          line('waarvan rente', whole(view.parts.interest)),
          s.fixed !== 0 && line(`${m.savings.now.cash ? 'Ander geld' : 'Betaalrekeningen'} (${view.costs ? 'na je uitgaven' : 'blijft gelijk'})`, whole(view.parts.fixed.at(-1)))),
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
    const ownRate = past ?? rate, ownSave = m.savings.now.rate, at = (r, q) => splitPath({ start, years, rate: r, pay, save: { ...s, rate: q }, costs: view.costs }), end = q => at(rate, q).saved.at(-1), last = (r, q) => at(r, q).total.at(-1)
    const signed = v => hidden ? app.money(v) : `${v > 0.5 ? '+ ' : v < -0.5 ? '− ' : ''}${whole(Math.abs(v))}`
    const effect = last(rate, ownSave) - last(ownRate, ownSave), saveEffect = last(rate, s.rate) - last(rate, ownSave)
    const changed = Math.abs(rate - ownRate) > 0.004 || Math.abs(s.rate - ownSave) > 0.004
    const rates = [...new Set([0, 1, 2, 3, 4, Math.round(s.rate * 100) / 100])].sort((a, b) => a - b), here = Math.round(s.rate * 100) / 100
    return h('div', { id: 'pro-split' },
      h('h3', null, 'Groei van elk deel'),
      lineChart({
        label: 'Groei van beleggingen en spaargeld apart, bij een gelijkblijvend rendement.', ...axis,
        series: [{ klasse: 'deposit', name: 'Spaargeld', points: every(view.parts.saved, 1) }, { klasse: 'value', name: 'Beleggingen', points: every(view.parts.invest, 1) }],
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
    const { net, years, mc } = view
    return [
      h('p', { class: 'label' }, `Netto na ${years} jaar, ${netName}`),
      h('p', { class: 'big', id: 'pro-net' }, whole(netEnd)),
      lineChart({
        label: 'Netto vermogen vergeleken met hetzelfde zonder belasting en inflatie.', ...axis,
        bands: mc ? [{ klasse: 'outer', name: '80%', low: every(net.paths[0], 3), high: every(net.paths[2], 3) }] : [],
        series: [
          { klasse: 'gross', name: 'Zonder belasting en inflatie', points: every(view.parts.total, 1) },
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
      h('p', { class: 'hint' }, `${view.costs ? 'Je grote uitgaven zijn overal al betaald. ' : ''}De opbouw rekent altijd met belasting en inflatie, ook als je die hierboven uitzet. Vanaf ${tax.start_nieuw} betaal je over koerswinst pas bij verkoop. De latente belasting is wat je zou betalen als je aan het eind alles in één jaar verkoopt; die zit niet in het eindbedrag.`),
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

  if (!ready) return startForm(app, m, save)

  const row = (name, value, from) => h('tr', null, h('th', { scope: 'row' }, name), h('td', null, value), h('td', null, from))
  const now = m.savings.now, own_ = 'zelf gekozen', inlegFrom = f.pay != null ? own_ : pay ? 'van Volgende aankoop' : 'niet ingevuld'
  const swing = [Math.expm1(Math.log1p(rate / 100) - sigma / 100) * 100, Math.expm1(Math.log1p(rate / 100) + sigma / 100) * 100]
  /** Alle variabelen op één plek: eerst wat er nu geldt, daaronder de bediening. */
  const settings = () => card('Waarmee rekent de app?',
      h('div', { class: 'choice four', role: 'group', 'aria-label': 'Looptijd' }, HORIZONS.map(n =>
        button(`${n} jr`, () => save({ horizon: n }), '', { id: `term-${n}`, 'aria-label': `${n} jaar`, 'aria-pressed': String(years === n) }))),
      choice('Methode', [['method-vast', 'Vaste scenario\'s', !mc, () => save({ method: 'vast' })], ['method-mc', 'Monte Carlo', mc, () => save({ method: 'mc' })]]),
      h('table', { class: 'compare', id: 'pro-inputs' }, h('thead', null, h('tr', null, ['', 'Nu', 'Bron'].map(t => h('th', { scope: 'col' }, t)))), h('tbody', null,
        row('Beleggingen nu', whole(start), f.start != null ? own_ : 'je huidige waarde'),
        row('Spaargeld en betaalgeld', all ? whole(save_.start + save_.fixed) : 'telt niet mee', now.count ? 'je banksaldo\u2019s' : 'niet ingevuld'),
        row('Inleg beleggen per maand', whole(pay), inlegFrom),
        row('Inleg sparen per maand', whole(save_.pay), f.savePay != null ? own_ : 'niet ingevuld'),
        row(`Inleg samen in ${years} jaar`, whole((pay + save_.pay) * 12 * years), 'telt mee'),
        row('Rendement beleggingen', percent(rate), m.mixed ? 'je verdeling' : f.rate != null ? own_ : m.basis ? 'je historie' : 'geen beleggingen'),
        mc ? row('Schommeling per jaar', percent(sigma), m.mixed ? 'je verdeling' : f.sigma != null ? own_ : m.estimate != null ? 'je historie' : 'aanname')
          : row('Afwijking per jaar', `± ${num(f.margin)}`, 'zelf in te stellen'),
        row('Spaarrente', percent(save_.rate), f.saveRate != null ? own_ : now.count ? 'je rekeningen' : 'niet ingevuld'),
        row('Inflatie', percent(f.inflation), 'zelf in te stellen'),
        row('Grote uitgaven', costs ? whole(costs.reduce((t, v) => t + v, 0)) : 'geen', costs ? 'je lijst, met inflatie' : 'zie hieronder'))),
      mc && h('p', { class: 'hint' }, `Monte Carlo speelt je toekomst 5.000 keer na. Elke maand krijgt een toevallig rendement rond ${percent(rate)} per jaar; je inleg komt er elke maand bij. Bij deze schommeling ligt ongeveer twee van de drie jaren tussen ${percent(swing[0])} en ${percent(swing[1])}.`),
      h('h3', null, 'Aanpassen'),
      number('pay', 'Inleg per maand beleggen (euro)', f.pay ?? pay, 1e6, v => save({ pay: v }), { secret: true, hint: `Aan het einde van elke maand. Vul 0 in om zonder inleg te rekenen.${f.pay == null && pay ? ' Dit bedrag komt van Volgende aankoop.' : ''}` }),
      number('savepay', 'Inleg per maand sparen (euro)', f.savePay ?? null, 1e6, v => save({ savePay: v, ...(v ? { savings: true } : {}) }), { secret: true, hint: 'Wat je elke maand op je spaarrekening zet. Leeg = niets.' }),
      tick('pro-index', 'Inleg groeit mee met inflatie (alleen in de netto-uitkomst)', f.index, v => save({ index: v })),
      number('start', 'Beginbedrag (euro)', start, 1e12, v => save({ start: v }), {
        secret: true, placeholder: hidden ? 'verborgen' : null,
        hint: m.known == null ? 'Je huidige waarde is niet bekend; vul zelf een bedrag in.' : 'Leeg = je huidige waarde.',
      }),
      m.mix.shares !== null && choice('Rendement volgens', [['growth-history', 'Historie of eigen keuze', !m.mixed, () => app.update(d => setMix(d, { growth: false }))],
        ['growth-mix', 'Mijn verdeling', m.mixed, () => app.update(d => setMix(d, { growth: true }))]]),
      rateControl,
      mc && m.mixed ? null : mc ? [
        slider('sigma', 'Schommeling (volatiliteit) per jaar', percent(sigma), Math.min(40, sigma), 0, 40, 0.01, percent, v => save({ sigma: v })),
        choice('Schommeling kiezen', [[ 'pro-sigma-reset', m.estimate == null ? `Aanname ${MANUAL_SIGMA}%` : 'Mijn historie', f.sigma == null, () => save({ sigma: null })],
          ...[10, 15].map(v => [`sigma-${v}`, `${v}%`, f.sigma === v, () => save({ sigma: v })])]),
        h('p', { class: 'hint' }, `Hoger = grotere uitschieters, omhoog en omlaag. ${volatility}`),
        f.sigma == null && sigma < 8 && start > 0 && h('p', { class: 'msg' }, `${percent(sigma)} is laag voor wie vooral aandelen heeft. De bandbreedte lijkt dan smaller dan ze is. Kijk ook wat er gebeurt bij 15%.`),
      ] : slider('margin', 'Afwijking per jaar', `± ${num(f.margin)} procentpunt`, f.margin, 0, 20, 0.5, v => `± ${num(v)} procentpunt`, v => save({ margin: v })),
      !m.mixed && defaults, savingsRate(),
      number('inflation', 'Inflatie per jaar (%)', f.inflation, 15, v => save({ inflation: v ?? 2 }), { hint: 'Voor de netto-uitkomst in koopkracht van nu en voor je grote uitgaven.' }),
      fold('how', 'Hoe werkt dit?',
        h('p', { class: 'hint' }, mc
          ? 'Maandrendementen zijn normaal verdeeld met gemiddelde ln(1+g)/12 en standaardafwijking gelijk aan de jaarschommeling gedeeld door √12. Extreme koersbewegingen kunnen onderschat zijn. Dezelfde toevalsreeks blijft actief tot je opnieuw simuleert.'
          : 'De band toont twee vaste jaarrendementen rond het basisrendement. Er is geen kans aan gekoppeld; de uitkomst kan ook buiten de band vallen.'),
        h('p', { class: 'hint' }, 'MWR is je eigen rendement, met het moment van storten erin; TWR meet alleen de keuze van beleggingen.')),
      h('div', { class: 'row' }, button('Toon uitkomst', showResult, 'primary', { id: 'pro-show' })),
      h('p', { class: 'hint' }, 'Elke wijziging wordt meteen doorgerekend.'))

  const showResult = () => document.getElementById('pro-result')?.scrollIntoView({ block: 'start' })
  return [
    hero,
    settings(),
    m.mixed && mixCard(app, ui, m.mix, 'growth', true),
    card('Grote eenmalige uitgaven',
      h('p', null, 'Een nieuwe keuken of tuin haalt geld uit je vermogen, en ook het rendement dat je daarop mist.'),
      view?.costs && h('ul', { class: 'lines', id: 'pro-cost-effect' }, line(`Uitgaven binnen ${view.years} jaar, met inflatie`, whole(view.spent)), line(`Lagere uitkomst na ${view.years} jaar`, whole(view.costEffect))),
      extrasEditor(app, ui, thisYear, Number(m.asOf.slice(0, 4)) + years),
      h('p', { class: 'hint' }, 'Eerst gaat je betaalrekening eraan op, dan je spaargeld en daarna je beleggingen.')),
    card('Verloop',
      h('p', { class: 'hint' }, 'Een rekenvoorbeeld van hoe je vermogen kan groeien. Niemand weet wat beleggen gaat opleveren.'),
      view && chart(),
      view?.mc && h('div', { class: 'row' }, button('Opnieuw simuleren', () => { app.ui.run++; app.refresh() }, '', { id: 'pro-rerun' }),
        h('span', { class: 'hint' }, `5.000 paden, reeks ${app.ui.run + 1}`))),
    view?.all && card('Beleggen en sparen apart', compareRates()),
    card('Uitgangspunten sparen',
      m.savings.any && tick('pro-savings', 'Spaargeld en betaalrekeningen meerekenen', f.savings !== false, v => save({ savings: v })),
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
