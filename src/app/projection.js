/** Projectierekenwerk, overgenomen uit sim.js van het dashboard (alleen de wiskunde). */

/** Vaste groei: maandfactor (1+g)^(1/12), inleg aan het einde van elke maand. rate in procenten. */
export function pathOf(start, years, rate, payment) {
  const factor = Math.pow(1 + rate / 100, 1 / 12), values = [start]
  for (let n = 1; n <= 12 * years; n++) values.push(values[n - 1] * factor + payment)
  return values
}

/** Monte Carlo: 10e, 50e en 90e percentiel van het eindbedrag. annual in procenten, vol als fractie. */
export function simulate({ start, years, pay, vol, annual, n = 5000 }) {
  let seed = 47283
  const rand = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return (seed + .5) / 4294967296 }
  const capital = new Float64Array(n).fill(start), drift = Math.log1p(annual / 100) / 12, sigma = vol / Math.sqrt(12)
  for (let month = 1; month <= years * 12; month++) {
    for (let k = 0; k < n; k += 2) {
      const radius = Math.sqrt(-2 * Math.log(rand())) * sigma, angle = 2 * Math.PI * rand()
      capital[k] = capital[k] * Math.exp(drift + radius * Math.cos(angle)) + pay
      if (k + 1 < n) capital[k + 1] = capital[k + 1] * Math.exp(drift + radius * Math.sin(angle)) + pay
    }
  }
  const ordered = capital.slice().sort()
  const at = q => { const r = q * (n - 1), lo = Math.floor(r); return ordered[lo] + (r - lo) * ((ordered[lo + 1] ?? ordered[lo]) - ordered[lo]) }
  return { low: at(.1), mid: at(.5), high: at(.9) }
}
