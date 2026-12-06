import { mkdir, open, unlink } from 'node:fs/promises';
import { dirname } from 'node:path';

const exact = { exact: true };
const link = (page, name) => page.getByRole('link', { name, ...exact });
const button = (page, name) => page.getByRole('button', { name, ...exact });
const MONTHLY_PASS = '宜蘭通勤月票';

export function upcomingRecords(text, expectedDate) {
  const routes = [...text.matchAll(/^\s*(\S+)\s+→\s+(\S+)\s*$/gm)];
  const dates = [...text.matchAll(/^\s*乘車日期：\s*(\d{4}-\d{2}-\d{2})\s*$/gm)];
  const records = [...text.matchAll(
    /^\s*(\S+)\s+→\s+(\S+)\s*\n\s*乘車日期：\s*(\d{4}-\d{2}-\d{2})\s*\n\s*班次：\s*((?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d)\s*\n\s*票種：\s*([^\n]+)$/gm
  )].map(([, origin, destination, date, time, type]) => ({
    origin, destination, date, time: time.slice(0, 5), type: type.trim(),
  }));
  if (!records.length || records.length !== routes.length || records.length !== dates.length ||
      records.some((record) => record.date !== expectedDate)) {
    throw new Error('無法核對當日全部預約明細。');
  }
  return records;
}

export async function readUpcoming(page, date) {
  await link(page, '查詢預約/搭乘').click();
  await page.waitForURL('https://web.kamalan.com.tw/mt#/order');
  const upcoming = button(page, '未搭乘');
  await upcoming.waitFor();
  if (!(await upcoming.getAttribute('class'))?.split(/\s+/).includes('btn-primary')) {
    await upcoming.click();
  }
  const dates = page.getByRole('combobox').locator('option:not([disabled])');
  await dates.first().waitFor({ state: 'attached' });
  const dateLabels = await dates.allTextContents();
  if (!dateLabels.length || dateLabels.some((label) => !/^\d{4}-\d{2}-\d{2}\([一二三四五六日]\)$/.test(label.trim())) ||
      await page.getByRole('button', { name: /下一頁/ }).filter({ visible: true }).count()) {
    throw new Error('未能核對完整未搭乘日期清單。');
  }
  const label = dateLabels.find((value) => value.trim().startsWith(date + '('));
  if (!label) return [];
  await page.getByRole('combobox').selectOption({ label: label.trim() });
  await page.waitForFunction((expected) => document.body.innerText.split('\n')
    .some((line) => line.trim() === `乘車日期： ${expected}`), date);
  return upcomingRecords(await page.locator('body').innerText(), date);
}

export function matchingLegs(records, target) {
  return records.filter((r) => r.date === target.date && r.origin === target.origin &&
    r.destination === target.destination);
}

export function preferredService(services, target) {
  const minutes = (time) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
  const preferred = minutes(target.time);
  return [...services].sort((a, b) => Math.abs(minutes(a.time) - preferred) -
    Math.abs(minutes(b.time) - preferred) || a.time.localeCompare(b.time))[0];
}

export async function holdSubmission(path) {
  await mkdir(dirname(path), { recursive: true });
  const marker = await open(path, 'wx', 0o600);
  await marker.close();
  return () => unlink(path);
}

export async function reserveService(page, target, time, pendingPath) {
  const tripRow = page.getByRole('row').filter({ has: page.getByText(time + ':00', exact) });
  if (await tripRow.count() !== 1) throw new Error('無法辨識唯一的班次。');
  await tripRow.getByText(time + ':00', exact).click();
  await page.getByText('請點選您要預訂的座位號碼。', { exact: false }).waitFor();
  const details = await page.locator('body').innerText();
  const expected = [target.date, time + ':00', target.origin, target.destination];
  const actual = details.replace(/\s+/g, ' ')
    .match(/乘車日期：\s*(\d{4}-\d{2}-\d{2})\s*班次：\s*(\d{2}:\d{2}:\d{2})\s*起站：\s*(\S+)\s*訖站：\s*(\S+)/)?.slice(1);
  if (!(await page.title()).includes('月票劃位系統') || actual?.join('|') !== expected.join('|')) {
    throw new Error('座位頁的日期、班次、起訖站或月票入口不符。');
  }
  const offeredSeats = page.getByRole('button', { name: /^\d+$/ }).and(page.locator('button:enabled'));
  if (await offeredSeats.count() === 0) return false;
  const seat = (await offeredSeats.first().innerText()).trim();
  await button(page, seat).click();
  await page.getByText(`確認預約 ${seat} 號位？`, exact).waitFor();
  const clear = await holdSubmission(pendingPath);
  try {
    await button(page, '確認').click();
    await link(page, '進入「預約查詢」').waitFor({ timeout: 45_000 });
    const verified = matchingLegs(await readUpcoming(page, target.date), target);
    if (verified.length !== 1 || verified[0].time !== time || verified[0].type !== MONTHLY_PASS) {
      throw new Error('訂位回查沒有唯一吻合的月票紀錄。');
    }
    await clear();
    return true;
  } catch {
    throw new Error('提交後無法確認結果。請核對官網後清除待確認標記，切勿重送。');
  }
}
