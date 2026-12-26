/** Kaart 'Risico afbouwen': een andere verdeling voor later, vergeleken met gelijk houden en de omgekeerde volgorde. */
import { h, card, button } from '../dom.js'
import { num, pct } from '../format.js'
import { axisMoney } from '../chart.js'
import { randomPaths, switched } from '../household.js'
import { MIX_LIMITS, SWITCH_COST, blend, glidePlan, setMix } from '../mix.js'
import { simulation } from './controls.js'

export function glideCard(app, ui, { base, flow, spend, steady, ready }) {
  const { hidden, whole, choice, slider, number, line, fold } = ui, { m, house, first, mixed, glide, wealth, o, inflation } = base
  const save = patch => app.update(d => setMix(d, patch)), title = 'Risico afbouwen'
  if (!mixed) return card(title, h('p', null, 'Hiervoor rekent de app met je verdeling van aandelen en obligaties.'),
    m.mix.shares === null ? h('p', { class: 'hint' }, 'Kies eerst een deel in aandelen bij Aandelen en obligaties.')
      : h('div', { class: 'row' }, button('Reken met mijn verdeling', () => save({ pension: true }), '', { id: 'glide-on' })))

  const now = m.mix.shares, { later, plan, from, until, cost, used } = glide, thisYear = Math.floor(first / 12), text = x => pct(x, 0)
  const pick = v => save({ later: v })
  const years = (key, label, value, patch, hint) => number(key, label, value, MIX_LIMITS.yearMax, v => {
    if (v !== null && (!Number.isInteger(v) || v < thisYear)) return app.say('pro.' + key, `Kies een jaar vanaf ${thisYear}.`, true)
    return save(patch(v))
  }, { hint })
  const inputs = [
    slider('glide-later', 'Deel in aandelen later', later === null ? 'blijft gelijk' : text(later), Math.round((later ?? now) * 100), 0, 100, 1, v => `${v}%`, pick),
    choice('Deel in aandelen later', [['glide-same', 'Blijft gelijk', later === null, () => pick(null)], ...[60, 40, 20].map(v => [`glide-${v}`, `${v}%`, later === v / 100, () => pick(v)])]),
    later !== null && [
      years('glide-from', 'Eerste jaar van omzetten', from, v => ({ from: v }), 'Je zet elk jaar in december een gelijk deel om.'),
      years('glide-until', 'Laatste jaar van omzetten', until, v => ({ until: v })),
      number('glide-cost', 'Kosten van omzetten (% van het bedrag)', cost, MIX_LIMITS.cost, v => save({ cost: v }), { hint: `Verkopen en kopen samen. ${num(SWITCH_COST)}% is een eigen aanname; kijk bij je bank of broker.` }),
    ],
  ]
  if (!plan) return card(title, h('p', null, 'Kies welk deel later in aandelen moet zitten. De app vergelijkt dan geleidelijk omzetten met gelijk houden.'), inputs)

  const down = later < now, steps = steady.years.filter(y => Math.abs(y.moved) > 0.5), next = steady.years.find(y => y.year === from)
  const kinds = down ? 'van aandelen naar obligaties' : 'van obligaties naar aandelen'
  const flat = x => { const r = blend(x, used); return { rate: r.rate, sigma: r.sigma, plan: null } }
  // meteen omzetten kost ook geld; er is dan nog geen winst om over te betalen in het nieuwe stelsel
  const start = { ...wealth, invest: wealth.invest * (1 - Math.abs(switched(now, later, 1, 0)) * cost / 100) }, back = glidePlan(later, now, glide)
  const rows = [
    ['same', `Blijft ${text(now)}`, wealth, flat(now)], ['plan', `${text(now)} → ${text(later)}`, wealth, { plan }],
    ['direct', `Meteen ${text(later)}`, start, flat(later)], ['back', `${text(later)} → ${text(now)}`, start, { ...flat(later), plan: back }],
  ]
  const result = ready ? simulation(app, 'glide' + JSON.stringify([house, first, inflation, wealth, o, rows.map(r => r[3]), start, app.ui.run]), () => ({
    rows: rows.map(([, , w, patch]) => { const r = randomPaths(flow, spend, w, { ...o, ...patch }, { seed: app.ui.run, n: 1000 }); return [r.enough, ...r.paths.map(p => p.at(-1))] }),
  })) : null
  const top = Math.max(0, ...(result?.rows ?? []).flatMap(r => r.slice(1))), unit = top >= 1e6 ? 1e4 : top >= 1e4 ? 1e3 : 1
  const money = v => hidden ? app.money(v) : axisMoney(Math.round(v / unit) * unit, top).replaceAll(' ', '\u00a0')
  const table = (id, heads, body) => h('table', { id, class: 'compare' }, h('thead', null, h('tr', null, heads.map(t => h('th', { scope: 'col' }, t)))), h('tbody', null, body))
  const gain = result?.rows && result.rows[1][0] - result.rows[0][0]
  return card(title,
    h('p', null, `Van ${text(now)} naar ${text(later)} aandelen, elk jaar een deel van ${from} t/m ${until}.`),
    h('ul', { class: 'lines', id: 'glide-next' },
      line(`Omzetten eind ${from}, ${kinds}`, whole(Math.abs(next?.moved ?? 0))),
      line('Samen omzetten', whole(steps.reduce((t, y) => t + Math.abs(y.moved), 0))), line('Kosten van omzetten', whole(steps.reduce((t, y) => t + y.fee, 0)))),
    result?.rows ? table('glide-table', ['Aandelen', 'Kans', 'Slecht', 'Midden', 'Goed'], rows.map(([key, name], i) => h('tr', { class: key === 'plan' ? 'now' : '' }, h('th', { scope: 'row' }, name),
      h('td', null, pct(result.rows[i][0], 0)), result.rows[i].slice(1).map(v => h('td', null, money(v))))))
      : h('p', { class: 'hint' }, result?.error ? 'Simulatie niet mogelijk: ' + result.error : 'Bezig met rekenen…'),
    result?.rows && h('p', { class: 'msg', id: 'glide-says' }, result.rows.every(r => r[0] < 0.05) ? 'Bij deze uitgaven raakt het geld vrijwel zeker op, welke verdeling je ook kiest. Minder uitgeven helpt dan meer.' : Math.abs(gain) < 0.015 ? 'Je plan verandert de kans dat het geld reikt nauwelijks. Het verschil zit in de bandbreedte.'
      : gain > 0 ? `Je plan maakt de kans dat het geld reikt groter: ${pct(result.rows[1][0], 0)} in plaats van ${pct(result.rows[0][0], 0)}.`
        : `Je plan maakt de kans dat het geld reikt kleiner: ${pct(result.rows[1][0], 0)} in plaats van ${pct(result.rows[0][0], 0)}. Het geld heeft het rendement van aandelen nodig.`),
    h('p', { class: 'hint' }, `Kans = het geld reikt tot de jongste ${house.until} is. De bedragen zijn wat er dan over is om na te laten, vóór erfbelasting en in koopkracht van nu; slecht en goed = 1 op de 10 is nog lager of hoger.`),
    inputs,
    fold('glideyears', 'Omzetten per jaar', table('glide-years', ['Jaar', 'Aandelen', 'Omzetten', 'Kosten'], steady.years.filter(y => y.year >= from && y.year <= until + 1).map(y =>
      h('tr', null, h('th', { scope: 'row' }, String(y.year)), h('td', null, text(plan.list[Math.min(plan.list.length - 1, y.year - from)].x)), h('td', null, whole(Math.abs(y.moved))), h('td', null, whole(y.fee)))))),
    fold('glidehow', 'Hoe is dit berekend?',
      h('p', { class: 'hint' }, `Bij een gelijkblijvend rendement. Neem je geld op, dan gaat dat eerst van de soort die toch al minder moet worden; alleen de rest wordt omgezet. Omzetten kan dus ook € 0 zijn.`),
      h('p', { class: 'hint' }, `In het nieuwe box 3-stelsel (${o.tax ? `vanaf ${o.tax.start_nieuw}` : 'later'}) is omzetten verkopen: de koerswinst op dat deel is dan belast en zit in deze cijfers. De app rekent met de gemiddelde winst van al je beleggingen; op aandelen is die vaak hoger. Tot die tijd kost omzetten geen extra belasting.`),
      h('p', { class: 'hint' }, 'De eerste jaren waarin je geld opneemt zijn het gevoeligst voor een slechte beurs. Daarom staat de omgekeerde volgorde er ook bij: eerst minder aandelen, later weer meer. Een rekenvoorbeeld, geen advies om te kopen of te verkopen.')))
}
