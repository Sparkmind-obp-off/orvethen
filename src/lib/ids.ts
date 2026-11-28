const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'

/** Sortable, prefixed identifier: `<prefix>_<10 chars time><16 chars random>`. */
export function newId(prefix: string, now: Date = new Date()): string {
  let t = now.getTime()
  let time = ''
  for (let i = 0; i < 10; i++) {
    time = ALPHABET[t % 32] + time
    t = Math.floor(t / 32)
  }
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  let rand = ''
  for (const b of bytes) rand += ALPHABET[b % 32]
  return `${prefix}_${time}${rand}`
}
