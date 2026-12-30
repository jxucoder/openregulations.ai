"""Deliver a fixed edition once per verified subscriber, only when enabled."""
from datetime import datetime, timezone, timedelta
import gzip
import hashlib
import json
import os
import re
from urllib.parse import urlencode

import requests


def message(data, docket):
    day = data['edition']
    index = data['days'].index(day)
    rows = sorted(((row['counts'][index], key) for key, row in data['series'].items()
                   if (not docket or key == docket) and row['counts'][index]), reverse=True)
    if not rows:
        return
    params = {'date': day}
    if docket:
        params['docket'] = docket
    url = 'https://openregulations.ai/daily?' + urlencode(params)
    total = sum(n for n, _ in rows)
    lines = [f'OpenRegulations Daily · {day} UTC', '', f'{total:,} public postings in {docket or "all dockets"}',
             'Counts include repeated text and do not measure public sentiment.', '']
    for n, key in rows[:3]:
        lines.append(f'{key} · {n:,}  ' + '▮' * round(12*n/total))
    for row in data['closing']:
        if not docket or docket == row['id']:
            lines += ['', f"Upcoming at publication · {row['id']} · {row['deadline']}",
                      'Check the official deadline before filing.']
            break
    return '\n'.join(lines + ['', url, '', 'To unsubscribe, sign in and open Subscribe to Daily Digest on the report.'])


def deliver(data, admin, send, now):
    day = data['edition']
    if day != (now - timedelta(days=1)).date().isoformat():
        return
    page = 1
    while True:
        users = admin(f'?page={page}&per_page=100')['users']
        for user in users:
            pref = (user.get('user_metadata') or {}).get('openregs_digest')
            if not isinstance(pref, dict):
                continue
            docket = pref.get('docket')
            if not isinstance(docket, str) or not re.fullmatch(r'[\w.-]{0,100}', docket):
                continue
            text = message(data, docket)
            if not text:
                continue
            current = admin('/' + user['id'])
            if not current.get('email_confirmed_at') or not current.get('email'):
                continue
            if (current.get('user_metadata') or {}).get('openregs_digest') != pref:
                continue
            key = hashlib.sha256((user['id'] + day).encode()).hexdigest()
            send(current['email'], text, key)
        if len(users) < 100:
            return
        page += 1


def main():
    if os.getenv('DIGEST_ENABLED') != 'true':
        return
    from src.db import get_client
    from src.jobs.history import storage
    bucket = storage(get_client().client)
    data = json.loads(gzip.decompress(bucket.download('search/daily-report.gz')))
    token = os.environ['SUPABASE_SECRET_KEY']

    def admin(path):
        headers = {'apikey': token}
        if token.startswith('ey'):
            headers['Authorization'] = 'Bearer ' + token
        r = requests.get(os.environ['SUPABASE_URL'].rstrip('/') + '/auth/v1/admin/users' + path,
                         headers=headers, timeout=15, allow_redirects=False)
        if r.status_code != 200:
            raise RuntimeError('Account check unavailable')
        return r.json()

    def send(email, text, key):
        headers = {'Authorization': 'Bearer ' + os.environ['RESEND_API_KEY'], 'Idempotency-Key': key}
        payload = {'from': os.environ['DIGEST_FROM'], 'to': [email], 'text': text,
                   'subject': 'OpenRegulations Daily · ' + data['edition']}
        r = requests.post('https://api.resend.com/emails', json=payload, headers=headers,
                          timeout=20, allow_redirects=False)
        if r.status_code not in (200, 201):
            raise RuntimeError('Digest delivery failed')

    deliver(data, admin, send, datetime.now(timezone.utc))


if __name__ == '__main__':
    main()
