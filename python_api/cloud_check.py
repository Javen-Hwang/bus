"""Fresh login; read-only by default, scheduled booking requires explicit opt-in."""
import argparse
import asyncio
import json
import os
from traceback import extract_tb
from datetime import datetime
from pathlib import Path

import httpx

from .app import Controller, PRIVATE
from .core import TAIPEI, validate_config
from .public_ticket_page import write_public_ticket_page
from .site import OrderReadTimeout
from .ticket_report import publish_ticket_report, render_ticket_report

async def main(commit=False):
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
        booking_error = None
        if commit:
            stage = 'booking-and-reconciliation'
            try:
                result = await controller.run(commit=True)
            except Exception as exc:
                booking_error = exc
                if os.getenv('TPASS_PUBLISH_PUBLIC_PAGE') != 'true':
                    raise
                # Reconcile by reading only. The booking may already have reached the server.
                controller.verified_orders = await controller.site().orders()
        if booking_error is None:
            counts = result['result']
            print(json.dumps(dict({k: counts[k] for k in ('existing', 'sold_out', 'available')}, booked=len(counts['booked']), mode='booking' if commit else 'read-only')))
        if os.getenv('TPASS_PUBLISH_PUBLIC_PAGE') == 'true':
            stage = 'public-ticket-page'
            if controller.verified_orders is None:
                raise ValueError('No verified orders are available for the public ticket page')
            write_public_ticket_page(os.environ['TPASS_PUBLIC_PAGE_DIR'], controller.verified_orders, datetime.now(TAIPEI))
        report_repository = os.getenv('TPASS_REPORT_REPOSITORY')
        report_token = os.getenv('TPASS_REPORT_TOKEN')
        if report_repository and report_token:
            try:
                orders = controller.verified_orders
                if orders is None:
                    raise ValueError('No verified orders are available for the ticket report')
                private_report = PRIVATE / 'ticket-report.md'
                temporary_report = private_report.with_suffix('.tmp')
                temporary_report.write_text(render_ticket_report(orders, datetime.now(TAIPEI)), encoding='utf-8')
                temporary_report.replace(private_report)
                await publish_ticket_report(report_repository, report_token, orders)
                print('Private ticket report refreshed.')
            except httpx.HTTPStatusError as exc:
                service = 'GitHub' if exc.request.url.host == 'api.github.com' else 'website'
                print(f'::warning::Private ticket report was not refreshed ({service} HTTP '
                      f'{exc.response.status_code} on {exc.request.method}).')
            except Exception as exc:
                print(f'::warning::Private ticket report was not refreshed ({type(exc).__name__}).')
        if booking_error is not None:
            stage = 'booking-and-reconciliation'
            raise booking_error
    except Exception as exc:
        # Do not expose credentials, page contents, order numbers or traces in CI.
        diagnostic = {'failed_stage': stage, 'error_type': type(exc).__name__,
                      'login': controller.login_diagnostic}
        # Record project code locations without logging exception text or locals.
        diagnostic['code_locations'] = [
            f'{Path(frame.filename).name}:{frame.lineno}:{frame.name}'
            for frame in extract_tb(exc.__traceback__)
            if 'python_api' in Path(frame.filename).parts
        ]
        if isinstance(exc, OrderReadTimeout):
            diagnostic['order_step'] = exc.step
            if exc.details is not None:
                diagnostic['order_ui'] = exc.details
        print(json.dumps(diagnostic))
        raise SystemExit('Run stopped. Check configuration, connectivity and orders before any retry; no automatic resubmission.') from None
    finally:
        await controller.close()

if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--commit', action='store_true')
    asyncio.run(main(commit=parser.parse_args().commit))
