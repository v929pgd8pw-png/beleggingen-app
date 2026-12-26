/** Meer: import, bijwerken, back-up, privacy en alles wissen. */
import { h, button, card } from '../dom.js'
import { date, localDate } from '../format.js'
import { field, form, submit, message, draft, forget, filePicker } from '../ui.js'
import { renameSource, removeSource, KIND_NAMES, providerOf } from '../accounts.js'
import { createBackup, readBackup, readHeader, MAX_BACKUP_BYTES, MIN_PASSWORD } from '../../storage/backup.js'

async function makeBackup(app) {
  const password = draft(app, 'backup.a')
  if (password.length < MIN_PASSWORD) return app.say('backup', `Kies een wachtwoord van minstens ${MIN_PASSWORD} tekens.`, true)
  if (password !== draft(app, 'backup.b')) return app.say('backup', 'De twee wachtwoorden zijn niet gelijk.', true)
  app.say('backup', 'Back-up wordt gemaakt…')
  const text = await createBackup(app.data, password)
  const name = `beleggingen-backup-${localDate()}.json`
  forget(app, 'backup.')
  app.ui.backupFile = new File([text], name, { type: 'application/json' })
  app.say('backup', 'De back-up staat klaar. Tik op "Bewaar het bestand".')
}

/** Aparte tik: delen mag op telefoons alleen direct na een aanraking. */
async function saveBackup(app) {
  const file = app.ui.backupFile, name = file.name
  let shared = false
  if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); shared = true }
    catch (e) { if (e.name === 'AbortError') return app.say('backup', 'Nog niet bewaard.', true) }
  }
  if (!shared) {
    const url = URL.createObjectURL(file)
    const link = h('a', { href: url, download: name })
    document.body.append(link)
    link.click()
    link.remove()
    setTimeout(() => URL.revokeObjectURL(url), 60000)
  }
  app.ui.backupFile = null
  await app.saveMeta({ backupAt: new Date().toISOString() })
  app.say('backup', `Back-up ${name} bewaard. Houd het bestand en je wachtwoord goed bij.`)
}

async function chooseBackup(app, file) {
  app.ui.restore = null
  try {
    if (file.size > MAX_BACKUP_BYTES) return app.say('restore', 'Dit bestand is te groot om een back-up te zijn.', true)
    const text = await file.text()
    readHeader(text)
    app.ui.restore = { text, name: file.name }
    app.say('restore', 'Vul het wachtwoord van deze back-up in.')
  } catch (e) { app.say('restore', e.message, true) }
}

async function openBackup(app) {
  const pending = app.ui.restore
  app.say('restore', 'Back-up wordt geopend…')
  try {
    pending.data = await readBackup(pending.text, draft(app, 'restore.password'))
    app.say('restore', 'Back-up geopend. Controleer en zet terug.')
  } catch (e) { app.say('restore', e.message, true) }
}

async function applyRestore(app) {
  if ((app.data.sources.length || app.data.bank?.length) && !confirm('Je huidige gegevens worden vervangen door de back-up. Doorgaan?')) return
  if (!await app.save(app.ui.restore.data, { backupAt: new Date().toISOString() })) return
  navigator.storage?.persist?.().catch(() => {})
  app.ui.restore = app.ui.editor = app.ui.pending = app.ui.failed = null
  app.ui.drafts = {}
  app.go('overview')
}

function restoreCard(app) {
  if (app.demo) return null
  const pending = app.ui.restore, data = pending?.data
  return card('Back-up terugzetten',
    filePicker(app, 'backup-file', pending ? `Gekozen: ${pending.name}. Kies een ander bestand` : 'Kies je back-upbestand', '.json,application/json', f => chooseBackup(app, f)),
    pending && !data && form(() => openBackup(app),
      field(app, 'restore.password', 'Wachtwoord van de back-up', { type: 'password', autocomplete: 'current-password' }),
      submit('Openen')),
    data && [
      h('ul', { class: 'facts' },
        data.sources.length ? data.sources.map(s => h('li', null, s.kind === 'degiro'
          ? `${s.name}: transacties van ${date(s.import.first)} tot en met ${date(s.import.last)}` : `${s.name}: rapport van ${date(s.asOf)}`)) : h('li', null, 'Zonder ingelezen bestand'),
        h('li', null, `${data.totals.length} ingevulde waarden, ${data.prices.length} koersen, ${data.groups.length} groepen, ${data.bank.length} bankrekeningen`)),
      button('Zet deze back-up terug', () => applyRestore(app), 'primary'),
    ],
    message(app, 'restore'))
}

export const restoreScreen = app => [
  h('h1', null, 'Back-up terugzetten'),
  app.demo ? h('p', null, 'Stop eerst het voorbeeld.') : restoreCard(app),
  button('Terug', () => app.go('overview'), 'link'),
]

function accountsCard(app) {
  return card('Rekeningen',
    app.data.sources.map(s => form(async () => {
      const name = draft(app, 'name.' + s.id, s.name).trim()
      if (!name) return app.say('name.' + s.id, 'Vul een naam in.', true)
      if (await app.save(renameSource(app.data, s.id, name))) {
        forget(app, 'name.' + s.id)
        app.say('name.' + s.id, 'Naam bewaard.')
      }
    },
      field(app, 'name.' + s.id, `Naam (${KIND_NAMES[providerOf(s)]}${s.account ? `, eindigt op ${s.account}` : ''})`, { fallback: s.name, maxlength: 40 }),
      h('div', { class: 'row' }, submit('Bewaar naam'),
        button('Verwijder', () => confirm(`Rekening "${s.name}" verwijderen, met de ingevulde waarden? Dit kan niet ongedaan worden gemaakt.`) && app.save(removeSource(app.data, s.id)), 'danger', { 'aria-label': `Verwijder rekening ${s.name}` })),
      message(app, 'name.' + s.id))),
    h('div', { class: 'row' }, button('Bestanden inlezen', () => app.go('import')), button('Waarden bijwerken', () => app.go('update')), button('Koersen', () => app.go('quotes')), button('Banksaldo\u2019s', () => app.go('wealth')),
      app.data.sources.some(s => s.kind === 'aureus') && button('Datums van stortingen', () => app.go('dates'))))
}

export function moreScreen(app) {
  const meta = app.state.meta
  if (app.ui.persisted === undefined) {
    app.ui.persisted = null
    navigator.storage?.persisted?.().then(v => { app.ui.persisted = v }).catch(() => {})
  }
  return [
    h('h1', null, 'Meer'),
    accountsCard(app),
    card('Weergave',
      h('label', { class: 'check' },
        h('input', { type: 'checkbox', id: 'hide', checked: meta.hide, onchange: e => app.saveMeta({ hide: e.target.checked }).then(() => app.go('more')) }),
        'Bedragen verbergen')),
    card('Back-up',
      h('p', null, meta.backupAt ? `Laatste back-up: ${date(localDate(new Date(meta.backupAt)))}.` : 'Je hebt nog geen back-up gemaakt.'),
      app.demo ? h('p', null, 'In het voorbeeld kun je geen back-up maken.') : [
        h('p', { class: 'msg bad' }, 'Vergeet je het wachtwoord, dan kan niemand de back-up nog openen. Ook de maker niet.'),
        form(() => makeBackup(app),
          field(app, 'backup.a', `Wachtwoord (minstens ${MIN_PASSWORD} tekens)`, { type: 'password' }),
          field(app, 'backup.b', 'Wachtwoord nog een keer', { type: 'password' }),
          submit('Maak back-up')),
      ],
      message(app, 'backup'),
      !app.demo && app.ui.backupFile && button('Bewaar het bestand', () => saveBackup(app), 'primary')),
    restoreCard(app),
    card('Privacy',
      h('p', null, 'Je bestanden worden op dit apparaat gelezen, uitgerekend en bewaard. Zonder sleutel voor koersen stuurt de app niets weg.'),
      h('p', null, 'Zet je automatische koersen aan, dan ziet Alpha Vantage welke fondsen je opvraagt en je IP-adres, Twelve Data de ISIN-codes en Frankfurter de valuta\'s. Nooit je aantallen, bedragen of namen; de maker ziet niets.'),
      h('p', null, 'Tik je op "Zoek op bij Yahoo", dan opent de website van Yahoo. Die ziet welk fonds je opzoekt en je IP-adres, niet je aantallen of bedragen.'),
      h('p', null, app.offline ? 'De app werkt ook zonder internet.' : 'De app is nog niet klaar voor gebruik zonder internet. Hij probeert dat vanzelf opnieuw.'),
      h('p', null, 'Wie dit apparaat kan ontgrendelen, kan je gegevens zien. De hostingpartij ziet dat de pagina bezocht wordt, niet wat erin staat.'),
      !app.demo && app.ui.persisted !== null && h('p', null, app.ui.persisted
        ? 'Je browser bewaart de gegevens blijvend.'
        : 'Je browser mag de gegevens opruimen. Een back-up is daarom verstandig.')),
    !app.demo && card('Alles wissen',
      h('p', null, 'Verwijdert je gegevens en de sleutel voor koersen van dit apparaat. Maak eerst een back-up als je ze later terug wilt.'),
      form(() => {
        if (draft(app, 'wipe.word').trim().toUpperCase() !== 'WIS') return app.say('wipe', 'Typ WIS om te bevestigen.', true)
        app.wipe().catch(() => app.say('wipe', 'Wissen is niet gelukt.', true))
      },
        field(app, 'wipe.word', 'Typ WIS om te bevestigen'),
        submit('Alles wissen', { class: 'danger' })),
      message(app, 'wipe')),
  ]
}
