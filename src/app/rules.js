/**
 * Belastingregels voor inkomen (box 1 en Zvw). Eén plek, met peildatum en bron. Niet aanpassen zonder bron.
 * Schijven en kortingen: Belastingdienst, voorlopige aanslag 2027 (schijven definitief na de Eerste Kamer, 15-12-2026).
 * Zvw 5,02%: volgt ook uit de netto AOW-bedragen van januari 2027. Maximum bijdrage-inkomen: secundaire bron.
 */
export const INCOME_TAX = {
  peildatum: '26-12-2026', year: 2027,
  first: { limit: 39337, rate: 35.84, aow: 17.94 },
  second: { limit: 80819, rate: 38.02 },
  top: 49.5,
  general: { max: 3164, from: 30910, rate: 6.34 },
  work: [ // arbeidskorting: vanaf inkomen, bedrag daar, procent over het meerdere
    [0, 0, 8.273], [12438, 1029, 30.297], [26865, 5400, 1.869], [47784, 5791, -6.51],
  ],
  elderly: { max: 2100, from: 46718, rate: 15 },
  singleElderly: 549,
  health: { rate: 5.02, max: 82547 },
}
/** Wie AOW krijgt betaalt geen AOW-premie; de kortingen gaan in dezelfde verhouding omlaag (voor 2026 gecontroleerd). */
export const AOW_SHARE = INCOME_TAX.first.aow / INCOME_TAX.first.rate

/** AOW per persoon per jaar in 2027, bruto met vakantiegeld (SVB). Alleen als invulhulp. */
export const AOW_2027 = { together: Math.round(12 * (1163.36 + 79.87)), single: Math.round(12 * (1697.79 + 111.81)) }

/**
 * Netto-inkomen van één persoon over een kalenderjaar.
 * pension = AOW en pensioen, work = loon, self = winst, other = al netto. aow = deel van het jaar met AOW (0 tot 1).
 * aowAtEnd: AOW-leeftijd bereikt op 31 december. scale = hoeveel de bedragen sinds 2027 zijn meegestegen.
 */
export function netIncome({ pension = 0, work = 0, self = 0, other = 0 }, { aow = 0, aowAtEnd = aow > 0, single = false, scale = 1 } = {}) {
  const T = INCOME_TAX, gross = (pension + work + self) / scale, part = 1 - aow * (1 - AOW_SHARE)
  const tax = Math.min(gross, T.first.limit) * T.first.rate * part / 100
    + Math.max(0, Math.min(gross, T.second.limit) - T.first.limit) * T.second.rate / 100
    + Math.max(0, gross - T.second.limit) * T.top / 100
  const general = Math.max(0, T.general.max - Math.max(0, gross - T.general.from) * T.general.rate / 100)
  const earned = (work + self) / scale, step = T.work.findLast(s => earned >= s[0])
  const labour = Math.max(0, step[1] + (earned - step[0]) * step[2] / 100)
  const elderly = aowAtEnd ? Math.max(0, T.elderly.max - Math.max(0, gross - T.elderly.from) * T.elderly.rate / 100) + (single ? T.singleElderly : 0) : 0
  const due = Math.max(0, tax - (general + labour) * part - elderly)
  // over loon betaalt de werkgever; loon telt wel mee voor het maximum
  const health = Math.min((pension + self) / scale, Math.max(0, T.health.max - work / scale)) * T.health.rate / 100
  return { net: (gross - due - health) * scale + other, tax: due * scale, health: health * scale }
}

/**
 * Erfbelasting 2027 (SRA, 21-12-2026, na aanneming door de Eerste Kamer). De tariefgrens staat vast tot en met 2031, de
 * vrijstellingen stijgen mee. minimum = laagste partnervrijstelling na aftrek van partnerpensioen (voorlopig, homefinance.nl).
 * Rekenrente, leeftijdsfactoren en de aftrek van partnerpensioen: Belastingdienst, peildatum 26-12-2026.
 */
export const INHERITANCE = {
  year: 2027, peildatum: '26-12-2026', partner: 849564, minimum: 219477, child: 26912,
  limit: 158669, frozenUntil: 2031, low: 10, high: 20, interest: 6, latent: 30,
}
/** Schenkbelasting 2027, zelfde tarieven als erfbelasting (SRA, 21-12-2026). once = eenmalig, kind van 18 tot 40, in plaats van yearly.
 *  study = idem voor een studie van minstens 20.000 per jaar, met notariële akte. Er is één eenmalige vrijstelling per kind. */
export const GIFT = { year: 2027, yearly: 7088, once: 33991, study: 70804 }
const FACTORS = [[90, 2], [85, 3], [80, 4], [75, 5], [70, 7], [65, 8], [60, 10], [55, 11], [50, 12], [40, 13], [30, 14], [20, 15], [0, 16]]
/** Factor voor een levenslang recht bij deze leeftijd. */
export const lifeFactor = age => FACTORS.find(f => age >= f[0])[1]

/** Erfbelasting voor partner of kind. inflation = verwachte stijging van de bedragen na 2027. */
export function inheritanceTax(amount, exemption, year = INHERITANCE.year, inflation = 0) {
  const T = INHERITANCE, taxable = Math.max(0, amount - exemption), limit = T.limit * Math.pow(1 + inflation / 100, Math.max(0, year - T.frozenUntil))
  return Math.min(taxable, limit) * T.low / 100 + Math.max(0, taxable - limit) * T.high / 100
}
/** Partnervrijstelling na aftrek van de helft van de waarde van het partnerpensioen (30% belasting eraf). */
export function partnerExemption(pension, age, year = INHERITANCE.year, inflation = 0) {
  const T = INHERITANCE, scale = Math.pow(1 + inflation / 100, Math.max(0, year - T.year))
  return Math.max(T.minimum * scale, T.partner * scale - pension * lifeFactor(age) * (1 - T.latent / 100) / 2)
}
