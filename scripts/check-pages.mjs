// Exercise real daily rounds and the public museum CDN. Run after
// build:pages, schedule and practice, or supply the deployed URL.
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
  const requests = []
  page.on('request',request=>{
    if (/^https?:/.test(request.url())) requests.push(request.url())
  })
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
    requests.length = 0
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
    const photos = requests.filter(u=>u.startsWith('https://images2.metmuseum.org/'))
    assert.equal(new Set(photos).size,6)
    assert.ok(requests.every(u=>!u.includes('/assets/exhibitions-')), 'Practice catalog fetched in daily play')
    const usedModel = requests.some(u=>/\.(onnx|wasm)$/.test(u))
    console.log(game.date,game.theme,'5 rounds',Math.round(performance.now()-start),'ms',
      usedModel ? 'with fallback inference' : 'with published masks')
    if (process.env.REQUIRE_MASKS) assert.ok(!usedModel)

  }
  await page.setViewportSize({width:360,height:740})
  requests.length = 0
  await page.locator('nav [data-do=practice]').click()
  await page.locator('[data-id="3"][data-do=room]').click()
  await wait()
  await page.locator('#reality').press('Enter')
  await page.locator('[data-do=next]').waitFor()
  assert.equal(await page.locator('.streak b').innerText(),'3')
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  console.log('Practice and streak verified on a phone viewport.')
  if (process.env.REQUIRE_MASKS) assert.ok(requests.every(u=>!/\.(onnx|wasm)$/.test(u)))
  if (process.env.TEST_FALLBACK) {
    // A missing sheet must still produce the exact same daily matchup.
    const fresh = await browser.newPage()
    await fresh.clock.setFixedTime(new Date(days[0].date+'T12:00:00Z'))
    await fresh.route('**/scale-*.json', route=>route.fulfill({status:404}))
    const model = fresh.waitForResponse(r=>r.url().endsWith('.onnx') && r.ok(),{timeout:90000})
    await fresh.goto(url)
    await model
    await fresh.locator('#guess:enabled').waitFor({timeout:90000})
    assert.deepEqual(await fresh.locator('.caption strong').allTextContents(),days[0].pairs[0].map(p=>p.title))
    console.log('Verified missing-sheet fallback.')
  }
} finally {
  await browser.close()
  await server?.close()
}
