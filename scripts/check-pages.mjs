// Exercise the actual worker and public museum CDN. Run after build:pages
// and schedule, or pass a deployed site URL as the first argument.
import assert from 'node:assert/strict'
import { chromium } from '@playwright/test'
import { preview } from 'vite'

const server = process.argv[2] ? null : await preview({
  mode: 'pages',
  preview: {host:'127.0.0.1',port:4819,strictPort:true},
})
const url = process.argv[2] || 'http://127.0.0.1:4819/pocket-museum-of-scale/'
const browser = await chromium.launch({channel:process.env.PLAYWRIGHT_CHANNEL || 'chrome'})
try {
  const page = await browser.newPage({viewport:{width:1240,height:835},reducedMotion:'reduce'})
  page.on('pageerror',error=>console.error(error))
  page.on('requestfailed',request=>console.warn(request.failure(),request.url().slice(0,120)))
  const manifest = await page.request.get(new URL('schedule.json',url).href)
  assert.ok(manifest.ok())
  const {days} = await manifest.json()
  assert.equal(days.length,3)
  const wait = async () => {
    await page.locator('#guess:enabled,[data-do=retry]').first().waitFor({timeout:120000})
    assert.equal(await page.locator('#guess:enabled').count(),1,await page.locator('main').innerText())
    await page.evaluate(()=>Promise.all([...document.querySelectorAll('.case img')].map(i=>i.decode())))
  }
  for (const [d,game] of days.entries()) {
    // Advance the test browser only. No server data or device setting changes.
    await page.clock.setFixedTime(new Date(game.date+'T12:00:00Z'))
    await page.goto(url)
    const start = performance.now()
    for (const [index,pair] of game.pairs.entries()) {
      await wait()
      assert.deepEqual(await page.locator('.caption strong').allTextContents(),pair.map(p=>p.title))
      if (index===0 && d===0 && process.env.SCREENSHOT) {
        await page.evaluate(()=>document.fonts.ready)
        await page.screenshot({path:process.env.SCREENSHOT,fullPage:true})
      }
      await page.locator('#guess').fill('1')
      await page.locator('#reality').press('End')
      await page.locator('[data-do=next]').click()
    }
    await page.locator('.summary').waitFor()
    assert.equal(await page.locator('.streak b').innerText(),String(d+1))
    console.log(game.date,game.theme,'5 rounds',Math.round(performance.now()-start),'ms')
  }
  await page.setViewportSize({width:360,height:740})
  await page.locator('nav [data-do=practice]').click()
  await page.locator('[data-id="3"][data-do=room]').click()
  await wait()
  await page.locator('#reality').press('Enter')
  await page.locator('[data-do=next]').waitFor()
  assert.equal(await page.locator('.streak b').innerText(),'3')
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  console.log('Practice and streak verified on a phone viewport.')
} finally {
  await browser.close()
  await server?.close()
}
