import { api, newKey, type Task } from './api'
import { badge, clear, empty, h, loading, short, table, toast, when } from './dom'
import { act, confirmDialog, fail, formDialog, panelDialog } from './ui'

/* All authorization is enforced by the server. `perms` only decides which controls to SHOW. */

export const ALL_PERMISSIONS = [
  'venture:read',
  'task:read',
  'task:create',
  'task:execute',
  'workforce:read',
  'workforce:assign',
  'approval:request',
  'audit:read',
  'aggregate:read',
] as const

export const getPerms = async (ventureId: string): Promise<Set<string>> => {
  try {
    const r = await api.get<{ permissions: string[] }>(
      `/ventures/${encodeURIComponent(ventureId)}/my-permissions`,
    )
    return new Set(r.permissions)
  } catch {
    return new Set()
  }
}

const field = (label: string, control: Node, hint?: string) =>
  h('label', {}, label, control, hint ? h('span', { class: 'muted' }, hint) : null)

/* ------------------------------ Grants ------------------------------ */

interface Grant {
  id: string
  principal_id: string
  principal_name: string
  permissions: string[]
  expires_at: string | null
  created_at: string
  state: 'active' | 'expired' | 'revoked'
}

export async function renderGrants(el: HTMLElement, ventureId: string, ventureName: string): Promise<void> {
  const box = h('section', { id: 'grants-section', 'aria-labelledby': 'grants-h' })
  el.append(box)
  const reload = async () => {
    clear(box)
    box.append(h('h2', { id: 'grants-h' }, `Access grants — ${ventureName}`), loading())
    try {
      const [g, p] = await Promise.all([
        api.get<{ grants: Grant[] }>(`/ventures/${encodeURIComponent(ventureId)}/grants`),
        api.get<{
          principals: Array<{ id: string; name: string; type: string; role: string; status: string }>
        }>('/principals'),
      ])
      box.lastElementChild?.remove()
      box.append(
        h(
          'p',
          { class: 'muted' },
          'Grants are the only way a non-founder reaches a venture. They can expire and can be revoked at any time; the server re-checks them on every request.',
        ),
        h(
          'div',
          { class: 'row' },
          h(
            'button',
            {
              id: 'grant-open',
              class: 'btn primary',
              type: 'button',
              onclick: () =>
                formDialog({
                  title: `Grant access to ${ventureName}`,
                  description: 'Choose exactly the permissions needed. Optionally set an expiry.',
                  submitLabel: 'Grant access',
                  fields: [
                    field(
                      'Person or system',
                      h(
                        'select',
                        { name: 'principalId', required: true },
                        ...p.principals
                          .filter((x) => x.status === 'active' && x.role !== 'founder')
                          .map((x) => h('option', { value: x.id }, `${x.name} (${x.role})`)),
                      ),
                    ),
                    h(
                      'fieldset',
                      {},
                      h('legend', {}, 'Permissions'),
                      ...ALL_PERMISSIONS.map((perm) =>
                        h(
                          'label',
                          { class: 'check' },
                          h('input', {
                            type: 'checkbox',
                            name: 'perm',
                            value: perm,
                            checked: perm === 'venture:read',
                          }),
                          perm,
                        ),
                      ),
                    ),
                    field(
                      'Expires (optional, your local time)',
                      h('input', { type: 'datetime-local', name: 'expires' }),
                      'Leave empty for no expiry.',
                    ),
                  ],
                  onSubmit: async (d) => {
                    const permissions = d.getAll('perm').map(String)
                    if (permissions.length === 0) throw new Error('Select at least one permission')
                    const exp = String(d.get('expires') ?? '')
                    await api.post(`/ventures/${encodeURIComponent(ventureId)}/grants`, {
                      principalId: d.get('principalId'),
                      permissions,
                      expiresAt: exp ? new Date(exp).toISOString() : undefined,
                    })
                    toast('Grant created')
                    void reload()
                  },
                }),
            },
            'Grant access',
          ),
        ),
        g.grants.length
          ? table(
              'Grants on this venture (newest first)',
              ['Who', 'Permissions', 'State', 'Expires', 'Granted', 'Action'],
              g.grants.map((x) => [
                x.principal_name,
                h('span', { class: 'mono' }, x.permissions.join(', ')),
                badge(x.state === 'active' ? 'active' : x.state, x.state === 'active' ? 'ok' : 'neutral'),
                when(x.expires_at),
                when(x.created_at),
                x.state === 'revoked'
                  ? '—'
                  : h(
                      'button',
                      {
                        class: 'btn small danger',
                        type: 'button',
                        'aria-label': `Revoke access for ${x.principal_name}`,
                        onclick: async () => {
                          if (
                            await confirmDialog({
                              title: 'Revoke access?',
                              body: `${x.principal_name} will immediately lose these permissions on ${ventureName}: ${x.permissions.join(', ')}.`,
                              confirmLabel: 'Revoke access',
                              danger: true,
                            })
                          )
                            await act(
                              'Revoke',
                              () => api.post(`/grants/${x.id}/revoke`),
                              () => void reload(),
                            )
                        },
                      },
                      'Revoke',
                    ),
              ]),
            )
          : empty('No grants yet. Only the founder can access this venture.'),
      )
    } catch (e) {
      box.lastElementChild?.remove()
      box.append(fail(e))
    }
  }
  await reload()
}

/* ------------------------------ Workforce assignments ------------------------------ */

interface Assignment {
  id: string
  task_id: string
  task_title: string
  task_status: string
  assignment_role: string
  role_title: string
  candidate_name: string
  instance_id: string
  instance_status: string
  authority_ceiling: string
}
const UNASSIGNABLE = new Set(['draft', 'ready', 'awaiting_approval', 'queued'])

export async function renderAssignments(
  el: HTMLElement,
  ventureId: string,
  perms: Set<string>,
): Promise<void> {
  const box = h('section', { id: 'assignments-section', 'aria-labelledby': 'assign-h' })
  el.append(box)
  const reload = async () => {
    clear(box)
    box.append(h('h2', { id: 'assign-h' }, 'Task assignments'), loading())
    try {
      const r = await api.get<{ assignments: Assignment[] }>(
        `/ventures/${encodeURIComponent(ventureId)}/assignments`,
      )
      box.lastElementChild?.remove()
      box.append(
        r.assignments.length
          ? table(
              'Active assignments in this venture',
              ['Task', 'Task status', 'As', 'Role', 'Worker', 'Instance', 'Ceiling', 'Action'],
              r.assignments.map((a) => [
                a.task_title,
                badge(a.task_status),
                a.assignment_role,
                a.role_title,
                a.candidate_name,
                badge(a.instance_status),
                badge(a.authority_ceiling, 'info'),
                perms.has('workforce:assign') && UNASSIGNABLE.has(a.task_status)
                  ? h(
                      'button',
                      {
                        class: 'btn small',
                        type: 'button',
                        'aria-label': `Unassign ${a.candidate_name} from ${a.task_title}`,
                        onclick: () =>
                          unassignFlow(a.task_id, a.task_title, a.assignment_role, () => void reload()),
                      },
                      'Unassign',
                    )
                  : h('span', { class: 'muted' }, a.task_status === 'running' ? 'in progress' : '—'),
              ]),
            )
          : empty('Nothing is assigned. Instances are created only when a task is assigned.'),
      )
    } catch (e) {
      box.lastElementChild?.remove()
      box.append(fail(e))
    }
  }
  await reload()
}

async function unassignFlow(taskId: string, title: string, role: string, after: () => void) {
  if (
    await confirmDialog({
      title: 'Unassign worker?',
      body: `The ${role} will be removed from "${title}". The instance goes idle if it has no other work. This is audited.`,
      confirmLabel: 'Unassign',
    })
  )
    await act('Unassign', () => api.post(`/tasks/${taskId}/unassign`, { assignmentRole: role }), after)
}

async function assignFlow(task: Task, after: () => void) {
  let opts: {
    roles: Array<{ code: string; title: string; tier: string; authority_ceiling: string }>
    candidates: Array<{ id: string; kind: string; display_name: string; max_load: number; load: number }>
  }
  try {
    opts = await api.get(`/ventures/${encodeURIComponent(task.venture_id)}/workforce-options`)
  } catch (e) {
    toast(e instanceof Error ? e.message : 'Could not load options', true)
    return
  }
  if (opts.roles.length === 0 || opts.candidates.length === 0) {
    toast('No active roles or workers are available to assign.', true)
    return
  }
  formDialog({
    title: `Assign worker — ${task.title}`,
    description:
      'The server checks role permissions, data class, competencies, capacity and independence. A refusal lists the exact reasons.',
    submitLabel: 'Assign',
    fields: [
      field(
        'Role',
        h(
          'select',
          { name: 'roleCode', required: true },
          ...opts.roles.map((r) =>
            h('option', { value: r.code }, `${r.title} — ${r.tier}, ceiling ${r.authority_ceiling}`),
          ),
        ),
      ),
      field(
        'Worker',
        h(
          'select',
          { name: 'candidateId', required: true },
          ...opts.candidates.map((c) =>
            h('option', { value: c.id }, `${c.display_name} (${c.kind}) — load ${c.load}/${c.max_load}`),
          ),
        ),
      ),
      field(
        'Assign as',
        h(
          'select',
          { name: 'assignmentRole' },
          h('option', { value: 'assignee' }, 'Assignee (does the work)'),
          h('option', { value: 'reviewer' }, 'Reviewer (independent check)'),
        ),
      ),
    ],
    onSubmit: async (d) => {
      await api.post(`/tasks/${task.id}/assign`, {
        roleCode: d.get('roleCode'),
        candidateId: d.get('candidateId'),
        assignmentRole: d.get('assignmentRole'),
      })
      toast('Worker assigned')
      after()
    },
  })
}

/* ------------------------------ Task row actions ------------------------------ */

export function taskActions(task: Task, perms: Set<string>, after: () => void): Node[] {
  const out: Node[] = []
  const open = !['succeeded', 'failed', 'cancelled'].includes(task.status)
  if (perms.has('workforce:assign') && open && !task.assignee_instance_id)
    out.push(
      h(
        'button',
        { class: 'btn small', type: 'button', onclick: () => void assignFlow(task, after) },
        'Assign',
      ),
    )
  if (perms.has('workforce:assign') && UNASSIGNABLE.has(task.status) && task.assignee_instance_id)
    out.push(
      h(
        'button',
        {
          class: 'btn small',
          type: 'button',
          onclick: () => unassignFlow(task.id, task.title, 'assignee', after),
        },
        'Unassign',
      ),
    )
  if (perms.has('task:execute') && open && task.assignee_instance_id && task.status !== 'draft')
    out.push(
      h(
        'button',
        { class: 'btn small primary', type: 'button', onclick: () => void startRunFlow(task, after) },
        'Start mock run',
      ),
    )
  return out
}

/* ------------------------------ Runs ------------------------------ */

interface RunDetail {
  run: {
    id: string
    task_id: string
    status: string
    provider_id: string
    scenario: string | null
    step_count: number
    max_steps: number
    tokens_used: number
    token_budget: number
    error_code: string | null
    result_json: string | null
    created_at: string
    updated_at: string
  }
  pending: { tool: string; input_preview: string; action_type: string | null } | null
  steps: Array<{
    idx: number
    kind: string
    status: string
    tool_name: string | null
    error_code: string | null
  }>
  approval: {
    id: string
    status: string
    expires_at: string
    payload_hash: string
    action_type: string
    risk_class: string
    autonomy_level: string
  } | null
  evidence: Array<{
    seq: number
    occurred_at: string
    action: string
    decision: string
    actor_type: string
  }> | null
}

async function startRunFlow(task: Task, after: () => void) {
  let scenarios: Array<{ id: string; label: string; description: string }> = []
  try {
    scenarios = (await api.get<{ scenarios: typeof scenarios }>('/run-scenarios')).scenarios
  } catch (e) {
    toast(e instanceof Error ? e.message : 'Could not load scenarios', true)
    return
  }
  let started: string | null = null
  const desc = h('p', { class: 'muted', id: 'scenario-desc' }, scenarios[0]?.description ?? '')
  const sel = h(
    'select',
    {
      name: 'scenario',
      required: true,
      onchange: (e: Event) => {
        const v = (e.target as HTMLSelectElement).value
        desc.textContent = scenarios.find((s) => s.id === v)?.description ?? ''
      },
    },
    ...scenarios.map((s) => h('option', { value: s.id }, s.label)),
  )
  formDialog({
    title: `Start mock run — ${task.title}`,
    description: 'Mock providers only. No live model, network or external system is contacted in this build.',
    submitLabel: 'Start run',
    fields: [field('Scenario', sel), desc],
    onSubmit: async (d) => {
      const r = await api.post<RunDetail>(`/tasks/${task.id}/runs`, { scenario: d.get('scenario') })
      started = r.run.id
    },
  })
  // Open the run panel once the form dialog has closed after a successful start.
  const wait = setInterval(() => {
    if (document.querySelector('dialog[open]')) return
    clearInterval(wait)
    if (started) {
      after()
      void openRunPanel(started, true, after)
    }
  }, 120)
  setTimeout(() => clearInterval(wait), 120_000)
}

export async function openRunPanel(runId: string, isFounder: boolean, after: () => void): Promise<void> {
  const panel = panelDialog('Run details')
  const draw = async () => {
    clear(panel.body)
    panel.body.append(loading())
    let d: RunDetail
    try {
      d = await api.get<RunDetail>(`/runs/${encodeURIComponent(runId)}`)
    } catch (e) {
      clear(panel.body)
      panel.body.append(fail(e))
      return
    }
    clear(panel.body)
    const r = d.run
    const refresh = () => {
      after()
      void draw()
    }
    panel.body.append(
      h(
        'div',
        { class: 'row' },
        badge(r.status),
        badge('mock provider', 'neutral'),
        r.scenario ? badge(r.scenario, 'info') : null,
      ),
      h(
        'dl',
        { class: 'kv' },
        h('dt', {}, 'Run'),
        h('dd', { class: 'mono' }, r.id),
        h('dt', {}, 'Steps'),
        h('dd', {}, `${r.step_count}/${r.max_steps}`),
        h('dt', {}, 'Tokens'),
        h('dd', {}, `${r.tokens_used}/${r.token_budget}`),
        h('dt', {}, 'Stop reason'),
        h('dd', {}, r.error_code ?? '—'),
        h('dt', {}, 'Result'),
        h('dd', { class: 'mono' }, r.result_json ?? '—'),
        h('dt', {}, 'Updated'),
        h('dd', {}, when(r.updated_at)),
      ),
    )

    if (r.status === 'awaiting_approval') {
      const a = d.approval
      const box = h(
        'section',
        { class: 'card', 'aria-labelledby': 'apr-h' },
        h('h3', { id: 'apr-h' }, 'Founder approval required'),
        h(
          'p',
          { class: 'muted' },
          `The run paused before calling "${d.pending?.tool ?? '?'}" (${d.pending?.action_type ?? 'unknown action'}). It continues only with an approval bound to this exact payload. Nothing external happens in this build: the action is simulated.`,
        ),
        h(
          'dl',
          { class: 'kv' },
          h('dt', {}, 'Pending payload'),
          h('dd', { class: 'mono' }, d.pending?.input_preview ?? '—'),
        ),
      )
      const acts = h('div', { class: 'row' })
      const needNew = !a || ['rejected', 'expired', 'invalidated', 'consumed'].includes(a.status)
      if (a)
        box.append(
          h(
            'dl',
            { class: 'kv' },
            h('dt', {}, 'Approval'),
            h('dd', {}, badge(a.status)),
            h('dt', {}, 'Risk / level'),
            h('dd', {}, `${a.risk_class} / ${a.autonomy_level}`),
            h('dt', {}, 'Expires'),
            h('dd', {}, when(a.expires_at)),
            h('dt', {}, 'Payload hash'),
            h('dd', { class: 'mono' }, a.payload_hash),
          ),
        )
      if (needNew)
        acts.append(
          h(
            'button',
            {
              class: 'btn primary',
              type: 'button',
              onclick: () =>
                act('Request approval', () => api.post(`/runs/${r.id}/request-approval`), refresh),
            },
            a ? 'Request a new approval' : 'Request approval',
          ),
        )
      else if (a?.status === 'submitted') {
        if (isFounder)
          acts.append(
            h(
              'button',
              {
                class: 'btn primary',
                type: 'button',
                onclick: async () => {
                  if (
                    await confirmDialog({
                      title: 'Approve this exact payload?',
                      body: `Approves only ${a.action_type} with payload hash ${short(a.payload_hash, 16)}. A changed payload will not be accepted.`,
                      confirmLabel: 'Approve exact payload',
                    })
                  )
                    await act(
                      'Approve',
                      () =>
                        api.post(`/approvals/${a.id}/decision`, {
                          decision: 'approved',
                          reason: 'approved from run panel',
                        }),
                      refresh,
                    )
                },
              },
              'Approve exact payload',
            ),
            h(
              'button',
              {
                class: 'btn danger',
                type: 'button',
                onclick: () =>
                  act(
                    'Reject',
                    () =>
                      api.post(`/approvals/${a.id}/decision`, {
                        decision: 'rejected',
                        reason: 'rejected from run panel',
                      }),
                    refresh,
                  ),
              },
              'Reject',
            ),
          )
        else acts.append(h('span', { class: 'muted' }, 'Waiting for the founder to decide this approval.'))
      } else if (a?.status === 'approved')
        acts.append(
          h(
            'button',
            {
              class: 'btn primary',
              type: 'button',
              onclick: () =>
                act(
                  'Resume run',
                  () =>
                    api.post(`/runs/${r.id}/resume`, { approvalId: a.id }, { 'idempotency-key': newKey() }),
                  refresh,
                ),
            },
            'Resume run',
          ),
        )
      box.append(acts)
      panel.body.append(box)
    }

    panel.body.append(
      d.steps.length
        ? table(
            'Trace',
            ['#', 'Kind', 'Status', 'Tool', 'Code'],
            d.steps.map((s) => [
              String(s.idx),
              s.kind,
              badge(s.status),
              s.tool_name ?? '—',
              s.error_code ?? '—',
            ]),
          )
        : empty('No steps recorded yet.'),
    )
    panel.body.append(
      d.evidence === null
        ? empty('Audit evidence requires audit:read on this venture.')
        : d.evidence.length
          ? table(
              'Audit evidence for this run',
              ['Seq', 'When', 'Action', 'Decision', 'Actor'],
              d.evidence.map((e) => [
                String(e.seq),
                when(e.occurred_at),
                h('span', { class: 'mono' }, e.action),
                badge(e.decision),
                e.actor_type,
              ]),
            )
          : empty('No audit events yet.'),
    )
    if (
      !['succeeded', 'failed', 'cancelled', 'timed_out', 'budget_exceeded', 'loop_detected'].includes(
        r.status,
      )
    )
      panel.body.append(
        h(
          'div',
          { class: 'row' },
          h(
            'button',
            {
              class: 'btn',
              type: 'button',
              onclick: async () => {
                if (
                  await confirmDialog({
                    title: 'Cancel this run?',
                    body: 'The run stops. Nothing external was changed by this mock runtime.',
                    confirmLabel: 'Cancel run',
                    danger: true,
                  })
                )
                  await act(
                    'Cancel run',
                    () => api.post(`/runs/${r.id}/cancel`, { reason: 'cancelled from run panel' }),
                    refresh,
                  )
              },
            },
            'Cancel run',
          ),
        ),
      )
  }
  await draw()
}
