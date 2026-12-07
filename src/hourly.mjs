import {chromium} from 'playwright';
import {openTpassPortal} from './kamalan.mjs';
import {configuration,calendarMap,eligibleDates,replenish} from './hourly-core.mjs';
import {HourlySite} from './hourly-site.mjs';
const {KAMALAN_ACCOUNT:account,KAMALAN_PASSWORD:password,TPASS_HOURLY_CONFIG_JSON:raw}=process.env;
for(const key of ['KAMALAN_ACCOUNT','KAMALAN_PASSWORD','TPASS_HOURLY_CONFIG_JSON']) delete process.env[key];
let browser;
let stage='configuration';
try {
  const trip=configuration(raw);
  if(!account?.trim() || !password) throw Error('Missing credentials');
  browser=await chromium.launch();
  const page=await browser.newPage({locale:'zh-TW',timezoneId:'Asia/Taipei'});
  page.setDefaultTimeout(20000);
  stage='login';
  await openTpassPortal(page,{account,password});
  const site=new HourlySite(page);
  stage='offered dates';
  const offered=await site.dates();
  stage='holiday calendar';
  const holidays=new Map();
  for (const year of new Set(offered.map(d=>Number(d.slice(0,4))))) {
    // Government calendar converted to JSON. Missing or malformed coverage stops booking.
    const response=await fetch(`https://raw.githubusercontent.com/ruyut/TaiwanCalendar/master/data/${year}.json`,{signal:AbortSignal.timeout(15000)});
    if(!response.ok) throw Error('Calendar unavailable');
    for(const [date,holiday] of calendarMap(await response.json(),year)) holidays.set(date,holiday);
  }
  const dates=eligibleDates(offered,holidays,trip);
  stage='reservation check and replenishment';
  const result=await replenish(site,dates,trip,{commit:process.argv.includes('--commit')});
  console.log(JSON.stringify({mode:process.argv.includes('--commit')?'booking':'dry-run',...result}));
} catch {
  // Never print page HTML, personal routes, credentials or raw provider errors in public logs.
  console.error(`TPASS run stopped at ${stage}. Check configuration/session/site; do not blindly retry an uncertain submission.`);
  process.exitCode=1;
} finally {await browser?.close();}
