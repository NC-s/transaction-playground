'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {resolve} = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const url = pathToFileURL(resolve(__dirname,'../index.html')).href;

test('offline guided example, notes, keyboard navigation and manual handoff',async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROME||undefined});
  try {
    for(const [lang,width,height] of [['en',1366,768],['zh-Hant',390,844],['en',320,640]]){
      const page=await browser.newPage({viewport:{width,height},offline:true,reducedMotion:'reduce'});
      page.setDefaultTimeout(10000);
      const errors=[];
      page.on('pageerror',e=>errors.push(e.message));
      await page.goto(url+'?lang='+lang);
      await page.click('#engineeringNotes');
      assert.equal(await page.locator('#ncHeading').innerText(),lang==='en'?'Engineering notes':'工程筆記');
      assert.equal(await page.locator('.nc-dialog h4').count(),4);
      await page.keyboard.press('Escape');
      await page.keyboard.press('?');
      assert.ok(await page.locator('.nc-keyline').count()>=5);
      await page.click('#ncClose');
      await page.click('#quickTour');
      await page.keyboard.press('Space');
      assert.equal(await page.locator('#tourPause').innerText(),lang==='en'?'Resume':'繼續');
      for(let step=1;step<=5;step++){
        if(step!==1) await page.keyboard.press('ArrowRight');
        assert.match(await page.locator('.nc-caption b').innerText(),new RegExp('^'+step+' / 5'));
        assert.equal(await page.locator('.nc-highlight').count(),1);
        const visible=await page.evaluate(()=>{
          const region=document.querySelector('.nc-highlight').getBoundingClientRect();
          const bar=document.querySelector('.nc-transport').getBoundingClientRect();
          return region.top<bar.top && region.bottom>0 && bar.right<=innerWidth
            && bar.bottom<=innerHeight && document.documentElement.scrollWidth<=innerWidth;
        });
        assert.ok(visible,'tour stage '+step+' at '+width);
        if(step===1) assert.match(await page.locator('#sql').innerText(),/ROLLBACK/);
        if(step===2) assert.ok(await page.locator('#restart').isVisible());
        if(step===3) assert.ok(await page.locator('#dispatch').isVisible());
        if(step===4){
          assert.ok(await page.locator('#resend').isVisible());
          assert.equal(await page.locator('#Aattempts').innerText(),'1');
          assert.equal(await page.locator('#count').innerText(),'$0');
        }
        if(step===5){
          assert.match(await page.locator('#count').innerText(),/\$0/);
          assert.equal(await page.locator('#Aattempts').innerText(),'2');
          assert.equal(await page.locator('#Brefund').innerText(),'RFND-1');
        }
      }
      await page.click('#tourBack');
      assert.match(await page.locator('.nc-caption b').innerText(),/^4 /);
      await page.keyboard.press('Escape');
      assert.equal(await page.locator('.nc-highlight').count(),0);
      await page.click('#quickTour');
      await page.click('#engineeringNotes');
      assert.ok(await page.locator('#tourPanel').isHidden());
      await page.keyboard.press('Escape');
      assert.deepEqual(errors,[]);
      await page.close();
    }
  } finally { await browser.close(); }
});

test('restore the actual copied setup offline, reject unrelated input and respect focused fields',async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROME||undefined});
  try {
    const page=await browser.newPage({viewport:{width:360,height:740},offline:true,reducedMotion:'reduce'});
    page.setDefaultTimeout(10000);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.on('request',r=>{if (!r.url().startsWith('file:')) errors.push(r.url());});
    await page.addInitScript(()=>{
      Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>window.setupCopy=text}});
    });
    await page.goto(url+'?lang=zh-Hant&scenario=compensation&strategy=refund-lost&recovery=recovered&retries=AA&step=17&speed=2&unrelated=0');
    await page.keyboard.press('n');
    assert.match(await page.innerText('#ncHeading'),/工程筆記/);
    await page.keyboard.press('Escape');
    async function copy(){
      await page.keyboard.press('l');
      return page.evaluate(()=>window.setupCopy);
    }
    const setup=await copy();
    assert.ok(setup.startsWith('?'));
    assert.doesNotMatch(setup,/file:|unrelated/);
    await page.goto(url+'?lang=en');
    await page.click('#loadSetup');
    const input=page.locator('#setupText');
    await input.pressSequentially('rnt?');
    assert.equal(await input.inputValue(),'rnt?');
    for(const value of ['https://example.org/?lang=en','?scenario=wrong-lab','?lang=en&lang=zh-Hant','?unrelated=0']){
      await input.fill(value);
      await page.click('.nc-load button');
      assert.equal(await input.getAttribute('aria-invalid'),'true');
    }
    await input.fill(setup);
    await Promise.all([page.waitForEvent('load'),page.click('.nc-load button')]);
    assert.equal(await page.locator('html').getAttribute('lang'),'zh-Hant');
    assert.equal(await copy(),setup);
    assert.equal(await page.inputValue('#scenario'),'compensation');
    await page.keyboard.press('t');
    assert.ok(await page.locator('#tourPanel').isVisible());
    await page.keyboard.press('Escape');
    await page.keyboard.press('?');
    await page.locator('#ncShortcuts').uncheck();
    await page.keyboard.press('Escape');
    await page.keyboard.press('t');
    assert.ok(await page.locator('#tourPanel').isHidden());
    await page.click('#keyHelp');
    await page.locator('#ncShortcuts').check();
    await page.keyboard.press('Escape');
    await page.keyboard.press('t');
    assert.ok(await page.locator('#tourPanel').isVisible());
    assert.deepEqual(errors,[]);
  } finally {await browser.close();}
});
