/** Welkom en het inlezen van bestanden: DEGIRO (CSV), Saxo (Excel) en Auréus (PDF). */
import { h, button, card } from '../dom.js'
import { date } from '../format.js'
import { filePicker, message } from '../ui.js'
import { lessCoverage, issueSummary, heldPositions } from '../model.js'
import { readFile, addFile, suggestTarget, defaultName, mergeAureus, KIND_NAMES, providerOf, cashDoubt } from '../accounts.js'
import { ImportError } from '../../import/degiro.js'
import { readHouse } from '../intake.js'
import { houseSteps, keepHouse } from './intake.js'
import { aureusPoints } from '../../engine/portfolio.js'

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const ACCEPT = '.csv,.pdf,.xlsx,' + XLSX + ',text/csv,application/pdf,text/comma-separated-values,application/vnd.ms-excel'

function installHint(app) {
  const ua = navigator.userAgent
  const ios = /iPad|iPhone|iPod/.test(ua) || navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1
  const standalone = navigator.standalone || matchMedia('(display-mode: standalone)').matches
  if (standalone || app.state.meta.hintDismissed || !(ios || /Android/.test(ua))) return null
  return card('Zet de app eerst op je beginscherm',
    ios
      ? h('p', null, 'Tik op Deel en dan op "Zet op beginscherm". Doe dit vóór je je bestand kiest: een iPhone kan gegevens wissen van sites die niet op het beginscherm staan, en de app op het beginscherm heeft een eigen opslag.')
      : h('p', null, 'Open het menu van je browser (⋮) en kies "Toevoegen aan startscherm" of "App installeren".'),
    button('Verbergen', () => app.saveMeta({ hintDismissed: true })))
}

const degiroSteps = () => [
  h('ol', null,
    h('li', null, 'Log in bij DEGIRO en zet de taal op Nederlands.'),
    h('li', null, 'Ga naar Inbox en dan Rekeningoverzicht.'),
    h('li', null, 'Kies als begindatum een dag vóór je eerste storting.'),
    h('li', null, 'Exporteer als CSV.')),
  h('p', { class: 'hint' }, 'De namen van de menu\u2019s kunnen bij DEGIRO net anders zijn.'),
]
const saxoSteps = () => [
  h('ol', null,
    h('li', null, 'Log in bij Saxo en zet de taal op Nederlands.'),
    h('li', null, 'Ga naar je rekening en open Transacties.'),
    h('li', null, 'Kies als begindatum een dag vóór je eerste storting.'),
    h('li', null, 'Exporteer naar Excel (xlsx) en bewaar het bestand ongewijzigd.')),
  h('p', { class: 'hint' }, 'De namen van de menu\u2019s kunnen bij Saxo net anders zijn.'),
]
const aureusSteps = () => [
  h('p', null, 'Gebruik de PDF "Rapportage over de periode …" die je van Auréus krijgt. Meerdere rapporten van verschillende jaren of maanden vullen elkaar aan.'),
]
const steps = () => [h('h3', null, 'DEGIRO (CSV)'), degiroSteps(), h('h3', null, 'Saxo (Excel)'), saxoSteps(), h('h3', null, 'Auréus (PDF)'), aureusSteps()]

/** Per aanbieder een eigen kaart; wat je nog niet hebt staat bovenaan. */
const PROVIDERS = [
  { kind: 'degiro', what: 'Kies je DEGIRO-bestand (CSV)', accept: '.csv,text/csv,text/comma-separated-values,application/vnd.ms-excel', steps: degiroSteps },
  { kind: 'saxo', what: 'Kies je Saxo-bestand (Excel)', accept: '.xlsx,' + XLSX, steps: saxoSteps },
  { kind: 'aureus', what: 'Kies je Auréus-rapport (PDF)', accept: '.pdf,application/pdf', steps: aureusSteps },
]
const missing = app => PROVIDERS.filter(p => !app.data.sources.some(s => providerOf(s) === p.kind))

/** Op het overzicht: laat zien dat een andere aanbieder erbij kan. */
export const addAccountCard = app => app.demo || !missing(app).length ? null : card('Heb je ook ergens anders beleggingen?',
  h('p', null, 'Voeg het bestand van een andere aanbieder toe. Dan zie je al je beleggingen samen in één totaal.'),
  h('div', { class: 'row' }, missing(app).map(p => button(`${KIND_NAMES[p.kind]} toevoegen`, () => { app.ui.wanted = p.kind; app.go('import') }))))

/** Er zijn al banksaldo's, maar nog geen beleggingen. */
export const firstFile = app => [card('Voeg je beleggingen toe', h('p', null, 'Lees een bestand van DEGIRO, Saxo of Auréus in om dit te zien.'),
  button('Bestanden inlezen', () => app.go('import'), 'primary'))]

export function welcome(app) {
  return [
    h('p', { class: 'brand' }, h('img', { src: 'icons/icon-192.png', alt: '', width: 56, height: 56 }), 'Vermogensbeheer'),
    h('h1', null, 'Je beleggingen in één overzicht'),
    h('p', null, 'Kies je bestanden van DEGIRO, Saxo of Auréus. Je ziet wat je hebt, wat het opleverde en wat je volgens jouw eigen verdeling als volgende koopt.'),
    h('p', { class: 'promise' }, 'Je bestanden blijven op dit apparaat. Niemand anders kan ze zien, ook de maker niet.'),
    h('p', { class: 'hint' }, 'Alleen als je later zelf automatische koersen aanzet, vraagt de app koersen op bij koersdiensten (zonder aantallen of bedragen). Wie dit apparaat kan ontgrendelen, kan je gegevens bekijken. De hostingpartij ziet dat de pagina bezocht wordt, niet je gegevens.'),
    installHint(app),
    h('div', { class: 'row' },
      button('Kies je bestanden', () => app.go('import'), 'primary'),
      button('Bekijk voorbeeld', () => app.startDemo()),
      button('Back-up terugzetten', () => app.go('restore'), 'link')),
    h('details', null, h('summary', null, 'Zo haal je de bestanden op'), steps()),
  ]
}

const toHouse = app => { app.ui.part = 'pension'; app.go('projection') }

async function read(app, files) {
  if (app.ui.reading) return
  app.ui.reading = true
  app.ui.pending = []
  app.say('import', 'Bezig met lezen…')
  const failed = []
  let n = 0, house = 0
  for (const file of files) {
    try {
      const bytes = new Uint8Array(await file.arrayBuffer()), own = await readHouse(bytes)
      if (own) { keepHouse(app, own); house++; continue }
      const parsed = await readFile(bytes, new Date().toISOString())
      app.ui.pending.push({ ...parsed, key: ++n, file: file.name, target: null, label: '' })
    } catch (e) {
      const text = e instanceof ImportError ? e.message : 'Dit bestand kon niet worden gelezen. Kies het Rekeningoverzicht van DEGIRO (CSV), de transacties van Saxo (Excel), de rapportage van Auréus (PDF), een pensioenoverzicht (PDF) of een ING-export (CSV).'
      failed.push(`${file.name}: ${text}`)
    }
  }
  app.ui.reading = false
  app.ui.failed = failed
  app.ui.messages = {}
  app.announce(app.ui.pending.length || house ? 'Gelezen. Controleer en bewaar.' : failed.join(' '))
  if (house && !app.ui.pending.length && !failed.length) return toHouse(app)
  app.go('import')
}

const targetOf = (app, p) => p.target ?? suggestTarget(app.data.sources, p)
const drop = (app, p) => { app.ui.pending = app.ui.pending.filter(x => x !== p) }

async function keep(app, p) {
  const target = targetOf(app, p), old = app.data.sources.find(s => s.id === target)
  if (p.kind !== 'aureus' && old) {
    const reasons = lessCoverage(old.import, p.data)
    if (reasons.length && !confirm(`${reasons.join(' ')}\nWeet je zeker dat je je oude gegevens wilt vervangen?`)) return
  }
  const first = !app.data.sources.length
  const added = addFile(app.data, p, target, p.label)
  if (added.error) return app.say('import', added.error, true)
  if (!await app.save(added.data)) return
  drop(app, p)
  if (first && !app.demo) {
    const kept = await navigator.storage?.persist?.().catch(() => false)
    app.ui.persistNote = kept
      ? 'Je browser bewaart je gegevens blijvend.'
      : 'Je browser mag de gegevens opruimen, bijvoorbeeld bij weinig ruimte. Maak daarom een back-up.'
  }
  app.autoQuotes?.()
  app.ui.wanted = null
  if (!app.ui.pending.length) return app.go('overview')
  app.say('import', 'Bewaard. Controleer het volgende bestand.')
}

const CASH_TEXT = {
  mee: 'Dit telt mee in je totale vermogen, niet in je rendement.', uit: 'Dit telt niet mee; dat heb je uitgezet bij Vermogen.',
  dubbel: 'Je hebt al een banksaldo met Saxo in de naam. Daarom telt dit niet vanzelf mee; bij Vermogen kun je het aanzetten.',
  onvolledig: 'Dit bedrag kan niet kloppen, waarschijnlijk begint het bestand na je eerste storting. Daarom telt het niet mee.',
}
function degiroFacts(app, p, old) {
  const count = type => p.data.activities.filter(a => a.type === type).length
  return [
    h('li', null, `Periode: ${date(p.data.first)} tot en met ${date(p.data.last)}`),
    h('li', null, `${count('BUY') + count('SELL')} aankopen en verkopen`),
    h('li', null, `${count('DIVIDEND')} keer dividend`),
    h('li', null, `${heldPositions({ sources: [{ kind: 'degiro', import: p.data }] }, app.today()).length} fondsen of aandelen in bezit`),
    p.cash?.length > 0 && h('li', null, `Geld op de rekening volgens dit bestand: ${app.money(p.cash.at(-1).value)} op ${date(p.cash.at(-1).date)}. ${CASH_TEXT[old?.cash && !old.cash.on ? 'uit' : old?.cash ? 'mee' : cashDoubt(app.data, p.cash) ?? 'mee']}`),
  ]
}

function aureusFacts(app, p) {
  const d = p.data, last = [...aureusPoints(d)].at(-1)
  return [
    h('li', null, `Rekening eindigend op ${d.account || 'onbekend'}, rapport van ${date(d.asOf)}`),
    last && h('li', null, `Waarde ${app.money(last[1])} op ${date(last[0])}, inclusief geld op de rekening`),
    h('li', null, `${d.positions.filter(x => !x.cash).length} posities, inhoud van ${d.contents.length} fondsen`),
    h('li', null, `Historie: ${d.years.length} ${d.years.length === 1 ? 'jaar' : 'jaren'} en ${d.months.length} ${d.months.length === 1 ? 'maand' : 'maanden'}`),
  ]
}

function preview(app, p) {
  const same = app.data.sources.filter(s => providerOf(s) === p.kind), target = targetOf(app, p)
  const old = same.find(s => s.id === target)
  const reasons = p.kind !== 'aureus' && old ? lessCoverage(old.import, p.data) : []
  const conflict = p.kind === 'aureus' && old ? mergeAureus(old, { ...p.data, id: old.id, name: old.name }).error : null
  const issues = p.kind !== 'aureus' ? issueSummary(p.data.issues) : p.data.issues.map(i => ({ serious: i.severity === 'blokkerend', text: i.message, count: 1, details: [] }))
  const id = `import-${p.key}`
  return card(`${KIND_NAMES[p.kind]}: ${p.file}`,
    h('ul', { class: 'facts' }, p.kind !== 'aureus' ? degiroFacts(app, p, old) : aureusFacts(app, p)),
    issues.length ? [h('h3', null, 'Let op'), h('ul', null, issues.map(i => h('li', { class: i.serious ? 'bad' : '' },
      `${i.text}${i.details.length ? ` (${i.count}×)` : ''}`, i.details.length > 0 && h('details', null, h('summary', null, 'Details'), i.details.map(d => h('p', { class: 'hint' }, d))))))] : h('p', null, 'Alles is goed gelezen.'),
    issues.some(i => i.serious) && h('p', { class: 'msg bad' }, 'Door de ernstige meldingen kunnen waarde en rendement niet worden berekend.'),
    h('div', { class: 'field' }, h('label', { for: id }, 'Welke rekening is dit?'),
      h('select', { id, value: target, onchange: e => { p.target = e.target.value; app.go('import') } },
        same.map(s => h('option', { value: s.id }, `Bijwerken: ${s.name}`)),
        h('option', { value: '' }, 'Nieuwe rekening'))),
    !old && h('div', { class: 'field' }, h('label', { for: id + '-name' }, 'Naam van deze rekening'),
      h('input', { id: id + '-name', maxlength: 40, value: p.label, placeholder: defaultName(app.data.sources, p), oninput: e => { p.label = e.target.value } })),
    reasons.length > 0 && h('p', { class: 'msg bad' }, `${reasons.join(' ')} Weet je zeker dat dit het goede bestand is?`),
    conflict && h('p', { class: 'msg bad' }, conflict),
    h('div', { class: 'row' },
      button('Bewaren', () => keep(app, p), 'primary', { disabled: !!conflict }),
      button('Annuleren', () => { drop(app, p); app.go('import') })))
}

export function importScreen(app) {
  if (app.demo) return card('Eigen bestand kiezen', h('p', null, 'Stop eerst het voorbeeld.'), button('Stop voorbeeld en ga verder', () => app.leaveDemo('import'), 'primary'))
  const zone = h('div', {
    class: 'drop',
    ondragover: e => { e.preventDefault(); zone.classList.add('over') },
    ondragleave: () => zone.classList.remove('over'),
    ondrop: e => { e.preventDefault(); zone.classList.remove('over'); if (e.dataTransfer.files.length) read(app, [...e.dataTransfer.files]) },
  }, filePicker(app, 'import-file', 'Of kies alles tegelijk (CSV, Excel en PDF)', ACCEPT, files => read(app, files), true),
    h('p', { class: 'hint wide-only' }, 'Of sleep de bestanden hierheen.'))
  const pending = app.ui.pending ?? []
  return [
    h('h1', null, 'Bestanden inlezen'),
    (app.ui.failed ?? []).map(t => h('p', { class: 'msg bad' }, t + (app.data.sources.length ? ' Je oude gegevens zijn niet veranderd.' : ''))),
    app.ui.intake && card('Pensioen en uitgaven', h('p', null, 'Je pensioenoverzicht of bankexport is gelezen. Controleer het bij Projectie, onderdeel Pensioen.'), button('Controleer pensioen en uitgaven', () => toHouse(app))),
    pending.length ? pending.map(p => preview(app, p)) : [
      [...PROVIDERS].sort((a, b) => (b.kind === app.ui.wanted) - (a.kind === app.ui.wanted) || missing(app).includes(b) - missing(app).includes(a)).map(p => card(KIND_NAMES[p.kind],
        p.steps(), filePicker(app, 'import-' + p.kind, p.what, p.accept, files => read(app, files), true))),
      card('Pensioen en uitgaven', h('p', null, 'Voor de pensioensimulatie bij Projectie.'), houseSteps(),
        filePicker(app, 'import-house', 'Kies je pensioenoverzicht (PDF) of ING-export (CSV)', '.pdf,.csv,application/pdf,text/csv,text/comma-separated-values,application/vnd.ms-excel', files => read(app, files), true)),
      zone],
    message(app, 'import'),
    button('Terug', () => { app.ui.pending = app.ui.failed = app.ui.wanted = null; app.go('overview') }, 'link'),
  ]
}
