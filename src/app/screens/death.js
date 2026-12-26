/**
 * Projectie, onderdeel Overlijden: wat er verandert als een van beiden overlijdt, in beide volgordes.
 * Personen, inkomen en uitgaven komen uit Pensioen; de rest staat in data.estate.
 */
import { h, card, button } from '../dom.js'
import { num, pct } from '../format.js'
import { axisMoney, lineChart, yearTicks } from '../chart.js'
import { INHERITANCE } from '../rules.js'
import { ESTATE_LIMITS, MARRIAGE, WILLS, deathMonth, defaultEstate, lacksWill, noPension, scenario } from '../estate.js'
import { monthIndex } from '../household.js'
import { controls, simulation } from './controls.js'
import { monthName, nameOf, percent, situation } from './pension.js'

const change = (app, patch) => app.update(d => { const now = d.estate ?? defaultEstate(); return { ...d, estate: { ...now, ...(typeof patch === 'function' ? patch(now) : patch) } } })

const select = (id, label, value, options, act, hint) => h('div', { class: 'field' }, h('label', { for: id }, label),
  h('select', { id, value, onchange: e => act(e.target.value) }, options.map(([v, text]) => h('option', { value: v }, text))), hint && h('p', { class: 'hint' }, hint))

function estateCard(app, e, house, { number }) {
  const save = patch => change(app, patch), secret = true
  const married = select('dea-marriage', 'Hoe zijn jullie samen?', e.marriage, Object.entries(MARRIAGE), v => save({ marriage: v }), 'Sinds 2018 trouw je zonder afspraken in beperkte gemeenschap: wat je daarvoor had of erfde, blijft van jezelf. Kies dan "met voorwaarden" en schat de verdeling.')
  return card('Vermogen en erfenis',
    number('dea-kids', 'Aantal kinderen', e.kids, ESTATE_LIMITS.kids, v => save({ kids: v == null ? null : Math.round(v) }), { hint: 'Samen, 0 als er geen kinderen zijn.' }),
    married,
    e.marriage !== 'community' && number('dea-own', `Deel van het vermogen van ${nameOf(house.people[0], 0)} (%)`, e.own, 100, v => save({ own: v ?? 50 }), { hint: 'De rest is van de ander, ook van het huis.' }),
    select('dea-will', 'Testament', e.will, Object.entries(WILLS), v => save({ will: v })),
    e.will === 'share' && number('dea-share-kids', 'Deel van de erfenis voor de kinderen samen (%)', e.kidsShare, 100, v => save({ kidsShare: v ?? 50 })),
    e.will !== 'partner' && select('dea-interest', 'Rente op het deel van de kinderen', String(e.interest), [['0', 'Geen rente'], ['6', '6% per jaar, rente op rente']], v => save({ interest: Number(v) }), 'Kinderen krijgen hun deel pas na het tweede overlijden. Rente maakt dat deel groter en de latere erfenis kleiner.'),
    number('dea-home', 'Waarde van jullie huis (WOZ, euro)', e.home || null, ESTATE_LIMITS.amount, v => save({ home: v ?? 0 }), { secret, hint: 'Leeg bij een huurhuis. Telt mee voor de erfbelasting, niet om van te leven.' }),
    number('dea-mortgage', 'Hypotheek nu (euro)', e.mortgage || null, ESTATE_LIMITS.amount, v => save({ mortgage: v ?? 0 }), { secret }),
    number('dea-funeral', 'Uitvaart (euro)', e.funeral, 1e6, v => save({ funeral: v ?? 0 }), { secret, hint: 'Aanname van de app; pas aan. Vul 0 in bij een uitvaartverzekering.' }))
}

function pensionCard(app, e, house, { number, fold }) {
  const set = (i, moment, k, v) => change(app, now => ({ pensions: now.pensions.map((p, j) => {
    if (j !== i) return p
    const next = p ?? noPension()
    return { ...next, [moment]: next[moment].map((x, n) => n === k ? v ?? 0 : x) }
  }) }))
  return card('Partnerpensioen',
    h('p', null, 'Wat krijgt de ander als iemand overlijdt? Bruto per jaar, zonder AOW. Lees bij Pensioen het pensioenoverzicht in, dan vult de app dit in.'),
    house.people.map((p, i) => {
      const own = e.pensions[i], name = nameOf(p, i), other = nameOf(house.people[1 - i], 1 - i)
      return fold('deapen' + i, `Als ${name} overlijdt: ${own ? 'ingevuld' : 'nog niet ingevuld'}`,
        [['before', 'vóór pensioen'], ['after', 'na pensioen']].map(([moment, text]) => [0, 1].map(k =>
          number(`dea-p${i}${moment}${k}`, `Overleden ${text}: ${k ? 'zodra' : 'tot'} ${other} AOW krijgt`, own ? own[moment][k] : null, ESTATE_LIMITS.pension, v => set(i, moment, k, v), { secret: true }))))
    }),
    h('p', { class: 'hint' }, 'Een indicatief pensioen koop je pas op je pensioendatum. Of je partner daar later iets van krijgt, kies je dan. Meestal wordt je eigen pensioen lager als je partner is meeverzekerd.'))
}

/** Uitgangspunten die Overlijden en Schenken delen. problem = {text, to} als er eerst iets nodig is. */
export function premise(app) {
  const s = situation(app), { house, first } = s
  if (s.step) return { problem: { text: 'Vul eerst bij Pensioen de personen, het inkomen en de uitgaven in.', to: 'pension' } }
  if (house.people.length < 2) return { problem: { text: 'Dit onderdeel rekent met twee partners. Vul bij Pensioen een tweede persoon in.', to: 'pension' } }
  const e = app.data.estate ?? defaultEstate(), startYear = Math.floor(first / 12)
  const lastYear = Math.floor((Math.min(...house.people.map(p => monthIndex(p.born))) + house.until * 12) / 12) - 1, year = Math.max(startYear, Math.min(e.year ?? startYear + 10, Math.max(startYear, lastYear)))
  const names = house.people.map(nameOf), at = deathMonth(year, first), survivor = names[1 - e.who]
  const problem = e.kids == null ? { text: 'Vul in hoeveel kinderen er zijn.', to: 'death' }
    : lacksWill(e) ? { text: 'Zonder huwelijk en zonder testament erf je niets van elkaar. Kies een testament om te zien wat dat verandert.', to: 'death' }
    : monthIndex(house.people[1 - e.who].born) + house.until * 12 - at < 12 ? { text: `${survivor} is dan al ${house.until} of ouder. Kies een eerder jaar, of reken bij Pensioen tot een hogere leeftijd.`, to: 'death' } : null
  return { ...s, e, startYear, lastYear, year, at, names, survivor, problem, o: { ...s.o, singleTax: s.singleTax } }
}

export function deathScreen(app) {
  const ui = controls(app), { hidden, whole, line, fold, slider, choice } = ui, s = premise(app), { house, first, problem } = s
  const intro = ({ text, to }) => [card('Wat als een van jullie overlijdt?', h('p', null, 'Zie wat er dan verandert aan inkomen, uitgaven, vermogen en erfbelasting.'), h('p', { class: 'msg', id: 'dea-step' }, text),
    to === 'pension' && button('Naar Pensioen', () => { app.ui.part = 'pension'; app.refresh() }, 'primary'))]
  if (problem?.to === 'pension') return intro(problem)

  const { e, startYear, lastYear, year, at, names, survivor, wealth, inflation, m, o } = s, save = patch => change(app, patch)
  const who = card('Wie en wanneer?',
    choice('Wie overlijdt het eerst', names.map((n, i) => ['dea-who' + i, `${n} eerst`, e.who === i, () => save({ who: i })])),
    lastYear > startYear && slider('dea-year', 'Jaar van overlijden', String(year), year, startYear, lastYear, 1, String, v => save({ year: v })),
    slider('dea-share', 'Uitgaven daarna, deel van nu', `${num(e.share)}%`, e.share, ESTATE_LIMITS.shareMin, 100, 1, v => `${num(v)}%`, v => save({ share: v })),
    h('p', { class: 'hint' }, '70% is een aanname. Huis, energie en verzekeringen worden nauwelijks goedkoper; eten, zorg en vervoer wel.'))
  const inputs = [who, estateCard(app, e, house, ui), pensionCard(app, e, house, ui)]
  if (problem) return [...intro(problem), inputs]

  const both = [0, 1].map(i => scenario(house, e, i, at, wealth, o, inflation)), now = both[e.who]
  const luck = simulation(app, 'death' + JSON.stringify([house, e, at, first, inflation, wealth, o, app.ui.run]), () => ({ enough: both.map(b => b.error ? null : b.chances(app.ui.run)) }))
  const gap = p => `${whole(Math.abs(p.gap))} ${p.gap > 0.5 ? 'interen' : 'over'}`, end = b => b.steady.empty == null ? `niet vóór ${b.endYear}` : monthName(first + b.steady.empty)
  const chance = i => luck?.enough?.[i] ? pct(luck.enough[i].enough, 0) : '…', kids = e.kids, later = `${survivor} op ${house.until}`

  const result = h('section', { class: luck ? 'card hero' : 'card hero busy', id: 'dea-result', 'aria-live': 'polite' },
    h('p', { class: 'label' }, `Als ${names[e.who]} overlijdt in ${monthName(at)}: ${now.now.gap > 0.5 ? `${survivor} teert in` : `${survivor} houdt over`}`),
    h('p', { class: 'big' }, `${whole(Math.abs(now.now.gap))} per maand`),
    h('p', null, 'Vlak daarvoor samen: ', h('strong', null, `${gap(now.before)} per maand`), `. ${survivor} is dan ${now.age}.`),
    now.last !== now.now && h('p', null, `Vanaf ${monthName(now.last.from)}: `, h('strong', null, `${gap(now.last)} per maand`), '.'),
    h('ul', { class: 'lines' },
      line('Netto inkomen daarna, per maand', whole(now.now.income)), line('Uitgaven daarna, per maand', whole(now.now.spend)),
      line('Erfbelasting bij dit overlijden', whole(now.first.partnerTax + now.first.kidTax)), line('Geld en beleggingen die overblijven', whole(now.left)),
      line('Geld op bij gelijk rendement', end(now)), line(`Kans dat het reikt tot ${later}`, chance(e.who))),
    now.left < 0 && h('p', { class: 'msg bad' }, 'Er is dan niet genoeg geld voor uitvaart en erfbelasting. Het huis is niet zomaar geld; vraag een notaris wat er kan.'),
    luck?.error && h('p', { class: 'msg bad' }, 'Simulatie niet mogelijk: ' + luck.error),
    !e.pensions[e.who] && h('p', { class: 'msg' }, `Er is geen partnerpensioen ingevuld voor als ${names[e.who]} overlijdt. Het interen kan daardoor te hoog lijken.`),
    h('p', { class: 'hint' }, 'Alle bedragen in koopkracht van nu. Een rekenvoorbeeld, geen voorspelling en geen advies.'))

  const row = (name, pick) => h('tr', null, h('th', { scope: 'row' }, name), both.map((b, i) => h('td', null, b.error ? 'te laat' : pick(b, i))))
  const compare = card('Beide volgordes naast elkaar',
    h('table', { class: 'compare', id: 'dea-compare' }, h('thead', null, h('tr', null, h('th', { scope: 'col' }, ''), names.map(n => h('th', { scope: 'col' }, `${n} eerst`)))),
      h('tbody', null, row('Per maand ervoor', b => gap(b.before)), row('Per maand erna', b => gap(b.now)), both.some(b => b.last !== b.now) && row('Per maand uiteindelijk', b => gap(b.last)), row('Netto inkomen erna', b => whole(b.now.income)),
        row('Erfbelasting eerste overlijden', b => whole(b.first.partnerTax + b.first.kidTax)), row('Geld op', end), row('Kans dat het reikt', (_, i) => chance(i)),
        kids > 0 && row('Erfbelasting tweede overlijden', b => whole(b.second.tax)), kids > 0 && row('Per kind uiteindelijk', b => whole(b.second.total / kids)))),
    h('p', { class: 'hint' }, `Eerste overlijden in ${year}, tweede als de ander ${house.until} wordt. Bij een gelijkblijvend rendement van ${percent(s.rate)}.`))

  const lines = both.map((b, i) => b.error ? null : { klasse: i === e.who ? 'value' : 'deposit', name: `${names[i]} eerst`, points: b.steady.values.filter((_, k) => k % 12 === 0).map((v, k) => [k * 12, v]) }).filter(Boolean)
  const chart = card('Geld en beleggingen',
    lineChart({ label: 'Vermogen zonder huis per jaar in beide volgordes, bij gelijk rendement.', yText: hidden ? null : axisMoney, valueText: whole, xTicks: (_, last) => yearTicks(last, Math.round(first / 12)), xText: x => x ? monthName(first + x) : 'Nu', series: lines }),
    h('p', { class: 'hint' }, 'Zonder het huis, bij een gelijkblijvend rendement. De sprong omlaag bij het overlijden is erfbelasting en uitvaart.'))

  const a = now.first, b = now.second
  const steps = card('Zo loopt de erfenis',
    h('h3', null, `Eerste overlijden: ${names[e.who]}, ${year}`),
    h('ul', { class: 'lines', id: 'dea-first' },
      line('Vermogen samen, met huis', whole(a.all)), line(`Erfenis van ${names[e.who]}, na uitvaart`, whole(a.estate)),
      kids > 0 && line('Deel van de kinderen (tegoed)', whole(a.gross)), line(`Vrijgesteld voor ${survivor}`, whole(a.exemption)),
      line(`Erfbelasting ${survivor}`, whole(a.partnerTax)), kids > 0 && line('Erfbelasting kinderen, voorgeschoten', whole(a.kidTax))),
    a.exemption < INHERITANCE.partner - 1 && h('p', { class: 'hint' }, `De vrijstelling voor een partner is ${hidden ? whole(0) : '€\u00a0' + num(INHERITANCE.partner)}. Daar gaat de helft van de waarde van het partnerpensioen af.`),
    kids > 0 && [h('h3', null, `Tweede overlijden: ${survivor}, ${now.endYear}`),
      h('ul', { class: 'lines', id: 'dea-second' }, line('Vermogen dan, met huis', whole(b.all)), line('Tegoed van de kinderen', whole(b.claims)), line('Erfenis, na uitvaart', whole(b.estate)),
        line('Erfbelasting kinderen', whole(b.tax)), line(kids === 1 ? 'Kind krijgt in totaal' : `Elk van de ${kids} kinderen krijgt`, whole(b.total / kids)))],
    fold('deahow', 'Hoe is dit berekend?',
      h('p', { class: 'hint' }, `Erfbelasting met de cijfers van ${INHERITANCE.year}, peildatum ${INHERITANCE.peildatum}: partner en kinderen betalen ${INHERITANCE.low}% tot €\u00a0${num(INHERITANCE.limit)} en ${INHERITANCE.high}% daarboven, na een vrijstelling van €\u00a0${num(INHERITANCE.partner)} (partner, minstens €\u00a0${num(INHERITANCE.minimum)}) en €\u00a0${num(INHERITANCE.child)} per kind. De vrijstellingen stijgen mee met de inflatie, de grens pas na ${INHERITANCE.frozenUntil}.`),
      h('p', { class: 'hint' }, 'De partner houdt alles; de kinderen hebben een tegoed. Zonder rente is dat tegoed voor de belasting minder waard, en telt het verschil bij de partner. De partner betaalt de erfbelasting van de kinderen en trekt die af van hun tegoed.'),
      h('p', { class: 'hint' }, 'Na het overlijden stopt het eigen inkomen van de overledene. De AOW van de ander gaat naar het bedrag voor een alleenstaande, het partnerpensioen komt erbij en de vrijstelling in box 3 halveert vanaf het jaar erna.'),
      h('p', { class: 'hint' }, 'De waarde van het huis stijgt mee met de inflatie en de hypotheek blijft gelijk. Niet meegerekend: verkoop van het huis, Anw-uitkering, eenmalige overlijdensuitkeringen, levensverzekeringen, schenkingen, kleinkinderen, kinderen die hun wettelijk minimumdeel opeisen en latere belasting over koerswinst.')),
    h('p', { class: 'msg' }, 'Testament en huwelijksvorm bepalen veel. Laat jullie situatie nakijken door een notaris voordat je iets regelt.'))
  const short = m.estimate != null && s.f.sigma == null && m.past.vol.months < 36 && wealth.invest > 0
  return [result, compare, chart, steps, short && h('p', { class: 'hint' }, 'De kans rust op weinig maanden historie; zie Pensioen.'), inputs]
}
