import {parseOrders} from './hourly-core.mjs';
import {serviceAvailability} from './kamalan.mjs';
const root='https://web.kamalan.com.tw/mt#/';
const button=(p,name)=>p.getByRole('button',{name,exact:true});
export class HourlySite {
  constructor(page) {this.page=page;}
  async navigate(route) {
    const p=this.page;
    // Force a fresh view even when already on this hash route.
    await p.goto(root);
    await p.getByText('您目前位於葛瑪蘭客運TPASS班次預約系統',{exact:true}).waitFor();
    await p.goto(root+route);
    await p.waitForLoadState('networkidle');
  }
  async orders() {
    const p=this.page;
    await this.navigate('order');
    await button(p,'未搭乘').click();
    await p.waitForLoadState('networkidle');
    const select=p.getByRole('combobox');
    // An empty selector is not proof of zero orders: fail closed.
    await select.locator('option').first().waitFor({state:'attached'});
    const labels=await select.locator('option').allTextContents();
    if (!labels.length || labels.some(x=>!/^\d{4}-\d{2}-\d{2}\([一二三四五六日]\)$/.test(x))) throw Error('Reservation dates not verifiable');
    const orders=[];
    for (const label of labels) {
      const date=label.slice(0,10);
      await select.selectOption({label});
      await p.waitForFunction(d=>document.body.innerText.includes('乘車日期： '+d),date);
      await p.waitForLoadState('networkidle');
      orders.push(...parseOrders(await p.locator('body').innerText(),date));
    }
    const after=await select.locator('option').allTextContents();
    if (JSON.stringify(labels)!==JSON.stringify(after)) throw Error('Reservation list changed while reading');
    if (new Set(orders.map(x=>x.id)).size!==orders.length) throw Error('Duplicate reservation records');
    return orders;
  }
  async dates() {
    await this.navigate('booking');
    const select=this.page.getByRole('combobox').nth(2);
    await select.locator('option:not([disabled])').first().waitFor({state:'attached'});
    const labels=await select.locator('option:not([disabled])').allTextContents();
    if (!labels.length || labels.some(x=>!/^\d{4}-\d{2}-\d{2}\([一二三四五六日]\)$/.test(x))) throw Error('Offered dates not verifiable');
    return labels.map(x=>x.slice(0,10));
  }
  async services(trip) {
    const p=this.page;
    await this.navigate('booking');
    const selects=p.getByRole('combobox');
    await selects.nth(0).selectOption({label:trip.origin});
    await selects.nth(1).selectOption({label:trip.destination});
    const labels=await selects.nth(2).locator('option').allTextContents();
    const label=labels.find(x=>x.startsWith(trip.date+'('));
    if (!label) throw Error('Target date no longer offered');
    await selects.nth(2).selectOption({label});
    await selects.nth(3).selectOption({label:trip.earliest.slice(0,2)+':00'});
    await button(p,'下一步，查詢班次').click();
    await p.getByRole('table').waitFor();
    await p.waitForLoadState('networkidle');
    const [header,...rows]=await p.getByRole('table').locator('tr').evaluateAll(els=>els.map(el=>Array.from(el.cells,c=>c.innerText.trim())));
    if (header?.join('|')!=='搭乘車次|乘車時間|剩餘座位' || !rows.length) throw Error('Unrecognized service table');
    const result=serviceAvailability(rows,trip);
    if(result.status==='ambiguous') throw Error('Ambiguous service');
    return result.services??[];
  }
  async book(trip,service) {
    const p=this.page;
    await p.getByRole('row').filter({has:p.getByRole('cell',{name:service.time+':00',exact:true})}).click();
    await p.getByText('請點選您要預訂的座位號碼。',{exact:true}).waitFor();
    const text=await p.locator('body').innerText();
    for (const expected of [`乘車日期： ${trip.date}`,`班次： ${service.time}:00`,`起站： ${trip.origin}`,`訖站： ${trip.destination}`]) if(!text.includes(expected)) throw Error('Seat page does not match target');
    const seats=await p.getByRole('button',{name:/^\d+$/}).all();
    let chosen;
    for (const seat of seats) if(await seat.isEnabled()) {chosen=seat;break;}
    if(!chosen) throw Error('Seat no longer available');
    const number=(await chosen.innerText()).trim();
    await chosen.click();
    const dialog=p.getByRole('dialog',{name:'請確認',exact:true});
    await dialog.waitFor();
    if (!(await dialog.innerText()).includes(`確認預約 ${number} 號位？`)) throw Error('Unrecognized confirmation');
    if (Date.parse(`${trip.date}T${service.time}:00+08:00`)<=Date.now()) throw Error('Service already departed');
    await button(dialog,'確認').click();
    await p.getByText('月票劃位成功，感謝您的預約',{exact:true}).waitFor();
  }
}
