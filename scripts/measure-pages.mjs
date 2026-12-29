// Cold load and round-to-round timings against a real Pages deployment.
// Use a clean context for each run. The two-second dwell lets a player
// inspect each pair and gives the background loader time to prepare one more.
import assert from 'node:assert/strict'
import { chromium } from '@playwright/test'

const url = process.argv[2] || 'https://watermelon-elite.github.io/pocket-museum-of-scale/'
const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome' })
try {
  const page = await browser.newPage({
    viewport: {width:390,height:844},deviceScaleFactor:2,isMobile:true,hasTouch:true,
    reducedMotion:'reduce',
  })
  const client = await page.context().newCDPSession(page)
  await client.send('Network.enable')
  await client.send('Network.emulateNetworkConditions',{
    offline:false,latency:80,downloadThroughput:1_000_000,uploadThroughput:250_000,connectionType:'cellular4g',
  })
  await client.send('Emulation.setCPUThrottlingRate',{rate:3})
  const requests = []
  page.on('request',req=>{ if (/^https?:/.test(req.url())) requests.push(req.url()) })
  page.on('pageerror',err=>console.error(err))
  await page.addInitScript(() => {
    window.timings = []
    let began = 0
    let active
    document.addEventListener('click',e=>{
      if (e.target.closest('[data-do=next]')) began = performance.now()
    },true)
    new MutationObserver(async () => {
      const slider = document.querySelector('#guess:enabled')
      if (!slider || slider === active) return
      active = slider
      await Promise.all([...document.querySelectorAll('.specimen img')].map(img=>img.decode()))
      requestAnimationFrame(()=>requestAnimationFrame(()=>window.timings.push(Math.round(performance.now()-began))))
    }).observe(document,{childList:true,subtree:true})
  })
  await page.goto(url,{waitUntil:'domcontentloaded'})
  for(let i=0;i<5;i++) {
    await page.waitForFunction(n=>window.timings.length>n || document.querySelector('[data-do=retry]'),i,{timeout:120000})
    assert.equal(await page.locator('#guess:enabled').count(),1,await page.locator('main').innerText())
    console.log('Round',i+1,'ready in',await page.evaluate(()=>window.timings.at(-1)),'ms')
    await page.locator('#guess').fill('1.1')
    await page.waitForTimeout(2000)
    await page.locator('#reality').press('End')
    await page.locator('[data-do=next]').tap()
  }
  assert.equal(await page.locator('.streak b').innerText(),'1')
  const times = await page.evaluate(()=>window.timings)
  console.log(JSON.stringify({
    coldMs:times[0], nextMs:times.slice(1),
    medianNextMs:times.slice(1).sort((a,b)=>a-b).slice(1,3).reduce((a,b)=>(a+b)/2),
    imageRequests:requests.filter(u=>u.includes('images2.metmuseum.org')).length,
    modelRequests:requests.filter(u=>/\.wasm|\.onnx/.test(u)).length,
    transferred:await page.evaluate(()=>performance.getEntriesByType('resource').filter(r=>r.transferSize).map(r=>[new URL(r.name).pathname.split('/').at(-1),r.transferSize])),
  }))
} finally {
  await browser.close()
}
