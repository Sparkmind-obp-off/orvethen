import { ApiError } from './api'
import { errorBox, h, toast } from './dom'

/** Human-readable message for an API error, including machine-readable refusal reasons when the server sends them. */
export function describeError(e: unknown): string {
  if (!(e instanceof ApiError)) return 'Something went wrong. Please retry.'
  const d = e.details as { failures?: Array<{ code: string; detail?: string }> } | undefined
  const reasons = Array.isArray(d?.failures)
    ? d.failures.map((f) => (f.detail ? `${f.code} (${f.detail})` : f.code)).join('; ')
    : ''
  const base = e.requestId ? `${e.message} (ref ${e.requestId})` : e.message
  return reasons ? `${base} — ${reasons}` : base
}

export const fail = (e: unknown): HTMLElement => errorBox(describeError(e))

/** Run a mutation, toast the outcome, and refresh on success. Resolves true on success. */
export async function act(label: string, fn: () => Promise<unknown>, after?: () => void): Promise<boolean> {
  try {
    await fn()
    toast(`${label}: done`)
    after?.()
    return true
  } catch (e) {
    toast(e instanceof ApiError ? `${label}: ${e.message}` : `${label}: failed`, true)
    return false
  }
}

function openModal(dlg: HTMLDialogElement, opener: Element | null) {
  document.body.append(dlg)
  dlg.addEventListener('close', () => {
    dlg.remove()
    if (opener instanceof HTMLElement && opener.isConnected) opener.focus()
  })
  dlg.showModal() // native modal: focus trap, Escape closes, inert background
}

/**
 * Confirmation for consequential actions. Cancel is the focused default so an accidental Enter never confirms.
 * Resolves true only on an explicit confirm.
 */
export function confirmDialog(o: {
  title: string
  body: string
  confirmLabel: string
  danger?: boolean
}): Promise<boolean> {
  const opener = document.activeElement
  return new Promise((resolve) => {
    let answer = false
    const dlg = h(
      'dialog',
      { class: 'dlg', 'aria-labelledby': 'dlg-title' },
      h('h2', { id: 'dlg-title' }, o.title),
      h('p', {}, o.body),
      h(
        'div',
        { class: 'dlg-actions' },
        h('button', { class: 'btn', type: 'button', autofocus: true, onclick: () => dlg.close() }, 'Cancel'),
        h(
          'button',
          {
            class: o.danger ? 'btn danger' : 'btn primary',
            type: 'button',
            onclick: () => {
              answer = true
              dlg.close()
            },
          },
          o.confirmLabel,
        ),
      ),
    )
    dlg.addEventListener('close', () => resolve(answer))
    openModal(dlg, opener)
  })
}

/**
 * Form dialog. `onSubmit` throws to keep the dialog open and show the safe error inline.
 * Submit is disabled while the request is in flight (no double submit).
 */
export function formDialog(o: {
  title: string
  description?: string
  fields: Node[]
  submitLabel: string
  onSubmit: (data: FormData) => Promise<void>
}): void {
  const opener = document.activeElement
  const errSlot = h('div', { 'aria-live': 'assertive' })
  const submit = h('button', { class: 'btn primary', type: 'submit' }, o.submitLabel)
  const form = h(
    'form',
    {
      class: 'stack',
      onsubmit: async (e: Event) => {
        e.preventDefault()
        errSlot.replaceChildren()
        submit.disabled = true
        try {
          await o.onSubmit(new FormData(e.target as HTMLFormElement))
          dlg.close()
        } catch (err) {
          errSlot.replaceChildren(fail(err))
          submit.disabled = false
        }
      },
    },
    ...o.fields,
    errSlot,
    h(
      'div',
      { class: 'dlg-actions' },
      h('button', { class: 'btn', type: 'button', onclick: () => dlg.close() }, 'Cancel'),
      submit,
    ),
  )
  const dlg = h(
    'dialog',
    { class: 'dlg', 'aria-labelledby': 'dlg-title' },
    h('h2', { id: 'dlg-title' }, o.title),
    o.description ? h('p', { class: 'muted' }, o.description) : null,
    form,
  )
  openModal(dlg, opener)
}

/** Large read-only/interactive panel (run details). Returns a handle so content can be re-rendered in place. */
export function panelDialog(title: string): { body: HTMLElement; close: () => void } {
  const opener = document.activeElement
  const body = h('div', { class: 'stack' })
  const dlg = h(
    'dialog',
    { class: 'dlg wide', 'aria-labelledby': 'dlg-title' },
    h(
      'div',
      { class: 'dlg-head' },
      h('h2', { id: 'dlg-title' }, title),
      h(
        'button',
        { class: 'btn small', type: 'button', 'aria-label': 'Close', onclick: () => dlg.close() },
        'Close',
      ),
    ),
    body,
  )
  openModal(dlg, opener)
  return { body, close: () => dlg.close() }
}
