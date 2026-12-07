import asyncio
import json
import os
from urllib.parse import urlsplit
from playwright.async_api import async_playwright

def login_page_reached(status, url, title):
    parsed = urlsplit(url)
    return (status == 200 and parsed.scheme == 'https'
            and parsed.hostname == 'web.kamalan.com.tw'
            and parsed.path.rstrip('/') == '/weborder'
            and '葛瑪蘭' in title and '售票' in title)

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.getenv('TPASS_CHROMIUM_PATH'))
        page = await browser.new_page()
        try:
            response = await page.goto('https://web.kamalan.com.tw/weborder#/', timeout=30000)
            status = response.status if response else None
            title = await page.title()
            reached = login_page_reached(status, page.url, title)
            print(json.dumps({'status': status, 'title': title, 'login_page_reached': reached}, ensure_ascii=False))
            if not reached:
                raise SystemExit('Public login page was not reached; booking readiness is not established.')
        except Exception:
            raise SystemExit('Public connectivity probe failed; no login or booking was attempted.') from None
        finally:
            await browser.close()

if __name__ == '__main__':
    asyncio.run(main())
