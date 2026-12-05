import { chromium } from 'playwright';
import { checkService, inspectReservationHistory, openTpassPortal } from './kamalan.mjs';
import { planTargets } from './planner.mjs';
import { writeDashboard } from './dashboard.mjs';

const { KAMALAN_ACCOUNT: account, KAMALAN_PASSWORD: password, TPASS_CONFIG_JSON } = process.env;
delete process.env.KAMALAN_ACCOUNT;
delete process.env.KAMALAN_PASSWORD;
delete process.env.TPASS_CONFIG_JSON;

async function probe() {
  if (!account?.trim() || !password || !TPASS_CONFIG_JSON) {
    console.error('缺少 KAMALAN_ACCOUNT、KAMALAN_PASSWORD 或 TPASS_CONFIG_JSON。');
    return 1;
  }

  let targets;
  const checkedAt = new Date();
  try {
    const config = JSON.parse(TPASS_CONFIG_JSON);
    targets = planTargets(config, checkedAt).targets.map((trip) => ({
      ...trip,
      direction: trip.origin === config.trips[0].origin ? 'outbound' : 'inbound',
    }));
  } catch {
    console.error('TPASS_CONFIG_JSON 無法使用。');
    return 1;
  }

  let browser;
  let interrupted = true;
  try {
    browser = await chromium.launch();
    const page = await browser.newPage({ locale: 'zh-TW', timezoneId: 'Asia/Taipei' });
    page.setDefaultTimeout(15_000);
    await openTpassPortal(page, { account, password });

    const history = await inspectReservationHistory(page);
    if (!history.complete) console.log('尚未核對指定卡片的完整訂位紀錄。');

    const counts = {};
    for (const trip of targets) {
      const { status, services } = await checkService(page, trip);
      trip.availability = status;
      trip.services = services;
      counts[status] = (counts[status] ?? 0) + 1;
    }
    console.log(JSON.stringify({ checkedTrips: targets.length, availability: counts }));
    interrupted = false;
    return 0;
  } catch (error) {
    if (!browser) console.error('無法啟動 Chromium。');
    else if (error.message.startsWith('葛瑪蘭') || error.message.startsWith('無法確認')) {
      console.error(error.message);
    } else {
      console.error('班次或預約頁無法確認，探測已停止。');
    }
    return 1;
  } finally {
    await browser?.close();
    await writeDashboard('private/status.html', targets, checkedAt, interrupted);
  }
}

try {
  process.exitCode = await probe();
} catch {
  console.error('無法保存本機狀態頁。');
  process.exitCode = 1;
}
