import asyncio
import json
import pytest
from python_api import cloud_check

@pytest.mark.parametrize('commit,expected', [(False, [False]), (True, [False, True])])
def test_booking_requires_explicit_commit_and_read_only_first(monkeypatch, tmp_path, commit, expected):
    calls = []
    class Controller:
        async def auto_login(self):
            calls.append('login')
        async def run(self, commit=False):
            calls.append(commit)
            return {'result': {'existing': 1, 'sold_out': 0, 'available': 0, 'booked': []}}
        async def close(self):
            calls.append('close')
    monkeypatch.setattr(cloud_check, 'Controller', Controller)
    monkeypatch.setattr(cloud_check, 'PRIVATE', tmp_path)
    monkeypatch.setenv('TPASS_HOURLY_CONFIG_JSON', json.dumps({'passengers': 1, 'trips': [
        {'origin': '壯圍站', 'destination': '臺北站', 'earliest': '06:40', 'latest': '07:00'}]}))
    asyncio.run(cloud_check.main(commit=commit))
    assert calls == ['login', *expected, 'close']
