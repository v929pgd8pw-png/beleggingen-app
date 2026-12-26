/** Kaart 'Aandelen en obligaties', gedeeld door Groei en Pensioen. De keuze geldt ook voor Overlijden en Schenken. */
import { h, card, button } from '../dom.js'
import { num, pct } from '../format.js'
import { ASSUMED, ASSUMED_FROM, FROM, KINDS, MIX_LIMITS, blend, setKind, setMix } from '../mix.js'

const percent = v => v.toFixed(2).replace('.', ',') + '%'

/** where = 'pension' of 'growth': een gekozen verdeling gaat daar meteen gelden. */
export function mixCard(app, ui, view, where, on) {
  const { choice, slider, number, fold, whole } = ui, { settings, used, list, unknown, shares, actual, result, noPrice } = view
  const save = patch => app.update(d => setMix(d, patch)), pick = v => save({ shares: v, [where]: true })
  const row = (name, part, r) => h('tr', null, h('th', { scope: 'row' }, name), h('td', null, part), h('td', null, percent(r.rate)), h('td', null, percent(r.sigma)))
  const kindField = p => {
    const id = 'mix-kind-' + p.id
    return h('div', { class: 'field' }, h('label', { for: id }, p.name),
      h('select', { id, value: p.chosen ?? '', onchange: e => app.update(d => setKind(d, p.id, e.target.value || null)) },
        h('option', { value: '' }, p.auto ? `${p.auto === 'bond' ? 'Obligaties' : 'Aandelen'} (voorstel)` : 'Kies een soort'),
        Object.entries(KINDS).map(([k, text]) => h('option', { value: k }, text))),
      p.value === null ? h('p', { class: 'hint' }, 'Geen koers bekend; telt niet mee in de verdeling.') : h('p', { class: 'hint' }, `${whole(p.value)}, ${p.chosen ? 'zelf gekozen' : FROM[p.autoFrom]}`))
  }
  const known = list.filter(p => !unknown.includes(p)), changed = Object.keys(ASSUMED).some(k => settings[k] !== null)
  const assume = (key, label, max, hint) => number('mix-' + key, label, used[key], max, v => save({ [key]: v }), { hint })
  return h('div', { id: 'mix' }, card('Aandelen en obligaties',
    h('p', null, 'Obligaties schommelen minder dan aandelen, maar leveren naar verwachting ook minder op. Daarom horen rendement en schommeling bij elkaar.'),
    where === 'pension' && shares !== null && choice('Reken met', [['mix-on', 'Mijn verdeling', on, () => save({ pension: true })], ['mix-off', 'Zoals bij Groei', !on, () => save({ pension: false })]]),
    shares === null ? h('p', { class: 'msg' }, 'Er zijn nog geen beleggingen met een waarde. Kies zelf welk deel in aandelen zit; dan rekent de app daarmee.')
      : h('table', { class: 'compare', id: 'mix-table' }, h('thead', null, h('tr', null, ['', 'Deel', 'Rendement', 'Risico'].map(t => h('th', { scope: 'col' }, t)))), h('tbody', null,
        row('Aandelen', pct(shares, 0), blend(1, used)), row('Obligaties', pct(1 - shares, 0), blend(0, used)), row('Samen', '100%', result))),
    shares !== null && h('p', { class: 'hint' }, 'Risico = schommeling per jaar: in ongeveer twee van de drie jaren wijkt het rendement hooguit zoveel af.'),
    unknown.length > 0 && settings.shares === null && [
      h('p', { class: 'msg', id: 'mix-unknown' }, `Van ${pct(view.unknownShare, 0)} van je beleggingen is de soort niet bekend. Dat telt als aandelen tot je hieronder kiest.`), unknown.map(kindField)],
    slider('mix-shares', 'Deel in aandelen', shares === null ? 'nog niet gekozen' : pct(shares, 0), shares === null ? 0 : Math.round(shares * 100), 0, 100, 1, v => `${v}%`, pick),
    choice('Deel in aandelen kiezen', [...(actual !== null ? [['mix-own', `Nu: ${pct(actual, 0)}`, settings.shares === null, () => pick(null)]] : []),
      ...[80, 60, 40].map(v => [`mix-${v}`, `${v}%`, settings.shares === v, () => pick(v)])]),
    settings.shares !== null && actual !== null && h('p', { class: 'hint' }, `Je rekent met ${settings.shares}% aandelen. In het echt is het ${pct(actual, 0)}.`),
    noPrice.length > 0 && h('p', { class: 'hint' }, `Zonder koers en dus niet in de verdeling: ${noPrice.map(p => p.name).join(', ')}.`),
    known.length > 0 && fold('mixkinds', `Soort per belegging (${known.length})`, h('p', { class: 'hint' }, 'Klopt een soort niet, kies dan zelf. Voor een fonds met allebei kun je hierboven het deel in aandelen instellen.'), known.map(kindField)),
    fold('mixassume', 'Aannames aanpassen',
      assume('stockRate', 'Rendement aandelen per jaar (%)', MIX_LIMITS.rateMax), assume('stockSigma', 'Schommeling aandelen per jaar (%)', MIX_LIMITS.sigma),
      assume('bondRate', 'Rendement obligaties per jaar (%)', MIX_LIMITS.rateMax), assume('bondSigma', 'Schommeling obligaties per jaar (%)', MIX_LIMITS.sigma),
      assume('link', 'Samenhang (0 tot 1)', 1, '0 = ze bewegen los van elkaar, 1 = ze stijgen en dalen samen. Hoger geeft minder bescherming.'),
      changed && h('div', { class: 'row' }, button('Terug naar standaard', () => save({ stockRate: null, stockSigma: null, bondRate: null, bondSigma: null, link: null }), '', { id: 'mix-reset' })),
      h('p', { class: 'hint' }, `Standaard: ${ASSUMED_FROM}, midden van de verwachting voor de komende tien jaar; de samenhang van ${num(ASSUMED.link)} is een eigen aanname. Vóór fondskosten. Voorzichtiger is 20% schommeling voor aandelen en 8% voor obligaties (Commissie Parameters 2022). Leeg = standaard.`)),
    h('p', { class: 'hint' }, 'De app gaat ervan uit dat je de verdeling steeds gelijk houdt. Kosten en belasting van dat bijstellen zijn niet meegerekend. Risico afbouwen over de jaren stel je in bij Pensioen; dat telt ook in Overlijden en Schenken.')))
}
