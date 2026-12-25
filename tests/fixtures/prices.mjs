/** Verzonnen antwoorden van de koersdiensten, en een nep-fetch die alle aanvragen bijhoudt. */
export const KEY = 'TESTKEY123'
export const NOW = new Date('2026-03-18T12:00:00Z')

export const row = (close, adjusted = close, dividend = 0) =>
  ({ '4. close': close.toFixed(4), '5. adjusted close': adjusted.toFixed(4), '7. dividend amount': dividend.toFixed(4) })
export const series = (symbol, rows = { '2026-03-06': row(100), '2026-03-13': row(102), '2026-03-17': row(103) }) =>
  ({ 'Meta Data': { '2. Symbol': symbol, '3. Last Refreshed': '2026-03-17' }, 'Weekly Adjusted Time Series': rows })
export const listing = (symbol, mic_code, currency, instrument_name = 'Voorbeeld Wereld UCITS ETF') =>
  ({ symbol, instrument_name, mic_code, currency, instrument_type: 'ETF' })

export const NOTES = {
  daily: k => ({ Information: `We have detected your API key as ${k} and our standard API rate limit is 25 requests per day. Please subscribe to any of the premium plans.` }),
  minute: () => ({ Information: 'Please consider spreading out your free API requests more sparingly (1 request per second). The free key rate limit is 25 requests per day.' }),
  oldMinute: () => ({ Note: 'Our standard API call frequency is 5 calls per minute and 500 calls per day.' }),
  badKey: k => ({ 'Error Message': `the parameter apikey is invalid or missing (${k}).` }),
  unknown: () => ({ 'Error Message': 'Invalid API call. Please retry or visit the documentation.' }),
  premium: () => ({ Information: 'Thank you! This is a premium endpoint.' }),
}

export const reply = (body, status = 200, headers = {}) =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers })

/** routes: {av: symbool -> antwoord, td: isin -> [beursregels], fx: rates}; antwoord mag een functie zijn. */
export function fakeFetch({ av = {}, td = {}, fx = {} } = {}) {
  const calls = []
  const fetch = async (url, options) => {
    calls.push({ url, options })
    const u = new URL(url)
    if (u.hostname === 'api.twelvedata.com') return reply({ data: td[u.searchParams.get('symbol')] ?? [] })
    if (u.hostname === 'api.frankfurter.dev') return typeof fx === 'function' ? fx() : reply({ base: 'EUR', rates: fx })
    const symbol = u.searchParams.get('symbol'), answer = av[symbol] ?? series(symbol)
    return reply(typeof answer === 'function' ? answer() : answer)
  }
  return { fetch, calls, hosts: host => calls.filter(c => new URL(c.url).hostname === host) }
}
