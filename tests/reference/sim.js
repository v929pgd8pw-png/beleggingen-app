// Projectie en Monte Carlo voor de beleggingen-kaart. Pure functies, zelfde generator,
// Box-Muller-transformatie en percentielinterpolatie als Portefeuille.html (rekencontract §5).

/** Vaste groei: maandfactor (1+g)^(1/12), inleg C aan het einde van elke maand. rate in procenten. */
export function pathOf(start, years, rate, payment) {
  const factor = Math.pow(1 + rate / 100, 1 / 12), values = [start]
  for (let n = 1; n <= 12 * years; n++) values.push(values[n - 1] * factor + payment)
  return values
}

/** Controle van de invoer volgens het rekencontract. Gooit een fout bij ongeldige waarden. */
export function validate({ start, annual, vol, pay }) {
  for (const [k, v] of Object.entries({ start, annual, vol, pay }))
    if (!Number.isFinite(v)) throw new Error(k + ' is geen eindig getal')
  if (annual <= -100) throw new Error('groei moet groter zijn dan -100%')
  if (vol < 0) throw new Error('volatiliteit mag niet negatief zijn')
  if (pay < 0) throw new Error('inleg mag niet negatief zijn')
}

/**
 * Monte Carlo met n paden (standaard 5000). annual = g in procenten, vol = sigma als fractie.
 * paths[j] per kwartaal: j = 0 P10, 1 P50, 2 P90, 3 startwaarde + inleg, 4 P25, 5 P75.
 * loss = aandeel paden met eindkapitaal onder startwaarde + totale inleg.
 */
export function simulate({ start, years, pay, vol, annual, run = 0, n = 5000 }) {
  validate({ start, annual, vol, pay })
  let seed = (47283 + run * 1973) >>> 0
  const rand = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return (seed + .5) / 4294967296 }
  const capital = new Float64Array(n).fill(start), drift = Math.log1p(annual / 100) / 12, sigma = vol / Math.sqrt(12)
  const paths = Array.from({ length: 6 }, () => [start])
  for (let month = 1; month <= years * 12; month++) {
    for (let k = 0; k < n; k += 2) {
      const radius = Math.sqrt(-2 * Math.log(rand())) * sigma, angle = 2 * Math.PI * rand()
      capital[k] = capital[k] * Math.exp(drift + radius * Math.cos(angle)) + pay
      if (k + 1 < n) capital[k + 1] = capital[k + 1] * Math.exp(drift + radius * Math.sin(angle)) + pay
    }
    if (month % 3 === 0) {
      const ordered = capital.slice().sort()
      ;[.1, .5, .9, null, .25, .75].forEach((q, j) => {
        let v = start + pay * month
        if (q !== null) { const r = q * (n - 1), lo = Math.floor(r); v = ordered[lo] + (r - lo) * ((ordered[lo + 1] ?? ordered[lo]) - ordered[lo]) }
        paths[j].push(v)
      })
    }
  }
  let below = 0
  for (const v of capital) if (v < start + pay * years * 12 - .00001) below++
  return { paths, loss: below / n }
}
