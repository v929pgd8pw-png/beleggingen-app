/** Bijwerken: totale waarde en/of koers per fonds. */
import { h, button, card } from '../dom.js'
import { parseAmount, isDate, date, toInput } from '../format.js'
import { field, form, submit, message, draft, forget } from '../ui.js'
import { quoteLink, quoteHelp } from '../quotes.js'
import { putTotal, removeTotal, putPrice, heldPositions, latestPrice } from '../model.js'

function checkDate(app, value) {
  if (!isDate(value)) return 'Kies een datum.'
  if (value > app.today()) return 'De datum ligt in de toekomst.'
  if (value < app.data.import.first) return `Deze datum is vóór je eerste transactie (${date(app.data.import.first)}).`
  return ''
}

async function saveTotal(app) {
  const day = draft(app, 'total.date', app.today()), amount = parseAmount(draft(app, 'total.value'))
  const problem = checkDate(app, day) || amount.error
  if (problem) return app.say('total', problem, true)
  if (await app.save(putTotal(app.data, day, amount.value))) {
    forget(app, 'total.')
    app.say('total', `Waarde op ${date(day)} bewaard.`)
  }
}

async function savePrices(app, positions) {
  const day = draft(app, 'price.date', app.today())
  if (checkDate(app, day)) return app.say('price', checkDate(app, day), true)
  let data = app.data, count = 0
  for (const p of positions) {
    const text = draft(app, 'price.' + p.isin).trim()
    if (!text) continue
    const amount = parseAmount(text)
    if (amount.error || !(amount.value > 0)) return app.say('price', `${p.name}: ${amount.error ?? 'De koers moet hoger dan 0 zijn.'}`, true)
    data = putPrice(data, p.isin, day, amount.value)
    count++
  }
  if (!count) return app.say('price', 'Vul minstens één koers in.', true)
  if (await app.save(data)) {
    forget(app, 'price.')
    app.say('price', `${count} ${count === 1 ? 'koers' : 'koersen'} bewaard.`)
  }
}

export function updateScreen(app) {
  if (!app.data.import) return [h('p', null, 'Lees eerst een bestand in.'), button('Bestand inlezen', () => app.go('import'), 'primary')]
  const today = app.today()
  const positions = heldPositions(app.data, today)
  return [
    h('h1', null, 'Bijwerken'),
    h('p', null, 'Je hoeft maar één van de twee te doen.'),
    card('Totale waarde',
      h('p', null, 'Snelste manier. Neem in DEGIRO de waarde van al je beleggingen samen, zonder het geld op je rekening. Hiermee zie je je rendement.'),
      form(() => saveTotal(app),
        field(app, 'total.date', 'Datum', { type: 'date', fallback: today, max: today }),
        field(app, 'total.value', 'Waarde in euro', { decimal: true }),
        h('p', { class: 'hint' }, 'Vul ook de waarde van rond 31 december van eerdere jaren in. Dan zie je het rendement per jaar.'),
        submit('Waarde bewaren')),
      message(app, 'total')),
    card('Koers per fonds',
      h('p', null, 'Nodig om te zien wat elk fonds waard is en wat je als volgende koopt. Vul je alle koersen in, dan rekent de app het totaal zelf uit.'),
      positions.length > 0 && quoteHelp(app),
      positions.length ? form(() => savePrices(app, positions),
        field(app, 'price.date', 'Datum', { type: 'date', fallback: today, max: today }),
        positions.map(p => {
          const last = latestPrice(app.data, p.isin, today)
          return [field(app, 'price.' + p.isin, `Koers ${p.name || p.isin} in euro`, {
            decimal: true, hint: last ? `Laatst bekend: ${app.money(last.price)} op ${date(last.date)}` : 'Nog geen koers bekend.',
          }), quoteLink(app, p.isin, p.name || p.isin)]
        }),
        submit('Koersen bewaren'))
        : h('p', null, 'Je hebt nu niets in bezit.'),
      message(app, 'price')),
    app.data.totals.length > 0 && card('Eerder ingevulde waarden',
      h('p', { class: 'hint' }, 'Een ingevulde totale waarde gaat voor op de koersen van die dag.'),
      h('ul', { class: 'positions' }, [...app.data.totals].reverse().map(t => h('li', null,
        h('span', null, `${date(t.date)}: ${app.money(t.value)}`),
        h('span', { class: 'row' },
          button('Wijzig', () => {
            Object.assign(app.ui.drafts, { 'total.date': t.date, 'total.value': toInput(t.value) })
            app.say('total', 'Pas de waarde aan en tik op "Waarde bewaren".')
          }, '', { 'aria-label': `Wijzig waarde van ${date(t.date)}` }),
          button('Wis', () => confirm(`Waarde van ${date(t.date)} verwijderen?`) && app.save(removeTotal(app.data, t.date)), '', { 'aria-label': `Wis waarde van ${date(t.date)}` })))))),
    button('Naar overzicht', () => app.go('overview'), 'link'),
  ]
}
