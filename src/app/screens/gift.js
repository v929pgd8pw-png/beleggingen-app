/** Projectie, onderdeel Schenken: wat levert schenken de kinderen op, en houden de ouders genoeg over? */
import { h, card, button } from '../dom.js'
import { num, pct } from '../format.js'
import { axisMoney, lineChart, yearTicks } from '../chart.js'
import { GIFT, INHERITANCE } from '../rules.js'
import { CERTAINTY } from '../household.js'
import { goalsCard, resolved } from './goals.js'
import { GIFT_LIMITS, compareGift, defaultGift, givesNothing, safeYearly } from '../gift.js'
import { controls, simulation } from './controls.js'
import { monthName, percent } from './pension.js'
import { premise } from './death.js'

const change = (app, patch) => app.update(d => ({ ...d, gift: { ...(d.gift ?? defaultGift()), ...patch } }))
const euro = n => `€\u00a0${num(n)}`

function inputCard(app, g, s, { number, tick }) {
  const save = patch => change(app, patch), secret = true, yearField = (id, label, key, hint) => number(id, label, g[key], 2150, v => {
    if (v != null && (!Number.isInteger(v) || v < s.startYear)) return app.say('pro.' + id, `${label}: kies een jaar vanaf ${s.startYear}.`, true)
    save({ [key]: v })
  }, { hint })
  return card('Vast bedrag voor alle kinderen',
    h('p', null, `Bedragen per kind, voor ${s.e.kids === 1 ? 'één kind' : `elk van de ${s.e.kids} kinderen`}, van beide ouders samen.`),
    number('gif-yearly', 'Elk jaar per kind (euro)', g.yearly, GIFT_LIMITS.amount, v => save({ yearly: v }), { secret, hint: `Tot ${euro(GIFT.yearly)} per jaar is belastingvrij (${GIFT.year}). Het bedrag stijgt mee met de inflatie.` }),
    yearField('gif-from', 'Eerste jaar (leeg = meteen)', 'from'), yearField('gif-to', 'Laatste jaar (leeg = tot het laatst)', 'to', `Na het overlijden van een van beiden schenkt de ander door. Wil je dat niet, vul dan ${s.year} in.`),
    number('gif-once', 'Eenmalig extra per kind (euro)', g.once, GIFT_LIMITS.amount, v => save({ once: v }), { secret }),
    g.once > 0 && [yearField('gif-once-year', 'In welk jaar (leeg = meteen)', 'onceYear'),
      number('gif-big', 'Voor hoeveel kinderen geldt de hogere vrijstelling?', g.big, s.e.kids, v => save({ big: Math.round(v ?? 0) }), { hint: `Eenmalig tot ${euro(GIFT.once)} belastingvrij, in plaats van de jaarlijkse vrijstelling. Het kind of de partner is 18 tot 40 jaar en gebruikte dit nooit eerder. Er is wel een aangifte nodig.` })],
    tick('gif-grow', 'De kinderen beleggen het geld met hetzelfde rendement', g.grow, v => save({ grow: v })),
    h('p', { class: 'hint' }, 'Uitgezet telt een schenking voor wat ze op dat moment waard was, bijvoorbeeld omdat het geld wordt uitgegeven.'))
}

export function giftScreen(app) {
  const ui = controls(app), { hidden, whole, line, fold } = ui, s = premise(app), { problem, e } = s
  const go = to => { app.ui.part = to; app.refresh() }
  const intro = (text, to) => card('Schenken aan je kinderen', h('p', null, 'Vergelijk schenken met niet schenken: houden jullie genoeg over, en wat krijgen de kinderen?'), h('p', { class: 'msg', id: 'gif-step' }, text),
    to && button(to === 'pension' ? 'Naar Pensioen' : 'Naar Overlijden', () => go(to), 'primary'))
  if (problem) return intro(problem.text, problem.to)
  if (!e.kids) return intro('Dit onderdeel gaat over schenken aan kinderen. Bij Overlijden staat dat er geen kinderen zijn.', 'death')

  const g = app.data.gift ?? defaultGift(), { house, at, wealth, o, inflation, first, survivor, names } = s, plan = resolved(app, s, g), goals = plan.filter(x => x.chosen), inputs = [goalsCard(app, s, plan, ui), inputCard(app, g, s, ui)]
  const c = compareGift(house, e, g, e.who, at, wealth, o, inflation, goals), a = c.without, b = c.with, none = givesNothing(g) && !goals.length
  const luck = simulation(app, 'gift' + JSON.stringify([house, e, g, app.data.goals, at, first, inflation, wealth, o, app.ui.run]), () => ({
    chance: [a, b].map(x => x.chances(app.ui.run).enough), safe: safeYearly(house, e, g, at, wealth, o, inflation, { seed: app.ui.run, goals }),
  }))
  const chance = i => luck?.chance ? pct(luck.chance[i], 0) : '…', safe = !luck || luck.error ? '…' : luck.safe === null ? 'geen grens gevonden' : whole(luck.safe)
  const facts = h('p', { class: 'hint' }, `Uitgangspunt: ${names[e.who]} overlijdt in ${s.year}, ${survivor} met ${house.until}. Bij gelijk rendement van ${percent(s.rate)}${s.o.plan ? ' nu, dat verandert met je verdeling' : ''}. `)
  const room = line(`Per kind per jaar te schenken met ${pct(CERTAINTY)} kans${goals.length ? ', naast je doelen' : ''}`, safe)
  if (none) return [h('section', { class: luck ? 'card hero' : 'card hero busy', id: 'gif-result' }, h('p', { class: 'label' }, 'Schenken aan je kinderen'), h('p', { class: 'msg', id: 'gif-step' }, 'Vul hieronder een schenkdoel of een jaarlijks bedrag in.'),
    h('ul', { class: 'lines' }, line('Kans dat jullie geld reikt zonder schenken', chance(0)), room), facts), inputs]

  const more = b.sum.kids - a.sum.kids, saved = a.sum.tax - b.sum.tax, end = r => r.steady.empty == null ? `niet vóór ${r.endYear}` : monthName(first + r.steady.empty)
  const result = h('section', { class: luck ? 'card hero' : 'card hero busy', id: 'gif-result', 'aria-live': 'polite' },
    h('p', { class: 'label' }, `Kans dat jullie geld reikt tot ${survivor} ${house.until} is, met schenken`),
    h('p', { class: 'big' }, chance(1)), h('p', null, 'Zonder schenken: ', h('strong', null, chance(0)), '.'),
    luck?.chance?.[1] < CERTAINTY && h('p', { class: 'msg bad' }, luck.chance[0] < CERTAINTY ? 'Ook zonder schenken is de kans op een tekort groot. Schenken maakt dat groter.' : 'Met deze schenkingen is de kans op een tekort groot. Wat je hebt geschonken, kun je niet zomaar terugvragen.'),
    b.stopped !== null && h('p', { class: 'msg bad' }, `Zelfs bij gelijk rendement is er in ${monthName(first + b.stopped)} niet genoeg geld meer om te blijven schenken. De bedragen hieronder gaan ervan uit dat jullie dan stoppen.`),
    b.run.steady.empty !== null && h('p', { class: 'msg bad' }, `Bij gelijk rendement is het geld op in ${end(b.run)}. Daarna komen jullie ${whole(b.sum.short)} tekort voor jullie eigen uitgaven.`),
    b.sum.skipped && h('p', { class: 'msg' }, 'De eenmalige schenking valt binnen 180 dagen voor een overlijden. Die telt dan in principe als erfenis en is hier niet als schenking gerekend.'),
    luck?.error && h('p', { class: 'msg bad' }, 'Simulatie niet mogelijk: ' + luck.error),
    h('ul', { class: 'lines' }, line('Samen geschonken', whole(b.sum.gifts)), line(more >= 0 ? 'Kinderen krijgen samen meer' : 'Kinderen krijgen samen minder', whole(Math.abs(more))),
      line(saved >= 0 ? 'Minder belasting' : 'Meer belasting', whole(Math.abs(saved))), room),
    facts, h('p', { class: 'hint' }, 'Alle bedragen in koopkracht van nu. Een rekenvoorbeeld, geen voorspelling en geen advies.'))

  const row = (name, x, y) => h('tr', null, h('th', { scope: 'row' }, name), h('td', null, x), h('td', null, y)), pair = (name, key) => row(name, whole(a.sum[key]), whole(b.sum[key]))
  const table = card('Wel of niet schenken',
    h('table', { class: 'compare', id: 'gif-compare' }, h('thead', null, h('tr', null, ['', 'Niet schenken', 'Schenken'].map(t => h('th', { scope: 'col' }, t)))),
      h('tbody', null, row('Kans dat het reikt', chance(0), chance(1)), row('Geld op', end(a.run), end(b.run)), (a.sum.short > 0.5 || b.sum.short > 0.5) && pair('Tekort van jullie daarna', 'short'), pair('Geld en beleggingen aan het eind', 'end'), pair('Schenkbelasting', 'giftTax'), pair('Erfbelasting', 'estateTax'), pair('Box 3 van jullie', 'box3'),
        pair('Kinderen samen', 'kids'), row('Per kind', whole(a.sum.kids / e.kids), whole(b.sum.kids / e.kids)))),
    h('p', { class: 'hint' }, `Kinderen samen: erfenis na belasting plus de schenkingen${g.grow ? ' met rendement' : ''}.${goals.length ? ' Geld voor een schenkdoel wordt uitgegeven en telt zonder rendement; daardoor kan het verschil negatief zijn, ook als de belasting lager is.' : ''} Zij betalen zelf misschien ook box 3 over dat geld; dat is niet meegerekend.`))
  const points = r => r.steady.values.filter((_, k) => k % 12 === 0).map((v, k) => [k * 12, v])
  const chart = card('Geld en beleggingen van jullie',
    lineChart({ label: 'Vermogen van de ouders zonder huis per jaar, met en zonder schenken.', yText: hidden ? null : axisMoney, valueText: whole, xTicks: (_, last) => yearTicks(last, Math.round(first / 12)), xText: x => x ? monthName(first + x) : 'Nu',
      series: [{ klasse: 'deposit', name: 'Niet schenken', points: points(a.run) }, { klasse: 'value', name: 'Schenken', points: points(b.run) }] }),
    h('p', { class: 'hint' }, 'Zonder het huis, bij een gelijkblijvend rendement.'))
  const details = card('Uitleg',
    fold('gifyears', 'Schenkingen per jaar', h('table', { class: 'compare', id: 'gif-years' }, h('thead', null, h('tr', null, ['Jaar', 'Samen', 'Belasting'].map(t => h('th', { scope: 'col' }, t)))),
      h('tbody', null, b.sum.list.map(x => row(String(x.year), whole(x.amount / x.level), whole(x.tax / x.level)))))),
    fold('gifhow', 'Hoe is dit berekend?',
      h('p', { class: 'hint' }, `Schenkbelasting met de cijfers van ${GIFT.year}, peildatum ${INHERITANCE.peildatum}: ${INHERITANCE.low}% tot ${euro(INHERITANCE.limit)} en ${INHERITANCE.high}% daarboven, na de vrijstelling. Ouders tellen samen als één schenker. Het kind betaalt de belasting. Vrijstellingen stijgen mee met de inflatie.`),
      h('p', { class: 'hint' }, 'Schenkingen gebeuren in januari, dit jaar zo snel mogelijk. Een schenking binnen 180 dagen voor een overlijden telt in principe als erfenis; de app laat zo\u2019n bedrag in het vermogen.'),
      h('p', { class: 'hint' }, 'Niet meegerekend: schenken op papier (het belastingvoordeel daarvan vervalt voor schenkingen vanaf 2027), de hogere vrijstelling voor een dure studie, schenken aan kleinkinderen, een huis schenken, toeslagen van de kinderen en de eigen bijdrage voor langdurige zorg.')),
    h('p', { class: 'msg' }, 'Een schenking is meestal definitief. Bespreek grote bedragen met een notaris, ook als je wilt dat het geld bij een scheiding van je kind blijft.'))
  return [result, inputs[0], table, chart, details, inputs[1]]
}
