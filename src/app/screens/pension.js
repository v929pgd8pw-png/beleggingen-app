/**
 * Projectie, onderdeel Pensioen: inkomen en uitgaven tegenover elkaar, en hoe lang het vermogen meegaat.
 * Alles in koopkracht van nu. Invoer staat in data.household; rendement en belasting komen uit Groei.
 */
import { h, card, button } from '../dom.js'
import { parseAmount, num, toInput, pct } from '../format.js'
import { field, form, submit, message, draft, forget } from '../ui.js'
import { axisMoney, lineChart, yearTicks } from '../chart.js'
import { RATE_MAX, RATE_MIN, taxSettings } from '../projection.js'
import { INCOME_TAX, AOW_2027 } from '../rules.js'
import {
  CERTAINTY, HOUSE_LIMITS, INCOME_KINDS, affordable, aowMonth, cashflow, defaultHousehold, duration, earns, emptyPerson, workUntil, missing, monthIndex,
  monthText, parseMonth, phases, randomPaths, spending, steadyPath,
} from '../household.js'
import { controls, simulation } from './controls.js'
import { model } from './growth.js'
import { intakePicker, intakeReview } from './intake.js'
import { blend, glideOf, mixInPension } from '../mix.js'
import { mixCard } from './mix.js'
import { glideCard } from './glide.js'
import { extrasEditor } from './extras.js'

export const percent = v => v.toFixed(2).replace('.', ',') + '%'
const MONTH = new Intl.DateTimeFormat('nl-NL', { month: 'short', year: 'numeric', timeZone: 'UTC' })
export const monthName = m => MONTH.format(new Date(Date.UTC(Math.floor(m / 12), m % 12, 1)))
const textMonth = value => value ? `${Number(value.slice(5))}-${value.slice(0, 4)}` : ''
export const nameOf = (p, i) => p.name || `Persoon ${i + 1}`

/** Wijzig het huishouden op de nieuwste gegevens. */
const change = (app, patch) => app.update(d => { const now = d.household ?? defaultHousehold(); return { ...d, household: { ...now, ...(typeof patch === 'function' ? patch(now) : patch) } } })

async function savePeople(app, house) {
  const people = []
  for (const i of [0, 1]) {
    const old = house.people[i], name = draft(app, `pen.name${i}`, old?.name ?? '').trim().slice(0, HOUSE_LIMITS.name), born = draft(app, `pen.born${i}`, textMonth(old?.born)).trim()
    if (!born && i === 1 && !name) {
      if (old?.incomes.length) return app.say('people', `Verwijder eerst het inkomen van ${nameOf(old, 1)}.`, true)
      continue
    }
    const m = parseMonth(born)
    if (m.error) return app.say('people', `Geboortemaand persoon ${i + 1}: ${m.error}`, true)
    if (m.value > app.today().slice(0, 7)) return app.say('people', `De geboortemaand van persoon ${i + 1} ligt in de toekomst.`, true)
    people.push({ ...emptyPerson(), ...old, name, born: m.value })
  }
  if (await change(app, { people })) { forget(app, 'pen.name'); forget(app, 'pen.born'); app.say('people', 'Bewaard.') }
}

async function saveIncome(app, house) {
  const who = Number(draft(app, 'pen.inc.who', '0')), kind = draft(app, 'pen.inc.kind', 'aow'), bad = text => app.say('income', text, true), id = app.ui.income
  const amount = parseAmount(draft(app, 'pen.inc.amount'))
  if (amount.error) return bad(`Bedrag: ${amount.error}`)
  if (amount.value > HOUSE_LIMITS.amount) return bad('Dit bedrag is te hoog.')
  const range = {}
  for (const [key, label] of [['from', 'Vanaf'], ['to', 'Tot']]) {
    const text = draft(app, 'pen.inc.' + key).trim(), m = text ? parseMonth(text) : { value: null }
    if (m.error) return bad(`${label}: ${m.error}`)
    range[key] = m.value
  }
  if (range.from && range.to && range.to <= range.from) return bad('De einddatum moet na de begindatum liggen.')
  if (!house.people[who]) return bad('Kies van wie dit inkomen is.')
  if (!id && house.people[who].incomes.length >= HOUSE_LIMITS.incomes) return bad('Er passen niet meer regels bij.')
  const item = { id: id ?? crypto.randomUUID(), kind, amount: amount.value, ...range }
  const ok = await change(app, now => ({ people: now.people.map((p, i) => {
    const rest = p.incomes.filter(x => x.id !== item.id)
    return { ...p, incomes: i === who ? [...rest, item].sort((a, b) => (a.from ?? '').localeCompare(b.from ?? '')) : rest }
  }) }))
  if (!ok) return
  for (const k of ['amount', 'from', 'to']) forget(app, 'pen.inc.' + k)
  app.ui.income = null
  app.say('income', 'Inkomen bewaard.')
}

export const select = (app, key, label, value, options) => h('div', { class: 'field' }, h('label', { for: 'f-' + key.replaceAll('.', '-') }, label),
  h('select', { id: 'f-' + key.replaceAll('.', '-'), value: draft(app, key, value), onchange: e => { app.ui.drafts[key] = e.target.value; app.refresh() } },
    options.map(([v, text]) => h('option', { value: v }, text))))

function peopleCard(app, house) {
  return card('Voor wie?',
    form(() => savePeople(app, house),
      [0, 1].map(i => [
        field(app, `pen.name${i}`, i ? 'Naam persoon 2 (leeg als je alleen bent)' : 'Naam persoon 1 (mag leeg)', { maxlength: HOUSE_LIMITS.name, fallback: house.people[i]?.name ?? '' }),
        field(app, `pen.born${i}`, `Geboortemaand persoon ${i + 1}`, { maxlength: 7, fallback: textMonth(house.people[i]?.born), hint: 'Maand en jaar, bijvoorbeeld 9-1958.' }),
      ]),
      submit('Personen bewaren')),
    message(app, 'people'))
}

function incomeCard(app, house, { whole, hidden }, first) {
  if (!house.people.length) return null
  const editing = app.ui.income, kind = draft(app, 'pen.inc.kind', 'aow'), who = house.people[Number(draft(app, 'pen.inc.who', '0'))] ?? house.people[0]
  const edit = (i, x) => {
    app.ui.income = x.id
    Object.assign(app.ui.drafts, { 'pen.inc.who': String(i), 'pen.inc.kind': x.kind, 'pen.inc.amount': hidden ? '' : toInput(x.amount), 'pen.inc.from': textMonth(x.from), 'pen.inc.to': textMonth(x.to) })
    app.refresh()
    document.getElementById('f-pen-inc-amount')?.focus()
  }
  const stop = () => { app.ui.income = null; forget(app, 'pen.inc.'); app.refresh() }
  const addWork = i => {
    app.ui.income = null
    Object.assign(app.ui.drafts, { 'pen.inc.who': String(i), 'pen.inc.kind': 'work', 'pen.inc.amount': '', 'pen.inc.from': '', 'pen.inc.to': textMonth(monthText(workUntil(house.people[i], first))) })
    app.refresh()
    document.getElementById('f-pen-inc-amount')?.focus()
  }
  const working = p => p.incomes.some(x => x.kind === 'work' || x.kind === 'self')
  const remove = x => { if (app.ui.income === x.id) { app.ui.income = null; forget(app, 'pen.inc.') } return change(app, now => ({ people: now.people.map(p => ({ ...p, incomes: p.incomes.filter(y => y.id !== x.id) })) })) }
  const hints = {
    aow: `Bruto per jaar met vakantiegeld. Volledige AOW in 2027: ${num(AOW_2027.together)} per persoon als je samenwoont, ${num(AOW_2027.single)} als je alleen woont.`,
    pension: 'Bruto per jaar, uit je pensioenoverzicht. Neem het bedrag onder "te bereiken" als je blijft werken, anders onder "opgebouwd".',
    work: 'Bruto per jaar, met vakantiegeld. Weet je alleen het nettoloon, kies dan "Ander inkomen (netto)" en vul het bedrag per jaar in.', self: 'Winst per jaar na ondernemersaftrek.', other: 'Netto per jaar, bijvoorbeeld huur of alimentatie.',
  }
  return card('Inkomen',
    h('p', null, 'Neem AOW en pensioen over van mijnpensioenoverzicht.nl. Vergeet het loon tot aan het pensioen niet.'),
    house.people.map((p, i) => [h('h3', null, nameOf(p, i)),
      p.incomes.length ? h('ul', { class: 'positions' }, p.incomes.map(x => h('li', null,
        h('div', null, h('strong', null, `${INCOME_KINDS[x.kind]}: ${whole(x.amount)}`), h('p', { class: 'hint' }, `per jaar, ${x.from ? 'vanaf ' + monthName(monthIndex(x.from)) : 'nu al'}${x.to ? ' tot ' + monthName(monthIndex(x.to)) : ''}`)),
        h('div', { class: 'row right' }, button('Wijzig', () => edit(i, x), '', { 'aria-label': `Wijzig ${INCOME_KINDS[x.kind]} van ${nameOf(p, i)}` }),
          button('Verwijder', () => remove(x), '', { 'aria-label': `Verwijder ${INCOME_KINDS[x.kind]} van ${nameOf(p, i)}` })))))
        : h('p', { class: 'hint' }, 'Nog geen inkomen ingevuld.'),
      workUntil(p, first) !== null && !working(p) && [
        !earns(p, first) && h('p', { class: 'msg' }, `${nameOf(p, i)} heeft nu nog geen inkomen in de berekening. Werkt ${nameOf(p, i)} nog, voeg dan het loon toe tot het pensioen in ${monthName(workUntil(p, first))}.`),
        h('div', { class: 'row' }, button('Loon tot pensioen toevoegen', () => addWork(i), '', { id: `pen-work-${i}`, 'aria-label': `Loon tot pensioen toevoegen voor ${nameOf(p, i)}` }))]]),
    h('h3', null, editing ? 'Inkomen wijzigen' : 'Inkomen toevoegen'),
    form(() => saveIncome(app, house),
      house.people.length > 1 && select(app, 'pen.inc.who', 'Van wie', '0', house.people.map((p, i) => [String(i), nameOf(p, i)])),
      select(app, 'pen.inc.kind', 'Soort', 'aow', Object.entries(INCOME_KINDS)),
      field(app, 'pen.inc.amount', 'Bedrag per jaar (euro)', { decimal: true, maxlength: 20, hint: hints[kind] }),
      field(app, 'pen.inc.from', 'Vanaf (leeg = nu al)', { maxlength: 7, hint: `Maand en jaar.${kind === 'aow' ? ` ${nameOf(who, house.people.indexOf(who))} krijgt AOW vanaf ongeveer ${textMonth(monthText(aowMonth(who.born)))}.` : ' Bijvoorbeeld 5-2029.'}` }),
      field(app, 'pen.inc.to', 'Tot (leeg = levenslang)', { maxlength: 7, hint: 'De eerste maand waarin je het niet meer krijgt.' }),
      h('div', { class: 'row' }, submit(editing ? 'Wijziging bewaren' : 'Inkomen toevoegen'), editing && button('Annuleer', stop))),
    message(app, 'income'))
}

function spendCard(app, house, ui, first) {
  const { number, whole } = ui
  const save = patch => change(app, patch), total = spending(house), { inflation } = app.data.forecast
  return card('Uitgaven',
    h('p', null, 'Wat geven jullie per maand uit? Tel sparen en overboekingen naar eigen rekeningen niet mee.'),
    number('pen-fixed', 'Vaste lasten per maand (euro)', house.fixed, 1e6, v => save({ fixed: v }), { secret: true, hint: 'Hypotheek of huur, energie, verzekeringen, gemeente, abonnementen. Verdeel jaarrekeningen over twaalf maanden.' }),
    number('pen-living', 'Overige uitgaven per maand (euro)', house.living, 1e6, v => save({ living: v }), { secret: true, hint: 'Boodschappen, auto, uit eten, vakanties, cadeaus. Verdeel vakanties over twaalf maanden.' }),
    (house.fixed != null || house.living != null) && h('p', null, 'Samen: ', h('strong', null, `${whole(total)} per maand`), `, ${whole(total * 12)} per jaar.`),
    total > 0 && h('p', { class: 'hint', id: 'pen-inflation' }, `Vul bedragen in van nu. De uitgaven stijgen elk jaar mee met de inflatie van ${num(inflation)}%: ${whole(total)} per maand nu wordt ${whole(total * (1 + inflation / 100) ** 10)} over tien jaar.`),
    h('details', { open: !!app.ui.open.penextra, ontoggle: e => { app.ui.open.penextra = e.target.open } }, h('summary', null, `Grote eenmalige uitgaven${house.extras.length ? ` (${house.extras.length})` : ''}`),
      extrasEditor(app, ui, Math.floor(first / 12))))
}

/** Uitgangspunten die Pensioen en Overlijden delen. step = wat er nog ingevuld moet worden, anders null. */
export function situation(app) {
  const m = model(app), f = m.f, house = app.data.household ?? defaultHousehold(), first = monthIndex(app.today()) + 1
  const { mix } = m, mixed = mixInPension(mix, house.rate), rate = mixed ? mix.result.rate : house.rate ?? m.rate, sigma = mixed ? mix.result.sigma : m.sigma, lack = missing(house), needStart = m.start == null, needRate = rate == null
  const step = lack || needStart || needRate ? { people: 'Vul eerst in voor wie je rekent.', income: 'Vul nu het inkomen in.', spend: 'Vul nu de uitgaven in.' }[lack] ?? (needStart ? 'Vul bij Aannames de waarde van je beleggingen in.' : 'Kies bij Aannames een rendement.') : null
  if (step) return { m, f, house, first, rate, sigma, mixed, needStart, needRate, step }
  const glide = mixed ? glideOf(mix, Math.floor(first / 12)) : null
  const now = m.savings.now, wealth = { invest: m.start, saved: now.start, fixed: now.fixed }, taxOf = partner => taxSettings({ tax: { ...f.tax, partner } }, m.past.dividendYield)
  const o = { first, rate, saveRate: m.savings.save.rate, tax: taxOf(house.people.length === 2), sigma, ...(glide?.plan ? { plan: glide.plan } : {}) }
  // weinig eigen maanden: de schommeling is dan een ruwe schatting
  const short = !mixed && !m.mixed && wealth.invest > 0 && f.sigma == null && m.estimate != null && m.past.vol.months < 36
  return { m, f, house, first, rate, sigma, mixed, glide, short, needStart, needRate, step, wealth, o, singleTax: taxOf(false), inflation: f.inflation, total: wealth.invest + wealth.saved + wealth.fixed }
}

export function pensionScreen(app) {
  const ui = controls(app), { hidden, whole, line, fold, slider, number, choice } = ui, base0 = situation(app)
  const { m, f, house, first, rate, sigma, mixed, short, glide, needStart, needRate, step } = base0, save = patch => change(app, patch)
  const setRate = v => save({ rate: Math.min(RATE_MAX, Math.max(RATE_MIN, Math.round(v * 10) / 10)) })
  const review = intakeReview(app, save, ui)
  const inputs = [
    intakePicker(app), peopleCard(app, house), incomeCard(app, house, ui, first), spendCard(app, house, ui, first),
    mixCard(app, ui, m.mix, 'pension', mixed),
    card('Aannames',
      needStart && number('pen-start', 'Waarde van je beleggingen nu (euro)', null, 1e12, v => app.update(d => ({ ...d, forecast: { ...d.forecast, start: v } })), { secret: true, hint: 'Je huidige waarde is niet bekend; vul zelf een bedrag in. Het geldt ook voor Groei.' }),
      mixed ? h('p', { class: 'hint' }, `Beleggingen: ${percent(rate)} rendement per jaar. Dat volgt uit je verdeling hierboven.`) : slider('pen-rate', 'Beleggingen: rendement per jaar', needRate ? 'nog niet gekozen' : percent(rate), needRate ? 0 : Math.min(RATE_MAX, Math.max(RATE_MIN, rate)), RATE_MIN, RATE_MAX, 0.1, percent, setRate),
      !mixed && choice('Rendement kiezen', [...(m.rate != null ? [['pen-rate-own', 'Zoals bij Groei', house.rate == null, () => save({ rate: null })]] : []),
        ...[2, 4, 6].map(r => ['pen-rate-' + r, `${r}%`, house.rate === r, () => setRate(r)])]),
      rate > 7 && h('p', { class: 'msg' }, `${percent(rate)} per jaar is hoog voor een periode van tientallen jaren. Kijk ook wat er gebeurt bij een lager rendement.`),
      slider('pen-until', 'Reken tot de jongste zo oud is', `${house.until} jaar`, house.until, HOUSE_LIMITS.untilMin, HOUSE_LIMITS.untilMax, 1, v => `${v} jaar`, v => save({ until: v })),
      slider('pen-index', 'Pensioen stijgt per jaar', percent(house.pensionIndex), house.pensionIndex, 0, 5, 0.1, percent, v => save({ pensionIndex: v })),
      number('pen-inflation', 'Inflatie per jaar (%)', f.inflation, 15, v => app.update(d => ({ ...d, forecast: { ...d.forecast, inflation: v ?? 2 } })), { hint: 'Geldt ook voor Groei.' }),
      h('p', { class: 'hint' }, `AOW, loon en uitgaven stijgen mee met de inflatie. Stijgt je pensioen minder, dan kun je er elk jaar minder van kopen.`),
      slider('pen-margin', 'Onzekerheid in je uitgaven', `± ${num(house.margin)}%`, house.margin, 0, HOUSE_LIMITS.margin, 1, v => `± ${num(v)}%`, v => save({ margin: v }))),
  ]
  if (step) {
    return [review, card('Hoe lang gaat je vermogen mee?', h('p', null, 'Zie hoeveel je per jaar inteert op je vermogen als je met pensioen bent.'), h('p', { class: 'msg', id: 'pen-step' }, step)), inputs]
  }

  const { wealth, total, o, inflation } = base0, months = duration(house, first), flow = cashflow(house, first, months, inflation), spend = spending(house)
  const steady = steadyPath(flow, spend, wealth, o), list = phases(house, first, months, inflation), head = list[0]
  const levels = house.margin ? [['Lager', 1 - house.margin / 100], ['Ingevuld', 1], ['Hoger', 1 + house.margin / 100]] : [['Ingevuld', 1]]
  const luck = simulation(app, 'pension' + JSON.stringify([house, first, inflation, wealth, o, app.ui.run]), () => ({
    all: levels.map(([, k]) => randomPaths(flow, spend * k, wealth, o, { seed: app.ui.run })), max: affordable(flow, wealth, o, { seed: app.ui.run }),
  }))
  const base = luck?.all?.[levels.findIndex(l => l[1] === 1)]
  const ages = at => house.people.map((p, i) => `${nameOf(p, i)} ${Math.floor((at - monthIndex(p.born)) / 12)}`).join(', ')
  const end = empty => empty == null ? `niet vóór ${Math.floor((first + months) / 12)}` : monthName(first + empty)
  const gapText = p => p.gap > 0.5 ? ['Interen per maand', whole(p.gap)] : ['Over per maand', whole(Math.max(0, -p.gap))]
  const chance = x => x == null ? '…' : pct(x, 0)
  const lastGap = list.at(-1), noAow = house.people.map((p, i) => p.incomes.some(x => x.kind === 'aow') ? null : nameOf(p, i)).filter(Boolean)
  const idle = house.people.map((p, i) => workUntil(p, first) !== null && !earns(p, first) ? nameOf(p, i) : null).filter(Boolean)

  const result = h('section', { class: luck ? 'card hero' : 'card hero busy', id: 'pen-result', 'aria-live': 'polite' },
    h('p', { class: 'label' }, `${head.gap > 0.5 ? 'Interen op je vermogen' : 'Je houdt over'}, vanaf ${monthName(head.from)}`),
    h('p', { class: 'big' }, `${whole(Math.abs(head.gap))} per maand`),
    h('p', null, head.gap > 0.5 ? `Dat is ${whole(head.gap * 12)} per jaar${total > 0 ? `, ${pct(head.gap * 12 / total)} van je vermogen van ${whole(total)}` : ''}.` : 'Je inkomen is hoger dan je uitgaven.'),
    list.length > 1 && h('p', null, `Vanaf ${monthName(lastGap.from)}: `, h('strong', null, `${whole(Math.abs(lastGap.gap))} per maand ${lastGap.gap > 0.5 ? 'interen' : 'over'}`), '.'),
    h('ul', { class: 'lines' },
      line('Geld op bij gelijk rendement', end(steady.empty)),
      line(`Kans dat het reikt tot ${house.until} jaar`, chance(base?.enough)),
      line(`Uit te geven per maand met ${pct(CERTAINTY)} kans`, luck?.max == null ? '…' : whole(luck.max))),
    idle.length > 0 && h('p', { class: 'msg' }, `Er is nu nog geen inkomen ingevuld voor ${idle.join(' en ')}. Bij Inkomen kun je het loon tot het pensioen toevoegen.`),
    noAow.length > 0 && h('p', { class: 'msg' }, `Er is geen AOW ingevuld voor ${noAow.join(' en ')}. Daardoor kan het interen te hoog lijken.`),
    luck?.error && h('p', { class: 'msg bad' }, 'Simulatie niet mogelijk: ' + luck.error),
    h('p', { class: 'hint' }, 'Alle bedragen in koopkracht van nu. Een rekenvoorbeeld, geen voorspelling en geen advies.'))

  const every = path => path.map((v, i) => [i * 12, v]), startYear = first / 12
  const chart = card('Vermogen in de komende jaren',
    base && lineChart({
      label: 'Verwacht vermogen per jaar met bandbreedte. De cijfers staan in de tabel per jaar.', yText: hidden ? null : axisMoney, valueText: whole,
      xTicks: (_, last) => yearTicks(last, Math.round(startYear)), xText: x => x ? `${monthName(first + x)} (${ages(first + x)})` : 'Nu',
      bands: [{ klasse: 'outer', name: '80%', low: every(base.paths[0]), high: every(base.paths[2]) }],
      series: [{ klasse: 'value', name: 'Middelste uitkomst', points: every(base.paths[1]) }],
    }),
    !base && h('p', { class: 'hint' }, 'Bezig met rekenen…'),
    h('p', { class: 'hint' }, `2.000 simulaties met ${percent(rate)} rendement en ${percent(sigma)} schommeling per jaar${mixed ? `, bij ${pct(m.mix.shares, 0)} aandelen en ${pct(1 - m.mix.shares, 0)} obligaties` : ''}${o.plan ? `, in ${glide.until - glide.from + 1} jaar naar ${pct(glide.later, 0)} aandelen` : ''}. Slechte jaren aan het begin tellen extra zwaar, omdat je dan moet verkopen als de koers laag staat.`),
    short && h('p', { class: 'msg' }, `De schommeling komt uit maar ${m.past.vol.months} maanden van jezelf. De echte onzekerheid is waarschijnlijk groter. Stel bij Groei een hogere schommeling in, bijvoorbeeld 15%, om dat te zien.`))

  const periods = card('Inkomen en uitgaven per periode', h('div', { id: 'pen-phases' }, list.map(p => [
    h('h3', null, `${monthName(p.from)} t/m ${monthName(p.to)}`),
    h('ul', { class: 'lines' }, line('Netto inkomen per maand', whole(p.income)), line('Uitgaven per maand', whole(p.spend)), line(...gapText(p)), line('Per jaar', whole(Math.abs(p.gap) * 12)))])),
  h('p', { class: 'hint' }, 'Netto inkomen na inkomstenbelasting en zorgbijdrage, bij het begin van de periode en omgerekend naar een vol jaar. Vakantiegeld is over het jaar verdeeld. Box 3 en eenmalige uitgaven staan in de tabel per jaar.'))

  const table = (id, heads, rows) => h('table', { id, class: 'compare' }, h('thead', null, h('tr', null, heads.map(t => h('th', { scope: 'col' }, t)))),
    h('tbody', null, rows.map(([name, ...cells]) => h('tr', null, h('th', { scope: 'row' }, name), cells.map(c => h('td', null, c))))))
  const margins = levels.length > 1 && card('Als je uitgaven anders zijn',
    table('pen-margins', ['Uitgaven', 'Per maand', 'Geld op', 'Kans'], levels.map(([name, k], i) =>
      [name, whole(spend * k), end(steadyPath(flow, spend * k, wealth, o).empty).replace('niet vóór', 'na'), chance(luck?.all?.[i].enough)])),
    h('p', { class: 'hint' }, `Kans = in hoeveel simulaties het geld reikt tot de jongste ${house.until} is.`))
  const perYear = card('Per jaar',
    fold('penyears', 'Toon de tabel per jaar',
      table('pen-years', ['Jaar', 'Inkomen', 'Uitgaven', 'Box 3', 'Vermogen'], steady.years.map(y => [String(y.year), whole(y.income), whole(y.spend), whole(y.tax), whole(y.end)])),
      h('p', { class: 'hint' }, 'Bij een gelijkblijvend rendement. Uitgaven met eenmalige uitgaven erbij. Het eerste en laatste jaar kunnen korter zijn.')),
    fold('penhow', 'Hoe is dit berekend?',
      h('p', { class: 'hint' }, 'Een tekort gaat eerst van je betaalrekening, dan van je spaargeld en pas daarna van je beleggingen. Wat overblijft gaat naar je spaargeld. De maandinleg bij Groei telt hier niet mee. De waarde van je huis telt niet mee, want daar kun je niet zomaar van leven.'),
      h('p', { class: 'hint' }, `Inkomstenbelasting met de cijfers van ${INCOME_TAX.year} (Belastingdienst, peildatum ${INCOME_TAX.peildatum}); de bedragen stijgen mee met de inflatie. Niet meegerekend: hypotheekrenteaftrek, eigenwoningforfait, toeslagen, andere aftrekposten en het effect van box 3-inkomen op je heffingskortingen.`),
      h('p', { class: 'hint' }, 'Box 3 met de instellingen van Groei. Die bedragen stijgen niet mee, dus de belasting is op lange termijn eerder te hoog dan te laag. Vanaf het nieuwe stelsel betaal je bij verkoop over de koerswinst; verlies wordt niet verrekend met latere jaren.')))
  // dezelfde toekomst met een andere verdeling, zodat zichtbaar is wat minder schommeling kost
  const span = Math.min(20, Math.floor(months / 12)), current = mixed ? Math.round(m.mix.shares * 100) : null
  const parts = [...new Set([100, 80, 60, 40, 20, ...(current === null ? [] : [current])])].sort((x, y) => y - x)
  const other = wealth.invest > 0 && base ? simulation(app, 'mix' + JSON.stringify([house, first, inflation, wealth, o, m.mix.used, app.ui.run, 'vast']), () => ({
    rows: parts.map(p => { const b = blend(p / 100, m.mix.used), r = randomPaths(flow, spend, wealth, { ...o, plan: null, rate: b.rate, sigma: b.sigma }, { seed: app.ui.run, n: 1000 }); return [p, r.enough, ...r.paths.map(x => x[span])] }),
  })) : null
  const top = Math.max(0, ...(other?.rows ?? []).flatMap(r => r.slice(2))), unit = top >= 1e6 ? 1e4 : top >= 1e4 ? 1e3 : 1
  const shortMoney = v => hidden ? app.money(v) : axisMoney(Math.round(v / unit) * unit, top).replaceAll(' ', '\u00a0')
  const mixes = wealth.invest > 0 && card('Als je beleggingen anders verdeeld zijn',
    other?.rows ? h('table', { id: 'pen-mixes', class: 'compare' }, h('thead', null, h('tr', null, ['Aandelen', 'Kans', 'Slecht', 'Midden', 'Goed'].map(t => h('th', { scope: 'col' }, t)))),
      h('tbody', null, other.rows.map(([p, enough, ...paths]) => h('tr', { class: p === current ? 'now' : '' }, h('th', { scope: 'row' }, `${p}%${p === current ? ' (nu)' : ''}`), h('td', null, pct(enough, 0)), paths.map(v => h('td', null, shortMoney(v)))))))
      : h('p', { class: 'hint' }, other?.error ? 'Simulatie niet mogelijk: ' + other.error : 'Bezig met rekenen…'),
    h('p', { class: 'hint' }, `Vermogen na ${span} jaar in koopkracht van nu; slecht en goed = 1 op de 10 is nog lager of hoger. Minder aandelen maakt de verschillen kleiner. Is het geld krap, dan kan de kans juist dalen, omdat je het rendement nodig hebt. Geen advies.`))

  const gliding = wealth.invest > 0 && glideCard(app, ui, { base: base0, flow, spend, steady, ready: !!base })

  return [review, result, chart, mixes, gliding, periods, margins, perYear, inputs]
}
