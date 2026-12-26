/** Minimale CSV-lezer (RFC 4180): standaard komma-gescheiden, velden tussen aanhalingstekens, BOM toegestaan. */
export function parseCsv(text, separator = ',') {
  const rows = []
  let row = [], field = '', quoted = false
  const s = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (quoted) {
      if (c !== '"') field += c
      else if (s[i + 1] === '"') { field += '"'; i++ }
      else quoted = false
    } else if (c === '"' && field === '') quoted = true
    else if (c === separator) { row.push(field); field = '' }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++
      row.push(field); rows.push(row); row = []; field = ''
    } else field += c
  }
  if (quoted) throw new Error('CSV is beschadigd: een aanhalingsteken wordt niet afgesloten.')
  if (field !== '' || row.length) { row.push(field); rows.push(row) }
  return rows.filter(r => !(r.length === 1 && r[0] === ''))
}

/** Nederlands getal (1.234,56). Ongeldig of leeg geeft NaN. */
export function parseNumber(s) {
  const t = String(s).trim()
  if (!/^-?(\d{1,3}(\.\d{3})+|\d+)(,\d+)?$/.test(t)) return NaN
  return Number(t.replace(/\./g, '').replace(',', '.'))
}
