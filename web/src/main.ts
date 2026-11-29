import {
  ApiError,
  api,
  newKey,
  type Approval,
  type AuditEvent,
  type Cockpit,
  type Me,
  type Task,
} from './api'
import { badge, clear, empty, errorBox, h, loading, short, table, toast, when } from './dom'
import { getPerms, openRunPanel, renderAssignments, renderGrants, taskActions } from './flows'
import { act, fail } from './ui'

const NAV: Array<[string, string]> = [
  ['#/', 'Founder Home'],
  ['#/ventures', 'Portfolio & Ventures'],
  ['#/organization', 'Organization & Departments'],
  ['#/workforce', 'Roles & Workforce'],
  ['#/tasks', 'Tasks & Workflows'],
  ['#/runtime', 'Agent & Capability Runtime'],
  ['#/approvals', 'Approvals & Governance'],
  ['#/audit', 'Audit & Evidence'],
  ['#/settings', 'Settings & Security'],
]

const app = document.getElementById('app') as HTMLElement
let me: Me | null = null
let cockpit: Cockpit | null = null

const getVenture = () => sessionStorage.getItem('orv_venture') ?? ''
const setVenture = (id: string) => sessionStorage.setItem('orv_venture', id)

/* ------------------------------ Login ------------------------------ */
async function renderLogin() {
  clear(app)
  const box = h('div', { class: 'login' })
  app.append(box)
  box.append(
    h('h1', {}, 'ORVETHEN'),
    h('p', { class: 'lede' }, 'The Operating Intelligence Behind Multiple Ventures.'),
  )
  box.append(loading())
  try {
    let r = await api.get<{ personas: Array<{ id: string; name: string; role: string }> }>('/dev/personas')
    if (r.personas.length === 0) {
      await api.post('/dev/seed')
      r = await api.get('/dev/personas')
    }
    clear(box)
    box.append(
      h('h1', {}, 'ORVETHEN'),
      h(
        'p',
        { class: 'lede' },
        'Local synthetic demo sign-in. These personas are fictional and exist only for local development.',
      ),
      h(
        'div',
        { class: 'banner demo', role: 'note' },
        'DEMO DATA: every venture, person and number here is synthetic.',
      ),
    )
    const list = h('div', { class: 'persona-list' })
    for (const p of r.personas) {
      list.append(
        h(
          'button',
          {
            class: 'btn',
            type: 'button',
            onclick: () =>
              act(
                'Sign in',
                () => api.post('/dev/login', { principalId: p.id }),
                () => void boot(),
              ),
          },
          `${p.name} — ${p.role}`,
        ),
      )
    }
    box.append(list)
  } catch (e) {
    clear(box)
    box.append(
      h('h1', {}, 'ORVETHEN'),
      h('p', { class: 'lede' }, 'Sign-in is not available here.'),
      h(
        'div',
        { class: 'empty' },
        'Local demo sign-in only works on localhost with DEV_AUTH enabled. A production identity provider has not been configured.',
      ),
    )
    if (!(e instanceof ApiError && e.status === 404)) box.append(fail(e))
  }
}

/* ------------------------------ Shell ------------------------------ */
function shell(): HTMLElement {
  const current = location.hash || '#/'
  const main = h('main', { id: 'main', tabindex: '-1' })
  const sel = h('select', {
    id: 'venture-select',
    'aria-label': 'Active venture',
    onchange: (e: Event) => {
      setVenture((e.target as HTMLSelectElement).value)
      void route()
    },
  })
  const ventures = cockpit?.ventures ?? []
  if (!ventures.some((c) => c.venture.id === getVenture())) setVenture(ventures[0]?.venture.id ?? '')
  for (const c of ventures)
    sel.append(
      h(
        'option',
        { value: c.venture.id, selected: c.venture.id === getVenture() },
        `${c.venture.name}${c.venture.is_demo ? ' (demo)' : ''}`,
      ),
    )
  if (ventures.length === 0) sel.append(h('option', { value: '' }, 'No ventures granted'))

  clear(app)
  app.append(
    h(
      'div',
      { class: 'shell' },
      h(
        'nav',
        { class: 'sidebar', 'aria-label': 'Primary' },
        h('p', { class: 'brand' }, 'ORVETHEN'),
        h('p', { class: 'brand-sub' }, 'OPC Agentic OS'),
        h(
          'ul',
          { class: 'nav' },
          ...NAV.map(([href, label]) =>
            h('li', {}, h('a', { href, ...(current === href ? { 'aria-current': 'page' } : {}) }, label)),
          ),
        ),
      ),
      h(
        'div',
        { class: 'main-col' },
        cockpit?.demo
          ? h(
              'div',
              { class: 'banner demo', role: 'note' },
              'DEMO DATA — synthetic fixtures only. Nothing here is a real venture, customer or metric.',
            )
          : null,
        cockpit?.globalHalt
          ? h(
              'div',
              { class: 'banner halt', role: 'alert' },
              'GLOBAL PAUSE ACTIVE — all execution is halted.',
            )
          : null,
        h(
          'header',
          { class: 'topbar' },
          h('label', {}, 'Active venture ', sel),
          h(
            'div',
            { class: 'who' },
            h('span', {}, me?.name ?? ''),
            badge(me?.role ?? '', 'info'),
            h(
              'button',
              {
                class: 'btn small',
                type: 'button',
                onclick: () =>
                  act(
                    'Sign out',
                    () => api.post('/logout'),
                    () => {
                      me = null
                      void boot()
                    },
                  ),
              },
              'Sign out',
            ),
          ),
        ),
        main,
      ),
    ),
  )
  return main
}

/* ------------------------------ Views ------------------------------ */
async function viewHome(el: HTMLElement) {
  el.append(
    h('h1', {}, 'Founder Home'),
    h(
      'p',
      { class: 'lede' },
      'Founder-governed operating intelligence for multi-venture companies. Everything below is read from persisted state.',
    ),
  )
  if (!cockpit) return el.append(empty('No data.'))
  const need = cockpit.ventures.reduce((a, c) => a + c.attention, 0)
  el.append(
    h(
      'div',
      { class: 'stat-row' },
      badge(`${cockpit.ventures.length} venture(s) visible`, 'info'),
      badge(`${cockpit.pendingApprovals} approval(s) pending`, cockpit.pendingApprovals ? 'warn' : 'ok'),
      badge(`${need} item(s) need attention`, need ? 'warn' : 'ok'),
    ),
  )
  if (cockpit.ventures.length === 0)
    return el.append(empty('You have no venture access yet. A founder must grant you access to a venture.'))
  const grid = h('div', { class: 'grid' })
  for (const c of cockpit.ventures) {
    const counts = Object.entries(c.tasks)
    grid.append(
      h(
        'article',
        { class: 'card' },
        h('h3', {}, c.venture.name),
        h(
          'div',
          { class: 'row' },
          badge(c.venture.status),
          badge(c.venture.data_classification, 'neutral'),
          c.halted ? badge('halted', 'bad') : null,
        ),
        h(
          'div',
          { class: 'stat-row' },
          ...(counts.length
            ? counts.map(([s, n]) => h('span', {}, badge(s), ` ${n}`))
            : [h('span', { class: 'muted' }, 'No tasks, or task access not granted.')]),
        ),
        h('p', { class: 'muted' }, `${c.instances} active agent instance(s) · ${c.attention} need attention`),
        h(
          'button',
          {
            class: 'btn small',
            type: 'button',
            onclick: () => {
              setVenture(c.venture.id)
              location.hash = '#/tasks'
            },
          },
          'Open workspace',
        ),
      ),
    )
  }
  el.append(grid)
}

async function viewVentures(el: HTMLElement) {
  el.append(
    h('h1', {}, 'Portfolio & Ventures'),
    h(
      'p',
      { class: 'lede' },
      'Each venture has its own identity, data classification, access grants and pause switch.',
    ),
  )
  if (!cockpit || cockpit.ventures.length === 0) return el.append(empty('No ventures are visible to you.'))
  el.append(
    table(
      'Ventures you are authorized to see',
      ['Name', 'Slug', 'Status', 'Data class', 'Instances', 'Attention'],
      cockpit.ventures.map((c) => [
        c.venture.name,
        h('span', { class: 'mono' }, c.venture.slug),
        badge(c.venture.status),
        c.venture.data_classification,
        String(c.instances),
        String(c.attention),
      ]),
    ),
  )
  if (me?.role === 'founder') {
    const f = h(
      'form',
      {
        class: 'stack',
        onsubmit: (e: Event) => {
          e.preventDefault()
          const d = new FormData(e.target as HTMLFormElement)
          void act(
            'Create venture',
            () =>
              api.post('/ventures', {
                slug: d.get('slug'),
                name: d.get('name'),
                dataClassification: d.get('dc'),
                isDemo: true,
              }),
            () => void boot(),
          )
        },
      },
      h('h2', {}, 'Create a demo venture'),
      h('label', {}, 'Name', h('input', { name: 'name', required: true, maxlength: '120' })),
      h(
        'label',
        {},
        'Slug (lowercase, digits, hyphen)',
        h('input', { name: 'slug', required: true, pattern: '[a-z0-9][a-z0-9-]{0,38}[a-z0-9]' }),
      ),
      h(
        'label',
        {},
        'Data classification',
        h(
          'select',
          { name: 'dc' },
          h('option', { value: 'confidential' }, 'confidential'),
          h('option', { value: 'internal' }, 'internal'),
          h('option', { value: 'restricted' }, 'restricted'),
        ),
      ),
      h('button', { class: 'btn primary', type: 'submit' }, 'Create venture'),
    )
    el.append(f)
    const cur = cockpit.ventures.find((c) => c.venture.id === getVenture())
    if (cur) await renderGrants(el, cur.venture.id, cur.venture.name)
  }
}

async function viewOrg(el: HTMLElement) {
  el.append(
    h('h1', {}, 'Organization & Departments'),
    h(
      'p',
      { class: 'lede' },
      'Seventeen functional domains. Roles are durable contracts, not standing agents.',
    ),
    loading(),
  )
  try {
    const r = await api.get<{
      departments: Array<{ code: string; name: string; domain_no: number }>
      roles: Array<{
        code: string
        title: string
        tier: string
        authority_ceiling: string
        status: string
        department: string | null
        mandate: string
      }>
      activeCandidates: number
    }>('/organization')
    el.lastElementChild?.remove()
    el.append(
      table(
        `${r.departments.length} functional domains`,
        ['#', 'Domain'],
        r.departments.map((d) => [String(d.domain_no), d.name]),
      ),
    )
    el.append(h('h2', {}, 'Role contracts'))
    el.append(
      r.roles.length
        ? table(
            'Catalogued roles (dormant until a task needs them)',
            ['Role', 'Tier', 'Department', 'Authority ceiling', 'Status', 'Mandate'],
            r.roles.map((x) => [
              x.title,
              x.tier,
              x.department ?? '—',
              badge(x.authority_ceiling, 'info'),
              badge(x.status),
              x.mandate,
            ]),
          )
        : empty('No roles defined yet.'),
    )
  } catch (e) {
    el.lastElementChild?.remove()
    el.append(fail(e))
  }
}

async function viewWorkforce(el: HTMLElement) {
  el.append(
    h('h1', {}, 'Roles & Workforce'),
    h(
      'p',
      { class: 'lede' },
      'Agent instances are created on demand, scoped to one venture, supervised, reused, then retired. No standing fleet.',
    ),
  )
  const v = getVenture()
  if (!v) return el.append(empty('Select a venture.'))
  el.append(loading())
  try {
    const r = await api.get<{
      venture: { name: string }
      instances: Array<{
        id: string
        role_code: string
        role_title: string
        status: string
        authority_ceiling: string
        reuse_count: number
        load: number
        last_active_at: string
      }> | null
    }>(`/ventures/${encodeURIComponent(v)}`)
    el.lastElementChild?.remove()
    if (r.instances === null) return el.append(empty('You do not hold workforce:read on this venture.'))
    el.append(
      r.instances.length
        ? table(
            `Instances in ${r.venture.name}`,
            ['Instance', 'Role', 'Status', 'Ceiling', 'Active load', 'Reused', 'Last active'],
            r.instances.map((i) => [
              h('span', { class: 'mono' }, short(i.id, 18)),
              i.role_title,
              badge(i.status),
              badge(i.authority_ceiling, 'info'),
              String(i.load),
              String(i.reuse_count),
              when(i.last_active_at),
            ]),
          )
        : empty('No agent instances exist. They are created only when a task is assigned.'),
    )
    await renderAssignments(el, v, await getPerms(v))
  } catch (e) {
    el.lastElementChild?.remove()
    el.append(fail(e))
  }
}

async function viewTasks(el: HTMLElement) {
  el.append(
    h('h1', {}, 'Tasks & Workflows'),
    h(
      'p',
      { class: 'lede' },
      'Deterministic lifecycle. Consequential work waits for founder approval before it can run.',
    ),
  )
  const v = getVenture()
  if (!v) return el.append(empty('Select a venture.'))
  const list = h('div', {}, loading())
  const perms = await getPerms(v)
  const reload = async () => {
    try {
      const r = await api.get<{ tasks: Task[] }>(`/ventures/${encodeURIComponent(v)}/tasks`)
      clear(list)
      if (r.tasks.length === 0) return list.append(empty('No tasks yet. Create one below.'))
      list.append(
        table(
          'Tasks (urgent first)',
          ['Title', 'Status', 'Priority', 'Action', 'Risk', 'Attempts', 'Note', 'Actions'],
          r.tasks.map((t) => [
            t.title,
            badge(t.status),
            t.priority,
            h('span', { class: 'mono' }, t.action_type),
            badge(t.risk_class, t.risk_class === 'high' || t.risk_class === 'unknown' ? 'warn' : 'neutral'),
            `${t.attempts}/${t.max_attempts}`,
            t.last_error ?? (t.requires_review ? 'needs independent review' : ''),
            h(
              'div',
              { class: 'row' },
              ...taskActions(t, perms, () => void reload()),
              t.status === 'draft'
                ? h(
                    'button',
                    {
                      class: 'btn small',
                      type: 'button',
                      onclick: () =>
                        act(
                          'Mark ready',
                          () => api.post(`/tasks/${t.id}/ready`),
                          () => void reload(),
                        ),
                    },
                    'Ready',
                  )
                : null,
              t.status === 'ready'
                ? h(
                    'button',
                    {
                      class: 'btn small primary',
                      type: 'button',
                      onclick: () =>
                        act(
                          'Dispatch',
                          () => api.post(`/tasks/${t.id}/dispatch`),
                          () => void reload(),
                        ),
                    },
                    'Dispatch',
                  )
                : null,
              !['succeeded', 'failed', 'cancelled'].includes(t.status)
                ? h(
                    'button',
                    {
                      class: 'btn small',
                      type: 'button',
                      onclick: () => {
                        if (confirm('Cancel this task? Running side effects are not rolled back.'))
                          void act(
                            'Cancel',
                            () => api.post(`/tasks/${t.id}/cancel`, { reason: 'cancelled from cockpit' }),
                            () => void reload(),
                          )
                      },
                    },
                    'Cancel',
                  )
                : null,
            ),
          ]),
        ),
      )
    } catch (e) {
      clear(list)
      list.append(fail(e))
    }
  }
  const form = h(
    'form',
    {
      class: 'stack',
      onsubmit: (e: Event) => {
        e.preventDefault()
        const d = new FormData(e.target as HTMLFormElement)
        void act(
          'Create task',
          () =>
            api.post(
              `/ventures/${encodeURIComponent(v)}/tasks`,
              {
                title: d.get('title'),
                goal: d.get('goal'),
                actionType: d.get('action'),
                priority: d.get('priority'),
                payload: null,
              },
              { 'idempotency-key': newKey() },
            ),
          () => {
            ;(e.target as HTMLFormElement).reset()
            void reload()
          },
        )
      },
    },
    h('h2', {}, 'Create task'),
    h('label', {}, 'Title', h('input', { name: 'title', required: true, maxlength: '200' })),
    h(
      'label',
      {},
      'Goal',
      h('textarea', { name: 'goal', required: true, minlength: '3', maxlength: '2000', rows: '3' }),
    ),
    h(
      'label',
      {},
      'Action type (decides risk and approval)',
      h(
        'select',
        { name: 'action' },
        ...['draft.create', 'observe.read', 'internal.update', 'purchase.make', 'publish.public'].map((a) =>
          h('option', { value: a }, a),
        ),
      ),
    ),
    h(
      'label',
      {},
      'Priority',
      h(
        'select',
        { name: 'priority' },
        ...['normal', 'low', 'high', 'urgent'].map((a) => h('option', { value: a }, a)),
      ),
    ),
    h('button', { class: 'btn primary', type: 'submit' }, 'Create task'),
  )
  el.append(list)
  if (perms.has('task:create')) el.append(form)
  await reload()
}

async function viewRuntime(el: HTMLElement) {
  el.append(
    h('h1', {}, 'Agent & Capability Runtime'),
    h(
      'p',
      { class: 'lede' },
      'Bounded runs and the provider registry. This build uses mock providers only: no live model or provider call can be made.',
    ),
  )
  const v = getVenture()
  el.append(
    h(
      'div',
      { class: 'banner demo', role: 'note' },
      'Live providers are disabled in this build (Rp0). Every provider and capability starts disabled.',
    ),
    loading(),
  )
  try {
    const reg = await api
      .get<{
        capabilities: Array<{ code: string; risk_class: string; enabled: number; killed: number }>
        providers: Array<{
          code: string
          kind: string
          status: string
          cost_class: string
          quota_units: number
          used_units: number
          killed: number
        }>
      }>('/registry')
      .catch(() => null)
    const runs = v
      ? await api
          .get<{
            runs: Array<{
              id: string
              status: string
              provider_id: string
              step_count: number
              max_steps: number
              tokens_used: number
              token_budget: number
              error_code: string | null
              created_at: string
            }>
          }>(`/ventures/${encodeURIComponent(v)}/runs`)
          .catch(() => null)
      : null
    el.lastElementChild?.remove()
    el.append(h('h2', {}, 'Runs'))
    el.append(
      runs?.runs.length
        ? table(
            'Recent agent runs for this venture',
            ['Run', 'Status', 'Provider', 'Steps', 'Tokens', 'Stop reason', 'Created'],
            runs.runs.map((r) => [
              h(
                'button',
                {
                  class: 'btn small',
                  type: 'button',
                  'aria-label': `Open run ${short(r.id, 16)}`,
                  onclick: () => void openRunPanel(r.id, me?.role === 'founder', () => void route()),
                },
                short(r.id, 16),
              ),
              badge(r.status),
              r.provider_id,
              `${r.step_count}/${r.max_steps}`,
              `${r.tokens_used}/${r.token_budget}`,
              r.error_code ?? '—',
              when(r.created_at),
            ]),
          )
        : empty('No agent runs recorded for this venture.'),
    )
    el.append(h('h2', {}, 'Provider registry'))
    if (!reg) return el.append(empty('The registry requires founder, executive or auditor access.'))
    el.append(
      reg.providers.length
        ? table(
            'Providers',
            ['Code', 'Kind', 'Status', 'Cost', 'Quota used', 'Killed'],
            reg.providers.map((p) => [
              p.code,
              p.kind,
              badge(p.status),
              p.cost_class,
              `${p.used_units}/${p.quota_units}`,
              p.killed ? badge('killed', 'bad') : 'no',
            ]),
          )
        : empty('No providers registered.'),
    )
    el.append(
      reg.capabilities.length
        ? table(
            'Capabilities',
            ['Code', 'Risk', 'Enabled', 'Killed'],
            reg.capabilities.map((c) => [
              c.code,
              c.risk_class,
              c.enabled ? badge('enabled', 'ok') : badge('disabled'),
              c.killed ? badge('killed', 'bad') : 'no',
            ]),
          )
        : empty('No capabilities registered.'),
    )
  } catch (e) {
    el.lastElementChild?.remove()
    el.append(fail(e))
  }
}

async function viewApprovals(el: HTMLElement) {
  el.append(
    h('h1', {}, 'Approvals & Governance'),
    h(
      'p',
      { class: 'lede' },
      'Approvals bind to the exact action, target and payload hash. A changed payload invalidates the approval.',
    ),
  )
  if (me?.role !== 'founder')
    return el.append(empty('Only the human founder can review and decide approvals.'))
  const box = h('div', {}, loading())
  const reload = async () => {
    try {
      const r = await api.get<{ approvals: Approval[] }>('/approvals')
      clear(box)
      if (r.approvals.length === 0) return box.append(empty('No approvals have been requested.'))
      for (const a of r.approvals) {
        box.append(
          h(
            'article',
            { class: 'card' },
            h('h3', {}, `${a.action_type} → ${short(a.target_id, 24)}`),
            h(
              'div',
              { class: 'row' },
              badge(a.status),
              badge(`risk ${a.risk_class}`, a.risk_class === 'high' ? 'bad' : 'warn'),
              badge(a.autonomy_level, 'info'),
            ),
            h(
              'dl',
              { class: 'kv' },
              h('dt', {}, 'Rationale'),
              h('dd', {}, a.rationale),
              h('dt', {}, 'Cost estimate'),
              h('dd', {}, a.estimated_cost_units === null ? 'unknown' : `${a.estimated_cost_units} units`),
              h('dt', {}, 'Recovery plan'),
              h('dd', {}, a.recovery_plan),
              h('dt', {}, 'Expires'),
              h('dd', {}, when(a.expires_at)),
              h('dt', {}, 'Payload hash'),
              h('dd', { class: 'mono' }, a.payload_hash),
              h('dt', {}, 'Payload (redacted)'),
              h('dd', { class: 'mono' }, a.payload_preview),
            ),
            a.status === 'submitted'
              ? h(
                  'div',
                  { class: 'row' },
                  h(
                    'button',
                    {
                      class: 'btn primary',
                      type: 'button',
                      onclick: () => {
                        if (confirm('Approve this exact action and payload?'))
                          void act(
                            'Approve',
                            () =>
                              api.post(`/approvals/${a.id}/decision`, {
                                decision: 'approved',
                                reason: 'approved in cockpit',
                              }),
                            () => void reload(),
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
                              reason: 'rejected in cockpit',
                            }),
                          () => void reload(),
                        ),
                    },
                    'Reject',
                  ),
                )
              : null,
          ),
        )
      }
    } catch (e) {
      clear(box)
      box.append(fail(e))
    }
  }
  el.append(box)
  await reload()
}

async function viewAudit(el: HTMLElement) {
  el.append(
    h('h1', {}, 'Audit & Evidence'),
    h(
      'p',
      { class: 'lede' },
      'Append-only, hash-chained. Only payload hashes are stored, never raw payloads.',
    ),
  )
  const v = getVenture()
  const founder = me?.role === 'founder'
  const verify = h('div', { class: 'row' })
  if (founder || me?.role === 'auditor') {
    verify.append(
      h(
        'button',
        {
          class: 'btn',
          type: 'button',
          onclick: () =>
            act('Verify chain', async () => {
              const r = await api.get<{ ok: boolean; checked: number; reason?: string }>('/audit/verify')
              toast(r.ok ? `Chain intact: ${r.checked} events verified` : `CHAIN BROKEN: ${r.reason}`, !r.ok)
            }),
        },
        'Verify hash chain',
      ),
    )
  }
  const box = h('div', {}, loading())
  el.append(verify, box)
  try {
    const r = await api.get<{ events: AuditEvent[] }>(
      founder ? '/audit?limit=100' : `/audit?ventureId=${encodeURIComponent(v)}&limit=100`,
    )
    clear(box)
    box.append(
      r.events.length
        ? table(
            founder ? 'Latest events (organization-wide)' : 'Latest events for this venture',
            ['Seq', 'Time', 'Actor', 'Action', 'Target', 'Decision', 'Hash'],
            r.events.map((x) => [
              String(x.seq),
              when(x.occurred_at),
              `${x.actor_type}:${short(x.actor_id, 12)}`,
              h('span', { class: 'mono' }, x.action),
              short(x.target_id, 16),
              badge(x.decision),
              h('span', { class: 'mono' }, short(x.hash, 12)),
            ]),
          )
        : empty('No audit events yet.'),
    )
  } catch (e) {
    clear(box)
    box.append(fail(e))
  }
}

async function viewSettings(el: HTMLElement) {
  el.append(
    h('h1', {}, 'Settings & Security'),
    h('p', { class: 'lede' }, 'Identity, pause controls and the security posture of this build.'),
  )
  el.append(
    h(
      'dl',
      { class: 'kv' },
      h('dt', {}, 'Signed in as'),
      h('dd', {}, `${me?.name} (${me?.role})`),
      h('dt', {}, 'Organization'),
      h('dd', {}, `${me?.organization}${me?.demo ? ' — demo' : ''}`),
      h('dt', {}, 'Live providers'),
      h('dd', {}, 'Disabled in this build'),
      h('dt', {}, 'Deployment'),
      h('dd', {}, 'Local only. Not deployed.'),
    ),
  )
  if (me?.role !== 'founder') return el.append(empty('Pause controls are founder-only.'))
  el.append(h('h2', {}, 'Pause / kill switches'))
  const box = h('div', {}, loading())
  el.append(box)
  const reload = async () => {
    try {
      const [c, k] = await Promise.all([
        api.get<{
          controls: Array<{ scope_key: string; active: number; reason: string; changed_at: string }>
        }>('/controls'),
        api.get<Cockpit>('/cockpit'),
      ])
      cockpit = k
      const g = c.controls.find((x) => x.scope_key === 'global')?.active === 1
      clear(box)
      box.append(
        h(
          'div',
          { class: 'card' },
          h('h3', {}, 'Global pause'),
          h('p', { class: 'muted' }, g ? 'All execution is halted.' : 'Execution is running normally.'),
          h(
            'button',
            {
              class: g ? 'btn primary' : 'btn danger',
              type: 'button',
              onclick: () =>
                act(
                  g ? 'Resume all' : 'Pause all',
                  () =>
                    api.post('/controls/pause', {
                      scope: 'global',
                      active: !g,
                      reason: 'toggled from cockpit',
                    }),
                  () => void reload(),
                ),
            },
            g ? 'Resume all execution' : 'Pause all execution',
          ),
        ),
      )
      for (const cardV of k.ventures) {
        const on = c.controls.find((x) => x.scope_key === cardV.venture.id)?.active === 1
        box.append(
          h(
            'div',
            { class: 'card' },
            h('h3', {}, cardV.venture.name),
            h('p', { class: 'muted' }, on ? 'Venture paused.' : 'Venture running.'),
            h(
              'button',
              {
                class: on ? 'btn primary' : 'btn danger',
                type: 'button',
                onclick: () =>
                  act(
                    on ? 'Resume venture' : 'Pause venture',
                    () =>
                      api.post('/controls/pause', {
                        scope: 'venture',
                        ventureId: cardV.venture.id,
                        active: !on,
                        reason: 'toggled from cockpit',
                      }),
                    () => void reload(),
                  ),
              },
              on ? 'Resume venture' : 'Pause venture',
            ),
          ),
        )
      }
    } catch (e) {
      clear(box)
      box.append(fail(e))
    }
  }
  await reload()
}

const VIEWS: Record<string, (el: HTMLElement) => Promise<void>> = {
  '#/': viewHome,
  '#/ventures': viewVentures,
  '#/organization': viewOrg,
  '#/workforce': viewWorkforce,
  '#/tasks': viewTasks,
  '#/runtime': viewRuntime,
  '#/approvals': viewApprovals,
  '#/audit': viewAudit,
  '#/settings': viewSettings,
}

async function route() {
  if (!me) return
  const main = shell()
  const view = VIEWS[location.hash || '#/'] ?? viewHome
  try {
    await view(main)
  } catch (e) {
    main.append(fail(e))
  }
  document.title = `${NAV.find(([k]) => k === (location.hash || '#/'))?.[1] ?? 'ORVETHEN'} — ORVETHEN`
}

async function boot() {
  try {
    me = await api.get<Me>('/me')
    cockpit = await api.get<Cockpit>('/cockpit')
  } catch (e) {
    me = null
    if (e instanceof ApiError && e.status === 401) return renderLogin()
    clear(app)
    return void app.append(h('div', { class: 'login' }, fail(e)))
  }
  await route()
}

window.addEventListener('hashchange', () => void route())
void boot()
