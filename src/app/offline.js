/** Installatie voor gebruik zonder internet; een mislukte eerste installatie wordt vanzelf herhaald. */
export const DELAYS = [5, 30, 120, 600].map(s => s * 1000)

/** Wacht af of de installatie lukt. Is er al een werkende versie, dan is het goed. */
const installed = reg => new Promise(resolve => {
  if (reg.active || reg.waiting) return resolve(true)
  const worker = reg.installing
  if (!worker) return resolve(false)
  const check = () => {
    if (worker.state === 'redundant') resolve(false)
    else if (worker.state !== 'installing') resolve(true)
  }
  worker.addEventListener('statechange', check)
  check()
})

/** Wachttijd, of eerder zodra er weer verbinding is. */
const pause = ms => new Promise(resolve => {
  const done = () => { clearTimeout(timer); removeEventListener('online', done); resolve() }
  const timer = setTimeout(done, ms)
  addEventListener('online', done)
})

/** found(reg) krijgt elke registratie zodra die er is. -> true als de app zonder internet werkt. */
export async function install(container, found = () => {}, wait = pause, delays = DELAYS) {
  for (let i = 0; ; i++) {
    try {
      const reg = await container.register('sw.js')
      found(reg)
      if (await installed(reg)) return true
    } catch { /* bestand niet opgehaald: straks opnieuw */ }
    if (i >= delays.length) return false
    await wait(delays[i])
  }
}
