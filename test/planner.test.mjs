import test from 'node:test';
import assert from 'node:assert/strict';
import {planTargets,missingReservations} from '../src/planner.mjs';
const config={weekdays:[1,2,3,4,5],daysAhead:14,passengers:1,trips:[{origin:'A',destination:'B',time:'06:00'},{origin:'B',destination:'A',time:'18:00'}]};
const now=new Date('2026-12-06T16:00:00Z');
const plan=planTargets(config,now);
const snapshot={complete:true,queriedAt:now.toISOString(),from:plan.from,to:plan.to,reservations:[]};
test('Taiwan midnight and inclusive 14 days, weekdays only',()=>{assert.equal(plan.from,'2026-12-07');assert.equal(plan.to,'2026-12-21');assert.equal(plan.targets.length,22);assert.ok(plan.targets.every(t=>![0,6].includes(new Date(t.date).getUTCDay())));});
test('confirmed skipped, cancelled missing',()=>{const reservations=[{...plan.targets[0],status:'confirmed'},{...plan.targets[1],status:'cancelled'}];assert.deepEqual(missingReservations(config,{...snapshot,reservations},now),plan.targets.slice(1));});
test('fail closed on incomplete, stale, future, insufficient or unknown data',()=>{for(const patch of [{complete:false},{queriedAt:'2026-12-06T15:54:59Z'},{queriedAt:'2026-12-06T16:00:01Z'},{to:'2026-12-20'},{reservations:[{...plan.targets[0],status:'unknown'}]}])assert.throws(()=>missingReservations(config,{...snapshot,...patch},now));});
test('departed outbound omitted',()=>{const p=planTargets(config,new Date('2026-12-07T00:00:00Z'));assert.equal(p.targets[0].time,'18:00');});

test('any confirmed reservation within the allowed window covers that leg once', () => {
  const windowed = { ...config, trips: [
    { ...config.trips[0], earliest: '05:50', latest: '06:10' },
    config.trips[1],
  ] };
  const reservations = [{ ...plan.targets[0], time: '06:10', status: 'confirmed' }];
  assert.equal(missingReservations(windowed, { ...snapshot, reservations }, now).length, 21);
  const duringWindow = new Date('2026-12-06T22:04:00Z');
  assert.equal(planTargets(windowed, duringWindow).targets[0].latest, '06:10');
});

test('the business-day window starts tomorrow and includes 14 weekdays', () => {
  const saturday = new Date('2026-12-05T02:00:00Z');
  const plan = planTargets(config, saturday, { weekdaysFromTomorrow: true });
  assert.equal(plan.from, '2026-12-06');
  assert.equal(plan.targets[0].date, '2026-12-07');
  assert.equal(plan.to, '2026-12-24');
  assert.equal(plan.targets.length, 28);
});
