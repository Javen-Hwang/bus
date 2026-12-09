import asyncio
import json
import pytest
from python_api import cloud_check

@pytest.mark.parametrize('commit,expected', [(False, [False]), (True, [False, True])])
@pytest.mark.parametrize('report_enabled', [False, True])
def test_booking_requires_explicit_commit_and_read_only_first(monkeypatch, tmp_path, commit, expected, report_enabled):
    calls = []
    ticket = {'date': '2026-12-14', 'time': '06:50', 'origin': '壯圍站',
              'destination': '臺北站', 'seat': '12'}
    class Controller:
        async def auto_login(self):
            calls.append('login')
        async def run(self, commit=False):
            calls.append(commit)
            self.verified_orders = [ticket]
            return {'result': {'existing': 1, 'sold_out': 0, 'available': 0, 'booked': []}}
        async def close(self):
            calls.append('close')
    monkeypatch.setattr(cloud_check, 'Controller', Controller)
    monkeypatch.setattr(cloud_check, 'PRIVATE', tmp_path)
    monkeypatch.setenv('TPASS_HOURLY_CONFIG_JSON', json.dumps({'passengers': 1, 'trips': [
        {'origin': '壯圍站', 'destination': '臺北站', 'earliest': '06:40', 'latest': '07:00'}]}))
    async def publish(repository, token, orders):
        assert orders == [ticket]
        calls.append('publish')
    monkeypatch.setattr(cloud_check, 'publish_ticket_report', publish)
    monkeypatch.setenv('TPASS_REPORT_REPOSITORY', 'example/private-report' if report_enabled else '')
    monkeypatch.setenv('TPASS_REPORT_TOKEN', 'test-token' if report_enabled else '')
    asyncio.run(cloud_check.main(commit=commit))
    assert calls == ['login', *expected, *(['publish'] if report_enabled else []), 'close']
