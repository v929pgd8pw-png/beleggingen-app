/** Projectie met aannames die je zelf invult. Zonder belasting. */
import { h, card } from '../dom.js'
import { parseAmount, num, toInput } from '../format.js'
import { field, form, submit, message, draft } from '../ui.js'
import { overview } from '../model.js'
import { pathOf, simulate } from '../projection.js'
import { lineChart } from '../chart.js'

export function projectionScreen(app) {
  const o = overview(app.data, app.today())
  const fallback = o.value == null || o.stale || app.state.meta.hide ? '' : toInput(Math.round(o.value))
  const run = () => {
    const read = (key, label, def = '') => {
      const text = draft(app, 'pro.' + key, def).trim()
      const negative = key === 'rate' && text.startsWith('-')
      const n = parseAmount(negative ? text.slice(1) : text)
      if (n.error) throw new Error(`${label}: ${n.error}`)
      return negative ? -n.value : n.value
    }
    try {
      const start = read('start', 'Beginbedrag', fallback), pay = read('pay', 'Per maand'), years = read('years', 'Aantal jaren')
      const rate = read('rate', 'Verwacht rendement')
      const spread = draft(app, 'pro.spread').trim() ? read('spread', 'Schommeling') : 0
      if (!Number.isInteger(years) || years < 1 || years > 60) throw new Error('Aantal jaren: kies 1 tot 60.')
      if (rate <= -100 || rate > 50 || spread > 100) throw new Error('Kies een rendement tot 50% en een schommeling tot 100%.')
      app.ui.projection = {
        start, pay, years, path: pathOf(start, years, rate, pay),
        range: spread > 0 ? simulate({ start, years, pay, annual: rate, vol: spread / 100 }) : null,
      }
      app.ui.messages = {}
      app.go('projection')
      app.announce('Projectie berekend.')
    } catch (e) {
      app.ui.projection = null
      app.say('projection', e.message, true)
    }
  }
  const p = app.ui.projection
  const whole = x => app.money(Math.round(x))
  return [
    h('h1', null, 'Projectie'),
    card(null,
      h('p', null, 'Een rekenvoorbeeld van hoe je vermogen kan groeien. Niemand weet wat beleggen gaat opleveren; daarom vul je je eigen aanname in.'),
      form(run,
        field(app, 'pro.start', 'Beginbedrag (euro)', { decimal: true, fallback }),
        field(app, 'pro.pay', 'Inleg per maand (euro)', { decimal: true }),
        field(app, 'pro.years', 'Aantal jaren', { decimal: true }),
        field(app, 'pro.rate', 'Verwacht rendement per jaar (%)', { hint: 'Jouw eigen aanname; we vullen niets in. Een minteken mag.' }),
        field(app, 'pro.spread', 'Schommeling per jaar (%, mag leeg)', { decimal: true, hint: 'Hoe sterk de koersen op en neer gaan. Ingevuld zie je ook een bandbreedte.' }),
        submit('Bereken')),
      message(app, 'projection')),
    p && h('section', { class: 'card hero', 'aria-live': 'polite' },
      h('p', { class: 'label' }, `Na ${p.years} jaar, bij precies jouw rendement`),
      h('p', { class: 'big' }, whole(p.path.at(-1))),
      h('p', null, `Daarvan zelf ingelegd (met beginbedrag): ${whole(p.start + p.pay * p.years * 12)}`),
      p.range && h('ul', { class: 'facts' },
        h('li', null, `Tegenvaller (1 op 10 is lager): ${whole(p.range.low)}`),
        h('li', null, `Middelste uitkomst: ${whole(p.range.mid)}`),
        h('li', null, `Meevaller (1 op 10 is hoger): ${whole(p.range.high)}`)),
      lineChart({
        label: 'Groei bij jouw rendement, vergeleken met je inleg.',
        yText: app.state.meta.hide ? null : v => '€ ' + num(Math.round(v)),
        xText: m => m ? `${m / 12} jaar` : 'nu',
        series: [
          { klasse: 'deposit', points: p.path.map((_, m) => [m, p.start + p.pay * m, false]) },
          { klasse: 'value', points: p.path.map((v, m) => [m, v, false]) },
        ],
      }),
      h('p', { class: 'hint' }, 'Zonder belasting, kosten en inflatie. Dit is geen voorspelling.')),
  ]
}
