const ORIGIN = 'https://web.kamalan.com.tw';
const HOME = new URL('/weborder#/', ORIGIN).href;
const PORTAL = new URL('/mt#/', ORIGIN).href;
const prompt = {
  origin: '請選擇起站',
  destination: '請選擇訖站',
  date: '請選擇乘車日期',
  time: '請選擇預計出發時間',
};

const exact = { exact: true };
const button = (page, name) => page.getByRole('button', { name, ...exact });
const link = (page, name) => page.getByRole('link', { name, ...exact });
const select = (page, placeholder) => page.getByRole('combobox').filter({
  has: page.getByRole('option', { name: placeholder, ...exact }),
});

export async function openTpassPortal(page, { account, password }) {
  if (!account?.trim() || !password) {
    throw new Error('缺少 KAMALAN_ACCOUNT 或 KAMALAN_PASSWORD。');
  }

  let response;
  try {
    response = await page.goto(HOME, { waitUntil: 'domcontentloaded', timeout: 30_000 });
  } catch (cause) {
    const code = cause.message.match(/net::ERR_[A-Z_]+/)?.[0];
    throw new Error(code ? `無法開啟葛瑪蘭會員登入頁（${code}）。` : '無法開啟葛瑪蘭會員登入頁。');
  }
  if (!response?.ok()) throw new Error(`葛瑪蘭登入頁回應 HTTP ${response?.status() ?? 'unknown'}。`);

  const homepage = new URL(page.url());
  if (homepage.origin !== ORIGIN || homepage.pathname !== '/weborder') {
    throw new Error('葛瑪蘭登入頁轉址與預期不符。');
  }

  const modalLogin = button(page, '登入');
  const homepageLogin = button(page, '會員登入');
  let submit;
  try {
    await modalLogin.or(homepageLogin).first().waitFor();
    const modal = await modalLogin.isVisible();
    submit = modal ? modalLogin : homepageLogin;
    if (!modal && !(await page.locator('#idx-account').isVisible())) {
      await homepageLogin.click();
      await modalLogin.waitFor();
      submit = modalLogin;
    }
    const useModal = await modalLogin.isVisible();
    await page.locator(useModal ? '#si-account' : '#idx-account').fill(account.trim());
    await page.locator(useModal ? '#si-pwd' : '#idx-pwd').fill(password);
    await submit.click();
  } catch {
    throw new Error('無法操作葛瑪蘭會員登入表單。');
  }

  const rejected = page.getByRole('dialog').getByText('帳號或密碼不正確', exact);
  try {
    await Promise.race([rejected.waitFor(), submit.waitFor({ state: 'hidden' })]);
  } catch {
    throw new Error('無法確認葛瑪蘭登入狀態。');
  }
  if (await rejected.isVisible()) {
    throw new Error('葛瑪蘭拒絕登入。請檢查 GitHub Secrets。');
  }

  try {
    await link(page, '宜蘭TPASS班次訂位').first().click();
    const notice = page.getByRole('dialog').filter({ hasText: '本項服務僅提供TPASS通勤月票使用' });
    const welcome = page.getByText('您目前位於葛瑪蘭客運TPASS班次預約系統', exact);
    await notice.or(welcome).first().waitFor();
    if (await notice.isVisible()) await button(notice, '確定').click();
    await page.waitForURL(PORTAL);
    await page.getByText('您目前位於葛瑪蘭客運TPASS班次預約系統', exact).waitFor();
  } catch {
    throw new Error('無法確認宜蘭 TPASS 專用入口。');
  }
}

export async function inspectReservationHistory(page) {
  await link(page, '查詢預約/搭乘').click();
  await page.waitForURL(new URL('/mt#/order', ORIGIN).href);
  await button(page, '未搭乘').waitFor();
  const dates = await page.getByRole('combobox').locator('option:not([disabled])').count();

  // The live account did not expose a verified, card-specific history result.
  // A blank selector can also occur while the site is loading.
  return { complete: false, selectableDatesShown: dates };
}

export function serviceAvailability(rows, trip, now = new Date()) {
  const expectedRoute = `${trip.origin} ─ ${trip.destination}`;
  const matching = [];
  for (const row of rows) {
    const [route, time, seats] = row;
    if (row.length !== 3 || route.split('\n')[0].trim() !== expectedRoute ||
        !/^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(time) || !/^\d+$/.test(seats) ||
        !Number.isSafeInteger(Number(seats))) {
      throw new Error('班次清單格式或起訖站與預期不符。');
    }
    const earliest = (trip.earliest ?? trip.time) + ':00';
    const latest = (trip.latest ?? trip.time) + ':00';
    if (time >= earliest && time <= latest && Date.parse(`${trip.date}T${time}+08:00`) > +now) {
      matching.push({ time: time.slice(0, 5), seats: Number(seats) });
    }
  }

  if (new Set(matching.map(({ time }) => time)).size !== matching.length) return { status: 'ambiguous' };
  if (matching.length === 0) return { status: 'no-match' };
  const services = matching.filter(({ seats }) => seats >= trip.passengers);
  return { status: services.length ? 'available' : 'sold-out', services };
}

export async function checkService(page, trip, now = new Date()) {
  await link(page, '預約劃位').click();
  await page.waitForURL(new URL('/mt#/booking', ORIGIN).href);

  const date = select(page, prompt.date);
  await select(page, prompt.origin).selectOption({ label: trip.origin });
  await select(page, prompt.destination).selectOption({ label: trip.destination });
  await date.locator('option:not([disabled])').first().waitFor({ state: 'attached' });
  const choices = await date.locator('option:not([disabled])').allTextContents();
  const label = choices.find((choice) => choice.split('(')[0] === trip.date);
  if (!label) return { status: 'date-unavailable' };
  await date.selectOption({ label });
  await select(page, prompt.time).selectOption({ label: (trip.earliest ?? trip.time).slice(0, 2) + ':00' });
  await button(page, '下一步，查詢班次').click();

  const results = page.getByRole('table').filter({
    has: page.getByText('剩餘座位', exact),
  });
  await results.waitFor();
  const [header, ...rows] = await results.locator('tr').evaluateAll((elements) =>
    elements.map((row) => Array.from(row.cells, (cell) => cell.innerText.trim()))
  );
  if (header?.join('|') !== '搭乘車次|乘車時間|剩餘座位' || rows.length === 0) {
    throw new Error('班次查詢結果無法辨識。');
  }
  const availability = serviceAvailability(rows, trip, now);
  await button(page, '回上一步，選擇起訖站與日期').click();
  await select(page, prompt.date).waitFor();
  return availability;
}

