import { test, expect, type Page } from '@playwright/test'
import { compare, type Gap } from '../src/rules.ts'
import type { Round } from '../src/types.ts'
import { PASSPORT_KEY } from '../src/passport.ts'

const select = (page:Page, which: string) => page.locator('[data-do="' + which + '"]').first()
async function noOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
}

test.beforeEach(async ({ context }) => {
  // Browser integration is repeatable even during a museum outage. Photo
  // availability is independently checked in the catalog import and live job.
  await context.route('https://*.metmuseum.org/**', route => route.abort())
})

test('a full visit, retry safety, spoiler-free share fallback, history and a confirmed reset', async ({page}) => {
  const daily: Round[] = []
  page.on('response', async response => {
    if (response.url().includes('/api/round?')) daily.push(await response.json())
  })
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'share', { value: undefined })
    Object.defineProperty(navigator, 'clipboard', { value: undefined })
  })
  await page.goto('/')
  await expect(page.locator('.case .no-image').first()).toBeVisible()
  await page.locator('[type=submit]').click()
  await expect(page.locator('.validation')).toContainText('object and a size gap')
  for (let i=0; i<5; i++) {
    await expect(page.locator('form')).toBeVisible()
    await expect.poll(() => daily.at(-1)?.index).toBe(i)
    const { pair } = daily.at(-1)!
    const correct = compare(pair[0].mm, pair[1].mm)
    const side = (correct.side === 'right') !== (i === 3) ? 1 : 0
    const gaps: Gap[] = ['close','double','triple']
    await page.locator('.gap').nth((gaps.indexOf(correct.gap) + Number(i === 1)) % 3).click()
    await page.locator('.case label').nth(1-side).click()
    await page.locator('.case label').nth(side).click()
    await page.locator('form').evaluate(node => { const form = node as HTMLFormElement; form.requestSubmit(); form.requestSubmit() })
    await expect(select(page,'next')).toBeVisible()
    await expect(page.locator('.bar')).toHaveCount(2)
    await expect(page.locator('.verdict.yes')).toHaveCount(i === 1 || i === 3 ? 1 : 2)
    const saved = await page.evaluate(key => localStorage.getItem(key), PASSPORT_KEY)
    expect(saved).not.toMatch(/https|image|source|axis|measurement|mm"/)
    if (i === 4) expect(saved).not.toContain('pick')
    if (i === 2) await page.reload()
    else await select(page,'next').click()
  }
  await expect(page.locator('.points strong')).toHaveText('8')
  await page.reload()
  await expect(page.locator('.points strong')).toHaveText('8')
  await select(page,'share').click()
  await expect(page.locator('textarea')).toHaveValue(/8 of 10.+\nObject \+ gap\n🟩🟩\n🟩⬜\n🟩🟩\n⬜🟩\n🟩🟩\nhttp/)
  await select(page,'manual').click()
  await expect(page.locator('dialog .feedback')).toContainText('Text selected')
  await page.keyboard.press('Escape')
  await select(page,'passport').click()
  await expect(page.locator('.stamps button')).toHaveCount(1)
  await select(page,'history').click()
  await expect(page.locator('dialog .points strong')).toHaveText('8')
  await page.keyboard.press('Escape')
  await select(page,'passport').click()
  await select(page,'reset').click()
  await select(page,'confirm').click()
  await expect(page.locator('form')).toBeVisible()
  expect(await page.evaluate(key => localStorage.getItem(key), PASSPORT_KEY)).toBeNull()
})

test('radio keys, dialogs, focus return and narrow layouts', async ({page}) => {
  await page.route('https://*.metmuseum.org/**', route => route.fulfill({
    contentType: 'image/svg+xml',
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="450" height="625"><rect width="100%" height="100%" fill="#ab9990"/></svg>',
  }))
  await page.goto('/')
  await expect(page.locator('form')).toBeVisible()
  for (const width of [320, 390, 568, 768, 1024, 1440]) {
    await page.setViewportSize({width,height:780})
    await noOverflow(page)
    expect((await page.locator('.case').nth(0).boundingBox())?.y).toBe((await page.locator('.case').nth(1).boundingBox())?.y)
  }
  await page.setViewportSize({width:320,height:660})
  await select(page,'inspect').focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog')).toBeVisible()
  await select(page,'plus').click()
  await expect(select(page,'fit')).toHaveText('150%')
  await page.locator('.loupe').click({position:{x:90,y:90}})
  await expect(page.locator('.loupe img')).not.toHaveCSS('transform','matrix(1.5, 0, 0, 1.5, 0, 0)')
  await page.keyboard.press('Escape')
  await expect(select(page,'inspect')).toBeFocused()
  await page.locator('input[name=object]').first().focus()
  await page.keyboard.press('ArrowRight')
  await page.locator('input[name=gap]').first().focus()
  await page.keyboard.press('Space')
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await expect(page.locator('.reveal-title h1')).toBeFocused()
  await noOverflow(page)
  await expect(select(page,'replay')).toHaveCount(0)
  await select(page,'next').click()
  await expect(page.locator('.intro h1')).toBeFocused()
  await expect(page.locator(':checked')).toHaveCount(0)
})

test('practice does not add stamps, even with storage blocked and broken animation', async ({page}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', { get: () => { throw new DOMException('blocked','SecurityError') } })
    Element.prototype.animate = () => { throw new Error('Animation failure') }
  })
  await page.goto('/')
  await expect(page.locator('#notice')).toContainText('Storage is unavailable')
  await select(page,'practice').click()
  await page.locator('[data-do="room"][data-id="5"]').click()
  await expect(page.locator('.edition')).toContainText('Sculpture')
  for(let i=0; i<5; i++) {
    await page.locator('.case label').first().click()
    await page.locator('.gap').last().click()
    await page.locator('[type="submit"]').click()
    await select(page,'next').click()
  }
  await expect(select(page,'again')).toBeVisible()
  await select(page,'passport').click()
  await expect(page.locator('.empty')).toBeVisible()
  await page.keyboard.press('Escape')
  await select(page,'daily').click()
  await expect(page.locator('.edition')).toContainText('Daily')
})

test('two tabs agree after submit, stale edition is discarded before scoring', async ({page,context}) => {
  const twin = await context.newPage()
  await Promise.all([page.goto('/'),twin.goto('/')])
  await expect(twin.locator('form')).toBeVisible()
  await page.locator('.case label').first().click()
  await page.locator('.gap').first().click()
  await page.locator('button[type=submit]').click()
  await expect(twin.locator('.progress')).toContainText('Round 2')
  await page.route('**/api/today', async route => {
    const today = await (await route.fetch()).json()
    const tomorrow = today.closes
    await route.fulfill({ json: {...today, edition:today.edition+1, date:tomorrow.slice(0,10), now:tomorrow, closes:new Date(Date.parse(tomorrow)+86400000).toISOString()} })
  })
  await page.route('**/api/round?*', route => route.fulfill({status:503}))
  await select(page,'next').click()
  await expect(page.locator('h1')).toContainText('Gallery')
  await select(page,'retry').click()
  await expect(page.locator('#notice')).toContainText('new exhibition')
  await expect.poll(() => page.evaluate(key => localStorage.getItem(key), PASSPORT_KEY)).toBeNull()
})


test('switching units, skipping and replaying preserve exact proportions and one saved response', async ({page}) => {
  await page.emulateMedia({ reducedMotion:'no-preference' })
  await page.goto('/')
  await page.locator('.case label').first().click()
  await page.locator('.gap').first().click()
  await page.locator('[type=submit]').click()
  await expect(select(page,'replay')).toBeVisible()
  await expect(select(page,'replay')).toContainText('Replay')
  const state = await page.evaluate(key => localStorage.getItem(key), PASSPORT_KEY)
  const ratio = () => page.locator('.bar').evaluateAll(bars =>
    parseFloat((bars[0] as HTMLElement).style.width) / parseFloat((bars[1] as HTMLElement).style.width))
  const metric = await ratio()
  await select(page,'units').click()
  await expect(page.locator('.dimension b').first()).toContainText('in')
  expect(await ratio()).toBeCloseTo(metric, 3)
  await select(page,'replay').click()
  await select(page,'replay').click()
  await expect(select(page,'replay')).toContainText('Replay')
  await page.setViewportSize({width: 320, height: 640})
  await noOverflow(page)
  await select(page,'units').click()
  expect(await page.evaluate(key => localStorage.getItem(key), PASSPORT_KEY)).toBe(state)
})

test('accessible questions, instructions and scoring', async ({page}) => {
  const { AxeBuilder } = await import('@axe-core/playwright')
  async function check() {
    const result = await new AxeBuilder({ page }).withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa']).analyze()
    expect(result.violations.map(item => ({
      rule: item.id, elements: item.nodes.map(n => n.target), reason: item.nodes[0].failureSummary,
    }))).toEqual([])
  }
  await page.goto('/')
  await expect(page.locator('form')).toBeVisible()
  await check()
  await select(page,'help').click()
  await check()
  await page.keyboard.press('Escape')
  await page.locator('.case label').first().click()
  await page.locator('.gap').first().click()
  await page.locator('[type=submit]').click()
  await expect(select(page,'next')).toBeVisible()
  await check()
})
