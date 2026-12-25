/**
 * Opslag. Een "backend" bewaart precies een record: get(), put(record, verwachteRevisie) (atomair) en clear().
 * createStore voegt revisiecontrole en schemamigratie toe; in tests volstaat memoryBackend().
 */
import { emptyState } from '../app/model.js'
import { defaultForecast } from '../app/projection.js'
import { upgradeData } from './upgrade.js'

export const SCHEMA = 3
/** MIGRATIONS[n] zet schema n om naar n+1. */
const MIGRATIONS = {
  // 1 -> 2: instellingen van de projectie
  1: r => ({ ...r, schema: 2, data: { ...r.data, forecast: defaultForecast() } }),
  // 2 -> 3: meerdere rekeningen en automatische koersen
  2: r => ({ ...r, schema: 3, data: upgradeData(r.data) }),
}

export class StorageError extends Error {
  constructor(code, message) { super(message); this.name = 'StorageError'; this.code = code }
}
const conflict = () => new StorageError('conflict', 'In een ander tabblad is intussen iets gewijzigd. De nieuwste gegevens zijn geladen; probeer het nog eens.')

export function migrate(record) {
  let r = record
  if (r.schema > SCHEMA) throw new StorageError('nieuwer', 'Deze gegevens zijn van een nieuwere versie van de app. Werk de app bij.')
  while (r.schema < SCHEMA) r = MIGRATIONS[r.schema](r)
  return r
}

export function createStore(backend) {
  return {
    async load() {
      const record = await backend.get()
      return record ? migrate(record) : emptyState()
    },
    async save(state) {
      const next = { ...state, schema: SCHEMA, revision: crypto.randomUUID() }
      await backend.put(next, state.revision)
      return next
    },
    // de sleutel van de koersdienst staat los van de gegevens en komt dus nooit in een back-up
    getKey: () => backend.getKey(),
    setKey: key => backend.putKey(key),
    wipe: () => backend.clear(),
  }
}

export function memoryBackend(initial = null) {
  let record = initial && structuredClone(initial), apiKey = ''
  return {
    async getKey() { return apiKey },
    async putKey(k) { apiKey = k },
    async get() { return record && structuredClone(record) },
    async put(next, expected) {
      if ((record?.revision ?? '') !== expected) throw conflict()
      record = structuredClone(next)
    },
    async clear() { record = null; apiKey = '' },
  }
}

export function idbBackend(name = 'beleggingen') {
  let opened = null
  const unavailable = e => new StorageError('opslag', e?.name === 'QuotaExceededError'
    ? 'De opslag van dit apparaat is vol. Maak ruimte vrij en probeer het opnieuw.'
    : 'Je browser laat niet toe dat de app gegevens bewaart. Gebruik geen privé- of incognitovenster.')
  const open = () => opened ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(name, 1)
    request.onupgradeneeded = () => request.result.createObjectStore('state')
    request.onsuccess = () => {
      request.result.onversionchange = () => { request.result.close(); opened = null }
      resolve(request.result)
    }
    request.onerror = () => reject(request.error)
  }).catch(e => { opened = null; throw unavailable(e) })

  async function tx(mode, work) {
    const db = await open()
    return new Promise((resolve, reject) => {
      let result, failure
      try {
        const t = db.transaction('state', mode)
        t.oncomplete = () => resolve(result)
        t.onabort = () => reject(failure ?? unavailable(t.error))
        work(t.objectStore('state'), r => { result = r }, e => { failure = e; t.abort() })
      } catch (e) { reject(unavailable(e)) }
    })
  }
  return {
    get: () => tx('readonly', (store, done) => { const r = store.get('main'); r.onsuccess = () => done(r.result ?? null) }),
    put: (next, expected) => tx('readwrite', (store, _, fail) => {
      const r = store.get('main')
      r.onsuccess = () => (r.result?.revision ?? '') === expected ? store.put(next, 'main') : fail(conflict())
    }),
    getKey: () => tx('readonly', (store, done) => { const r = store.get('key'); r.onsuccess = () => done(typeof r.result === 'string' ? r.result : '') }),
    putKey: key => tx('readwrite', store => { key ? store.put(key, 'key') : store.delete('key') }),
    clear: () => tx('readwrite', store => { store.clear() }),
  }
}
