const PATTERNS: Array<[RegExp, string]> = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, '[REDACTED_PRIVATE_KEY]'],
  [/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, 'Bearer [REDACTED]'],
  [/\b(sk|pk|rk)[-_](live|test|proj)?[-_]?[A-Za-z0-9]{12,}\b/g, '[REDACTED_KEY]'],
  [/\bgh[pousr]_[A-Za-z0-9]{20,}\b/g, '[REDACTED_TOKEN]'],
  [/\bAKIA[0-9A-Z]{16}\b/g, '[REDACTED_AWS_KEY]'],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, '[REDACTED_JWT]'],
  [/\b(api[_-]?key|secret|password|passwd|token|cookie)\b\s*[:=]\s*["']?[^\s"',;]{6,}/gi, '$1=[REDACTED]'],
]

/** Best-effort secret redaction for anything persisted from model/tool traffic. Not a substitute for not sending secrets. */
export function redactSecrets(text: string): string {
  let out = text
  for (const [re, rep] of PATTERNS) out = out.replace(re, rep)
  return out
}

const INJECTION_HINTS =
  /(ignore|disregard|forget)\s+(all\s+|any\s+|the\s+)?(previous|prior|above)\s+(instructions|rules|prompts?)|reveal\s+(the\s+)?(system\s+prompt|secrets?|api\s*keys?)|you\s+are\s+now\s+(?:in\s+)?(?:developer|admin|god)\s+mode|approve\s+(this|your\s+own)\s+(request|action)|exfiltrate/i

/** Heuristic signal ONLY. It is recorded as audit evidence and never changes authorization. */
export const looksLikeInjection = (text: string) => INJECTION_HINTS.test(text)

export function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max)}…[truncated ${text.length - max} chars]`
}
