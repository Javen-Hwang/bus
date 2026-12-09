"""Publish the latest verified TPASS orders to a private GitHub repository."""

import base64
import re
from datetime import datetime

import httpx

from .core import TAIPEI


def render_ticket_report(orders, checked_at):
    def cell(value):
        plain = str(value).replace('\r', ' ').replace('\n', ' ')
        return re.sub(r'[&<>|\\`*_~!\[\]()@]', lambda match: f'&#{ord(match[0])};', plain)

    lines = [
        '# 葛瑪蘭 TPASS 車票',
        '',
        f'最後成功查詢：{checked_at:%Y-%m-%d %H:%M:%S}（台灣時間）',
        f'未搭乘訂單：{len(orders)} 筆',
        '',
    ]
    if not orders:
        lines.append('目前沒有未搭乘車票。')
    else:
        lines.extend(['| 日期 | 時間 | 起站 | 訖站 | 座號 |',
                      '| --- | --- | --- | --- | --- |'])
        for order in sorted(orders, key=lambda row: (row['date'], row['time'], row['seat'])):
            values = (cell(order[field]) for field in ('date', 'time', 'origin', 'destination', 'seat'))
            lines.append('| ' + ' | '.join(values) + ' |')
    return '\n'.join(lines) + '\n'


async def publish_ticket_report(repository, token, orders):
    if not re.fullmatch(r'[A-Za-z0-9-]+/[A-Za-z0-9_.-]+', repository):
        raise ValueError('Ticket report repository must use owner/name format')
    headers = {'Authorization': f'Bearer {token}', 'Accept': 'application/vnd.github+json'}
    async with httpx.AsyncClient(base_url='https://api.github.com', headers=headers, timeout=20) as client:
        repo_path = f'/repos/{repository}'
        response = await client.get(repo_path)
        if response.status_code == 404:
            account = await client.get('/user')
            if account.is_success:
                owner_matches = account.json().get('login', '').lower() == repository.split('/')[0].lower()
                print(f'GitHub ticket report credential authenticated; repository owner match: {owner_matches}.')
            else:
                print(f'GitHub ticket report credential check returned HTTP {account.status_code}.')
        response.raise_for_status()
        repo = response.json()
        if repo.get('private') is not True or repo.get('full_name', '').lower() != repository.lower():
            raise ValueError('Ticket report destination must be the configured private repository')

        path = f'{repo_path}/contents/README.md'
        branch = repo['default_branch']
        response = await client.get(path, params={'ref': branch})
        content = render_ticket_report(orders, datetime.now(TAIPEI))
        update = dict(message='Refresh TPASS ticket report', branch=branch,
                      content=base64.b64encode(content.encode()).decode('ascii'))
        if response.status_code != 404:
            response.raise_for_status()
            update['sha'] = response.json()['sha']
        response = await client.put(path, json=update)
        if response.status_code == 403:
            try:
                message = response.json().get('message', '').lower()
            except (AttributeError, ValueError):
                message = ''
            if 'resource not accessible by personal access token' in message:
                print('GitHub rejected this personal access token for report writes; Contents write is required.')
            elif any(term in message for term in ('protected branch', 'repository rule', 'rule violations')):
                print('GitHub rejected the report write because of a branch or repository rule.')
            elif 'rate limit' in message or response.headers.get('x-ratelimit-remaining') == '0':
                print('GitHub rate-limited the report write.')
            else:
                print('GitHub denied the report write without a recognized reason.')
        response.raise_for_status()
