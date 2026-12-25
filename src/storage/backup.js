/** Versleutelde back-up: PBKDF2-SHA-256 en AES-256-GCM. Het wachtwoord wordt nergens bewaard. */
import { validateData } from './validate.js'

export const FORMAT = 'beleggingen-backup'
export const ITERATIONS = 600000
export const MAX_ITERATIONS = 2000000
export const MAX_BACKUP_BYTES = 30 * 1024 * 1024
export const MIN_PASSWORD = 10

export class BackupError extends Error {
  constructor(code, message) { super(message); this.name = 'BackupError'; this.code = code }
}
const notBackup = () => new BackupError('geen_backup', 'Dit bestand is geen back-up van deze app.')

const toBase64 = bytes => {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}
const fromBase64 = text => Uint8Array.from(atob(text), c => c.charCodeAt(0))
const aad = h => new TextEncoder().encode(`${h.format}|${h.version}|${h.iterations}`)

async function deriveKey(password, salt, iterations) {
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(password.normalize('NFC')), 'PBKDF2', false, ['deriveKey'])
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
}

export async function createBackup(data, password) {
  if (password.length < MIN_PASSWORD) throw new BackupError('kort', `Het wachtwoord moet minstens ${MIN_PASSWORD} tekens zijn.`)
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12))
  const header = { format: FORMAT, version: 1, iterations: ITERATIONS }
  const key = await deriveKey(password, salt, ITERATIONS)
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad(header) }, key, new TextEncoder().encode(JSON.stringify(data)))
  return JSON.stringify({ ...header, salt: toBase64(salt), iv: toBase64(iv), data: toBase64(new Uint8Array(cipher)) })
}

/** Controleert de kop vóór er gerekend wordt. */
export function readHeader(text) {
  if (text.length > MAX_BACKUP_BYTES) throw new BackupError('geen_backup', 'Dit bestand is te groot om een back-up te zijn.')
  let file
  try { file = JSON.parse(text) } catch { throw notBackup() }
  if (file?.format !== FORMAT) throw notBackup()
  if (file.version !== 1) throw new BackupError('versie', 'Deze back-up is van een andere versie van de app.')
  if (!Number.isInteger(file.iterations) || file.iterations < ITERATIONS || file.iterations > MAX_ITERATIONS) throw notBackup()
  const out = { format: file.format, version: file.version, iterations: file.iterations }
  try {
    for (const k of ['salt', 'iv', 'data']) out[k] = fromBase64(file[k])
  } catch { throw notBackup() }
  if (out.salt.length !== 16 || out.iv.length !== 12 || out.data.length < 16) throw notBackup()
  return out
}

export async function readBackup(text, password) {
  const file = readHeader(text)
  let bytes
  try {
    const key = await deriveKey(password, file.salt, file.iterations)
    bytes = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: file.iv, additionalData: aad(file) }, key, file.data)
  } catch { throw new BackupError('wachtwoord', 'Het wachtwoord klopt niet, of het bestand is beschadigd.') }
  try {
    return validateData(JSON.parse(new TextDecoder().decode(bytes)))
  } catch { throw new BackupError('inhoud', 'De inhoud van deze back-up klopt niet en is niet teruggezet.') }
}
