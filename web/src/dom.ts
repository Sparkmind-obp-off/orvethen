/** Tiny DOM helper. Everything is set via textContent/attributes: untrusted data is NEVER parsed as HTML. */
type Child = Node | string | number | null | undefined | false
type Attrs = Record<string, string | number | boolean | undefined | ((e: Event) => void)>

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Attrs = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag)
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === false) continue
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v)
    else if (v === true) el.setAttribute(k, '')
    else el.setAttribute(k, String(v))
  }
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue
    el.append(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c)
  }
  return el
}

export const clear = (el: Element) => el.replaceChildren()

export function toast(message: string, bad = false) {
  const box = document.getElementById('toasts')
  if (!box) return
  while (box.children.length >= 3) box.firstElementChild?.remove()
  const t = h(
    'div',
    { class: bad ? 'toast bad' : 'toast' },
    h('span', {}, message),
    h(
      'button',
      { class: 'toast-x', type: 'button', 'aria-label': 'Dismiss notification', onclick: () => t.remove() },
      '\u00d7',
    ),
  )
  box.append(t)
  setTimeout(() => t.remove(), 4000)
}

export type Tone = 'ok' | 'warn' | 'bad' | 'info' | 'neutral'
const TONES: Record<string, Tone> = {
  succeeded: 'ok',
  active: 'ok',
  approved: 'ok',
  enabled: 'ok',
  monitored: 'ok',
  consumed: 'ok',
  queued: 'info',
  running: 'info',
  ready: 'info',
  draft: 'neutral',
  awaiting_approval: 'warn',
  in_review: 'warn',
  reconciliation_required: 'warn',
  needs_reconciliation: 'warn',
  submitted: 'warn',
  policy_check: 'info',
  validating: 'info',
  failed: 'bad',
  cancelled: 'neutral',
  rejected: 'bad',
  expired: 'bad',
  invalidated: 'bad',
  timed_out: 'bad',
  budget_exceeded: 'bad',
  loop_detected: 'bad',
  suspended: 'bad',
  idle: 'neutral',
  retired: 'neutral',
  discovered: 'neutral',
  evaluated: 'neutral',
  disabled: 'neutral',
  paused: 'bad',
  archived: 'neutral',
  dormant: 'neutral',
  deny: 'bad',
  allow: 'ok',
  approval_required: 'warn',
}
export const badge = (text: string, tone?: Tone) =>
  h('span', { class: `badge ${tone ?? TONES[text] ?? 'neutral'}` }, text.replaceAll('_', ' '))

export function table(caption: string, headers: string[], rows: Child[][]): HTMLElement {
  return h(
    'div',
    { class: 'table-wrap' },
    h(
      'table',
      {},
      h('caption', {}, caption),
      h('thead', {}, h('tr', {}, ...headers.map((x) => h('th', { scope: 'col' }, x)))),
      h('tbody', {}, ...rows.map((r) => h('tr', {}, ...r.map((c) => h('td', {}, c))))),
    ),
  )
}

export const empty = (msg: string) => h('div', { class: 'empty' }, msg)
export const errorBox = (msg: string) => h('div', { class: 'err', role: 'alert' }, msg)
export const loading = () => h('div', { class: 'loading', 'aria-busy': 'true' }, 'Loading…')
export const short = (s: string | null | undefined, n = 14) =>
  s ? (s.length > n ? `${s.slice(0, n)}…` : s) : '—'
export const when = (iso: string | null | undefined) =>
  iso ? iso.replace('T', ' ').replace(/\.\d+Z$/, 'Z') : '—'
