// Quick recording on the web (2026-12-29): the home-screen icon's shortcut (?record=1) starts recording
// without "Let go to save" - nobody is holding anything; holding the dock's bubble does say it. A reload
// or coming back doesn't start the mic again. Stubbed API, fake mic: needs only the web (QA_WEB).
const { chromium } = require('playwright-core')
const WEB = process.env.QA_WEB ?? 'http://localhost:5173'
let failed = 0
const check = (n, ok, d = '') => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${d ? '  -- ' + d : ''}`) }
const at = '2026-12-26T00:00:00Z'
const user = { id: 'u1', email: 'qa@test.local', displayName: 'QA', timeZoneId: 'Asia/Tokyo', locale: 'en-US', createdAtUtc: at, emailConfirmed: true, hasPassword: true }
const session = { userId: 'u1', email: user.email, displayName: 'QA', accessToken: 'a.b.c', accessTokenExpiresAtUtc: '2099-01-01T00:00:00Z', refreshToken: 'r' }
const answers = {
  '/auth/login': session, '/auth/refresh': session, '/users/me': user, '/auth/providers': { emailEnabled: false },
  '/settings/calendar': { firstDayOfWeek: 'Monday' }, '/feed': { items: [], nextCursor: null, sections: {} }, '/feed/tags': [], '/captures': [],
}
;(async () => {
  const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] })
  try {
    const context = await browser.newContext({ viewport: { width: 420, height: 900 }, hasTouch: true, isMobile: true, permissions: ['microphone'] })
    const page = await context.newPage()
    page.setDefaultTimeout(10000)
    const errors = []
    page.on('pageerror', (e) => errors.push(String(e)))
    await page.route((u) => u.pathname.startsWith('/api/'), (route) => {
      const p = new URL(route.request().url()).pathname.slice(4)
      return route.fulfill({ status: answers[p] === undefined ? 404 : 200, contentType: 'application/json', body: JSON.stringify(answers[p] ?? { errors: ['stub'] }) })
    })
    await page.goto(WEB)
    await page.getByLabel('Email').fill(user.email)
    await page.getByLabel('Password').fill('Password1!')
    await page.getByRole('button', { name: 'Sign in' }).click()
    await page.locator('.tab-bar').waitFor()
    const hint = page.getByText('Let go to save'), stop = page.getByRole('button', { name: /pause/i })

    await page.goto(`${WEB}/feed?record=1`)
    await stop.first().waitFor()
    await page.waitForTimeout(1200)
    check('the shortcut starts recording', await stop.first().isVisible())
    check('... without "Let go to save"', (await hint.count()) === 0)
    check('... over the feed (tabs and search are there)', (await page.locator('.tab-bar').isVisible()) && (await page.getByPlaceholder(/Search/).first().isVisible()))
    check('... and leaves the address', !page.url().includes('record'))
    page.on('dialog', (d) => d.accept())
    await page.goto(`${WEB}/feed`)
    await page.locator('.tab-bar').waitFor()
    await page.waitForTimeout(1200)
    check('opened again: the mic stays off', (await stop.count()) === 0)

    const b = await page.getByRole('button', { name: 'New entry' }).boundingBox()
    const cdp = await context.newCDPSession(page)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: b.x + b.width / 2, y: b.y + b.height / 2 }] })
    await page.waitForTimeout(2200)
    check('holding the bubble records and says "Let go to save"', await hint.first().isVisible())
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    check('no page errors', errors.length === 0, errors.join(' | '))
  } finally {
    await browser.close()
  }
  console.log(failed ? `${failed} FAILED` : 'ALL PASS')
  process.exit(failed ? 1 : 0)
})()
