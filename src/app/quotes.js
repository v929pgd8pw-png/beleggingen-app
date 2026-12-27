/**
 * Koers opzoeken bij Yahoo Finance: een gewone link die de gebruiker zelf opent. De app haalt niets op;
 * dat staan de browser (geen CORS) en de voorwaarden van Yahoo niet toe.
 */
import { h } from './dom.js'
import { validIsin } from './format.js'
import { CREDIT } from '../prices/pack.js'

const LOOKUP = 'https://finance.yahoo.com/lookup/?s='

/** Verplichte bronvermelding bij koersen uit het pakket. */
export const credit = app => app.data.market?.prices.length ? h('p', { class: 'hint credit' }, `Koersen: ${CREDIT}.`) : null

export const quoteUrl = isin => validIsin(isin) ? LOOKUP + encodeURIComponent(isin) : null

export function quoteLink(app, isin, name) {
  const href = app.demo ? null : quoteUrl(isin) // voorbeeldfondsen bestaan niet
  return href && h('a', { class: 'lookup', href, target: '_blank', rel: 'noopener noreferrer', 'aria-label': `Zoek de koers van ${name} op bij Yahoo Finance (opent een nieuw venster)` }, 'Zoek op bij Yahoo ↗')
}

export const quoteHelp = app => app.demo
  ? h('p', { class: 'hint' }, 'Bij je eigen fondsen staat hier een knop om de koers op te zoeken bij Yahoo Finance.')
  : h('details', null, h('summary', null, 'Koers opzoeken bij Yahoo Finance'),
    h('ol', null,
      h('li', null, 'Tik bij een fonds op "Zoek op bij Yahoo". Er opent een nieuw venster.'),
      h('li', null, 'Kies een beurs waar in euro wordt gehandeld, bijvoorbeeld AMS (Amsterdam) of GER (Xetra). Een koers in dollars klopt hier niet.'),
      h('li', null, 'Ga terug naar de app en vul de koers in.')),
    h('p', { class: 'hint' }, 'Yahoo ziet dan welk fonds je opzoekt en je IP-adres, en vraagt om cookies; die kun je weigeren. Je aantallen en bedragen ziet Yahoo niet.'))
