import { test, expect, type Page } from '@playwright/test'
import sharp from 'sharp'
import type { Piece, Today } from '../src/types.ts'
import { PASSPORT_KEY } from '../src/passport.ts'

const select = (page: Page, action: string) => page.locator('[data-do="' + action + '"]').first()
const storage = (page: Page) => page.evaluate(key => localStorage.getItem(key), PASSPORT_KEY)
const positions = [2, 0, 0, 0, -0.22]
const scores = [100, 25, 75, 50, 90]
const pairs = [[0, 1], [2, 3], [4, 5], [3, 4], [1, 2]]
const pieces: Piece[] = []

// The two opening silhouettes are measured on different axes. A common
// bounding-box width or height would give the wrong visual ratio.
function silhouette(width: number, height: number) {
  return '<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height +
    '"><rect width="100%" height="100%" rx="15" fill="#9c483a"/></svg>'
}

test.beforeAll(async () => {
  for (const [index, mm] of [50, 200, 160, 80, 120, 150].entries()) {
    const [width, height] = index % 2 ? [180, 90] : [60, 120]
    const bytes = await sharp(Buffer.from(silhouette(width, height))).webp().toBuffer()
    pieces.push({
      id: index + 1, title: ['Cat', 'Hippo', 'Horus', 'Rabbit', 'Falcon', 'Owl'][index],
      axis: index % 2 ? 'Width' : 'Height', mm, clue: 'Bronze', fact: 'Egypt · 200 BCE', theme: 'Animals',
      image: 'https://images.metmuseum.org/fixture-' + index + '.jpg',
      source: 'https://www.metmuseum.org/art/collection/search/' + (index + 1),
      cutout: { width, height, span: Math.max(width, height), src: 'data:image/webp;base64,' + bytes.toString('base64') },
    })
  }
})

function edition(n = 1): Today {
  const date = '2027-01-0' + n
  return {
    date, edition: n, now: date + 'T12:00:00.000Z', theme: 'Animal Shapes',
    closes: new Date(Date.parse(date) + 86_400_000).toISOString(),
  }
}

async function museum(page: Page) {
  const state = { today: edition(), pause: false, practiceSeeds: [] as string[], photos: 0 }
  await page.route('https://*.metmuseum.org/**', route => {
    state.photos++
    return route.abort()
  })
  await page.route('**/api/**', route => {
    const { pathname, searchParams } = new URL(route.request().url())
    if (pathname === '/api/today') return route.fulfill({ json: state.today })
    if (searchParams.get('date') !== state.today.date) return route.fulfill({ status: 409 })
    if (state.pause) return route.fulfill({ status: 503 })
    const index = Number(searchParams.get('index'))
    const seed = searchParams.get('practice')
    if (seed) state.practiceSeeds.push(seed)
    if (!pairs[index]) return route.fulfill({ status: 400 })
    const pair = pairs[index].map(i => pieces[i])
    return route.fulfill({ json: {
      ...state.today, ...(seed && { edition: 0, theme: 'Sculpture' }), index, pair,
    } })
  })
  return state
}

async function noOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
}

async function ratio(page: Page) {
  return page.locator('.specimen img').evaluateAll(images => {
    const [a, b] = images.map(image => image.getBoundingClientRect())
    return b.width / a.height
  })
}

async function reveal(page: Page) {
  await page.locator('#reality').press('Enter')
  await expect(select(page, 'next')).toBeVisible()
}

test('a complete visit resumes, saves one stamp, shares no spoilers and resets only after confirmation', async ({ page }) => {
  const state = await museum(page)
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'share', { value: undefined })
    Object.defineProperty(navigator, 'clipboard', { value: undefined })
  })
  await page.goto('/')
  await expect(page.locator('.case img')).toHaveCount(2)
  expect(state.photos).toBe(0)
  await select(page, 'inspect').click()
  await expect(page.locator('dialog .no-image')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Retry photo' })).toBeVisible()
  await page.keyboard.press('Escape')

  for (const [i, position] of positions.entries()) {
    await expect(page.locator('.progress')).toContainText('Round ' + (i + 1))
    await expect(page.locator('#guess')).toBeEnabled()
    await expect(page.locator('#guess')).toHaveValue('0')
    await expect(page.locator('#reality')).toHaveValue('0')
    await page.locator('#guess').fill(String(position))
    await reveal(page)
    await expect(page.locator('h1 em')).toHaveText('+' + scores[i])
    await expect(page.locator('#guess')).toBeDisabled()
    await expect(page.locator('.caption a')).toHaveCount(2)
    const saved = await storage(page)
    expect(saved).not.toMatch(/https|image|source|axis|cutout|webp|measurement|mm"|Hippo/)
    if (i === 4) expect(saved).not.toMatch(/pick|position/)
    if (i === 2) await page.reload()
    else await select(page, 'next').click()
  }
  await expect(page.locator('.points strong')).toHaveText('340')
  await expect(page.locator('.round-scores b')).toHaveText(scores.map(String))
  await expect(page.locator('main img')).toHaveCount(0)
  await page.reload()
  await expect(page.locator('.points strong')).toHaveText('340')
  await select(page, 'share').click()
  const text = await page.locator('textarea').inputValue()
  expect(text).toContain('340 of 500 · 1-day streak')
  expect(text).toContain(scores.map((points, i) => 'Round ' + (i + 1) + ' · ' + points + '/100').join('\n'))
  expect(text).not.toMatch(/Hippo|Cat|×|mm|cm|webp|metmuseum/)
  await select(page, 'manual').click()
  await expect(page.locator('dialog .feedback')).toContainText('Text selected')
  await page.keyboard.press('Escape')
  await select(page, 'passport').click()
  await expect(page.locator('.stamps button')).toHaveCount(1)
  await select(page, 'history').click()
  await expect(page.locator('dialog .points strong')).toHaveText('340')
  await page.locator('dialog [data-do=passport]').click()
  await expect(select(page, 'history')).toBeFocused()
  await page.keyboard.press('Escape')
  await select(page, 'passport').click()
  await select(page, 'reset').click()
  expect(await storage(page)).not.toBeNull()
  await select(page, 'confirm').click()
  await expect(page.locator('#guess')).toBeEnabled()
  expect(await storage(page)).toBeNull()
})

test('dragging is local, locks on first movement, and scrubbing replays the committed estimate', async ({ page }) => {
  const state = await museum(page)
  await page.goto('/')
  await expect(page.locator('#guess')).toBeVisible()
  await page.evaluate(async () => {
    await document.fonts.ready
    await Promise.all([...document.querySelectorAll('.specimen img')].map(el => (el as HTMLImageElement).decode()))
  })
  const calls: string[] = []
  page.on('request', request => calls.push(request.url()))
  expect(await ratio(page)).toBeCloseTo(1, 4)

  const guess = page.locator('#guess')
  const track = (await guess.boundingBox())!
  const y = track.y + track.height / 2
  await page.mouse.move(track.x + track.width / 2, y)
  await page.mouse.down()
  await page.mouse.move(track.x + track.width * 0.30, y, { steps: 10 })
  expect(Number(await guess.inputValue())).toBeLessThan(0)
  await page.mouse.move(track.x + track.width * 0.62, y, { steps: 16 })
  await page.mouse.up()
  const pick = Number(await guess.inputValue())
  expect(pick).toBeGreaterThan(0)
  expect(await ratio(page)).toBeCloseTo(2 ** pick, 4)
  await expect(page.locator('.live-value')).toContainText('B is')
  expect(await storage(page)).toBeNull()

  const slider = page.locator('#reality')
  const slide = (await slider.boundingBox())!
  const top = slide.y + slide.height / 2
  await page.mouse.move(slide.x + 10, top)
  await page.mouse.down()
  await page.mouse.move(slide.x + slide.width * 0.4, top, { steps: 8 })
  await expect(guess).toBeDisabled()
  await expect.poll(() => storage(page)).not.toBeNull()
  const saved = (await storage(page))!
  expect(JSON.parse(saved).run.answers).toMatchObject([{ pick: { position: pick } }])
  await expect(select(page, 'next')).toHaveCount(0)
  const fraction = Number(await slider.inputValue()) / 100
  expect(fraction).toBeGreaterThan(0)
  expect(fraction).toBeLessThan(1)
  expect(await ratio(page)).toBeCloseTo(2 ** (pick + (2 - pick) * fraction), 4)
  await page.mouse.move(slide.x + slide.width * 0.2, top, { steps: 6 })
  await page.mouse.up()
  await expect(slider).toHaveValue('100')
  await expect(select(page, 'next')).toBeVisible()
  expect(await ratio(page)).toBeCloseTo(4, 4)
  await slider.fill('0')
  expect(await ratio(page)).toBeCloseTo(2 ** pick, 4)
  await slider.fill('50')
  expect(await ratio(page)).toBeCloseTo(2 ** ((pick + 2) / 2), 4)
  await slider.press('End')
  expect(await ratio(page)).toBeCloseTo(4, 4)
  expect(calls).toEqual([])
  expect(state.photos).toBe(0)
  expect(await storage(page)).toBe(saved)
})

test('keyboard controls, focus return, responsive case alignment and reduced motion', async ({ page }) => {
  await museum(page)
  await page.route('https://*.metmuseum.org/**', route => route.fulfill({
    contentType: 'image/svg+xml', body: silhouette(450, 625),
  }))
  await page.goto('/')
  await expect(page.locator('#guess')).toBeVisible()
  for (const width of [320, 390, 568, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 780 })
    await noOverflow(page)
    const [a,b] = await page.locator('.case').evaluateAll(cases => cases.map(el => el.getBoundingClientRect().y))
    expect(a).toBe(b)
    await expect.poll(() => ratio(page)).toBeCloseTo(1, 4)
  }
  await page.setViewportSize({ width: 320, height: 660 })
  await select(page, 'inspect').press('Enter')
  await expect(page.getByRole('dialog')).toBeVisible()
  await select(page, 'plus').click()
  await expect(select(page, 'fit')).toHaveText('150%')
  await page.locator('.loupe').click({ position: { x: 90, y: 90 } })
  await expect(page.locator('.loupe img')).not.toHaveCSS('transform', 'matrix(1.5, 0, 0, 1.5, 0, 0)')
  await page.keyboard.press('Escape')
  await expect(select(page, 'inspect')).toBeFocused()
  const guess = page.getByRole('slider', { name: 'Balance the objects' })
  await guess.press('PageUp')
  await expect(guess).toHaveValue('1')
  await expect(guess).toHaveAttribute('aria-valuetext', 'B is 2× as big')
  expect(await ratio(page)).toBeCloseTo(2, 4)
  await guess.press('PageDown')
  await expect(guess).toHaveValue('0')
  await expect(guess).toHaveAttribute('aria-valuetext', 'Equal size')
  await guess.press('ArrowRight')
  await expect(guess).toHaveValue('0.01')
  await guess.press('Home')
  await expect(guess).toHaveAttribute('aria-valuetext', 'A is 8× as big')
  expect(await ratio(page)).toBeCloseTo(1 / 8, 4)
  await guess.press('End')
  await expect(guess).toHaveAttribute('aria-valuetext', 'B is 8× as big')
  expect(await ratio(page)).toBeCloseTo(8, 4)
  await guess.press('Enter')
  await expect(page.locator('#reality')).toBeFocused()
  await page.keyboard.press('Space')
  await expect(page.locator('.intro h1')).toBeFocused()
  await expect(page.locator('#reality')).toHaveValue('100')
  await noOverflow(page)
  await page.locator('#reality').press('Enter')
  await expect(page.locator('#reality')).toHaveValue('0')
  expect(await ratio(page)).toBeCloseTo(8, 4)
  await select(page, 'next').click()
  await expect(page.locator('.intro h1')).toBeFocused()
  await expect(guess).toHaveValue('0')
  await expect(guess).toBeEnabled()
})

test.describe('phone touch controls', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } })
  test('tapping the balance and reveal tracks works without a mouse or keyboard', async ({ page }) => {
    await museum(page)
    await page.goto('/')
    const balance = page.locator('#guess')
    await balance.tap({ position: { x: 270, y: 26 } })
    expect(Number(await balance.inputValue())).toBeGreaterThan(0)
    expect(await storage(page)).toBeNull()
    await page.locator('#reality').tap({ position: { x: 155, y: 25 } })
    await expect(select(page, 'next')).toBeVisible()
    await expect(balance).toBeDisabled()
    await expect(page.locator('#reality')).toHaveValue('100')
    expect(await ratio(page)).toBeCloseTo(4, 4)
    await select(page, 'next').tap()
    await expect(page.locator('.progress')).toContainText('Round 2')
    await expect(balance).toHaveValue('0')
  })
})

test('practice with blocked storage stays separate and can start another game', async ({ page }) => {
  const state = await museum(page)
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', { get: () => { throw new DOMException('blocked', 'SecurityError') } })
    Element.prototype.animate = () => { throw new Error('Animation failure') }
  })
  await page.goto('/')
  await expect(page.locator('#notice')).toContainText('Storage is unavailable')
  await select(page, 'practice').click()
  await page.locator('[data-do="room"][data-id="5"]').click()
  await expect(page.locator('.edition')).toContainText('Sculpture')
  await page.locator('#guess').fill('1.25')
  await page.locator('.room-picker').click()
  await expect(page.locator('[aria-current=true]')).toContainText('Sculpture')
  await page.locator('[aria-current=true]').click()
  await expect(page.locator('#guess')).toHaveValue('1.25')
  await expect(page.locator('.room-picker')).toBeFocused()
  for (let i = 0; i < 5; i++) {
    await reveal(page)
    await select(page, 'next').click()
  }
  await expect(select(page, 'again')).toBeVisible()
  await select(page, 'passport').click()
  await expect(page.locator('.empty')).toBeVisible()
  await page.keyboard.press('Escape')
  await select(page, 'again').click()
  await expect(page.locator('#guess')).toBeEnabled()
  expect(new Set(state.practiceSeeds.slice(0, 5)).size).toBe(1)
  expect(state.practiceSeeds[5]).not.toBe(state.practiceSeeds[0])
  await select(page, 'daily').click()
  await expect(page.locator('.edition')).toContainText('Daily')
  await reveal(page)
  await select(page, 'next').click()
  await expect(page.locator('.progress')).toContainText('Round 2')
})

test('two tabs agree, an unavailable round can be retried, and UTC rollover expires progress', async ({ page, context }) => {
  const state = await museum(page)
  const twin = await context.newPage()
  await museum(twin)
  await Promise.all([page.goto('/'), twin.goto('/')])
  await expect(twin.locator('#guess')).toBeEnabled()
  await reveal(page)
  await expect(twin.locator('.progress')).toContainText('Round 2')
  await twin.close()
  state.pause = true
  await select(page, 'next').click()
  await expect(page.locator('h1')).toContainText('Gallery')
  state.pause = false
  await select(page, 'retry').click()
  await expect(page.locator('.progress')).toContainText('Round 2')
  state.today = edition(2)
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await expect(page.locator('#notice')).toContainText('new exhibition')
  await expect(page.locator('.progress')).toContainText('Round 1')
  await expect.poll(() => storage(page)).toBeNull()
})

test('a stale slider cannot submit after midnight even before the opening timer fires', async ({ page }) => {
  const state = await museum(page)
  await page.clock.setFixedTime(new Date(state.today.now))
  await page.goto('/')
  await expect(page.locator('#guess')).toBeEnabled()
  state.today = edition(2)
  await page.clock.setFixedTime(new Date(state.today.now))
  await page.locator('#reality').press('Enter')
  await expect(page.locator('#notice')).toContainText('new exhibition')
  await expect(page.locator('.progress')).toContainText('Round 1')
  expect(await storage(page)).toBeNull()
})

test('animated reveal, unit switching, replay and resizing preserve a single saved response', async ({ page }) => {
  await museum(page)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto('/')
  await reveal(page)
  await expect(page.locator('#reality')).toHaveValue('100')
  await expect.poll(() => ratio(page)).toBeCloseTo(4, 4)
  const saved = await storage(page)
  await select(page, 'units').click()
  await expect(page.locator('.caption .clue').first()).toContainText('in')
  expect(await ratio(page)).toBeCloseTo(4, 4)
  await page.locator('#reality').press('Enter')
  expect(await ratio(page)).toBeCloseTo(1, 4)
  await page.locator('#reality').press('Enter')
  expect(await ratio(page)).toBeCloseTo(4, 4)
  await page.setViewportSize({ width: 320, height: 640 })
  await noOverflow(page)
  await select(page, 'units').click()
  await expect(page.locator('.caption .clue').first()).toContainText('5 cm')
  expect(await ratio(page)).toBeCloseTo(4, 4)
  expect(await storage(page)).toBe(saved)
})

test('legacy history remains accessible alongside a new slider result on the same date', async ({ page }) => {
  await museum(page)
  await page.addInitScript(({ key, day }) => {
    const stamp = { ...day, streak: 1, marks: Array(5).fill({ object: true, gap: false }) }
    localStorage.setItem(key, JSON.stringify({ stamps: [stamp], run: null }))
  }, { key: PASSPORT_KEY, day: edition() })
  await page.goto('/')
  for (let i = 0; i < 5; i++) {
    await reveal(page)
    await select(page, 'next').click()
  }
  await expect(page.locator('.points')).toContainText('/ 500')
  await select(page, 'passport').click()
  await expect(page.locator('.stamps button')).toHaveCount(2)
  await expect(page.locator('.stats b').nth(2)).toHaveText('1')
  await page.locator('button[data-do="history"][data-id="-1"]').click()
  await expect(page.locator('dialog .points')).toContainText('5 / 10')
})

test('accessible questions, instructions and scoring', async ({ page }) => {
  await museum(page)
  const { AxeBuilder } = await import('@axe-core/playwright')
  async function check() {
    const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
    expect(result.violations.map(item => ({
      rule: item.id, elements: item.nodes.map(n => n.target), reason: item.nodes[0].failureSummary,
    }))).toEqual([])
  }
  await page.goto('/')
  await expect(page.locator('#guess')).toBeVisible()
  await check()
  await select(page, 'help').click()
  await page.locator('summary').first().click()
  await check()
  await page.keyboard.press('Escape')
  await reveal(page)
  await expect(page.getByRole('slider')).toHaveCount(1)
  await expect(page.locator('.scrub-labels')).toContainText('Equal size')
  await expect(page.locator('.scrub-labels')).toContainText('B = 4× A')
  await check()
  for (let i=1; i<5; i++) {
    await select(page, 'next').click()
    await reveal(page)
  }
  await select(page, 'next').click()
  await expect(page.locator('#score-summary')).toContainText('out of 500')
  await check()
  await page.locator('.stamp-link').click()
  await expect(page.locator('.stamps button')).toHaveCount(1)
  await check()
})
