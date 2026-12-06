const DAY = 86400000;
const OFFSET = 8 * 3600000;
const dateOf = ms => new Date(ms).toISOString().slice(0,10);
const timeOf = ms => new Date(ms).toISOString().slice(11,16);
const validDate = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(s)) && dateOf(Date.parse(s)) === s;
const validTime = s => typeof s === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(s);
const validTrip = t => t && typeof t.origin === 'string' && t.origin.trim() && typeof t.destination === 'string' && t.destination.trim() && t.origin !== t.destination && validTime(t.time);
const sameLeg = (a, b) => a.date === b.date && a.origin === b.origin && a.destination === b.destination;
const validWindow = ({ time, earliest, latest }) =>
  (earliest === undefined && latest === undefined) ||
  (validTime(earliest) && validTime(latest) && earliest <= time && time <= latest);
export function planTargets(config, now = new Date(), { weekdaysFromTomorrow = false } = {}) {
  const ms = +now;
  if (!Number.isFinite(ms) || !config || config.passengers !== 1 || config.daysAhead !== 14 || !Array.isArray(config.weekdays) || config.weekdays.join(',') !== '1,2,3,4,5' || !Array.isArray(config.trips) || config.trips.length !== 2 || !config.trips.every(t => validTrip(t) && validWindow(t)) || config.trips[0].origin !== config.trips[1].destination || config.trips[0].destination !== config.trips[1].origin) throw Error('Invalid configuration');
  const today = dateOf(ms + OFFSET);
  const start = Date.parse(today);
  const targets = [];
  let end = config.daysAhead;
  if (weekdaysFromTomorrow) {
    let weekdays = 0;
    for (end = 0; weekdays < config.daysAhead;) {
      end++;
      const day = new Date(start + end * DAY).getUTCDay();
      if (config.weekdays.includes(day)) weekdays++;
    }
  }
  const first = weekdaysFromTomorrow ? 1 : 0;
  for (let i=first;i<=end;i++) {
    const d = new Date(start+i*DAY);
    if (!config.weekdays.includes(d.getUTCDay())) continue;
    const date = dateOf(+d);
    for (const trip of config.trips) {
      if (Date.parse(date+'T'+(trip.latest ?? trip.time)+':00+08:00') <= ms) continue;
      const target = {date,origin:trip.origin,destination:trip.destination,time:trip.time,passengers:1};
      if (trip.earliest !== undefined) Object.assign(target, {earliest:trip.earliest,latest:trip.latest});
      targets.push(target);
    }
  }
  return {from:dateOf(start+first*DAY),to:dateOf(start+end*DAY),targets};
}
export function missingReservations(config,snapshot,now=new Date()) {
  const plan = planTargets(config,now);
  const age = +now-Date.parse(snapshot?.queriedAt);
  if (snapshot?.complete !== true || typeof snapshot.queriedAt !== 'string' || !/(?:Z|[+-]\d{2}:\d{2})$/.test(snapshot.queriedAt) || !Number.isFinite(age) || age<0 || age>300000 || !validDate(snapshot.from) || !validDate(snapshot.to) || snapshot.from>plan.from || snapshot.to<plan.to || !Array.isArray(snapshot.reservations)) throw Error('Incomplete, stale or insufficient snapshot');
  const confirmed = [];
  for (const r of snapshot.reservations) {
    if (!validTrip(r) || !validDate(r.date) || r.date<snapshot.from || r.date>snapshot.to || !['confirmed','cancelled'].includes(r.status)) throw Error('Unknown or invalid reservation');
    if (r.status==='confirmed') confirmed.push(r);
  }
  return plan.targets.filter(t => !confirmed.some(r =>
    sameLeg(t, r) && r.time >= (t.earliest ?? t.time) && r.time <= (t.latest ?? t.time)
  ));
}
