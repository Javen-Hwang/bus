import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { upcomingRecords, matchingLegs, preferredService, holdSubmission } from '../src/reservations.mjs';

const date = '2026-12-11';
const record = `未搭乘
${date}
臺北站 → 壯圍站
乘車日期： ${date}
班次： 17:50:00
票種： 宜蘭通勤月票
預約乘車單`;

test('reads the authenticated reservation layout and blocks any existing same-direction trip', () => {
  const records = upcomingRecords(record, date);
  assert.deepEqual(records, [{ date, origin: '臺北站', destination: '壯圍站', time: '17:50', type: '宜蘭通勤月票' }]);
  assert.equal(matchingLegs(records, { date, origin: '臺北站', destination: '壯圍站', time: '17:40' }).length, 1);
  assert.equal(matchingLegs(records, { date, origin: '壯圍站', destination: '臺北站' }).length, 0);
  assert.throws(() => upcomingRecords(record, '2026-12-10'));
  assert.throws(() => upcomingRecords(record + '\n壯圍站 → 臺北站', date));
});

test('picks the earlier service when both are equally close', () => {
  assert.equal(preferredService([{ time: '06:59' }, { time: '06:41' }], { time: '06:50' }).time, '06:41');
});

test('a pending submission blocks another until explicitly cleared', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'tpass-marker-'));
  try {
    const path = join(folder, 'pending');
    const clear = await holdSubmission(path);
    await assert.rejects(holdSubmission(path), { code: 'EEXIST' });
    await clear();
    const clearAgain = await holdSubmission(path);
    await clearAgain();
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
