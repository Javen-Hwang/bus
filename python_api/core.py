import asyncio
import calendar
import re
from datetime import date, datetime, timedelta, timezone

TAIPEI = timezone(timedelta(hours=8))
TIME = re.compile(r'(?:[01]\d|2[0-3]):[0-5]\d')

def validate_config(data):
    if data.get('passengers') != 1 or len(data.get('trips', [])) != 1:
        raise ValueError('需要單程、1 位乘客的設定')
    trip = data['trips'][0]
    if not all(isinstance(trip.get(k), str) and trip[k].strip() for k in ('origin', 'destination')) or trip['origin'] == trip['destination']:
        raise ValueError('起訖站設定錯誤')
    if 'friday_origin' in trip and (not isinstance(trip['friday_origin'], str) or not trip['friday_origin'].strip() or trip['friday_origin'] == trip['destination']):
        raise ValueError('週五起站設定錯誤')
    if not all(TIME.fullmatch(trip.get(k, '')) for k in ('earliest', 'latest')) or trip['earliest'] > trip['latest']:
        raise ValueError('乘車時間設定錯誤')
    return dict(trip)

def calendar_map(rows, year):
    days = 366 if calendar.isleap(year) else 365
    if not isinstance(rows, list) or len(rows) != days:
        raise ValueError('假日日曆不完整')
    result = {}
    for row in rows:
        d = datetime.strptime(row['date'], '%Y%m%d').date()
        if d.year != year or d.isoformat() in result or type(row['isHoliday']) is not bool:
            raise ValueError('假日日曆格式錯誤')
        result[d.isoformat()] = row['isHoliday']
    if len(result) != days:
        raise ValueError('假日日曆缺日期')
    return result

def future(day, time, now=None):
    return datetime.fromisoformat(f'{day}T{time}:00+08:00') > (now or datetime.now(TAIPEI))

def eligible_dates(days, holidays, trip, now=None):
    result = []
    for day in sorted(set(days)):
        d = date.fromisoformat(day)
        if day not in holidays:
            raise ValueError('缺少該年度假日資料')
        if d.weekday() < 5 and not holidays[day] and future(day, trip['latest'], now):
            result.append(day)
    return result

def parse_orders(text, day):
    chunks = [s for s in re.split(r'(?=MT\d+\b)', text) if re.match(r'MT\d+\b', s)]
    if not chunks:
        raise ValueError('無法確認訂單清單；不視為零筆')
    orders = []
    for chunk in chunks:
        route = re.search(r'([^\n]+?)\s*→\s*([^\n]+)', chunk)
        d = re.search(r'乘車日期\s*[：:]\s*(\d{4}-\d{2}-\d{2})', chunk)
        t = re.search(r'班次\s*[：:]\s*((?:[01]\d|2[0-3]):[0-5]\d):00', chunk)
        seat = re.search(r'座號\s*[：:]\s*(\d+)', chunk)
        if not all((route, d, t, seat)) or d[1] != day or not re.search(r'票種\s*[：:]\s*宜蘭通勤月票', chunk):
            raise ValueError('訂單尚未載入或票種不符')
        orders.append(dict(id=re.match(r'MT\d+', chunk)[0], date=d[1], time=t[1], origin=route[1].strip(), destination=route[2].strip(), seat=seat[1]))
    return orders

def covered(orders, target):
    return any(all(o[k] == target[k] for k in ('date', 'origin', 'destination')) and target['earliest'] <= o['time'] <= target['latest'] for o in orders)

def choose(services, target, now=None):
    candidates = [s for s in services if s['seats'] > 0 and target['earliest'] <= s['time'] <= target['latest'] and future(target['date'], s['time'], now)]
    if len({s['time'] for s in services}) != len(services):
        raise ValueError('班次時間重複，停止選班')
    return min(candidates, key=lambda s: s['time']) if candidates else None

async def replenish(site, days, trip, commit=False, now=None):
    result = dict(existing=0, sold_out=0, available=0, booked=[])
    orders = await site.orders()
    for day in days:
        target = dict(trip, date=day)
        if date.fromisoformat(day).weekday() == 4 and trip.get('friday_origin'):
            target['origin'] = trip['friday_origin']
        if covered(orders, target):
            result['existing'] += 1
            continue
        service = choose(await site.services(target), target, now)
        if not service:
            result['sold_out'] += 1
            continue
        result['available'] += 1
        if not commit:
            continue
        orders = await site.orders()
        if covered(orders, target):
            result['existing'] += 1
            continue
        service = choose(await site.services(target), target, now)
        if not service:
            continue
        before_ids = {o['id'] for o in orders}
        submission_error = None
        seat = None
        try:
            seat = await site.book(target, service)
        except Exception as exc:
            # A click timeout can occur after the server accepted the booking.
            # Read orders once; never retry the submission.
            submission_error = exc
        confirmed = []
        # The booking endpoint can accept the request before the order list updates.
        # Poll read-only a few times; never resubmit the booking.
        for attempt in range(3):
            orders = await site.orders()
            matching = [o for o in orders if covered([o], target) and o['time'] == service['time']]
            confirmed = [o for o in matching if o['id'] not in before_ids]
            # Some site responses refresh the order identifier while keeping
            # the same ticket data. If exactly one matching ticket exists after
            # submission, it is authoritative even when its ID changed.
            if not confirmed and len(matching) == 1:
                confirmed = matching
            if confirmed:
                break
            if attempt < 2:
                await asyncio.sleep(2)
        if submission_error and not confirmed:
            raise submission_error
        if len(confirmed) != 1:
            raise ValueError('提交後無法確認唯一訂單，停止且不重送')
        if seat is not None and confirmed[0].get('seat') != seat:
            raise ValueError('提交後座號不符，停止且不重送')
        result['booked'].extend(confirmed)
    return result
