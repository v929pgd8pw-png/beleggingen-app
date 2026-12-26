/** Schenkdoelen in het onderdeel Schenken: doel invullen, manieren vergelijken en er een kiezen. */
import { h, card, button } from '../dom.js'
import { parseAmount, num, toInput } from '../format.js'
import { field, form, submit, message, draft, forget } from '../ui.js'
import { GIFT } from '../rules.js'
import { GIFT_LIMITS } from '../gift.js'
import { GOAL_LIMITS, PURPOSES, resolveGoals } from '../goals.js'
import { select } from './pension.js'

const change = (app, patch) => app.update(d => ({ ...d, goals: patch(d.goals ?? []) }))
const euro = n => `€\u00a0${num(n)}`
export const resolved = (app, s, g) => resolveGoals(app.data.goals ?? [], g, s.e.kids, s.startYear, s.inflation)

const NAMES = {
  lump: y => `Alles in ${y}`, 'lump-raised': y => `Alles in ${y}, met eenmalige vrijstelling`,
  spread: () => 'Elk jaar een deel', 'spread-raised': () => 'Elk jaar een deel, met eenmalige vrijstelling',
}

async function saveGoal(app, s) {
  const bad = text => app.say('goal', text, true), id = app.ui.goal, name = draft(app, 'goal.name').trim().slice(0, GOAL_LIMITS.name)
  const amount = parseAmount(draft(app, 'goal.amount')), year = Number(draft(app, 'goal.year')), text = draft(app, 'goal.born').trim(), born = text ? Number(text) : null
  if (!name) return bad('Geef het doel een naam.')
  if (amount.error || !(amount.value > 0) || amount.value > GIFT_LIMITS.amount) return bad(`Bedrag: ${amount.error ?? 'kies een bedrag groter dan nul.'}`)
  if (!Number.isInteger(year) || year < s.startYear || year > s.startYear + 60) return bad(`Kies een doeljaar vanaf ${s.startYear}.`)
  if (born !== null && (!Number.isInteger(born) || born < 1900 || born > s.startYear)) return bad('Vul het geboortejaar in met vier cijfers, of laat het leeg.')
  if (!id && app.data.goals.length >= GOAL_LIMITS.goals) return bad('Er passen niet meer doelen bij.')
  const item = {
    id: id ?? crypto.randomUUID(), name, child: Math.min(s.e.kids - 1, Number(draft(app, 'goal.child', '0'))), amount: amount.value, year,
    purpose: draft(app, 'goal.purpose', 'free'), born, used: draft(app, 'goal.used', 'no') === 'yes', method: null,
  }
  if (!await change(app, list => id ? list.map(x => x.id === id ? item : x) : [...list, item])) return
  forget(app, 'goal.')
  app.ui.goal = null
  app.say('goal', 'Doel bewaard.')
}

function goalView(app, x, { whole }) {
  const { goal, problem, options, chosen, free, blocked } = x
  const edit = () => {
    app.ui.goal = goal.id
    Object.assign(app.ui.drafts, { 'goal.name': goal.name, 'goal.child': String(goal.child), 'goal.amount': app.state.meta.hide ? '' : toInput(goal.amount), 'goal.year': String(goal.year), 'goal.purpose': goal.purpose, 'goal.born': goal.born ? String(goal.born) : '', 'goal.used': goal.used ? 'yes' : 'no' })
    app.refresh()
    document.getElementById('f-goal-amount')?.focus()
  }
  const remove = () => { if (app.ui.goal === goal.id) { app.ui.goal = null; forget(app, 'goal.') } return change(app, list => list.filter(y => y.id !== goal.id)) }
  const pick = id => change(app, list => list.map(y => y.id === goal.id ? { ...y, method: id } : y))
  const head = [h('h3', null, `${goal.name} (kind ${goal.child + 1})`), h('p', null, `${whole(goal.amount)} overhouden in ${goal.year}.`)]
  const tools = h('div', { class: 'row' }, button('Wijzig', edit, '', { 'aria-label': `Wijzig doel ${goal.name}` }), button('Wis', remove, '', { 'aria-label': `Wis doel ${goal.name}` }))
  if (problem) return h('div', { class: 'goal' }, head, h('p', { class: 'msg' }, problem), tools)
  const best = options[0], worst = options.reduce((a, b) => b.tax > a.tax ? b : a), raised = chosen.pays.find(p => p.raised), group = []
  for (const p of chosen.pays) { const last = group.at(-1); if (last && !p.raised && !last.raised && Math.abs(last.amount - p.amount) < 1 && last.to === p.year - 1) last.to = p.year; else group.push({ ...p, to: p.year }) }
  return h('div', { class: 'goal' }, head,
    h('table', { class: 'compare' }, h('thead', null, h('tr', null, ['Manier', 'Schenken', 'Belasting'].map(t => h('th', { scope: 'col' }, t)))),
      h('tbody', null, options.map(o => h('tr', { class: o === chosen ? 'now' : '' }, h('th', { scope: 'row' }, NAMES[o.id](goal.year) + (o === chosen ? ' (gekozen)' : '')), h('td', null, whole(o.total)), h('td', null, whole(o.tax)))))),
    worst.tax - best.tax > 0.5 && h('p', { class: 'msg' }, `Minste belasting: ${NAMES[best.id](goal.year).toLowerCase()}. Dat scheelt ${whole(worst.tax - best.tax)} met de duurste manier.`),
    free && h('p', { class: 'hint' }, `Helemaal zonder schenkbelasting kan dit vanaf ${free}, als je nu begint.`),
    h('ul', { class: 'lines' }, group.map(p => h('li', null, h('span', null, `${p.to > p.year ? `Elk jaar ${p.year} t/m ${p.to}` : p.year}${p.raised ? ' · eenmalige vrijstelling' : ''}`), h('strong', null, whole(p.amount))))),
    raised && h('p', { class: 'hint' }, `Doe in ${raised.year + 1} vóór 1 maart aangifte schenkbelasting; zonder aangifte geldt de hogere vrijstelling niet.${raised.raised === 'study' ? ' Voor een studie is ook een notariële akte nodig.' : ''}`),
    !blocked && !goal.used && goal.born == null && h('p', { class: 'hint' }, 'Vul het geboortejaar in om ook de eenmalige hogere vrijstelling te vergelijken.'),
    blocked && h('p', { class: 'hint' }, 'De eenmalige vrijstelling van dit kind is al gebruikt in een ander doel of bij het vaste bedrag.'),
    h('div', { class: 'field' }, h('label', { for: `goal-way-${goal.id}` }, `Manier voor ${goal.name}`),
      h('select', { id: `goal-way-${goal.id}`, value: options.some(o => o.id === goal.method) ? goal.method : '', onchange: e => pick(e.target.value || null) },
        [['', 'Steeds de minste belasting'], ...options.map(o => [o.id, NAMES[o.id](goal.year)])].map(([v, text]) => h('option', { value: v }, text)))),
    tools)
}

export function goalsCard(app, s, plan, ui) {
  const editing = (app.data.goals ?? []).some(x => x.id === app.ui.goal), kids = s.e.kids
  const stop = () => { app.ui.goal = null; forget(app, 'goal.'); app.refresh() }
  return card('Schenkdoelen: zo min mogelijk belasting',
    h('p', null, 'Voor een huis, verbouwing of studie. De app vergelijkt de manieren van schenken en kiest die met de minste schenkbelasting.'),
    h('div', { id: 'gif-goals' }, plan.map(x => goalView(app, x, ui))),
    h('h3', null, editing ? 'Doel wijzigen' : 'Doel toevoegen'),
    form(() => saveGoal(app, s),
      field(app, 'goal.name', 'Doel', { maxlength: GOAL_LIMITS.name, hint: 'Bijvoorbeeld eerste huis.' }),
      kids > 1 && select(app, 'goal.child', 'Voor welk kind', '0', Array.from({ length: kids }, (_, i) => [String(i), `Kind ${i + 1}`])),
      field(app, 'goal.amount', 'Bedrag dat het kind overhoudt (euro)', { decimal: true, maxlength: 20, hint: 'Na schenkbelasting, in koopkracht van nu.' }),
      field(app, 'goal.year', 'Nodig in jaar', { decimal: true, maxlength: 4 }),
      select(app, 'goal.purpose', 'Waarvoor', 'free', Object.entries(PURPOSES)),
      field(app, 'goal.born', 'Geboortejaar van het kind (mag leeg)', { decimal: true, maxlength: 4, hint: 'Voor de eenmalige vrijstelling: 18 tot 40 jaar. In het jaar dat het kind 40 wordt, kan het alleen tot en met de verjaardag; dat telt de app niet mee. Is de partner jonger dan 40, vul dan diens geboortejaar in.' }),
      select(app, 'goal.used', 'Eenmalige vrijstelling eerder gebruikt?', 'no', [['no', 'Nee'], ['yes', 'Ja, of dat weet ik niet']]),
      h('div', { class: 'row' }, submit(editing ? 'Wijziging bewaren' : 'Doel toevoegen'), editing && button('Annuleer', stop))),
    message(app, 'goal'),
    ui.fold('goalhow', 'Wat helpt, en wat niet?',
      h('ul', null,
        h('li', null, `Spreiden helpt: elk kalenderjaar is ${euro(GIFT.yearly)} per kind vrij (${GIFT.year}). Begin dus vroeg; december en januari zijn twee jaren.`),
        h('li', null, `De eenmalige vrijstelling is ${euro(GIFT.once)}, of ${euro(GIFT.study)} voor een dure studie. Ze komt in dat jaar in plaats van de jaarlijkse.`),
        h('li', null, 'Apart schenken door vader en moeder helpt niet: ouders tellen samen, ook na een scheiding. Een schenking aan de partner van je kind telt bij die van je kind op.'),
        h('li', null, 'Is het geld nu nodig? Lenen en later kwijtschelden kan ook. Elke kwijtschelding is dan een schenking, en zonder normale rente telt ook het rentevoordeel mee. Bespreek dit met een notaris; de app rekent dit niet door.')),
      h('p', { class: 'hint' }, 'De app gaat ervan uit dat je dit jaar nog niets anders aan dit kind hebt geschonken. Doelen worden op volgorde van invoer berekend. Geen belastingadvies.')))
}
