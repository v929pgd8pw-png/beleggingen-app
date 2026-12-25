/**
 * Belangen per bedrijf: vertaling van funds.py `exposures` (tests/reference/funds.py).
 * Koppelen gebeurt alleen op exact dezelfde naam (hoofdletters en witruimte tellen niet) plus een expliciete
 * aliaslijst. Namen die op elkaar lijken worden nooit automatisch samengevoegd.
 */
export const SCALE_TOLERANCE = 1.02 // som van gewichten mag hooguit 2% boven 100% liggen (afronding)
export const PARTIAL_BELOW = 0.95   // onder 95% bekende weging heet een fonds 'gedeeltelijk'
export const UNKNOWN = 'onbekend'

export const normalise = name => String(name).normalize('NFC').trim().replace(/\s+/g, ' ').toUpperCase()

/**
 * positions: [{isin, name, value, isFund, country?, sector?}]; contents: Map isin -> {lines: [{name, weight, country?, sector?}],
 * source, asOf, proxyOf?}; weight is een fractie. aliases: {isin of exacte naam: bedrijfsnaam}.
 */
export function exposures(positions, contents = new Map(), aliases = {}) {
  const alias = new Map(Object.entries(aliases).map(([k, v]) => [normalise(k), v]))
  const companies = new Map(), countries = new Map(), sectors = new Map(), coverage = []
  let total = 0

  const company = name => {
    const shown = alias.get(normalise(name)) ?? String(name).trim().replace(/\s+/g, ' ')
    const key = normalise(shown)
    return companies.get(key) ?? companies.set(key, { name: shown, direct: 0, via: {}, total: 0 }).get(key)
  }
  const add = (map, label, value) => { const key = label || UNKNOWN; map.set(key, (map.get(key) || 0) + value) }
  const spread = (value, item) => { add(countries, item.country, value); add(sectors, item.sector, value) }

  for (const p of positions) {
    const name = p.name || p.isin
    const row = { isin: p.isin, name, value: 0, lines: 0, known: 0, status: 'geen koers', unknownValue: 0, source: null, asOf: null, proxyOf: null, warnings: [] }
    if (!Number.isFinite(p.value)) {
      row.warnings.push('koers ontbreekt; niet meegeteld')
      coverage.push(row)
      continue
    }
    total += p.value
    if (!p.isFund) {
      company(alias.get(normalise(p.isin)) ?? name).direct += p.value
      spread(p.value, p)
      continue
    }
    const fund = contents.get(p.isin), lines = fund?.lines ?? []
    Object.assign(row, { value: p.value, lines: lines.length, source: fund?.source ?? null, asOf: fund?.asOf ?? null, proxyOf: fund?.proxyOf ?? null })
    const merged = new Map(), usable = []
    for (const line of lines) {
      const w = line.weight
      if (!Number.isFinite(w) || !line.name) { row.warnings.push('regel zonder naam of weging overgeslagen'); continue }
      if (w < 0) { row.warnings.push(`negatieve weging bij ${line.name}: apart beoordelen`); continue }
      const key = normalise(line.name)
      if (merged.has(key)) row.warnings.push(`dubbele regel ${line.name} opgeteld`)
      merged.set(key, { name: merged.get(key)?.name ?? line.name, weight: (merged.get(key)?.weight ?? 0) + w })
      usable.push(line)
    }
    const known = [...merged.values()].reduce((s, l) => s + l.weight, 0)
    if (!merged.size) row.status = 'geen gegevens'
    else if (known > SCALE_TOLERANCE) {
      row.status = 'schaal onzeker'
      row.warnings.push(`som gewichten ${known.toFixed(2)} > 1: mogelijk procenten in plaats van fracties; niet meegeteld`)
    } else row.status = known >= PARTIAL_BELOW ? 'volledig' : 'gedeeltelijk'

    if (row.status === 'volledig' || row.status === 'gedeeltelijk') {
      for (const { name: line, weight } of merged.values()) {
        const c = company(line)
        c.via[p.isin] = (c.via[p.isin] || 0) + p.value * weight
      }
      // een afronding boven 100% mag landen en sectoren niet boven de fondswaarde brengen
      const scale = known > 1 ? 1 / known : 1
      for (const line of usable) spread(p.value * line.weight * scale, line)
      row.known = known
      row.unknownValue = p.value * Math.max(0, 1 - known)
    } else row.unknownValue = p.value
    if (row.unknownValue) spread(row.unknownValue, {})
    coverage.push(row)
  }

  const ranked = [...companies.values()]
  for (const c of ranked) c.total = c.direct + Object.values(c.via).reduce((s, v) => s + v, 0)
  ranked.sort((a, b) => b.total - a.total)
  const identified = ranked.reduce((s, c) => s + c.total, 0)
  const unknown = coverage.reduce((s, c) => s + c.unknownValue, 0)
  const top = ranked.slice(0, 5), top5 = top.reduce((s, c) => s + c.total, 0)
  const share = v => total ? v / total : null
  const totals = map => [...map].map(([name, value]) => ({ name, value, share: share(value) })).sort((a, b) => b.value - a.value)
  return {
    total, companies: ranked, coverage, identified, identifiedShare: share(identified), unknown, unknownShare: share(unknown),
    top, top5, top5Share: share(top5), countries: totals(countries), sectors: totals(sectors),
  }
}
