import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { checkService, serviceAvailability, inspectReservationHistory, openTpassPortal } from '../src/kamalan.mjs';

const base = 'https://web.kamalan.com.tw';
const credentials = { account: 'test@example.invalid', password: 'fixture-password' };
let browser;

before(async () => {
  browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_TEST_CHROMIUM_PATH });
});
after(async () => { await browser?.close(); });

const loginPage = `
  <form onsubmit="event.preventDefault(); respond();">
    <input id="idx-account">
    <input id="idx-pwd" type="password">
    <button>會員登入</button>
  </form>
  <a hidden href="/mt" id="portal" onclick="event.preventDefault(); document.querySelector('#notice').hidden = false;">宜蘭TPASS班次訂位</a>
  <p hidden id="welcome">歡迎搭乘葛瑪蘭客運</p>
  <div role="dialog" hidden id="notice">
    本項服務僅提供TPASS通勤月票使用
    <button onclick="location.href='/mt#/'">確定</button>
  </div>
  <div role="dialog" hidden id="rejection"><div id="swal2-html-container">帳號或密碼不正確</div></div>
  <script>
    function respond() {
      if (document.querySelector('#idx-account').value === 'test@example.invalid'
          && document.querySelector('#idx-pwd').value === 'fixture-password') {
        document.querySelector('form').remove();
        document.querySelector('#portal').hidden = false;
        document.querySelector('#welcome').hidden = false;
      } else {
        document.querySelector('#rejection').hidden = false;
      }
    }
  </script>
`;


const portalPage = `
  <a href="#/booking">預約劃位</a>
  <a href="#/order">查詢預約/搭乘</a>
  <main></main>
  <template id="home">您目前位於葛瑪蘭客運TPASS班次預約系統</template>
  <template id="order"><button>未搭乘</button><select></select></template>
  <template id="booking">
    <select><option disabled selected>請選擇起站</option><option>壯圍站</option></select>
    <select><option disabled selected>請選擇訖站</option><option>臺北站</option></select>
    <select><option disabled selected>請選擇乘車日期</option><option>2026-12-07(一)</option></select>
    <select><option disabled selected>請選擇預計出發時間</option><option>06:00</option></select>
    <button onclick="view('result')">下一步，查詢班次</button>
  </template>
  <template id="result">
    <table>
      <tr><td>搭乘車次</td><td>乘車時間</td><td>剩餘座位</td></tr>
      <tr><td>壯圍站 ─ 臺北站<br>(直達)</td><td>06:49:00</td><td>2</td></tr>
      <tr><td>壯圍站 ─ 臺北站<br>(直達)</td><td>06:50:00</td><td>1</td></tr>
    </table>
    <button onclick="view('booking')">回上一步，選擇起訖站與日期</button>
  </template>
  <script>
    function view(id) {
      const main = document.querySelector('main');
      main.replaceChildren(document.getElementById(id).content.cloneNode(true));
    }
    function render() { view(location.hash.slice(2) || 'home'); }
    window.addEventListener('hashchange', render);
    render();
  </script>
`;

async function useFixture(run, portal = { body: portalPage }, login = loginPage) {
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  const visits = [];
  await page.route('**/*', async (route) => {
    const request = new URL(route.request().url());
    const url = request.origin + request.pathname;
    visits.push(url);
    if (url === base + '/weborder') {
      await route.fulfill({ contentType: 'text/html; charset=utf-8', body: login });
    } else if (url === base + '/mt') {
      await route.fulfill({ contentType: 'text/html; charset=utf-8', ...portal });
    } else {
      await route.abort();
    }
  });
  try {
    await run(page, visits);
  } finally {
    await page.context().close();
  }
}

test('signs in and navigates only to the observed TPASS entrance', async () => {
  await useFixture(async (page, visits) => {
    await openTpassPortal(page, credentials);
    assert.deepEqual(visits, [base + '/weborder', base + '/mt']);
  });
});

test('uses the alternate member sign-in form when a login dialog is visible', async () => {
  const dialog = loginPage.replaceAll('idx-', 'si-').replace('會員登入', '登入');
  await useFixture(async (page, visits) => {
    await openTpassPortal(page, credentials);
    assert.deepEqual(visits, [base + '/weborder', base + '/mt']);
  }, undefined, dialog);
});

test('a rejected login stops before following the TPASS link', async () => {
  await useFixture(async (page, visits) => {
    await assert.rejects(openTpassPortal(page, { ...credentials, password: 'wrong' }), /拒絕登入/);
    assert.deepEqual(visits, [base + '/weborder']);
  });
});

test('a redirect to the login page is not treated as a reached portal', async () => {
  await useFixture(async (page) => {
    await assert.rejects(openTpassPortal(page, credentials), /無法確認宜蘭 TPASS/);
  }, { status: 302, headers: { location: '/weborder#/' } });
});

test('missing credentials stop before contacting the site', async () => {
  await useFixture(async (page, visits) => {
    await assert.rejects(openTpassPortal(page, { account: '', password: '' }), /缺少/);
    assert.deepEqual(visits, []);
  });
});

const now = new Date('2026-12-05T00:00:00Z');
const trip = { date: '2026-12-07', origin: '壯圍站', destination: '臺北站', time: '06:50', passengers: 1 };

test('reads the exact requested service without selecting a row or booking', async () => {
  await useFixture(async (page, visits) => {
    await openTpassPortal(page, credentials);
    assert.deepEqual(await inspectReservationHistory(page), { complete: false, selectableDatesShown: 0 });
    assert.equal((await checkService(page, { ...trip, date: '2026-12-21' }, now)).status, 'date-unavailable');
    assert.equal((await checkService(page, trip, now)).status, 'available');
    assert.deepEqual(visits, [base + '/weborder', base + '/mt']);
  });
});

test('rejects ambiguous matches and never substitutes nearby times', () => {
  const route = '壯圍站 ─ 臺北站';
  const exact = [route, '06:50:00', '1'];
  assert.equal(serviceAvailability([[route, '06:49:00', '9']], trip, now).status, 'no-match');
  assert.equal(serviceAvailability([[route, '06:50:00', '0']], trip, now).status, 'sold-out');
  assert.equal(serviceAvailability([exact, exact], trip, now).status, 'ambiguous');
  assert.throws(() => serviceAvailability([['臺北站 ─ 壯圍站', '06:50:00', '1']], trip), /預期不符/);
});

test('lists every available time inside an inclusive window', () => {
  const route = '壯圍站 ─ 臺北站';
  const result = serviceAvailability([
    [route, '06:39:00', '9'], [route, '06:40:00', '2'],
    [route, '06:49:00', '0'], [route, '07:00:00', '1'], [route, '07:01:00', '9'],
  ], { ...trip, earliest: '06:40', latest: '07:00' }, now);
  assert.deepEqual(result.services, [{ time: '06:40', seats: 2 }, { time: '07:00', seats: 1 }]);
});
