import { chromium } from 'playwright-core'

const BASE = 'http://localhost:3000'
const results = []
const step = async (name, fn) => {
  try {
    const detail = await fn()
    results.push({ name, ok: true, detail: detail ?? '' })
    console.log('PASS', name, detail ?? '')
  } catch (e) {
    results.push({ name, ok: false, detail: String(e.message).split('\n')[0] })
    console.log('FAIL', name, String(e.message).split('\n')[0])
  }
}
const expect = (c, m) => {
  if (!c) throw new Error(m)
}

const browser = await chromium.launch({ args: ['--no-sandbox'] })

async function login(ctx, persona) {
  const page = await ctx.newPage()
  await page.goto(BASE)
  await page.waitForSelector('.persona-list button')
  await page.click(`.persona-list button:has-text("${persona}")`)
  await page.waitForSelector('.nav')
  return page
}
const dlg = (page) => page.locator('dialog[open]')
const pickByText = async (page, selector, text) => {
  const v = await page.evaluate(
    ([sel, t]) =>
      [...document.querySelectorAll(sel + ' option')].find((o) => o.textContent.includes(t))?.value,
    [selector, text],
  )
  if (!v) throw new Error(`option containing "${text}" not found in ${selector}`)
  await page.selectOption(selector, v)
}
const selectVenture = async (page, name) => {
  const id = await page.evaluate((n) => {
    const o = [...document.querySelectorAll('#venture-select option')].find((x) => x.textContent.includes(n))
    return o?.value
  }, name)
  await page.selectOption('#venture-select', id)
  await page.waitForTimeout(400)
}
const go = async (page, hash) => {
  await page.evaluate((h) => {
    location.hash = h
  }, hash)
  await page.waitForTimeout(500)
}

/* 2. Unauthorized */
await step('02 unauthenticated API rejected (401)', async () => {
  const r = await fetch(`${BASE}/api/v1/me`)
  expect(r.status === 401, `status ${r.status}`)
  const c = await fetch(`${BASE}/api/v1/cockpit`)
  expect(c.status === 401, `cockpit status ${c.status}`)
})
const anon = await browser.newContext()
await step('02b unauthenticated UI shows sign-in only, no nav/data', async () => {
  const p = await anon.newPage()
  await p.goto(BASE)
  await p.waitForSelector('.persona-list button')
  expect((await p.locator('.nav').count()) === 0, 'nav visible while signed out')
  expect(!(await p.content()).includes('Demo Venture Alpha'), 'venture data leaked')
  await p.close()
})

/* 1. Founder login */
const founderCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } })
let fp
await step('01 founder login via UI', async () => {
  fp = await login(founderCtx, 'Demo Founder')
  const me = await fp.evaluate(() => fetch('/api/v1/me').then((r) => r.json()))
  expect(me.role === 'founder', `role ${me.role}`)
  return `role=${me.role} mode=${me.mode}`
})

/* 3. Cockpit */
await step('03 main cockpit renders ventures and pending approval', async () => {
  await go(fp, '#/')
  await fp.waitForSelector('h1')
  const txt = await fp.locator('main').innerText()
  expect(txt.includes('Demo Venture Alpha') && txt.includes('Demo Venture Beta'), 'ventures missing')
  expect(txt.toLowerCase().includes('approval'), 'approvals not shown')
})

/* 4. Venture separation */
await step('04 venture separation (tasks differ per venture)', async () => {
  await go(fp, '#/tasks')
  await selectVenture(fp, 'Alpha')
  await fp.waitForSelector('table')
  const a = await fp.locator('main').innerText()
  expect(
    a.includes('Summarize synthetic notes') && !a.includes('Outline synthetic onboarding plan'),
    'alpha content wrong',
  )
  await selectVenture(fp, 'Beta')
  await fp.waitForSelector('table')
  const b = await fp.locator('main').innerText()
  expect(
    b.includes('Outline synthetic onboarding plan') && !b.includes('Summarize synthetic notes'),
    'beta content wrong',
  )
})
await step('04b non-granted member cannot read either venture (API 403)', async () => {
  const mctx = await browser.newContext()
  const mp = await login(mctx, 'Demo Member')
  const ids = await fp.evaluate(() =>
    fetch('/api/v1/cockpit')
      .then((r) => r.json())
      .then((j) => j.ventures.map((v) => v.venture.id)),
  )
  const codes = []
  for (const id of ids)
    codes.push(await mp.evaluate((i) => fetch(`/api/v1/ventures/${i}/tasks`).then((r) => r.status), id))
  const ck = await mp.evaluate(() => fetch('/api/v1/cockpit').then((r) => r.json()))
  expect(
    codes.every((c) => c === 403),
    `codes ${codes}`,
  )
  expect(ck.ventures.length === 0, `member sees ${ck.ventures.length} ventures`)
  await mctx.close()
  return `task endpoints ${codes}, cockpit ventures=${ck.ventures.length}`
})

/* 5/6. Grant + revoke */
let betaId
await step('05 grant access (founder, UI) and member gains access', async () => {
  betaId = await fp.evaluate(() =>
    fetch('/api/v1/cockpit')
      .then((r) => r.json())
      .then((j) => j.ventures.find((v) => v.venture.slug === 'demo-beta').venture.id),
  )
  await go(fp, '#/ventures')
  await selectVenture(fp, 'Beta')
  await fp.waitForSelector('#grant-open')
  await fp.click('#grant-open')
  await dlg(fp).waitFor()
  await pickByText(fp, 'dialog[open] select[name=principalId]', 'Demo Member')
  await fp.check('dialog[open] input[name=perm][value="task:read"]')
  await dlg(fp).locator('button[type=submit]').click()
  await fp.waitForSelector('dialog[open]', { state: 'detached' })
  await fp.waitForSelector('tr:has-text("Demo Member")')
  const mctx = await browser.newContext()
  const mp = await login(mctx, 'Demo Member')
  const code = await mp.evaluate((i) => fetch(`/api/v1/ventures/${i}/tasks`).then((r) => r.status), betaId)
  expect(code === 200, `member status after grant ${code}`)
  await mctx.close()
})
await step('06 revoke access (confirm dialog) and member loses access', async () => {
  await fp.click('button[aria-label="Revoke access for Demo Member"]')
  await dlg(fp).waitFor()
  expect(/lose these permissions/.test(await dlg(fp).innerText()), 'confirm text missing')
  await dlg(fp).locator('button:has-text("Revoke access")').click()
  await fp.waitForSelector('dialog[open]', { state: 'detached' })
  await fp.waitForSelector('tr:has-text("Demo Member"):has-text("revoked")')
  const mctx = await browser.newContext()
  const mp = await login(mctx, 'Demo Member')
  const code = await mp.evaluate((i) => fetch(`/api/v1/ventures/${i}/tasks`).then((r) => r.status), betaId)
  expect(code === 403, `member status after revoke ${code}`)
  await mctx.close()
})

/* 7/8. Assign + unassign */
await go(fp, '#/tasks')
await selectVenture(fp, 'Alpha')
await fp.waitForSelector('table')
const row = (t) => fp.locator(`tr:has-text("${t}")`)
await step('07 assign workforce (role + worker) via UI', async () => {
  await row('Summarize synthetic notes').locator('button:text-is("Assign")').click()
  await dlg(fp).waitFor()
  await pickByText(fp, 'dialog[open] select[name=roleCode]', 'Comms Drafter')
  await pickByText(fp, 'dialog[open] select[name=candidateId]', 'Comms Agent')
  await dlg(fp).locator('button[type=submit]').click()
  await fp.waitForSelector('dialog[open]', { state: 'detached' })
  await row('Summarize synthetic notes').locator('button:has-text("Unassign")').waitFor()
})
await step('08 unassign workforce (confirm) then reassign', async () => {
  await row('Summarize synthetic notes').locator('button:has-text("Unassign")').click()
  await dlg(fp).waitFor()
  await dlg(fp).locator('button.danger, button.primary').last().click()
  await fp.waitForSelector('dialog[open]', { state: 'detached' })
  await row('Summarize synthetic notes').locator('button:text-is("Assign")').waitFor()
  // reassign for the run
  await row('Summarize synthetic notes').locator('button:text-is("Assign")').click()
  await dlg(fp).waitFor()
  await pickByText(fp, 'dialog[open] select[name=roleCode]', 'Comms Drafter')
  await pickByText(fp, 'dialog[open] select[name=candidateId]', 'Comms Agent')
  await dlg(fp).locator('button[type=submit]').click()
  await fp.waitForSelector('dialog[open]', { state: 'detached' })
  await row('Summarize synthetic notes').locator('button:has-text("Start mock run")').waitFor()
})

/* 9/10. Run + approval + resume */
await step('09 start mock run (publish scenario) pauses for approval', async () => {
  await row('Summarize synthetic notes').locator('button:has-text("Start mock run")').click()
  await dlg(fp).waitFor()
  await fp.selectOption('dialog[open] select[name=scenario]', 'publish')
  await dlg(fp).locator('button[type=submit]').click()
  await fp.waitForSelector('dialog[open] h2:has-text("Run details")', { timeout: 15000 })
  await fp.waitForSelector('dialog[open] :text("paused before calling")', { timeout: 15000 })
  const t = await dlg(fp).innerText()
  expect(/awaiting_approval|paused/i.test(t), 'not paused')
  expect(!(await dlg(fp).locator('button:has-text("Resume run")').count()), 'resume offered before approval')
})
await step('10 request approval, approve exact payload, resume run -> succeeded', async () => {
  await dlg(fp).locator('button:has-text("Request approval")').click()
  await dlg(fp).locator('button:has-text("Approve exact payload")').first().waitFor()
  await dlg(fp).locator('button:has-text("Approve exact payload")').first().click()
  await fp.locator('dialog[open] button:has-text("Approve exact payload")').last().click()
  await dlg(fp).locator('button:has-text("Resume run")').first().waitFor({ timeout: 10000 })
  await dlg(fp).locator('button:has-text("Resume run")').first().click()
  await fp.waitForSelector('dialog[open] .badge:has-text("succeeded")', { timeout: 15000 })
  const t = await dlg(fp).innerText()
  expect(/simulated|publish_draft/i.test(t), 'trace missing tool step')
})

/* 11. Audit */
await step('11 audit trail shows grant/assign/run/approval events + chain verifies', async () => {
  await fp.keyboard.press('Escape')
  await go(fp, '#/audit')
  await fp.waitForSelector('table')
  const t = await fp.locator('main').innerText()
  for (const a of [
    'grant.create',
    'grant.revoke',
    'workforce.assign_assignee',
    'workforce.unassign_assignee',
    'run.succeeded',
    'approval.approved',
    'approval.consume',
  ])
    expect(t.includes(a), `missing ${a}`)
  await fp.click('text=Verify hash chain')
  await fp.waitForSelector('.toast')
  const toast = await fp.locator('.toast').first().innerText()
  expect(!/fail|broken|mismatch/i.test(toast), `verify toast: ${toast}`)
  return toast.replace(/\s+/g, ' ').slice(0, 80)
})

/* 12. Mobile */
await step('12 mobile layout 390x844 (no horizontal overflow, nav reachable, dialog fits)', async () => {
  const mctx = await browser.newContext({ viewport: { width: 390, height: 844 } })
  const mp = await login(mctx, 'Demo Founder')
  const overflow = []
  for (const h of ['#/', '#/ventures', '#/workforce', '#/tasks', '#/approvals', '#/audit', '#/settings']) {
    await go(mp, h)
    await mp.waitForTimeout(400)
    overflow.push(await mp.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1))
  }
  expect(
    overflow.every((x) => !x),
    `overflow flags ${overflow}`,
  )
  await go(mp, '#/tasks')
  await selectVenture(mp, 'Alpha')
  await mp.waitForSelector('table')
  const btn = mp.locator('button:text-is("Assign")').first()
  if (await btn.count()) {
    await btn.click()
    await dlg(mp).waitFor()
    const box = await dlg(mp).boundingBox()
    expect(box.x >= 0 && box.x + box.width <= 391, `dialog box ${JSON.stringify(box)}`)
    await mp.keyboard.press('Escape')
  }
  await mp.screenshot({ path: '/tmp/pw/smoke-mobile.png' })
  await mctx.close()
})

await fp.screenshot({ path: '/tmp/pw/smoke-desktop.png' })
await browser.close()
const failed = results.filter((r) => !r.ok)
console.log(`\nSUMMARY ${results.length - failed.length}/${results.length} passed`)
process.exit(failed.length ? 1 : 0)
