import { access } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { openTpassPortal, findService } from './kamalan.mjs';
import { planTargets } from './planner.mjs';
import { matchingLegs, preferredService, readUpcoming, reserveService } from './reservations.mjs';

const { KAMALAN_ACCOUNT: account, KAMALAN_PASSWORD: password, TPASS_CONFIG_JSON } = process.env;
delete process.env.KAMALAN_ACCOUNT;
delete process.env.KAMALAN_PASSWORD;
delete process.env.TPASS_CONFIG_JSON;

const book = process.argv[2] === '--book';
const storage = process.env.TPASS_PERSISTENT_DIR;
let browser;
let stage = '檢查設定';

try {
  if (!account?.trim() || !password || !TPASS_CONFIG_JSON || process.argv.length > (book ? 3 : 2)) {
    throw new Error('缺少帳密、通勤設定，或命令參數無法辨識。');
  }
  if (book && !storage) throw new Error('補訂需使用持久的待確認標記目錄。');
  const pendingPath = storage && resolve(storage, 'tpass-submission-pending');
  if (book) {
    await access(storage);
    stage = '核對上次提交狀態';
    try {
      await access(pendingPath);
      throw new Error('上輪訂位結果仍待核對。');
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }

  const { targets } = planTargets(JSON.parse(TPASS_CONFIG_JSON), new Date(), { weekdaysFromTomorrow: true });
  const summary = { existing: 0, noSeat: 0, dateUnavailable: 0, available: 0, booked: 0 };
  browser = await chromium.launch();
  const page = await browser.newPage({ locale: 'zh-TW', timezoneId: 'Asia/Taipei' });
  page.setDefaultTimeout(15_000);
  stage = '登入葛瑪蘭';
  await openTpassPortal(page, { account, password });

  for (const target of targets) {
    stage = '核對既有訂位';
    if (matchingLegs(await readUpcoming(page, target.date), target).length) {
      summary.existing++;
      continue;
    }
    stage = '查詢班次';
    const found = await findService(page, target);
    if (found.status === 'ambiguous') throw new Error('班次重複，無法確認唯一班次。');
    if (found.status !== 'available') {
      summary[found.status === 'date-unavailable' ? 'dateUnavailable' : 'noSeat']++;
      continue;
    }
    const requested = preferredService(found.services, target);
    if (!book) {
      summary.available++;
      continue;
    }
    stage = '送出前再次核對既有訂位';
    if (matchingLegs(await readUpcoming(page, target.date), target).length) {
      summary.existing++;
      continue;
    }
    stage = '確認所選班次仍有座位';
    const updated = await findService(page, target);
    if (updated.status === 'ambiguous') throw new Error('班次重複，無法確認唯一班次。');
    if (!updated.services?.some((service) => service.time === requested.time)) {
      summary.noSeat++;
      continue;
    }
    stage = '提交單筆並回查';
    if (await reserveService(page, target, requested.time, pendingPath)) summary.booked++;
    else summary.noSeat++;
  }
  console.log(JSON.stringify({ considered: targets.length, ...summary }));
} catch (error) {
  if (stage === '登入葛瑪蘭' || /^提交後無法確認結果/.test(error.message)) console.error(error.message);
  else console.error(`TPASS 流程停止於「${stage}」。`);
  process.exitCode = 1;
} finally {
  await browser?.close();
}
