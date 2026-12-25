/**
 * Koppelvlak voor de benchmarkvergelijking. De berekening volgt zodra er een koerspakket is:
 * dat pakket kan dan een functie met deze handtekening leveren en aan snapshot.build meegeven.
 * compare({index, activities, symbol, prices}) -> {status, symbol, reden?, ...}
 */
export function compare({ symbol = null } = {}) {
  return { status: 'niet beschikbaar', symbol, reden: 'Er is nog geen koerspakket voor de benchmark.' }
}
