import asyncio
import json
import pytest
from python_api import cloud_check

@pytest.mark.parametrize('commit,expected', [(False, [False]), (True, [False, True])])
@pytest.mark.parametrize('report_enabled', [False, True])
@pytest.mark.parametrize('publish_public', [False, True])
def test_booking_requires_explicit_commit_and_read_only_first(monkeypatch, tmp_path, commit, expected, report_enabled, publish_public):
    calls = []
    ticket = {'date': '2026-12-14', 'time': '06:50', 'origin': '壯圍站',
              'destination': '臺北站', 'seat': '12', 'id': 'PRIVATE-ORDER-KEY',
              'member': 'PRIVATE-MEMBER-KEY'}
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
    public_dir = tmp_path / 'public-page'
    monkeypatch.setenv('TPASS_PUBLIC_PAGE_DIR', str(public_dir))
    monkeypatch.setenv('TPASS_PUBLISH_PUBLIC_PAGE', str(publish_public).lower())
    asyncio.run(cloud_check.main(commit=commit))
    assert calls == ['login', *expected, *(['publish'] if report_enabled else []), 'close']
    public_page = public_dir / 'index.html'
    assert public_page.exists() is publish_public
    if publish_public:
        assert list(public_dir.iterdir()) == [public_page]
        text = public_page.read_text(encoding='utf-8')
        assert '<td>2026-12-14</td><td>壯圍站</td><td>06:50</td><td>12</td>' in text
        assert 'PRIVATE-ORDER-KEY' not in text
        assert 'PRIVATE-MEMBER-KEY' not in text
        assert '臺北站' not in text
