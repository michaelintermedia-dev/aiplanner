// An item's Media: a long press on a photo or document starts selecting (2026-12-26), then Share hands
// them all to the share sheet at once; a failed share says so. Stubbed API and share sheet, real touches:
// needs only the web (QA_WEB, default the dev server on :5173), no backend, no AI calls.
const { chromium } = require('playwright-core')
const fs = require('fs'), path = require('path')
const WEB = process.env.QA_WEB ?? 'http://localhost:5173'
let failed = 0
const check = (n, ok, d = '') => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${d ? '  -- ' + d : ''}`) }
const at = '2026-12-26T00:00:00Z'
const user = { id: 'u1', email: 'qa@test.local', displayName: 'QA', timeZoneId: 'Asia/Tokyo', locale: 'en-US', createdAtUtc: at, emailConfirmed: true, hasPassword: true }
const session = { userId: 'u1', email: user.email, displayName: 'QA', accessToken: 'a.b.c', accessTokenExpiresAtUtc: '2099-01-01T00:00:00Z', refreshToken: 'r' }
const note = (id) => ({ id, title: 'Trip', content: 'papers', aiSummary: null, sourceCaptureId: null, reminders: [], tags: [], people: [], priority: 'None', location: null, createdAtUtc: at, updatedAtUtc: at })
const file = (id, kind, fileName, contentType) => ({ id, kind, fileName, contentType, sizeBytes: 5000, createdAtUtc: at, description: null })
const media = [file('p1', 'Image', 'one.png', 'image/png'), file('p2', 'Image', 'two.png', 'image/png'), file('d1', 'File', 'ticket.pdf', 'application/pdf')]
const answers = {
  '/auth/login': session, '/auth/refresh': session, '/users/me': user, '/auth/providers': { emailEnabled: false },
  '/settings/calendar': { firstDayOfWeek: 'Monday' }, '/feed': { items: [], nextCursor: null, sections: [] }, '/feed/tags': [], '/captures': [],
  '/notes/n1': note('n1'), '/items/Note/n1/attachments': media,
  '/notes/n2': note('n2'), '/items/Note/n2/attachments': [media[0]],
}
const picture = fs.readFileSync(path.join(__dirname, '..', '..', 'docs', 'store', 'feature-graphic.png'))
let offline = false
;(async () => {
  const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe' })
  try {
    const context = await browser.newContext({ viewport: { width: 420, height: 900 }, hasTouch: true, isMobile: true })
    const page = await context.newPage()
    page.setDefaultTimeout(10000)
    const errors = []
    page.on('pageerror', (e) => errors.push(String(e)))
    await page.addInitScript(() => {
      window.shared = []
      navigator.canShare = () => true
      navigator.share = async ({ files }) => void window.shared.push(files.map((f) => f.name))
    })
    await page.route((u) => u.pathname.startsWith('/api/'), (route) => {
      const p = new URL(route.request().url()).pathname.slice(4)
      if (p.endsWith('/content')) return offline ? route.abort() : route.fulfill({ status: 200, contentType: 'image/png', body: picture })
      return route.fulfill({ status: answers[p] === undefined ? 404 : 200, contentType: 'application/json', body: JSON.stringify(answers[p] ?? { errors: ['stub'] }) })
    })
    await page.goto(WEB)
    await page.getByLabel('Email').fill(user.email)
    await page.getByLabel('Password').fill('Password1!')
    await page.getByRole('button', { name: 'Sign in' }).click()
    await page.locator('.tab-bar').waitFor()
    const cdp = await context.newCDPSession(page)
    const press = async (locator, ms) => {
      await locator.scrollIntoViewIfNeeded()
      const b = await locator.boundingBox()
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: b.x + b.width / 2, y: b.y + b.height / 2 }] })
      await page.waitForTimeout(ms)
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
      await page.waitForTimeout(900) // the click after a long press is swallowed for 800 ms
    }
    const open = async (id) => { await page.goto(`${WEB}/notes/${id}`); await page.locator('.media-thumb img').first().waitFor() }
    const thumbs = page.locator('.media-thumb'), doc = page.locator('.media-file'), bar = page.locator('.media-select-bar'), viewer = page.locator('.lightbox')
    const count = async () => ((await bar.count()) ? (await bar.locator('span').first().textContent()) : 'not selecting')

    await open('n1')
    await press(thumbs.nth(0), 700)
    check('long press on a photo: selecting, with it picked', (await count()) === '1 selected' && (await viewer.count()) === 0, await count())
    await thumbs.nth(1).tap(); await doc.tap()
    check('taps add another photo and a document', (await count()) === '3 selected', await count())
    await page.screenshot({ path: path.join(__dirname, 'out', 'media-select.png') })
    offline = true
    await bar.getByRole('button', { name: 'Share' }).tap()
    const error = page.locator('.media [role=alert]')
    await error.waitFor()
    check('sharing fails: it says so and keeps the selection', (await count()) === '3 selected', await error.textContent())
    offline = false
    await bar.getByRole('button', { name: 'Share' }).tap()
    await bar.waitFor({ state: 'detached' })
    const shared = await page.evaluate(() => window.shared)
    check('Share: one share sheet with all three', shared.length === 1 && shared[0].join() === 'one.png,two.png,ticket.pdf', JSON.stringify(shared))
    check('...and the error is gone', (await error.count()) === 0)
    await press(doc, 700)
    check('long press on a document starts it too', (await count()) === '1 selected', await count())
    await bar.getByRole('button', { name: 'Cancel' }).tap()
    check('Cancel ends it', (await count()) === 'not selecting')
    // Leaving selecting without sharing (user's report, 2026-12-26).
    const here = () => new URL(page.url()).pathname === '/notes/n1'
    await press(thumbs.nth(0), 700)
    await thumbs.nth(0).tap()
    await page.waitForTimeout(300)
    check('unticking the last one ends selecting, still on the item', (await count()) === 'not selecting' && here(), await count())
    await press(thumbs.nth(0), 700)
    await page.goBack(); await page.waitForTimeout(300)
    check('Back ends selecting first', (await count()) === 'not selecting' && here())
    await press(thumbs.nth(0), 700)
    await page.locator('.app-header .icon-button').first().tap(); await page.waitForTimeout(300)
    check('...the header arrow too', (await count()) === 'not selecting' && here())
    await page.locator('.media-head button').tap(); await bar.waitFor()
    check('the Select button starts with none picked', (await count()) === '0 selected', await count())
    await page.keyboard.press('Escape'); await page.waitForTimeout(300)
    check('...Esc ends it', (await count()) === 'not selecting' && here())
    await thumbs.nth(0).tap()
    check('a plain tap still opens the photo', (await viewer.count()) === 1)
    await page.locator('.lightbox-close').tap()
    await page.locator('.app-header .icon-button').first().tap(); await page.waitForTimeout(500)
    check('not selecting: Back leaves the item', !here(), page.url())
    await open('n2')
    await press(thumbs.nth(0), 700)
    check('a single file: nothing to select', (await count()) === 'not selecting')
    check('no page errors', errors.length === 0, errors.join(' | '))
  } finally {
    await browser.close()
  }
  process.exit(failed ? 1 : 0)
})().catch((e) => { console.error(e); process.exit(1) })
