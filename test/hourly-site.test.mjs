import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {HourlySite} from '../src/hourly-site.mjs';
let browser;
before(async()=>{browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_TEST_CHROMIUM_PATH});});
after(async()=>{await browser?.close();});
test('history waits for selected date content and collects every date',async()=>{
  const page=await browser.newPage();
  page.setDefaultTimeout(3000);
  await page.setContent(`<button>未搭乘</button><select onchange="setTimeout(render,100)"><option>2026-12-14(一)</option><option>2026-12-21(一)</option></select><main></main><script>
    function render(){ const second=document.querySelector('select').selectedIndex===1;
    document.querySelector('main').innerText=(second?'MT222':'MT111')+'\\n起站 → 迄站\\n乘車日期： '+(second?'2026-12-21':'2026-12-14')+'\\n班次： 06:49:00\\n票種： 宜蘭通勤月票\\n座號： 2';}render();</script>`);
  const site=new HourlySite(page);site.navigate=async()=>{};
  const orders=await site.orders();
  assert.deepEqual(orders.map(x=>x.date),['2026-12-14','2026-12-21']);
  await page.close();
});
test('seat submission checks details and sends exactly one confirmation',async()=>{
  const page=await browser.newPage();page.setDefaultTimeout(3000);
  await page.setContent(`<table><tr onclick="document.querySelector('section').hidden=false"><td>06:49:00</td></tr></table><section hidden>
    <p>請點選您要預訂的座位號碼。</p><p>乘車日期： 2099-12-08</p><p>班次： 06:49:00</p><p>起站： 起站</p><p>訖站： 迄站</p>
    <button disabled>1</button><button onclick="document.querySelector('[role=dialog]').hidden=false">35</button></section>
    <div role="dialog" aria-label="請確認" hidden><p>確認預約 35 號位？</p><button onclick="window.submits=(window.submits||0)+1;document.querySelector('#success').hidden=false">確認</button></div><p id="success" hidden>月票劃位成功，感謝您的預約</p>`);
  await new HourlySite(page).book({date:'2099-12-08',origin:'起站',destination:'迄站'},{time:'06:49'});
  assert.equal(await page.evaluate(()=>window.submits),1);
  await page.close();
});
