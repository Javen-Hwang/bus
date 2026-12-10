"""Render the four public ticket fields into a standalone GitHub Pages document."""

from html import escape
from pathlib import Path
from string import Template


def write_public_ticket_page(directory, orders, checked_at):
    template_path = Path(__file__).with_suffix('.html')
    template = Template(template_path.read_text(encoding='utf-8'))
    rows = []
    for order in sorted(orders, key=lambda ticket: (ticket['date'], ticket['time'], ticket['seat'])):
        values = (escape(str(order[key])) for key in ('date', 'origin', 'time', 'seat'))
        rows.append('          <tr><td>' + '</td><td>'.join(values) + '</td></tr>')
    if not rows:
        rows.append('          <tr><td colspan="4">目前沒有未搭乘車票。</td></tr>')

    output = Path(directory)
    output.mkdir(parents=True, exist_ok=False)
    escaped = template.substitute(
        checked_at=checked_at.strftime('%Y-%m-%d %H:%M:%S'),
        checked_at_iso=checked_at.isoformat(timespec='seconds'),
        ticket_count=len(orders),
        ticket_rows='\n'.join(rows),
    )
    (output / 'index.html').write_text(escaped, encoding='utf-8')
