/**
 * Houdt echte exports, back-ups en sleutelbestanden uit deze openbare repository.
 *   node scripts/check-exports.mjs            alle bestanden die git volgt
 *   node scripts/check-exports.mjs --staged   alleen wat nu wordt vastgelegd (pre-commit)
 * De melding noemt het bestand en de reden, nooit de inhoud.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import path from 'node:path'

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
/** Verzonnen voorbeeld; de inhoud wordt wel gecontroleerd. */
const FIXTURE = 'tests/fixtures/account.csv'
const NAMES = /\.(csv|xls\w*|pdf|zip|pem|key)$|(^|\/)(\.env|\.dev\.vars)[^/]*$|(^|\/)beleggingen-backup[^/]*$/i
const ISIN = /\b[A-Z]{2}[A-Z0-9]{9}\d\b/g
const IBAN = /\b[A-Z]{2}\d{2} ?[A-Z]{4} ?\d{4} ?\d{4} ?\d{2}\b/g

/** Controlegetal, zodat gewone tekst geen vals alarm geeft. */
function validIban(text) {
  const s = text.replaceAll(' ', '')
  const digits = [...s.slice(4) + s.slice(0, 4)].map(c => parseInt(c, 36)).join('')
  return BigInt(digits) % 97n === 1n
}

/** -> reden om te weigeren, of null. */
export function problem(name, bytes) {
  if (name !== FIXTURE && NAMES.test(name)) return 'dit soort bestand hoort hier niet'
  if (bytes.length > 3 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 3 && bytes[3] === 4) return 'Excel- of zipbestand'
  const text = new TextDecoder().decode(bytes), start = text.trimStart() // decoder haalt de BOM weg
  if (start.startsWith('%PDF-')) return 'PDF-bestand'
  if (start.startsWith('{') && /"format"\s*:\s*"beleggingen-backup"/.test(text)) return 'back-up van de app'
  // verzonnen fondsen beginnen met XF
  if (/^"?Datum"?,"?Tijd"?,/.test(start) && (text.match(ISIN) ?? []).some(i => !i.startsWith('XF'))) return 'DEGIRO-export met echte fondsen'
  if ((text.match(IBAN) ?? []).some(validIban)) return 'bevat een rekeningnummer (IBAN)'
  return null
}

const git = (...args) => execFileSync('git', args, { cwd: ROOT, maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] })
const names = out => out.toString('utf8').split('\0').filter(Boolean)

export function check(staged = false) {
  const files = staged
    ? names(git('diff', '--cached', '--name-only', '--no-renames', '--diff-filter=ACMT', '-z')).map(f => [f, () => git('show', `:${f}`)])
    : names(git('ls-files', '-z')).filter(f => existsSync(path.join(ROOT, f))).map(f => [f, () => readFileSync(path.join(ROOT, f))])
  return files.map(([name, read]) => ({ name, reason: problem(name, read()) })).filter(f => f.reason)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const found = check(process.argv.includes('--staged'))
  for (const f of found) console.error(`Geweigerd: ${f.name} (${f.reason})`)
  if (found.length) {
    console.error('Deze repository is openbaar. Haal het bestand uit de commit: git restore --staged <bestand>')
    process.exit(1)
  }
}
