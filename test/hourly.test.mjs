import {test} from 'node:test';
import assert from 'node:assert/strict';
import {configuration,calendarMap,eligibleDates,parseOrders,replenish} from '../src/hourly-core.mjs';
const trip={origin:'起站',destination:'迄站',earliest:'06:40',latest:'07:00',passengers:1};
const now=()=>new Date('2026-12-07T00:00:00Z');
const date='2026-12-08';
const order={...trip,date,time:'06:49'};
test('single-direction config rejects legacy return trips and invalid windows',()=>{
  assert.deepEqual(configuration(JSON.stringify({passengers:1,trips:[trip]})),trip);
  assert.throws(()=>configuration(JSON.stringify({passengers:1,trips:[trip,trip]})));
  assert.throws(()=>configuration(JSON.stringify({passengers:1,trips:[{...trip,latest:'06:00'}]})));
});
test('holidays, weekends, departed trips, and absent coverage are handled explicitly',()=>{
  const holidays=new Map([['2026-12-07',false],['2026-12-08',false],['2026-12-12',false],['2026-12-25',true]]);
  assert.deepEqual(eligibleDates([...holidays.keys()],holidays,trip,now()),[date]);
  assert.throws(()=>eligibleDates(['2027-01-01'],holidays,trip,now()),/coverage/);
});
test('calendar requires every real day exactly once',()=>{
  const rows=Array.from({length:365},(_,i)=>({date:new Date(Date.UTC(2026,0,1+i)).toISOString().slice(0,10).replaceAll('-',''),isHoliday:false}));
  assert.equal(calendarMap(rows,2026).size,365);
  assert.throws(()=>calendarMap(rows.slice(1),2026));
  assert.throws(()=>calendarMap([...rows.slice(1),rows[1]],2026));
});
test('order parser rejects stale date, unknown ticket type and empty history',()=>{
  const body='MT12345\n2026-12-08\n起站 → 迄站\n乘車日期： 2026-12-08\n班次： 06:49:00\n票種： 宜蘭通勤月票\n座號： 35';
  assert.equal(parseOrders(body,date)[0].time,'06:49');
  assert.throws(()=>parseOrders(body,'2026-12-09'));
  assert.throws(()=>parseOrders(body.replace('宜蘭通勤月票','全票'),date));
  assert.throws(()=>parseOrders('',date));
});
test('existing window reservation skips all service and submit operations',async()=>{
  const r=await replenish({orders:async()=>[order],services:async()=>assert.fail()},[date],trip,{commit:true,now});
  assert.equal(r.existing,1);
});
test('dry run never books; earliest available in-window service wins',async()=>{
  let bookings=[];let orders=[];
  const adapter={orders:async()=>orders,services:async()=>[{time:'06:39',seats:2},{time:'06:59',seats:1},{time:'06:44',seats:0},{time:'06:49',seats:1}],book:async(t,s)=>{bookings.push(s.time);orders=[{...t,time:s.time}];}};
  await replenish(adapter,[date],trip,{now});assert.deepEqual(bookings,[]);
  const result=await replenish(adapter,[date],trip,{commit:true,now});
  assert.deepEqual(bookings,['06:49']);assert.equal(result.booked,1);
});
test('new reservation appearing on pre-submit check prevents duplicate',async()=>{
  let reads=0;
  const adapter={orders:async()=>++reads===1?[]:[order],services:async()=>[{time:'06:49',seats:1}],book:async()=>assert.fail()};
  await replenish(adapter,[date],trip,{commit:true,now});assert.equal(reads,2);
});
test('uncertain submit aborts the run without retrying or visiting later dates',async()=>{
  let submits=0;
  await assert.rejects(replenish({orders:async()=>[],services:async()=>[{time:'06:49',seats:1}],book:async()=>{submits++;throw Error('timeout');}},[date,'2026-12-09'],trip,{commit:true,now}));
  assert.equal(submits,1);
});
test('success screen without matching order is a failure',async()=>{
  await assert.rejects(replenish({orders:async()=>[],services:async()=>[{time:'06:49',seats:1}],book:async()=>{}},[date],trip,{commit:true,now}),/verified/);
});
