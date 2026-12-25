import test, {before, after} from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {readFileSync} from 'node:fs'
import {scenarios,simulate,decision} from '../src/engine/lab.mjs'

const {chromium}=createRequire(import.meta.url)('playwright')
const file=new URL('../index.html', import.meta.url)
const fixture=readFileSync(file,'utf8')
const hosted='https://example.invalid/playground/'
let browser
before(async()=>{browser=await chromium.launch({executablePath:process.env.CHROME||undefined})})
after(async()=>{await browser?.close()})

async function visit(t,url=file.href,options={}){
  const page=await browser.newPage({locale:'en-US',...options})
  page.setDefaultTimeout(5000)
  const errors=[]
  page.on('pageerror',err=>errors.push(err.message))
  // Supply the hosted fixture in memory. Unexpected requests fail the test.
  await page.route('**/*',route=>{
    const request=route.request()
    if(request.isNavigationRequest()){
      if(request.url().startsWith(hosted))
        return route.fulfill({contentType:'text/html',body:fixture})
      if(request.url().startsWith(file.href))return route.continue()
    }
    errors.push('Unexpected request '+request.url())
    return route.abort()
  })
  t.after(async()=>{
    await page.close()
    assert.deepEqual(errors,[])
  })
  await page.goto(url)
  return page
}

test('default oversale, timeline, playback, comparison and serial retries',async t=>{
  const page=await visit(t)
  const read=id=>page.textContent('#'+id)
  assert.equal(await read('health'),'Oversold')
  assert.equal(await read('count'),'0')
  assert.equal(await read('orders'),'2')
  await page.click('#decision')
  assert.match(await read('event'),/stale read/)
  await page.click('#back')
  assert.equal(await read('orders'),'1')
  await page.click('#next')
  assert.match(await read('sql'),/SET qty = 0/)
  await page.click('#events [data-step="1"]')
  assert.equal(await page.inputValue('#seek'),'1')
  await page.locator('#seek').press('Home')
  assert.equal(await page.inputValue('#seek'),'0')
  await page.click('#speed')
  assert.equal(await read('speed'),'2×')
  await page.click('#play')
  await page.waitForFunction(()=>document.querySelector('#seek').valueAsNumber>0)
  await page.click('#play')
  assert.equal(await read('play'),'Play')
  await page.click('#jump')
  await page.click('[data-show=lock]')
  assert.equal(await read('orders'),'1')
  assert.equal(await read('Bstatus'),'Sold out')
  const count=()=>page.locator('#events li').count()
  const n=await count()
  await page.click('#Aretry')
  assert.equal(await read('Astatus'),'Receipt reused')
  assert.equal(await read('Areceipt'),'R-101')
  await page.click('#Bretry')
  assert.equal(await read('Bstatus'),'Sold out')
  assert.equal(await read('version'),'v1')
  assert.ok(await count()>n)
  await page.click('#reset')
  assert.equal(await count(),n)
  assert.equal(await page.isDisabled('#Aretry'),true)
})

test('all seven scenarios render the correct turning point and outcome in both languages',async t=>{
  const page=await visit(t)
  assert.equal(await page.locator('#scenario option').count(),7)
  for(const [name,config] of Object.entries(scenarios)){
    await page.selectOption('#scenario',name)
    for(const mode of config.options){
      await page.click('[data-mode="'+mode+'"]')
      await page.click('#decision')
      const steps=simulate(name,mode)
      const i=decision(steps)
      assert.equal(await page.inputValue('#seek'),String(i))
      assert.equal(await page.textContent('#event'),steps[i].title[0])
      await page.click('#language')
      assert.equal(await page.textContent('#event'),steps[i].title[1])
      assert.equal(await page.textContent('#message'),steps[i].body[1])
      assert.equal(await page.textContent('#sql'),steps[i].sql)
      assert.equal(await page.locator('#events [aria-current]').count(),1)
      if(!await page.isDisabled('#end'))await page.click('#end')
      const last=steps.at(-1)
      assert.equal(await page.textContent('#event'),last.title[1])
      assert.equal(await page.textContent('#orders'),name==='deadlock'?'空閒':String(Object.keys(last.state.receipts).length))
      assert.doesNotMatch(await page.innerText('body'),/undefined|\[object Object\]/)
      await page.click('#language')
      assert.equal(await page.textContent('#event'),last.title[0])
    }
  }
})

for(const origin of [file.href,hosted]){
  test((origin===hosted?'hosted':'offline')+' sharing copies only the approved setup, including with clipboard access denied',async t=>{
    const page=await visit(t,origin+'?lang=en&scenario=concurrent&strategy=match&token=private#secret')
    await page.click('[data-mode=mismatch]')
    await page.click('#language')
    const setup='?lang=zh-Hant&scenario=concurrent&strategy=mismatch'
    const expected=origin===hosted?hosted+setup:setup
    await page.evaluate(()=>{
      Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async value=>{window.saved=value}}})
      history.replaceState(null,'',location.search+'&extra=private#secret')
    })
    await page.click('#share')
    assert.equal(await page.evaluate(()=>window.saved),expected)
    await page.evaluate(()=>delete navigator.clipboard.writeText)
    await page.click('#share')
    assert.equal(await page.isVisible('#fallback'),true)
    assert.equal(await page.inputValue('#fallback'),expected)
    await page.goto(new URL(expected,origin).href)
    assert.equal(await page.getAttribute('html','lang'),'zh-Hant')
    assert.equal(await page.inputValue('#scenario'),'concurrent')
    assert.equal(await page.getAttribute('[aria-pressed=true][data-mode]','data-mode'),'mismatch')
    await page.goto(origin+'?lang=en&scenario=constructor&strategy=toString&unknown=secret')
    assert.equal(await page.inputValue('#scenario'),'overselling')
    assert.equal(await page.textContent('#health'),'Oversold')
  })
}

test('phone controls stay visible and usable across the seven stories',async t=>{
  const page=await visit(t,file.href,{isMobile:true,hasTouch:true,viewport:{width:375,height:812}})
  for(const width of [320,375,430]){
    await page.setViewportSize({width,height:760})
    for(const name of Object.keys(scenarios)){
      await page.selectOption('#scenario',name)
      await page.tap('#reset')
      await page.tap('#next')
      assert.equal(await page.inputValue('#seek'),'1')
      await page.tap('#end')
      await page.tap('#language')
      const issues=await page.evaluate(()=>{
        const bad=[]
        if(document.documentElement.scrollWidth>innerWidth)bad.push('page overflows')
        for(const el of document.querySelectorAll('.transport button,.transport input')){
          const rect=el.getBoundingClientRect()
          if(!el.contains(document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2)))bad.push(el.id)
        }
        for(const el of document.querySelectorAll('.tx dd,.tx dt,.group button,.tx .status')){
          if(el.scrollWidth>el.clientWidth+1)bad.push(el.textContent)
        }
        return bad
      })
      assert.deepEqual(issues,[],name+' at '+width+'px')
    }
  }
})
