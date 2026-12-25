/** Welkom en het inlezen van het DEGIRO-bestand. */
import { h, button, card } from '../dom.js'
import { date } from '../format.js'
import { filePicker, message } from '../ui.js'
import { makeImport, lessCoverage, applyImport, issueSummary, heldPositions } from '../model.js'
import { importAccount, ImportError, MAX_BYTES } from '../../import/degiro.js'

const ACCEPT = '.csv,text/csv,text/comma-separated-values,application/vnd.ms-excel'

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

const steps = () => [
  h('ol', null,
    h('li', null, 'Log in bij DEGIRO en zet de taal op Nederlands.'),
    h('li', null, 'Ga naar Inbox en dan Rekeningoverzicht.'),
    h('li', null, 'Kies als begindatum een dag vóór je eerste storting.'),
    h('li', null, 'Exporteer als CSV.')),
  h('p', { class: 'hint' }, 'De namen van de menu\u2019s kunnen bij DEGIRO net anders zijn.'),
]

export function welcome(app) {
  return [
    h('h1', null, 'Je beleggingen in één overzicht'),
    h('p', null, 'Kies het bestand dat je uit DEGIRO haalt. Je ziet wat je hebt, wat het opleverde en wat je volgens jouw eigen verdeling als volgende koopt.'),
    h('p', { class: 'promise' }, 'Je gegevens blijven op dit apparaat. Niemand anders kan ze zien, ook de maker niet.'),
    h('p', { class: 'hint' }, 'Wel goed om te weten: wie dit apparaat kan ontgrendelen, kan ze bekijken. De hostingpartij ziet dat de pagina bezocht wordt, niet je gegevens.'),
    installHint(app),
    h('div', { class: 'row' },
      button('Kies je DEGIRO-bestand', () => app.go('import'), 'primary'),
      button('Bekijk voorbeeld', () => app.startDemo()),
      button('Back-up terugzetten', () => app.go('restore'), 'link')),
    h('details', null, h('summary', null, 'Zo haal je het bestand op'), steps()),
  ]
}

async function read(app, file) {
  app.ui.pending = null
  app.ui.messages = {}
  try {
    if (file.size > MAX_BYTES) throw new ImportError('te_groot', 'Het bestand is groter dan 10 MB.')
    const result = importAccount(new TextDecoder('utf-8').decode(await file.arrayBuffer()))
    const imported = makeImport(result, new Date().toISOString())
    if (!imported.activities.length) throw new ImportError('leeg', 'In dit bestand staan geen aankopen, verkopen of dividenden. Kies als begindatum een dag vóór je eerste storting.')
    app.ui.pending = imported
    app.announce('Bestand gelezen. Controleer en bewaar.')
    app.go('import')
  } catch (e) {
    const text = e instanceof ImportError ? e.message : 'Dit bestand kon niet worden gelezen. Is het het Rekeningoverzicht als CSV?'
    app.say('import', text + (app.data.import ? ' Je oude gegevens zijn niet veranderd.' : ''), true)
  }
}

async function keep(app) {
  const next = app.ui.pending, old = app.data.import
  const reasons = lessCoverage(old, next)
  if (reasons.length && !confirm(`${reasons.join(' ')}\nWeet je zeker dat je je oude gegevens wilt vervangen?`)) return
  if (!await app.save(applyImport(app.data, next))) return
  app.ui.pending = null
  if (!old && !app.demo) {
    const kept = await navigator.storage?.persist?.().catch(() => false)
    app.ui.persistNote = kept
      ? 'Je browser bewaart je gegevens blijvend.'
      : 'Je browser mag de gegevens opruimen, bijvoorbeeld bij weinig ruimte. Maak daarom een back-up.'
  }
  app.go('overview')
}

function preview(app) {
  const p = app.ui.pending
  const count = type => p.activities.filter(a => a.type === type).length
  const reasons = lessCoverage(app.data.import, p)
  const issues = issueSummary(p.issues)
  return card('Dit staat in het bestand',
    h('ul', { class: 'facts' },
      h('li', null, `Periode: ${date(p.first)} tot en met ${date(p.last)}`),
      h('li', null, `${count('BUY') + count('SELL')} aankopen en verkopen`),
      h('li', null, `${count('DIVIDEND')} keer dividend`),
      h('li', null, `${heldPositions({ ...app.data, import: p }, app.today()).length} fondsen of aandelen in bezit`)),
    issues.length ? [h('h3', null, 'Let op'), h('ul', null, issues.map(i => h('li', { class: i.serious ? 'bad' : '' },
      `${i.text} (${i.count}×)`, h('details', null, h('summary', null, 'Details'), i.details.map(d => h('p', { class: 'hint' }, d))))))] : h('p', null, 'Alles is goed gelezen.'),
    issues.some(i => i.serious) && h('p', { class: 'msg bad' }, 'Door de ernstige meldingen kunnen waarde en rendement niet worden berekend.'),
    reasons.length > 0 && h('p', { class: 'msg bad' }, `${reasons.join(' ')} Weet je zeker dat dit het goede bestand is?`),
    h('div', { class: 'row' },
      button('Bewaren', () => keep(app), 'primary'),
      button('Annuleren', () => { app.ui.pending = null; app.go('import') })))
}

export function importScreen(app) {
  if (app.demo) return card('Eigen bestand kiezen', h('p', null, 'Stop eerst het voorbeeld.'), button('Stop voorbeeld en ga verder', () => app.leaveDemo('import'), 'primary'))
  const drop = h('div', {
    class: 'drop',
    ondragover: e => { e.preventDefault(); drop.classList.add('over') },
    ondragleave: () => drop.classList.remove('over'),
    ondrop: e => { e.preventDefault(); drop.classList.remove('over'); const f = e.dataTransfer.files[0]; if (f) read(app, f) },
  }, filePicker(app, 'degiro-file', 'Kies je DEGIRO-bestand (CSV)', ACCEPT, f => read(app, f)),
    h('p', { class: 'hint wide-only' }, 'Of sleep het bestand hierheen.'))
  return [
    h('h1', null, 'Bestand inlezen'),
    app.ui.pending ? preview(app) : [
      card('Zo haal je het bestand op', steps()),
      drop,
    ],
    message(app, 'import'),
    button('Terug', () => app.go('overview'), 'link'),
  ]
}
