import { timingSafeEqual } from '../lib/hash'

const enc = new TextEncoder()
const b64u = (buf: ArrayBuffer | Uint8Array) => {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf)
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
const fromB64u = (s: string) =>
  Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))

async function hmac(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  return b64u(await crypto.subtle.sign('HMAC', key, enc.encode(data)))
}

export const MIN_SECRET_LENGTH = 32
export const SESSION_TTL_SECONDS = 8 * 60 * 60

export interface SessionPayload {
  pid: string
  exp: number
}

/** Signed, expiring token carrying ONLY the principal id. Role and scope are always re-read from the database. */
export async function signSession(
  secret: string,
  pid: string,
  now: Date,
  ttl = SESSION_TTL_SECONDS,
): Promise<string> {
  if (!secret || secret.length < MIN_SECRET_LENGTH) throw new Error('SESSION_SECRET missing or too short')
  const body = b64u(
    enc.encode(JSON.stringify({ pid, exp: Math.floor(now.getTime() / 1000) + ttl } satisfies SessionPayload)),
  )
  return `${body}.${await hmac(secret, body)}`
}

export async function verifySession(
  secret: string | undefined,
  token: string | undefined,
  now: Date,
): Promise<SessionPayload | null> {
  if (!secret || secret.length < MIN_SECRET_LENGTH || !token) return null
  const [body, sig, extra] = token.split('.')
  if (!body || !sig || extra !== undefined) return null
  if (!timingSafeEqual(sig, await hmac(secret, body))) return null
  try {
    const p = JSON.parse(new TextDecoder().decode(fromB64u(body))) as SessionPayload
    if (typeof p.pid !== 'string' || typeof p.exp !== 'number' || p.exp * 1000 <= now.getTime()) return null
    return p
  } catch {
    return null
  }
}
