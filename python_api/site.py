import re

from playwright.async_api import TimeoutError as PlaywrightTimeoutError

from .core import parse_orders, future

ROOT = 'https://web.kamalan.com.tw/mt#/'
LABEL = re.compile(r'\d{4}-\d{2}-\d{2}\([一二三四五六日]\)')


# The date picker and the cards update separately during the Vue loading overlay.
ORDER_SNAPSHOT = r"""requestedDay => {
    const select = document.querySelector('.b-overlay-wrap select');
    const panel = select?.closest('.b-overlay-wrap');
    if (!panel || panel.getAttribute('aria-busy') === 'true') return false;
    const label = select.selectedOptions[0]?.textContent;
    const day = requestedDay ?? label?.slice(0, 10);
    if (!day || !label?.startsWith(day)) return false;
    const cards = [...panel.querySelectorAll('.ticket-style')]
        .filter(card => card.getClientRects().length)
        .map(card => card.innerText);
    return cards.length > 0 && cards.every(text =>
        /\bMT\d+\b/.test(text) &&
        text.match(/乘車日期\s*[：:]\s*(\d{4}-\d{2}-\d{2})/)?.[1] === day
    ) && cards.join('\n');
}"""


class OrderReadTimeout(TimeoutError):
    def __init__(self, step, details=None):
        super().__init__('訂單查詢逾時')
        self.step = step
        self.details = details

def button(page, name):
    return page.get_by_role('button', name=name, exact=True)

class Site:
    def __init__(self, page):
        self.page = page
        self.verified_orders = None

    async def navigate(self, route):
        p = self.page
        response = await p.goto(ROOT, wait_until='domcontentloaded' if route == 'order' else 'load')
        if response and response.status >= 400:
            raise ValueError(f'網站拒絕存取 HTTP {response.status}')
        await p.get_by_text('您目前位於葛瑪蘭客運TPASS班次預約系統', exact=True).wait_for()
        await p.goto(ROOT + route, wait_until='domcontentloaded')
        if route != 'order':
            await p.wait_for_load_state('networkidle')

    async def orders(self):
        self.verified_orders = None
        try:
            return await self._read_orders()
        except OrderReadTimeout as exc:
            stale_date = exc.details and (
                exc.step == 'load-selected-orders'
                and exc.details['matching_dates'] == 0
                and exc.details['other_dates'] > 0
            )
            if exc.step != 'open-upcoming-orders' and not stale_date:
                raise
            # Abandon stale SPA state and repeat only the order read. This also
            # applies during reconciliation after a possibly accepted booking.
            await self.page.goto(ROOT, wait_until='domcontentloaded')
            await self.page.reload(wait_until='domcontentloaded')
            return await self._read_orders()

    async def _read_orders(self):
        p = self.page
        step = 'open-order-page'
        day = None
        try:
            await self.navigate('order')
            step = 'open-upcoming-orders'
            await button(p, '未搭乘').click()
            step = 'load-order-date-options'
            select = p.get_by_role('combobox')
            await select.locator('option').first.wait_for(state='attached')
            step = 'load-initial-orders'
            initial = await p.wait_for_function(ORDER_SNAPSHOT)
            await initial.dispose()
            labels = await select.locator('option').all_text_contents()
            if not labels or not all(LABEL.fullmatch(s) for s in labels):
                raise ValueError('無法完整讀取未搭乘日期')
            orders = []
            for label in labels:
                day = label[:10]
                step = 'select-order-date'
                # Always re-select: the SPA can keep stale cards even when the
                # native select already reports the requested label.
                await select.select_option(label=label)
                await p.wait_for_function(
                    "day => document.querySelector('select')?.selectedOptions[0]?.textContent?.startsWith(day)",
                    arg=day,
                )
                step = 'load-selected-orders'
                snapshot = await p.wait_for_function(ORDER_SNAPSHOT, arg=day)
                try:
                    orders.extend(parse_orders(await snapshot.json_value(), day))
                finally:
                    await snapshot.dispose()
            step = 'verify-order-list'
            if labels != await select.locator('option').all_text_contents() or len({o['id'] for o in orders}) != len(orders):
                raise ValueError('訂單清單在查詢期間改變')
        except PlaywrightTimeoutError as exc:
            details = None
            if step == 'open-upcoming-orders' and not p.is_closed():
                details = {
                    'on_order_route': p.url.rstrip('/') == ROOT + 'order',
                    'on_login_page': '/weborder' in p.url,
                    'upcoming_button_visible': await button(p, '未搭乘').first.is_visible(),
                }
            elif step == 'load-selected-orders' and not p.is_closed():
                try:
                    details = await p.evaluate(r"""day => {
                        const text = document.body.innerText;
                        const orders = text.split(/(?=MT\d+\b)/).filter(block => /^MT\d+\b/.test(block));
                        const dates = orders.map(block =>
                            block.match(/乘車日期\s*[：:]\s*(\d{4}-\d{2}-\d{2})/)?.[1]);
                        return {
                            selection_matches: [...document.querySelectorAll('select')].some(select =>
                                select.selectedOptions[0]?.textContent?.startsWith(day)),
                            order_blocks: orders.length,
                            matching_dates: dates.filter(date => date === day).length,
                            other_dates: dates.filter(date => date && date !== day).length
                        };
                    }""", day)
                except Exception:
                    pass
            raise OrderReadTimeout(step, details) from exc
        self.verified_orders = orders
        return orders

    async def dates(self):
        await self.navigate('booking')
        options = self.page.get_by_role('combobox').nth(2).locator('option:not([disabled])')
        await options.first.wait_for(state='attached')
        labels = await options.all_text_contents()
        if not labels or not all(LABEL.fullmatch(s) for s in labels):
            raise ValueError('無法讀取可訂日期')
        return [s[:10] for s in labels]

    async def services(self, target):
        p = self.page
        await self.navigate('booking')
        selects = p.get_by_role('combobox')
        await selects.nth(0).select_option(label=target['origin'])
        await selects.nth(1).select_option(label=target['destination'])
        labels = await selects.nth(2).locator('option').all_text_contents()
        label = next((s for s in labels if s.startswith(target['date']+'(')), None)
        if label is None:
            raise ValueError('日期不再開放預約')
        await selects.nth(2).select_option(label=label)
        await selects.nth(3).select_option(label=target['earliest'][:2]+':00')
        await button(p, '下一步，查詢班次').click()
        table = p.get_by_role('table')
        await table.wait_for()
        await p.wait_for_load_state('networkidle')
        rows = await table.locator('tr').evaluate_all('(els)=>els.map(el=>Array.from(el.cells,c=>c.innerText.trim()))')
        if not rows or rows[0] != ['搭乘車次', '乘車時間', '剩餘座位'] or len(rows) < 2:
            raise ValueError('班次清單格式不符')
        services = []
        for row in rows[1:]:
            if len(row) != 3 or row[0].split('\n')[0].strip() != f"{target['origin']} ─ {target['destination']}" or not re.fullmatch(r'(?:[01]\d|2[0-3]):[0-5]\d:00', row[1]) or not row[2].isdigit():
                raise ValueError('班次或起訖站不符')
            services.append(dict(time=row[1][:5], seats=int(row[2])))
        return services

    async def book(self, target, service):
        p = self.page
        await p.get_by_role('row').filter(has=p.get_by_role('cell', name=service['time']+':00', exact=True)).click()
        await p.get_by_text('請點選您要預訂的座位號碼。', exact=False).wait_for()
        text = await p.locator('body').inner_text()
        for expected in [f"乘車日期： {target['date']}", f"班次： {service['time']}:00", f"起站： {target['origin']}", f"訖站： {target['destination']}"]:
            if expected not in text:
                raise ValueError('選位頁與目標不符')
        seats = await p.get_by_role('button', name=re.compile(r'^\d+$')).all()
        chosen = None
        for seat in seats:
            if await seat.is_enabled():
                chosen = seat
                break
        if chosen is None:
            raise ValueError('空位已消失')
        number = (await chosen.inner_text()).strip()
        await chosen.click()
        # The live modal is a container, not necessarily an ARIA dialog.
        await p.get_by_text(f'確認預約 {number} 號位？', exact=True).wait_for()
        if not future(target['date'], service['time']):
            raise ValueError('確認內容不符或已發車')
        await button(p, '確認').click()
        # The site accepts the booking asynchronously; let its response and SPA
        # state settle before the read-only reconciliation begins.
        try:
            await p.wait_for_load_state('networkidle', timeout=10000)
        except PlaywrightTimeoutError:
            pass
        await p.wait_for_timeout(1500)
        # Order reconciliation is authoritative, including direct redirects.
        return number
