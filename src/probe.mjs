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
  let stage = '啟動 Chromium';
  try {
    browser = await chromium.launch();
    stage = '開啟 Chromium 頁面';
    const page = await browser.newPage({ locale: 'zh-TW', timezoneId: 'Asia/Taipei' });
    page.setDefaultTimeout(15_000);
    stage = '登入葛瑪蘭並進入 TPASS 專區';
    await openTpassPortal(page, { account, password });

    stage = '讀取 TPASS 訂位紀錄頁';
    const history = await inspectReservationHistory(page);
    if (!history.complete) console.log('尚未核對指定卡片的完整訂位紀錄。');

    stage = '查詢班次';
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
    if (stage === '登入葛瑪蘭並進入 TPASS 專區') console.error(error.message);
    else console.error(`唯讀探測停止於：${stage}。`);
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
