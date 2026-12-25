/** Mijn verdeling: eigen groepen en percentages, en de volgende aankoop volgens die verdeling. */
import { h, button, card } from '../dom.js'
import { parseAmount, validIsin, pct, num, date, toInput } from '../format.js'
import { field, form, submit, message, draft, forget } from '../ui.js'
import { quoteLink, quoteHelp } from '../quotes.js'
import { purchase, splitEvenly, fundNames, heldPositions, managedPositions, latestPrice, outdatedPrices, putPrice, blockedSources } from '../model.js'
import { companiesView } from './companies.js'
import { validateGroups } from '../../engine/allocation.js'

const DISCLAIMER = 'Dit rekent jouw eigen percentages door. Het is geen beleggingsadvies.'
const newId = () => crypto.randomUUID()

const startEdit = (app, step = 1) => {
  app.ui.editor = {
    step, exclude: [...app.data.exclude],
    groups: app.data.groups.map(g => ({ ...g, isins: [...g.isins], pct: toInput(g.streef) })),
  }
  app.go('groups')
}

/** Honderdsten procent, of null bij onduidelijke invoer. */
const hundredths = text => {
  if (!String(text).trim()) return 0
  const n = parseAmount(text)
  return n.error || Math.abs(n.value * 100 - Math.round(n.value * 100)) > 1e-6 ? null : Math.round(n.value * 100)
}

/** Alle fondsen die je kunt indelen: in bezit, zelf toegevoegd of al in een groep. */
function fundList(app, editor) {
  const names = fundNames(app.data)
  const isins = new Set([...heldPositions(app.data, app.today()).map(p => p.isin), ...managedPositions(app.data).map(p => p.isin), ...app.data.funds.map(f => f.isin), ...editor.groups.flatMap(g => g.isins)])
  return [...isins].map(isin => ({ isin, name: names.get(isin) || isin }))
}

function ownGroups(app, editor) {
  if (editor.groups.length && !confirm('Je huidige groepen worden vervangen. Doorgaan?')) return
  const names = fundNames(app.data)
  const positions = [...heldPositions(app.data, app.today()), ...managedPositions(app.data)].filter(p => !editor.exclude.includes(p.isin))
  if (positions.length > 20) return app.say('editor', 'Je hebt meer dan 20 fondsen. Maak zelf groepen.', true)
  editor.groups = positions.map(p => ({ id: newId(), naam: (names.get(p.isin) || p.isin).slice(0, 40), pct: '', isins: [p.isin], voorkeur: p.isin }))
  editor.step = 3
  app.go('groups')
}

async function addFund(app, editor) {
  const isin = draft(app, 'fund.isin').toUpperCase().replace(/\s/g, ''), name = draft(app, 'fund.name').trim()
  const price = parseAmount(draft(app, 'fund.price'))
  const problem = !validIsin(isin) ? 'Deze ISIN-code klopt niet. Het zijn 12 tekens; neem hem precies over.'
    : fundNames(app.data).has(isin) ? 'Dit fonds staat al in de lijst.'
    : !name ? 'Vul een naam in.'
    : price.error || !(price.value > 0) ? `Koers: ${price.error ?? 'moet hoger dan 0 zijn.'}` : ''
  if (problem) return app.say('fund', problem, true)
  const data = putPrice({ ...app.data, funds: [...app.data.funds, { isin, name: name.slice(0, 100) }] }, isin, app.today(), price.value)
  if (await app.save(data)) {
    forget(app, 'fund.')
    app.say('fund', `${name} toegevoegd. Kies hierboven in welke groep het hoort.`)
  }
}

function stepNames(app, editor) {
  return card('Maak je groepen',
    h('p', null, 'Bijvoorbeeld een groep per soort belegging. Je kiest zelf de namen.'),
    editor.groups.map((g, i) => h('div', { class: 'row end' },
      h('div', { class: 'field grow' }, h('label', { for: 'g-' + g.id }, `Naam van groep ${i + 1}`),
        h('input', { id: 'g-' + g.id, maxlength: 40, value: g.naam, oninput: e => { g.naam = e.target.value } })),
      button('Wis', () => {
        if (!confirm(`Groep "${g.naam || i + 1}" verwijderen? De fondsen erin zijn daarna niet meer ingedeeld.`)) return
        editor.groups.splice(i, 1)
        app.go('groups')
      }, '', { 'aria-label': `Verwijder groep ${g.naam || i + 1}` }))),
    h('div', { class: 'row' },
      editor.groups.length < 20 && button('Groep toevoegen', () => { editor.groups.push({ id: newId(), naam: '', pct: '', isins: [], voorkeur: '' }); app.go('groups') }),
      button('Elke positie een eigen groep', () => ownGroups(app, editor))))
}

function stepAssign(app, editor) {
  const funds = fundList(app, editor)
  const assign = (isin, target) => {
    for (const g of editor.groups) {
      g.isins = g.isins.filter(x => x !== isin)
      if (g.voorkeur === isin) g.voorkeur = ''
    }
    editor.exclude = editor.exclude.filter(x => x !== isin)
    if (target === 'skip') editor.exclude.push(isin)
    else editor.groups.find(g => g.id === target)?.isins.push(isin)
    app.go('groups')
  }
  const names = fundNames(app.data)
  return [
    card('Deel je fondsen in',
      funds.map(f => {
        const current = editor.exclude.includes(f.isin) ? 'skip' : editor.groups.find(g => g.isins.includes(f.isin))?.id ?? ''
        return h('div', { class: 'field' }, h('label', { for: 'a-' + f.isin }, f.name),
          h('select', { id: 'a-' + f.isin, value: current, onchange: e => assign(f.isin, e.target.value) },
            h('option', { value: '' }, 'Nog niet ingedeeld'),
            editor.groups.map((g, i) => h('option', { value: g.id }, g.naam || `Groep ${i + 1}`)),
            h('option', { value: 'skip' }, 'Niet meetellen')))
      }),
      editor.groups.filter(g => g.isins.length > 1).map(g => h('div', { class: 'field' },
        h('label', { for: 'v-' + g.id }, `Welk fonds koop je in "${g.naam}"?`),
        h('select', { id: 'v-' + g.id, value: g.voorkeur, onchange: e => { g.voorkeur = e.target.value } },
          h('option', { value: '' }, 'Kies ik later zelf'),
          g.isins.map(x => h('option', { value: x }, names.get(x) || x)))))),
    card('Fonds dat je nog niet hebt',
      form(() => addFund(app, editor),
        field(app, 'fund.isin', 'ISIN-code', { maxlength: 14, autocapitalize: 'characters' }),
        field(app, 'fund.name', 'Naam', { maxlength: 100 }),
        field(app, 'fund.price', 'Koers vandaag in euro', { decimal: true }),
        submit('Fonds toevoegen')),
      message(app, 'fund')),
  ]
}

function stepWeights(app, editor) {
  const counter = h('p', { class: 'counter', role: 'status' }), save = button('Verdeling bewaren', () => saveGroups(app, editor), 'primary')
  const count = () => {
    const values = editor.groups.map(g => hundredths(g.pct))
    const bad = values.includes(null)
    const left = 10000 - values.reduce((s, v) => s + (v ?? 0), 0)
    counter.textContent = bad ? 'Gebruik getallen met hooguit 2 cijfers achter de komma.'
      : left === 0 ? 'Precies 100%.' : left > 0 ? `Nog ${num(left / 100)}% te verdelen.` : `${num(-left / 100)}% te veel.`
    save.disabled = bad || left !== 0 || !editor.groups.length
  }
  const card_ = card('Hoeveel procent per groep?',
    editor.groups.map((g, i) => h('div', { class: 'field' }, h('label', { for: 'p-' + g.id }, `${g.naam || `Groep ${i + 1}`} (%)`),
      h('input', { id: 'p-' + g.id, inputmode: 'decimal', value: g.pct, oninput: e => { g.pct = e.target.value; count() } }))),
    counter,
    h('div', { class: 'row' },
      button('Verdeel gelijk', () => {
        splitEvenly(editor.groups.length).forEach((v, i) => { editor.groups[i].pct = toInput(v) })
        app.go('groups')
      }, '', { disabled: !editor.groups.length }),
      save))
  count()
  return card_
}

async function saveGroups(app, editor) {
  const groups = editor.groups.map(({ pct: text, ...g }) => ({
    ...g, naam: g.naam.trim(), streef: hundredths(text) / 100,
    voorkeur: g.isins.includes(g.voorkeur) ? g.voorkeur : '',
  }))
  const errors = validateGroups(groups, editor.exclude)
  if (errors.length) return app.say('editor', errors.join(' '), true)
  if (await app.save({ ...app.data, groups, exclude: editor.exclude })) {
    app.ui.editor = null
    app.go('groups')
  }
}

function editorView(app) {
  const editor = app.ui.editor
  const step = n => { editor.step = n; app.go('groups') }
  return [
    h('h1', null, 'Mijn verdeling instellen'),
    h('div', { class: 'steps' }, ['Groepen', 'Indelen', 'Percentages'].map((label, i) =>
      button(`${i + 1}. ${label}`, () => step(i + 1), '', { 'aria-current': editor.step === i + 1 ? 'step' : null }))),
    [stepNames, stepAssign, stepWeights][editor.step - 1](app, editor),
    message(app, 'editor'),
    h('div', { class: 'row' },
      editor.step > 1 && button('Vorige', () => step(editor.step - 1)),
      editor.step < 3 && button('Volgende', () => step(editor.step + 1), 'primary'),
      button('Annuleren', () => { app.ui.editor = null; app.go('groups') }, 'link')),
  ]
}

const bar = (label, share, kind) => {
  const fill = h('span', { class: 'fill ' + kind })
  fill.style.width = `${Math.min(100, (share ?? 0) * 100)}%`
  return h('div', { class: 'bar' }, h('span', null, label), h('span', { class: 'track', 'aria-hidden': 'true' }, fill), h('span', { class: 'right' }, share == null ? '–' : pct(share)))
}

function result(app, r) {
  const names = fundNames(app.data)
  const name = isin => names.get(isin) || isin
  if (r.status === 'ongeldige instellingen') return card(null, r.errors.map(e => h('p', { class: 'msg bad' }, e)))
  if (r.status === 'waarde onbekend') return card(null, h('p', null, 'Van een fonds is nog geen koers bekend. Vul die hieronder in.'))
  const buys = r.groups.filter(g => g.buyAmount > 0).sort((a, b) => (b.id === r.top) - (a.id === r.top))
  const why = g => `${g.naam} zit onder jouw percentage: nu ${g.now == null ? '0%' : pct(g.now)}, jouw doel ${pct(g.target)}.`
  return [
    h('section', { class: 'card hero' },
      h('h2', null, 'Volgende aankoop volgens jouw verdeling'),
      r.withoutPrice.length > 0 && h('p', { class: 'msg' }, 'Let op: niet alle koersen zijn van deze week. Werk ze bij voor een nauwkeurige uitkomst.'),
      buys.length ? buys.map(g => h('div', { class: 'buy' },
        h('p', { class: g.units ? 'big' : 'label' }, g.units
          ? `${num(g.units)} × ${name(g.isin)}, ongeveer ${app.money(g.buyAmount)}`
          : `Ongeveer ${app.money(g.buyAmount)} voor ${g.naam}`),
        !g.units && g.reason && h('p', null, g.reason),
        h('p', { class: 'hint' }, why(g))))
        : h('p', { class: 'big' }, 'Nu niets te kopen'),
      r.groups.filter(g => !g.buyAmount && g.reason).map(g => h('p', { class: 'hint' }, `${g.naam}: ${g.reason}`)),
      h('p', null, `Blijft over: ${app.money(r.leftover)}`),
      h('p', { class: 'hint' }, 'De echte koers kan bij het kopen anders zijn. Kosten van de order zijn niet meegerekend.')),
    card('Per groep', r.groups.map(g => h('div', { class: 'group' }, h('h3', null, g.naam),
      bar('Nu', g.now, 'now'), bar('Doel', g.target, 'target'), bar('Daarna', g.after, 'after')))),
  ]
}

async function savePrice(app, isin) {
  const price = parseAmount(draft(app, 'quick.' + isin))
  if (price.error || !(price.value > 0)) return app.say('quick', price.error ?? 'De koers moet hoger dan 0 zijn.', true)
  if (await app.save(putPrice(app.data, isin, app.today(), price.value))) {
    forget(app, 'quick.')
    app.say('quick', 'Koers bewaard.')
  }
}

const tabs = app => h('div', { class: 'choice', role: 'group', 'aria-label': 'Onderdeel' },
  [['verdeling', 'Verdeling'], ['bedrijven', 'Bedrijven']].map(([id, label]) =>
    button(label, () => { app.ui.sub = id; app.refresh() }, '', { id: 'sub-' + id, 'aria-pressed': String((app.ui.sub ?? 'verdeling') === id) })))

export function groupsScreen(app) {
  if (app.ui.editor) return editorView(app)
  const head = [h('h1', null, 'Mijn verdeling'), tabs(app)]
  if (app.ui.sub === 'bedrijven') return [...head, companiesView(app)]
  if (!app.data.groups.length) return [
    head,
    card(null, h('p', null, 'Stel zelf in hoe je je geld wilt verdelen, in 3 stappen. Daarna zie je wat je volgens die verdeling als volgende koopt.'),
      button('Verdeling instellen', () => startEdit(app), 'primary')),
    h('p', { class: 'hint' }, DISCLAIMER),
  ]
  const today = app.today(), saved = app.data.invest, names = fundNames(app.data)
  const read = () => {
    const inlegText = draft(app, 'buy.inleg', saved.inleg), minText = draft(app, 'buy.min', saved.minOrder)
    return { inlegText, minText, inleg: parseAmount(inlegText), min: minText.trim() ? parseAmount(minText) : { value: 0 } }
  }
  const { inlegText, inleg, min } = read()
  const blocked = blockedSources(app.data).length > 0
  const r = blocked ? null : purchase(app.data, today, inleg.value ?? 0, min.value ?? 0)
  const outdated = outdatedPrices(app.data, today)
  const held = heldPositions(app.data, today).map(p => p.isin)
  const managed = new Set(managedPositions(app.data).map(p => p.isin))
  const needPrice = [...new Set([...held, ...app.data.groups.map(g => g.voorkeur || (g.isins.length === 1 ? g.isins[0] : '')).filter(Boolean)])]
    .filter(isin => !isin.startsWith('a:') && !app.data.exclude.includes(isin) && !latestPrice(app.data, isin, today)?.fresh)
  const unassigned = [...held, ...managed].filter(isin => !app.data.exclude.includes(isin) && !app.data.groups.some(g => g.isins.includes(isin)))
  const calculate = async () => {
    const { inlegText, minText, inleg, min } = read() // opnieuw: er is getypt sinds het tekenen
    const problem = inleg.error ? `Bedrag: ${inleg.error}` : min.error ? `Kleinste order: ${min.error}` : ''
    if (problem) return app.say('buy', problem, true)
    if (await app.save({ ...app.data, invest: { inleg: inlegText.slice(0, 20), minOrder: minText.slice(0, 20) } })) {
      forget(app, 'buy.')
      app.ui.messages = {}
      app.go('groups')
      app.announce('Berekend. Zie de volgende aankoop.')
    }
  }
  return [
    head,
    managed.size > 0 && h('p', { class: 'hint' }, 'Fondsen van je vermogensbeheerder tellen mee, maar worden niet als aankoop voorgesteld. Geld op die rekening telt niet mee.'),
    card(null,
      form(calculate,
        field(app, 'buy.inleg', 'Bedrag dat je wilt beleggen (euro)', { decimal: true, fallback: saved.inleg }),
        field(app, 'buy.min', 'Kleinste order die je wilt doen (euro, mag leeg)', { decimal: true, fallback: saved.minOrder }),
        submit('Bereken')),
      message(app, 'buy')),
    needPrice.length > 0 && card('Koersen ontbreken of zijn oud',
      h('p', null, 'Vul de koers van vandaag in, dan klopt de berekening.'),
      quoteHelp(app),
      needPrice.map(isin => {
        const last = latestPrice(app.data, isin, today)
        return form(() => savePrice(app, isin),
          field(app, 'quick.' + isin, `Koers ${names.get(isin) || isin} in euro`, { decimal: true, hint: last ? `Laatst bekend: ${app.money(last.price)} op ${date(last.date)}` : 'Nog geen koers bekend.' }),
          h('div', { class: 'row' }, submit('Bewaar koers'), quoteLink(app, isin, names.get(isin) || isin)))
      }),
      message(app, 'quick')),
    blocked ? card(null, h('p', { class: 'msg bad' }, 'Je bestand heeft meldingen waardoor de aantallen niet zeker zijn. Daarom rekenen we geen aankoop uit.'))
      : outdated.length ? card('Eerst koersen bijwerken', h('p', null, `Van ${outdated.length} ${outdated.length === 1 ? 'fonds is' : 'fondsen is'} de koers ouder dan een maand of onbekend. Zonder recente koersen klopt je verdeling niet. Daarom rekenen we nog geen aankoop uit.`))
      : inlegText.trim() && !inleg.error && !min.error ? h('div', { 'aria-live': 'polite' }, result(app, r)) : null,
    unassigned.length > 0 && card('Niet ingedeeld',
      h('p', null, `Deze tellen niet mee: ${unassigned.map(x => names.get(x) || x).join(', ')}.`),
      button('Indelen', () => startEdit(app, 2))),
    button('Verdeling aanpassen', () => startEdit(app)),
    h('p', { class: 'hint' }, DISCLAIMER),
  ]
}
