import asyncio
import contextlib
import json
import os
import secrets
from contextlib import asynccontextmanager
from datetime import datetime, timedelta
from pathlib import Path

import httpx
from fastapi import FastAPI, HTTPException, Security
from fastapi.security import APIKeyHeader
from pydantic import BaseModel, StrictBool
from playwright.async_api import async_playwright
from starlette.middleware.trustedhost import TrustedHostMiddleware

from .core import TAIPEI, calendar_map, eligible_dates, replenish, validate_config
from .site import Site

BASE = Path(__file__).resolve().parents[1]
PRIVATE = BASE / 'private'
PRIVATE.mkdir(exist_ok=True)
TOKEN_FILE = PRIVATE / 'api-token.txt'
if not TOKEN_FILE.exists():
    with TOKEN_FILE.open('x', encoding='utf-8') as f:
        f.write(secrets.token_urlsafe(32))
TOKEN = TOKEN_FILE.read_text(encoding='utf-8').strip()
if len(TOKEN) < 32:
    raise RuntimeError('Invalid local API key')
key_header = APIKeyHeader(name='X-API-Key', auto_error=False)

async def authorize(key=Security(key_header)):
    if not key or not secrets.compare_digest(key, TOKEN):
        raise HTTPException(401, '需要本機 API 金鑰')

class Controller:
    def __init__(self):
        self.lock = asyncio.Lock()
        self.playwright = self.browser = self.page = None
        self.enabled = False
        self.verified = False
        self.verified_orders = None
        self.last = None
        self.next_run = None
        self.login_diagnostic = {'step': 'not-started'}

    @asynccontextmanager
    async def exclusive(self):
        if self.lock.locked():
            raise HTTPException(409, '另一個查詢或補訂正在執行')
        async with self.lock:
            yield

    def site(self):
        if not self.page or self.page.is_closed():
            raise HTTPException(409, '請先開啟登入視窗並完成會員登入及進入 TPASS')
        return Site(self.page)

    async def open_login(self):
        if self.page and not self.page.is_closed():
            await self.page.bring_to_front()
            return {'message': '請在已開啟的視窗完成登入並進入 TPASS'}
        if not self.playwright:
            self.playwright = await async_playwright().start()
        if self.browser:
            await self.browser.close()
        self.browser = await self.playwright.chromium.launch(headless=os.getenv('TPASS_HEADLESS') == 'true', executable_path=os.getenv('TPASS_CHROMIUM_PATH'))
        context = await self.browser.new_context(locale='zh-TW', timezone_id='Asia/Taipei')
        self.page = await context.new_page()
        self.page.set_default_timeout(20000)
        self.login_diagnostic = {'step': 'login-page'}
        response = await self.page.goto('https://web.kamalan.com.tw/weborder#/')
        self.login_diagnostic['upstream_status'] = response.status if response else None
        if not response or response.status != 200:
            raise HTTPException(502, '登入頁無法存取；不繞過網站封鎖')
        return {'message': '請在瀏覽器登入，並點選宜蘭 TPASS 班次訂位。此工作階段僅保留於記憶體。'}

    async def run(self, commit=False):
        site = self.site()
        trip = validate_config(json.loads((PRIVATE / 'hourly-config.json').read_text(encoding='utf-8')))
        offered = await site.dates()
        holidays = {}
        async with httpx.AsyncClient(timeout=20) as client:
            for year in sorted({int(d[:4]) for d in offered}):
                response = await client.get(f'https://raw.githubusercontent.com/ruyut/TaiwanCalendar/master/data/{year}.json')
                response.raise_for_status()
                holidays.update(calendar_map(response.json(), year))
        days = eligible_dates(offered, holidays, trip)
        result = await replenish(site, days, trip, commit)
        self.verified_orders = site.verified_orders
        self.last = {'at': datetime.now(TAIPEI).isoformat(), 'mode': 'booking' if commit else 'read-only', 'result': result}
        self.verified = True
        return self.last

    async def auto_login(self):
        account = os.getenv('KAMALAN_ACCOUNT')
        password = os.getenv('KAMALAN_PASSWORD')
        self.login_diagnostic = {'step': 'credentials', 'account_present': bool(account), 'password_present': bool(password)}
        if not account or not password:
            raise HTTPException(409, '請在啟動 Python 的環境設定 KAMALAN_ACCOUNT 與 KAMALAN_PASSWORD')
        await self.open_login()
        p = self.page
        self.login_diagnostic = {'step': 'tpass-page'}
        response = await p.goto('https://web.kamalan.com.tw/mt')
        self.login_diagnostic['upstream_status'] = response.status if response else None
        if not response or response.status != 200:
            raise HTTPException(502, 'TPASS 頁無法存取')
        await p.wait_for_load_state('networkidle')
        if '/weborder' in p.url:
            self.login_diagnostic = {'step': 'login-form'}
            # The public announcement dialog covers the homepage login form.
            announcement = p.locator('[role="dialog"] .pop-model-close')
            if await announcement.is_visible():
                await announcement.click()
                await announcement.wait_for(state='hidden')
            modal_login = p.get_by_role('button', name='登入', exact=True)
            use_modal = await modal_login.is_visible()
            account_field = p.locator('#si-account' if use_modal else '#idx-account')
            password_field = p.locator('#si-pwd' if use_modal else '#idx-pwd')
            await account_field.fill(account.strip())
            await password_field.fill(password)
            self.login_diagnostic = {'step': 'submit-login'}
            submit = modal_login if use_modal else p.get_by_role('button', name='會員登入', exact=True)
            await submit.click()
            await password_field.wait_for(state='hidden')
        # Authentication is proven by reading actual orders, not a redirect.
        self.login_diagnostic = {'step': 'orders'}
        orders = await self.site().orders()
        return {'authenticated': True, 'order_count': len(orders)}

    async def scheduler(self):
        while True:
            now = datetime.now(TAIPEI)
            target = now.replace(minute=0, second=0, microsecond=0) + timedelta(hours=1)
            self.next_run = target.isoformat()
            await asyncio.sleep((target-now).total_seconds())
            if not self.enabled:
                continue
            try:
                async with self.exclusive():
                    await self.run(commit=True)
            except Exception:
                self.enabled = self.verified = False
                self.last = {'at': datetime.now(TAIPEI).isoformat(), 'error': '排程已停止；請核對登入與訂單後重新驗證，禁止直接重送'}

    async def close(self):
        if self.browser:
            await self.browser.close()
        if self.playwright:
            await self.playwright.stop()

controller = Controller()

@asynccontextmanager
async def lifespan(app):
    task = asyncio.create_task(controller.scheduler())
    yield
    task.cancel()
    with contextlib.suppress(asyncio.CancelledError):
        await task
    await controller.close()

app = FastAPI(title='本機葛瑪蘭 TPASS API', lifespan=lifespan)
app.add_middleware(TrustedHostMiddleware, allowed_hosts=['127.0.0.1', 'localhost', 'testserver'])

@app.get('/health')
async def health():
    return {'status': 'ok'}

@app.get('/status', dependencies=[Security(authorize)])
async def status():
    return {'scheduler_enabled': controller.enabled, 'verified': controller.verified, 'busy': controller.lock.locked(), 'next_run': controller.next_run if controller.enabled else None, 'last': controller.last}

@app.post('/login', dependencies=[Security(authorize)])
async def login():
    async with controller.exclusive():
        return await controller.open_login()

@app.get('/orders', dependencies=[Security(authorize)])
async def orders():
    async with controller.exclusive():
        try:
            return {'orders': await controller.site().orders()}
        except HTTPException:
            raise
        except Exception:
            raise HTTPException(502, '無法完整查詢訂單；請檢查登入及網站') from None

@app.post('/login/auto', dependencies=[Security(authorize)])
async def auto_login():
    async with controller.exclusive():
        try:
            return await controller.auto_login()
        except HTTPException:
            raise
        except Exception:
            controller.enabled = controller.verified = False
            raise HTTPException(502, '自動登入未驗證成功；請檢查帳密、驗證碼或網站，不會自動重試') from None

class RunRequest(BaseModel):
    commit: StrictBool = False

@app.post('/check', dependencies=[Security(authorize)])
async def check(request: RunRequest):
    if request.commit and not controller.enabled:
        raise HTTPException(409, '請先通過唯讀驗證並啟用本機排程')
    async with controller.exclusive():
        try:
            return await controller.run(request.commit)
        except HTTPException:
            raise
        except Exception:
            controller.enabled = controller.verified = False
            raise HTTPException(502, '執行停止；請核對登入、日曆與訂單。未自動重送。') from None

class ScheduleRequest(BaseModel):
    enabled: StrictBool
    other_schedulers_stopped: StrictBool = False

@app.put('/scheduler', dependencies=[Security(authorize)])
async def scheduler(request: ScheduleRequest):
    async with controller.exclusive():
        if request.enabled and (not controller.verified or not request.other_schedulers_stopped):
            raise HTTPException(409, '需先通過唯讀查詢，並停止 Codex/GitHub 其他訂票排程')
        controller.enabled = request.enabled
        return {'enabled': controller.enabled}

if __name__ == '__main__':
    import uvicorn
    uvicorn.run(app, host='127.0.0.1', port=8765, access_log=False)
