from fastapi.testclient import TestClient
from python_api.app import app, TOKEN, controller

def test_auth_and_schedule_gates():
    with TestClient(app) as client:
        assert client.get('/health').status_code == 200
        assert client.get('/orders').status_code == 401
        assert client.post('/login').status_code == 401
        headers = {'X-API-Key': TOKEN}
        assert client.get('/status', headers=headers).json()['scheduler_enabled'] is False
        assert client.put('/scheduler', headers=headers, json={'enabled':True, 'other_schedulers_stopped':True}).status_code == 409
        assert client.post('/check', headers=headers, json={'commit':True}).status_code == 409
        assert client.post('/check', headers=headers, json={'commit':'false'}).status_code == 422
        assert client.get('/health', headers={'Host':'untrusted.example'}).status_code == 400

def test_busy_requests_are_rejected():
    import asyncio
    async def run():
        async with controller.exclusive():
            try:
                async with controller.exclusive():
                    raise AssertionError('should not enter')
            except Exception as error:
                assert error.status_code == 409
    asyncio.run(run())
