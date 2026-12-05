import { mkdir, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';

const availabilityLabels = {
  available: '官網顯示有座位',
  'sold-out': '官網顯示已滿',
  'no-match': '未找到指定時段的班次',
  ambiguous: '同時段有多筆班次',
  'date-unavailable': '官網未開放此日期',
  'not-checked': '尚未查詢班次',
};

const html = (value) => String(value).replace(/[&<>"']/g, (char) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[char]));

const taiwanTime = new Intl.DateTimeFormat('zh-TW', {
  timeZone: 'Asia/Taipei', dateStyle: 'medium', timeStyle: 'short',
});

export function renderDashboard(trips, checkedAt, interrupted = false) {
  const days = new Map();
  for (const trip of trips) {
    if (!days.has(trip.date)) days.set(trip.date, {});
    days.get(trip.date)[trip.direction] = trip;
  }

  const cell = (trip) => trip
    ? `<td><strong>${html(trip.earliest ? `${trip.earliest}–${trip.latest}` : trip.time)}　${html(trip.origin)} → ${html(trip.destination)}</strong>
        <span>${html(availabilityLabels[trip.availability] ?? availabilityLabels['not-checked'])}</span>
        <span class="unknown">訂位未核對</span>
        ${trip.services?.length ? `<span>有座位時段 ${html(trip.services.map(({ time }) => time).join('、'))}</span>` : ''}</td>`
    : '<td>已過發車時間</td>';

  const rows = Array.from(days, ([date, { outbound, inbound }]) =>
    `<tr><th scope="row">${html(date)}</th>${cell(outbound)}${cell(inbound)}</tr>`
  ).join('');

  return `<!doctype html>
<html lang="zh-Hant">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>葛瑪蘭 TPASS 通勤狀態</title>
<style>
  :root { font-family: system-ui, sans-serif; color: #18312b; background: #f4f7f5; }
  body { margin: 0; }
  main { max-width: 68rem; margin-inline: auto; padding: clamp(1rem, 4vw, 3rem); }
  h1 { margin-block: 0 .5rem; font-size: clamp(1.5rem, 4vw, 2.25rem); }
  p { line-height: 1.5; }
  .box { overflow-x: auto; background: white; border: 1px solid #cbdbd4; border-radius: .75rem; }
  table { width: 100%; min-width: 38rem; border-collapse: collapse; text-align: left; }
  th, td { padding: 1rem; vertical-align: top; border-bottom: 1px solid #e0e9e4; }
  thead { background: #e4efe9; }
  td span { display: block; margin-top: .35rem; }
  .unknown { color: #6e4d16; }
  tbody tr:last-child > * { border-bottom: 0; }
</style>
<main>
<h1>葛瑪蘭 TPASS 通勤狀態</h1>
<p>查詢時間 <time datetime="${checkedAt.toISOString()}">${html(taiwanTime.format(checkedAt))}</time>（台灣）</p>
<p>目前無法核對指定 TPASS 卡片的完整訂位紀錄。座位資訊是查詢時的結果。</p>
${interrupted ? '<p class="unknown">部分班次尚未查詢。</p>' : ''}
<div class="box">
<table>
<thead><tr><th scope="col">日期</th><th scope="col">去程</th><th scope="col">回程</th></tr></thead>
<tbody>${rows || '<tr><td colspan="3">目前沒有待查的班次。</td></tr>'}</tbody>
</table>
</div>
</main>
`;
}

export async function writeDashboard(path, trips, checkedAt, interrupted) {
  await mkdir(dirname(path), { recursive: true });
  const temp = `${path}.${randomUUID()}.tmp`;
  await writeFile(temp, renderDashboard(trips, checkedAt, interrupted), { mode: 0o600 });
  await rename(temp, path);
}
