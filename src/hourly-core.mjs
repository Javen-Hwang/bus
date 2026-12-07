const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const timePattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
export function configuration(raw) {
  const c = JSON.parse(raw);
  if (c.passengers !== 1 || !Array.isArray(c.trips) || c.trips.length !== 1) throw Error('Hourly configuration requires one passenger and one trip');
  const t = c.trips[0];
  if (![t.origin,t.destination].every(x => typeof x === 'string' && x.trim()) || t.origin === t.destination || !timePattern.test(t.earliest) || !timePattern.test(t.latest) || t.earliest > t.latest) throw Error('Invalid route or time window');
  return {...t, passengers:1};
}
export function calendarMap(rows, year) {
  const map = new Map();
  const start = Date.UTC(year,0,1), end = Date.UTC(year+1,0,1);
  if (!Array.isArray(rows) || rows.length !== (end-start)/86400000) throw Error('Incomplete holiday calendar');
  for (const row of rows) {
    if (!/^\d{8}$/.test(row.date) || typeof row.isHoliday !== 'boolean') throw Error('Invalid holiday calendar');
    const date = `${row.date.slice(0,4)}-${row.date.slice(4,6)}-${row.date.slice(6)}`;
    if (map.has(date)) throw Error('Duplicate calendar date');
    map.set(date,row.isHoliday);
  }
  for (let ms=start; ms<end; ms+=86400000) if (!map.has(new Date(ms).toISOString().slice(0,10))) throw Error('Missing calendar date');
  return map;
}
export function eligibleDates(dates, holidays, trip, now=new Date()) {
  return [...new Set(dates)].sort().filter(date => {
    if (!datePattern.test(date) || new Date(date).toISOString().slice(0,10)!==date) throw Error('Invalid offered date');
    if (!holidays.has(date)) throw Error('Holiday coverage missing');
    const weekday = new Date(date).getUTCDay();
    return weekday>0 && weekday<6 && !holidays.get(date) && Date.parse(`${date}T${trip.latest}:00+08:00`)>+now;
  });
}
export function parseOrders(text, date) {
  const chunks = text.split(/(?=MT\d+\b)/).filter(s=>/^MT\d+\b/.test(s));
  if (!chunks.length) throw Error('No verifiable reservation records');
  return chunks.map(s=>{
    const id=s.match(/^MT\d+/)?.[0];
    const route=s.match(/([^\n]+?)\s*→\s*([^\n]+)/);
    const day=s.match(/乘車日期\s*[：:]\s*(\d{4}-\d{2}-\d{2})/)?.[1];
    const time=s.match(/班次\s*[：:]\s*((?:[01]\d|2[0-3]):[0-5]\d):00/)?.[1];
    const seat=s.match(/座號\s*[：:]\s*(\d+)/)?.[1];
    if (!id || !route || day!==date || !time || !seat || !/票種\s*[：:]\s*宜蘭通勤月票/.test(s)) throw Error('Unrecognized reservation record');
    return {id,date:day,origin:route[1].trim(),destination:route[2].trim(),time,seat};
  });
}
export const covered = (orders,trip) => orders.some(o=>o.date===trip.date && o.origin===trip.origin && o.destination===trip.destination && o.time>=trip.earliest && o.time<=trip.latest);
export async function replenish(adapter, dates, trip, {commit=false, now=()=>new Date()}={}) {
  const result={existing:0,soldOut:0,available:0,booked:0};
  let orders=await adapter.orders();
  for (const date of dates) {
    const target={...trip,date};
    if (covered(orders,target)) {result.existing++;continue;}
    let choices=await adapter.services(target);
    choices=choices.filter(s=>s.seats>0 && s.time>=trip.earliest && s.time<=trip.latest && Date.parse(`${date}T${s.time}:00+08:00`)>+now()).sort((a,b)=>a.time.localeCompare(b.time));
    if (!choices.length) {result.soldOut++;continue;}
    result.available++;
    if (!commit) continue;
    orders=await adapter.orders();
    if (covered(orders,target)) {result.existing++;continue;}
    // Requery after history navigation. Never submit a stale seat listing.
    choices=(await adapter.services(target)).filter(s=>s.seats>0 && s.time>=trip.earliest && s.time<=trip.latest && Date.parse(`${date}T${s.time}:00+08:00`)>+now()).sort((a,b)=>a.time.localeCompare(b.time));
    if (!choices.length) continue;
    await adapter.book(target,choices[0]);
    // Any exception (including an ambiguous submit) aborts this run; no retry.
    orders=await adapter.orders();
    if (!orders.some(o=>covered([o],target) && o.time===choices[0].time)) throw Error('Booking could not be verified; do not retry submission');
    result.booked++;
  }
  return result;
}
