"""Fresh login and read-only verification. Never submits reservations."""
import asyncio
import json
import os
from .app import Controller, PRIVATE
from .core import validate_config

async def main():
    controller = Controller()
    stage = 'configuration'
    try:
        config = json.loads(os.environ['TPASS_HOURLY_CONFIG_JSON'])
        validate_config(config)
        (PRIVATE / 'hourly-config.json').write_text(json.dumps(config), encoding='utf-8')
        stage = 'login-and-orders'
        await controller.auto_login()
        stage = 'read-only-availability'
        result = await controller.run(commit=False)
        counts = result['result']
        print(json.dumps({k: counts[k] for k in ('existing', 'sold_out', 'available')}))
    except Exception as exc:
        # Do not expose credentials, page contents, order numbers or traces in CI.
        print(json.dumps({'failed_stage': stage, 'error_type': type(exc).__name__,
                          'login': controller.login_diagnostic}))
        raise SystemExit('Login/check failed. Check secrets, connectivity or interactive verification. No booking submitted.') from None
    finally:
        await controller.close()

if __name__ == '__main__':
    asyncio.run(main())
