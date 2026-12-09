import asyncio
from datetime import datetime, timedelta, date
import pytest
from python_api.core import validate_config, calendar_map, eligible_dates, choose, parse_orders, replenish

TRIP = dict(origin='起站', destination='迄站', earliest='06:40', latest='07:00')
DAY = '2026-12-08'
NOW = datetime.fromisoformat('2026-12-07T08:00:00+08:00')
ORDER = dict(TRIP, date=DAY, time='06:49', id='MT1')

def test_configuration_and_calendar():
    assert validate_config(dict(passengers=1, trips=[TRIP])) == TRIP
    with pytest.raises(ValueError):
        validate_config(dict(passengers=1, trips=[TRIP, TRIP]))
    rows = [dict(date=(date(2026, 1, 1)+timedelta(days=i)).strftime('%Y%m%d'), isHoliday=False) for i in range(365)]
    assert len(calendar_map(rows, 2026)) == 365
    with pytest.raises(ValueError):
        calendar_map(rows[:-1], 2026)
    with pytest.raises(ValueError):
        calendar_map(rows[:-1]+[rows[0]], 2026)

def test_date_and_time_boundaries():
    holidays = {'2026-12-07': False, DAY: False, '2026-12-12': False, '2026-12-25': True}
    assert eligible_dates(holidays, holidays, TRIP, NOW) == [DAY]
    with pytest.raises(ValueError):
        eligible_dates(['2027-01-01'], holidays, TRIP, NOW)
    choices = [dict(time='06:39', seats=5), dict(time='06:44', seats=0), dict(time='07:00', seats=1), dict(time='06:49', seats=1)]
    assert choose(choices, dict(TRIP, date=DAY), NOW)['time'] == '06:49'

def test_order_parser_rejects_stale_unknown_and_empty_records():
    body = f'MT123\n起站 → 迄站\n乘車日期： {DAY}\n班次： 06:49:00\n票種： 宜蘭通勤月票\n座號： 35'
    assert parse_orders(body, DAY)[0]['seat'] == '35'
    for text, day in [(body, '2026-12-09'), (body.replace('宜蘭通勤月票', '全票'), DAY), ('', DAY)]:
        with pytest.raises(ValueError):
            parse_orders(text, day)

class FakeSite:
    def __init__(self):
        self.records = []
        self.submits = 0
    async def orders(self):
        return self.records
    async def services(self, target):
        return [dict(time='06:59', seats=1), dict(time='06:49', seats=1)]
    async def book(self, target, service):
        self.submits += 1
        self.records = [dict(target, **service, id='MT1')]

def test_dry_run_then_booking_then_skip():
    async def run():
        site = FakeSite()
        await replenish(site, [DAY], TRIP, now=NOW)
        assert site.submits == 0
        result = await replenish(site, [DAY], TRIP, True, NOW)
        assert result['booked'][0]['time'] == '06:49'
        result = await replenish(site, [DAY], TRIP, True, NOW)
        assert result['existing'] == 1 and site.submits == 1
    asyncio.run(run())

def test_timeout_after_accepted_booking_is_reconciled_without_retry():
    async def run():
        site = FakeSite()
        async def accepted_then_timeout(target, service):
            site.submits += 1
            site.records = [dict(target, time=service['time'], id='MT3334798', seat='2')]
            raise TimeoutError('confirmation disappeared after acceptance')
        site.book = accepted_then_timeout
        result = await replenish(site, [DAY], TRIP, True, NOW)
        assert result['booked'][0]['id'] == 'MT3334798'
        assert site.submits == 1
    asyncio.run(run())

def test_pre_submit_recheck_and_uncertain_submit():
    async def run():
        site = FakeSite()
        calls = 0
        async def orders():
            nonlocal calls
            calls += 1
            return [] if calls == 1 else [ORDER]
        site.orders = orders
        await replenish(site, [DAY], TRIP, True, NOW)
        assert site.submits == 0
        site = FakeSite()
        async def fail(target, service):
            site.submits += 1
            raise TimeoutError()
        site.book = fail
        with pytest.raises(TimeoutError):
            await replenish(site, [DAY, '2026-12-09'], TRIP, True, NOW)
        assert site.submits == 1
    asyncio.run(run())
