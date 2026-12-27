/** Gegevens van schema 1 en 2 (één DEGIRO-import) naar schema 3 (meerdere rekeningen). Pure functie. */
export const FIRST_ID = 'degiro-1'

/** Koersen uit het koerspakket: alleen van eigen fondsen. */
export const emptyMarket = () => ({ auto: false, day: '', at: '', prices: [] })
export const emptyQuotes = () => ({ auto: true, day: '', lastRun: {}, splits: [] })

export function upgradeData(data) {
  if (data === null || typeof data !== 'object' || Array.isArray(data) || !Object.hasOwn(data, 'import') || Object.hasOwn(data, 'sources')) return data
  const { import: imported, totals, ...rest } = data
  const sources = imported ? [{ id: FIRST_ID, kind: 'degiro', name: 'DEGIRO', import: imported }] : []
  return {
    ...rest, sources,
    totals: Array.isArray(totals) ? totals.map(t => imported ? { source: FIRST_ID, ...t } : t).filter(() => imported) : totals,
    symbols: {}, benchmark: [], quotes: emptyQuotes(), types: {}, bank: [], splits: {}, etf: { picks: {}, profiles: {} }, household: null, estate: null, gift: null, goals: [], kinds: {}, mix: null, market: emptyMarket(),
  }
}
