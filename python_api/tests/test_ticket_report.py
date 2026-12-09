import asyncio
import base64
import json

import httpx
import pytest

from python_api import ticket_report


@pytest.mark.parametrize('private', [True, False])
def test_publish_only_to_private_repository(monkeypatch, private):
    repository = 'example/tpass-private'
    requests = []

    def respond(request):
        requests.append(request)
        if request.url.path == f'/repos/{repository}':
            return httpx.Response(200, json={'full_name': repository, 'private': private,
                                             'default_branch': 'main'})
        if request.method == 'GET':
            return httpx.Response(200, json={'sha': 'previous-content'})
        return httpx.Response(200)

    client = httpx.AsyncClient
    monkeypatch.setattr(ticket_report.httpx, 'AsyncClient',
                        lambda **kwargs: client(transport=httpx.MockTransport(respond), **kwargs))
    orders = [{'id': 'PRIVATE-ID', 'date': '2026-12-14', 'time': '06:50',
               'origin': '壯圍站', 'destination': '臺北站', 'seat': '12'}]

    if not private:
        with pytest.raises(ValueError, match='private repository'):
            asyncio.run(ticket_report.publish_ticket_report(repository, 'test-token', orders))
        assert [request.method for request in requests] == ['GET']
        return

    asyncio.run(ticket_report.publish_ticket_report(repository, 'test-token', orders))
    assert [request.method for request in requests] == ['GET', 'GET', 'PUT']
    update = json.loads(requests[-1].content)
    assert update['sha'] == 'previous-content'
    markdown = base64.b64decode(update['content']).decode('utf-8')
    assert '| 2026-12-14 | 06:50 | 壯圍站 | 臺北站 | 12 |' in markdown
    assert 'PRIVATE-ID' not in markdown
