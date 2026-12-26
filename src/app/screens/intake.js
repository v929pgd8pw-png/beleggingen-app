/** Pensioenoverzicht en bankexport controleren voordat er iets meetelt. De bestanden zelf worden nooit bewaard. */
import { h, card, button } from '../dom.js'
import { date, num } from '../format.js'
import { filePicker, message } from '../ui.js'
import { defaultHousehold } from '../household.js'
import { defaultEstate } from '../estate.js'
import { ImportError } from '../../import/degiro.js'
import { addHouse, readHouse, withPension, yearly } from '../intake.js'
import { CHOICES, SHOW, analyse, quality, summarise } from '../spending.js'

const ACCEPT = '.pdf,.csv,application/pdf,text/csv,text/comma-separated-values,application/vnd.ms-excel'
const MONTH = new Intl.DateTimeFormat('nl-NL', { month: 'long', year: 'numeric', timeZone: 'UTC' })
const monthName = text => MONTH.format(new Date(text + '-01T00:00:00Z'))

/** Zet een gelezen bestand klaar. Opnieuw rekenen hoeft alleen als er een bankbestand bij komt. */
export function keepHouse(app, read) {
  const next = addHouse(app.ui.intake, read)
  if (read.kind === 'bank') next.model = analyse(next.bank)
  app.ui.intake = next
}

async function choose(app, files) {
  if (app.ui.reading) return
  app.ui.reading = true
  app.say('intake', 'Bezig met lezen…')
  const failed = []
  for (const file of files) {
    try {
      const read = await readHouse(new Uint8Array(await file.arrayBuffer()))
      if (!read) throw new ImportError('onbekend', 'Dit is geen pensioenoverzicht (PDF) en geen ING-export (CSV).')
      keepHouse(app, read)
    } catch (e) { failed.push(`${file.name}: ${e instanceof ImportError ? e.message : 'Dit bestand kon niet worden gelezen.'}`) }
  }
  app.ui.reading = false
  if (failed.length) app.say('intake', failed.join(' '), true)
  else { delete app.ui.messages.intake; app.refresh(); app.announce('Gelezen. Controleer en neem over.') }
}

export const houseSteps = () => [
  h('p', null, h('strong', null, 'Pensioenoverzicht: '), 'log in op mijnpensioenoverzicht.nl en download het overzicht als PDF. Met een partner kun je één gezamenlijk overzicht of twee losse gebruiken.'),
  h('p', null, h('strong', null, 'ING-betaalrekening: '), 'download in Mijn ING de af- en bijschrijvingen als CSV. Kies een heel jaar of langer en neem ook de bijschrijvingen mee. Meerdere rekeningen of jaren mogen samen.'),
]
export const intakePicker = app => card('Invullen vanuit bestanden', houseSteps(),
  h('p', { class: 'hint' }, 'De app leest de bestanden op dit apparaat en bewaart ze niet. Alleen wat je overneemt blijft staan: bedragen, begin- en einddatums en de geboortemaand.'),
  filePicker(app, 'intake-file', 'Kies pensioenoverzicht (PDF) of ING-export (CSV)', ACCEPT, files => choose(app, files), true),
  message(app, 'intake'))

const empty = intake => !intake.people.length && !intake.bank.length ? null : intake

function pensionReview(app, intake, change, whole) {
  if (!intake.people.length) return null
  const lines = intake.people.flatMap(p => p.lines), use = intake.use
  const done = () => { app.ui.intake = empty({ ...intake, people: [] }); app.refresh() }
  const apply = async () => {
    const plan = withPension(app.data.household ?? defaultHousehold(), intake.people, use, () => crypto.randomUUID())
    if (plan.error) return app.say('intake-pension', plan.error, true)
    if (plan.replaced && !confirm('De AOW en het pensioen die je eerder hebt ingevuld, worden vervangen. Doorgaan?')) return
    const kept = await change({ people: plan.people })
    if (kept && plan.partner.some(Boolean)) await app.update(d => { const e = d.estate ?? defaultEstate(); return { ...d, estate: { ...e, pensions: e.pensions.map((old, i) => plan.partner[i] ?? old) } } })
    if (kept) { done(); app.say('intake', 'AOW en pensioen overgenomen. Vul loon tot aan het pensioen zelf in; dat staat niet in het overzicht.') }
  }
  return h('section', { class: 'card', id: 'intake-pension' }, h('h2', null, 'Pensioenoverzicht controleren'),
    intake.people.map(p => [h('h3', null, p.name || 'Persoon'),
      h('p', { class: 'hint' }, `Geboren in ${monthName(p.born)}${p.date ? `, overzicht van ${date(p.date)}` : ''}.`),
      h('ul', { class: 'lines' }, p.lines.map(l => h('li', null,
        h('span', null, l.kind === 'aow' ? 'AOW' : l.provider, h('span', { class: 'hint block' }, `vanaf ${monthName(l.from)}${l.to ? ` tot ${monthName(l.to)}` : ''}${l.indicative ? ', indicatief' : ''}`)),
        h('strong', null, whole(yearly(l, use)))))),
      p.partner && h('p', { class: 'hint' }, `Na overlijden krijgt de partner volgens dit overzicht ${whole(p.partner.before[1])} per jaar, of ${whole(p.partner.after[1])} bij overlijden na pensionering. Dat gebruik je bij Overlijden.`)]),
    lines.some(l => l.reach !== l.built) && h('div', { class: 'field' }, h('label', { for: 'intake-use' }, 'Welk bedrag gebruiken?'),
      h('select', { id: 'intake-use', value: use, onchange: e => { app.ui.intake = { ...intake, use: e.target.value }; app.refresh() } },
        h('option', { value: 'reach' }, 'Te bereiken: je werkt door tot je pensioen'), h('option', { value: 'built' }, 'Opgebouwd: je stopt nu met opbouwen'))),
    lines.some(l => l.indicative) && h('p', { class: 'msg' }, 'Een indicatief pensioen staat niet vast. Je koopt het pas aan op je pensioendatum; het echte bedrag hangt af van de rente en de beleggingen op dat moment.'),
    lines.some(l => l.ex === 'onbekend') && h('p', { class: 'msg' }, 'Bij een pensioen staat "onbekend" voor een ex-partner. Is iemand gescheiden, dan kan dat bedrag lager uitvallen.'),
    lines.some(l => l.ex > 0) && h('p', { class: 'msg' }, 'Het deel voor een ex-partner is van het pensioen afgetrokken.'),
    h('p', { class: 'hint' }, 'Bedragen zijn bruto per jaar. De namen worden niet bewaard.'),
    message(app, 'intake-pension'),
    h('div', { class: 'row' }, button('Pensioen overnemen', apply, 'primary'), button('Niet gebruiken', done, '', { 'aria-label': 'Pensioenoverzicht niet gebruiken' })))
}

function bankReview(app, intake, change, whole, fold) {
  const m = intake.model
  if (!intake.bank.length) return null
  const sum = summarise(m, intake.choices), done = () => { app.ui.intake = empty({ ...intake, bank: [], model: null, choices: {} }); app.refresh() }
  const mine = m.groups.filter(g => g.guess === null), rest = m.groups.filter(g => g.guess !== null), big = rest.filter(g => g.perMonth * 12 >= SHOW)
  const row = g => {
    const id = 'intake-g' + m.groups.indexOf(g), why = [`${g.count}×`, g.why].filter(Boolean).join(', ')
    return h('li', null, h('div', null, h('strong', null, `${g.name}: ${whole(g.total)}`), h('p', { class: 'hint' }, why)),
      h('select', { id, 'aria-label': `Soort uitgave: ${g.name}`, value: intake.choices[g.key] ?? g.guess ?? '',
        onchange: e => { app.ui.intake = { ...intake, choices: { ...intake.choices, [g.key]: e.target.value } }; app.refresh() } },
      g.guess === null && h('option', { value: '', disabled: true }, 'Kies…'), Object.entries(CHOICES).map(([v, text]) => h('option', { value: v }, text))))
  }
  const fixed = Math.max(0, Math.round(sum.fixed)), living = Math.max(0, Math.round(sum.living)), notes = quality(m), margin = Math.min(30, sum.margin + 5 * notes.filter(n => n.bad).length)
  const apply = async () => {
    if (sum.open.length) return app.say('intake-bank', `Kies eerst wat voor uitgave dit is: ${sum.open.slice(0, 3).map(g => g.name).join(', ')}${sum.open.length > 3 ? ` en nog ${sum.open.length - 3}` : ''}.`, true)
    const now = app.data.household
    if ((now?.fixed != null || now?.living != null) && !confirm('De uitgaven die je eerder hebt ingevuld, worden vervangen. Doorgaan?')) return
    if (await change({ fixed, living, margin })) { done(); app.say('intake', 'Uitgaven overgenomen. Je kunt ze bij Uitgaven nog aanpassen.') }
  }
  const line = (name, value) => h('li', null, h('span', null, name), h('strong', null, value))
  const incoming = m.income.filter(g => -g.perMonth * 12 >= SHOW)
  return h('section', { class: 'card', id: 'intake-bank' }, h('h2', null, 'Uitgaven controleren'),
    h('p', null, `${num(m.count)} regels van ${m.accounts === 1 ? 'één rekening' : `${m.accounts} rekeningen`}, ${date(m.from)} tot en met ${date(m.to)}. Dit is een voorstel: jij bepaalt wat meetelt.`),
    h('ul', { class: 'lines', id: 'intake-sums' }, line('Vaste lasten per maand', whole(fixed)), line('Gewone uitgaven per maand', whole(living)), line('Samen per maand', whole(fixed + living)),
      sum.open.length > 0 && line(`Nog te kiezen (${sum.open.length}), per maand`, whole(sum.openPerMonth)),
      line('Eenmalig, totaal', whole(sum.once)), line('Telt niet mee, totaal', whole(sum.skip))),
    mine.length > 0 && [h('h3', null, `Kies zelf (${mine.length})`),
      h('p', { class: 'hint' }, 'Grote bedragen die de app niet kan beoordelen; je ziet het totaal over de hele periode. Koop je zoiets om de paar jaar, zoals een auto? Kies dan Eenmalig en zet het bij Grote eenmalige uitgaven. Sparen, zakelijk en eigen rekeningen: Telt niet mee.'),
      h('ul', { class: 'positions choices' }, mine.map(row))],
    fold('intakerest', `Voorstel nakijken (${big.length} grootste)`, h('ul', { class: 'positions choices' }, big.map(row)),
      rest.length > big.length && h('p', { class: 'hint' }, `Nog ${num(rest.length - big.length)} kleinere ontvangers, samen ${whole(rest.filter(g => !big.includes(g)).reduce((t, g) => t + g.perMonth, 0))} per maand. Die zijn volgens hetzelfde voorstel meegeteld.`)),
    incoming.length > 0 && fold('intakein', `Bijschrijvingen (${incoming.length})`, h('ul', { class: 'lines' }, incoming.map(g => line(g.name, `${whole(-g.perMonth)} per maand`))),
      h('p', { class: 'hint' }, 'Alleen ter controle. Dit zijn nettobedragen; vul loon en pensioen bij Inkomen bruto in.')),
    h('h3', null, 'Hoe betrouwbaar is dit?'),
    h('ul', { id: 'intake-quality' }, notes.map(n => h('li', { class: n.bad ? 'bad' : '' }, n.text))),
    h('p', { class: 'hint' }, `Daarom rekent de app met ± ${margin}% onzekerheid in je uitgaven. Dat kun je later aanpassen.`),
    message(app, 'intake-bank'),
    h('div', { class: 'row' }, button('Uitgaven overnemen', apply, 'primary'), button('Niet gebruiken', done, '', { 'aria-label': 'Bankexport niet gebruiken' })),
    h('p', { class: 'hint' }, 'Na overnemen vergeet de app de regels, namen en je keuzes. Alleen de twee maandbedragen en de onzekerheid blijven.'))
}

/** Wat er nog te controleren is, of niets. */
export const intakeReview = (app, change, { whole, fold }) => app.ui.intake && [pensionReview(app, app.ui.intake, change, whole), bankReview(app, app.ui.intake, change, whole, fold)]
