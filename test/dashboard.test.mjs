import test from 'node:test';
import assert from 'node:assert/strict';
import { renderDashboard } from '../src/dashboard.mjs';

test('groups both legs by travel date and distinguishes availability from reservations', () => {
  const file = renderDashboard([
    { date: '2026-12-07', direction: 'outbound', origin: '<壯圍>', destination: '臺北站',
      time: '06:50', availability: 'available' },
    { date: '2026-12-07', direction: 'inbound', origin: '臺北站', destination: '壯圍站',
      time: '17:40', availability: 'no-match' },
  ], new Date('2026-12-05T00:00:00Z'));

  assert.match(file, /<th scope="row">2026-12-07<\/th>[\s\S]*06:50[\s\S]*17:40/);
  assert.match(file, /官網顯示有座位[\s\S]*訂位未核對/);
  assert.match(file, /未找到指定時段的班次/);
  assert.match(file, /&lt;壯圍&gt;/);
  assert.doesNotMatch(file, /<壯圍>/);
});
