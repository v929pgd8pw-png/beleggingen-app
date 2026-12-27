/* Bewaart alleen de bestanden van de app, nooit gegevens van de gebruiker. */
// scripts/stamp.mjs vult bij het bouwen {id, hashes}. Dit bestand haalt dan niets anders op: tijdens een uitrol kan een ander bestand nog oud zijn.
const BUILD = null
if (!BUILD) importScripts('src/app/version.js')
const PREFIX = 'beleggingen-'
const CACHE = PREFIX + (BUILD?.id ?? self.APP_VERSION)
const FILES = [
  './', 'styles.css', 'manifest.webmanifest',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png', 'icons/apple-touch-icon.png',
  'src/app/version.js', 'src/app/main.js', 'src/app/dom.js', 'src/app/ui.js', 'src/app/chart.js', 'src/app/format.js',
  'src/app/model.js', 'src/app/demo.js', 'src/app/projection.js', 'src/app/quotes.js', 'src/app/offline.js', 'src/app/bank.js', 'src/app/savings.js', 'src/app/spread.js', 'src/app/yields.js', 'src/app/etf.js', 'src/app/screens/etf.js', 'src/prices/profile.js', 'src/import/xlsx.js', 'src/import/saxo.js', 'src/app/screens/yields.js', 'src/app/worldmap.js', 'src/app/screens/spread.js', 'src/app/screens/wealth.js',
  'src/app/screens/start.js', 'src/app/screens/overview.js', 'src/app/screens/update.js', 'src/app/screens/groups.js',
  'src/app/screens/projection.js', 'src/app/screens/growth.js', 'src/app/screens/pension.js', 'src/app/screens/controls.js', 'src/app/household.js', 'src/app/rules.js', 'src/app/screens/more.js', 'src/app/screens/compare.js',
  'src/app/screens/accounts.js', 'src/app/screens/companies.js', 'src/app/screens/prices.js', 'src/app/accounts.js',
  'src/prices/alphavantage.js', 'src/prices/fx.js', 'src/prices/symbols.js', 'src/prices/update.js', 'src/prices/pack.js',
  'src/storage/upgrade.js',
  'src/storage/db.js', 'src/storage/validate.js', 'src/storage/backup.js',
  'src/import/csv.js', 'src/import/degiro.js', 'src/import/pdf.js', 'src/import/aureus.js', 'src/import/pension.js', 'src/import/ing.js', 'src/app/intake.js', 'src/app/estate.js', 'src/app/gift.js', 'src/app/goals.js', 'src/app/mix.js', 'src/app/screens/mix.js', 'src/app/screens/glide.js', 'src/app/screens/extras.js', 'src/app/screens/goals.js', 'src/app/screens/gift.js', 'src/app/screens/death.js', 'src/app/spending.js', 'src/app/screens/intake.js',
  'src/engine/allocation.js', 'src/engine/benchmark.js', 'src/engine/companies.js', 'src/engine/portfolio.js', 'src/engine/positions.js', 'src/engine/returns.js', 'src/engine/snapshot.js',
]

/** Een haperende verbinding mag niet meteen de hele installatie kosten. Een bestand met een ander controlegetal weigert de browser. */
async function save(cache, file, tries = 3) {
  try { await cache.add(new Request(file, { cache: 'reload', ...BUILD && { integrity: BUILD.hashes[file] } })) }
  catch (e) {
    if (tries < 2) throw e
    await new Promise(r => setTimeout(r, 1000))
    await save(cache, file, tries - 1)
  }
}
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => Promise.all(FILES.map(f => save(cache, f)))))
})
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith(PREFIX) && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()))
})
// pas overnemen als de gebruiker daarom vraagt
self.addEventListener('message', event => { if (event.data === 'skip') self.skipWaiting() })
self.addEventListener('fetch', event => {
  const { request } = event
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return
  event.respondWith(caches.open(CACHE).then(async cache =>
    // './' en niet 'index.html': de hosting leidt dat om, en een omgeleid antwoord mag niet voor navigatie
    await cache.match(request.mode === 'navigate' ? './' : request, { ignoreSearch: true }) ?? fetch(request)))
})
