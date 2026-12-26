// The calendar left open overnight moves on to the new today (bug fix 2026-12-26: it stayed on yesterday).
// A fake clock and a stubbed API: needs only the web dev server (QA_WEB, default :5173), no backend, no AI calls.
const { chromium } = require('playwright-core')
const WEB = process.env.QA_WEB ?? 'http://localhost:5173'
let failed = 0
const check = (n, ok, d = '') => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${d ? '  -- ' + d : ''}`) }
const user = { id: 'u1', email: 'qa@test.local', displayName: 'QA', timeZoneId: 'Asia/Tokyo', locale: 'en-US', createdAtUtc: '2026-01-01T00:00:00Z', emailConfirmed: true, hasPassword: true }
const session = { userId: 'u1', email: user.email, displayName: 'QA', accessToken: 'a.b.c', accessTokenExpiresAtUtc: '2099-01-01T00:00:00Z', refreshToken: 'r' }
const answers = {
  '/auth/login': session, '/auth/refresh': session, '/users/me': user,
  '/auth/providers': { emailEnabled: false },
  '/settings/calendar': { firstDayOfWeek: 'Monday' },
  '/calendar': { items: [], ongoingTasks: [] },
  '/feed': { items: [], nextCursor: null, sections: [] },
  '/feed/tags': [], '/captures': [],
}
;(async () => {
  const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe' })
  try {
    const page = await (await browser.newContext({ viewport: { width: 420, height: 900 } })).newPage()
    page.setDefaultTimeout(10000)
    const errors = []
    page.on('pageerror', (e) => errors.push(String(e)))
    await page.route((u) => u.pathname.startsWith('/api/'), (route) => {
      const body = answers[new URL(route.request().url()).pathname.slice(4)]
      return route.fulfill({ status: body === undefined ? 404 : 200, contentType: 'application/json', body: JSON.stringify(body ?? { errors: ['stub'] }) })
    })
    await page.clock.install({ time: new Date('2026-12-25T23:50:00+09:00') })
    await page.goto(WEB)
    await page.getByLabel('Email').fill(user.email)
    await page.getByLabel('Password').fill('Password1!')
    await page.getByRole('button', { name: 'Sign in' }).click()
    const tab = page.locator('.tab-bar button', { hasText: 'Calendar' })
    await tab.click()
    const heading = page.locator('.cal-day-list h2')
    const shows = async (text) => { await page.waitForTimeout(400); const h = await heading.textContent(); return [h.includes(text) && h.includes('Today'), h] }
    check('opens on today', ...(await shows('December 25')))
    // Pick today by hand (the 25th): that must not pin it tomorrow.
    await page.locator('.day.today .day-header').click()
    await page.clock.fastForward('20:00')
    check('open past midnight, 25th picked: moves to the 26th', ...(await shows('December 26')))
    check('...and the 26th is the marked day', (await page.locator('.day.today.selected .day-header').textContent()) === '26')
    await page.locator('.day:not(.outside) .day-header', { hasText: /^10$/ }).click()
    check('a picked day stays picked the same day', (await heading.textContent()).includes('December 10'))
    await page.clock.fastForward('01:00')
    check('...also a minute later', (await heading.textContent()).includes('December 10'))
    await tab.click()
    check('the Calendar tab again: back to today', ...(await shows('December 26')))
    // Woken from the background: the timer hasn't run yet, being shown again is enough.
    await page.clock.setSystemTime(new Date('2027-01-01T08:00:00+09:00'))
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    check('shown again days later: the new day, month and year', ...(await shows('January 1')))
    check('no page errors', errors.length === 0, errors.join(' | '))
  } finally {
    await browser.close()
  }
  process.exit(failed ? 1 : 0)
})().catch((e) => { console.error(e); process.exit(1) })
