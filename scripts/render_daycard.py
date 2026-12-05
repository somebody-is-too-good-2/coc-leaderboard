#!/usr/bin/env python3
"""Renders the daily Legend Day recap PNG (1920x1080, 16:9) by opening daily.html in headless Chrome.

  python scripts/render_daycard.py --decide        # stdlib only: is there a day to draw (or redraw)? (writes todo/date/reason to $GITHUB_OUTPUT)
  python scripts/render_daycard.py                 # renders it (needs: pip install playwright; uses the Chrome that ships on GitHub runners, falls back to Playwright's Chromium)

Layout it expects (see .github/workflows/daily-card.yml):
  --site    folder with the website files (daily.html, daycard.js, legend.js, ...)               default: .
  --data    checkout of the `data` branch (battlelogs/, eod/, meta.json)                          default: _data
  --season  checkout of the `computed-season` branch (leaderboards/<season>.json: squads, equipment, trending armies)   default: _season
  --out     checkout of the `daily-cards` branch, receives <date>.png/.json + latest.* + index.json   default: _cards

When is a day drawn?  (the old version drew the newest archive even while the crawler was still filling it in)
  1. its battle-log archive is complete: final, or at least READY_FRACTION of the tracked players refreshed since the reset
     (the crawler only calls a day "final" when EVERY player was refreshed or 6 h passed, so waiting for `final` alone could take hours)
  2. the season's precomputed stats already contain that day (squads / equipment / trending armies come from there). We wait EXTRAS_WAIT_H for them,
     then draw without and redraw once they show up (the sidecar json records `extras: false`).
  3. an existing image is redrawn once when the archive later becomes final, once when the extras arrive, and once when the layout version changes.
"""
import argparse, base64, gzip, http.server, json, os, pathlib, shutil, subprocess, sys, threading
from datetime import datetime, timezone, timedelta

SCHEMA = 2                 # bump when the picture / json layout changes: the newest day is then redrawn once
SIZE = (1920, 1080)
READY_FRACTION = 0.99      # draw as soon as this share of the tracked players was refreshed after the reset, don't wait for the last stragglers
WAIT_FOR_RANKS_H = 2       # the end-of-day rank file (eod/<date>.json.gz) is written by the crawler; wait this long for it before drawing without it
EXTRAS_WAIT_H = 1.5        # wait this long after the reset for the season stats (squads / equipment / trending armies) before drawing without them
SEASON_ANCHOR = datetime(2026, 10, 5, 5, tzinfo=timezone.utc)  # keep in sync with CONFIG.SEASON_ANCHOR / scanner/archive.mjs
SEASON_DAYS = 28


def read_json(p, default=None):
    try: return json.loads(pathlib.Path(p).read_text())
    except Exception: return default


def read_gz(p, default=None):
    try:
        with gzip.open(p, 'rt', encoding='utf-8') as f: return json.load(f)
    except Exception: return default


def archive_dates(data):
    idx = read_json(data / 'battlelogs' / 'index.json', {}) or {}
    return sorted(a['date'] for a in idx.get('archives', []))


def season_key(date):
    """Season (start date) that the Legend Day ended on `date` (YYYY-MM-DD, 05:00 UTC) belongs to - same maths as scanner/archive.mjs."""
    start = datetime.fromisoformat(date + 'T05:00:00+00:00') - timedelta(days=1)
    n = (start - SEASON_ANCHOR) // timedelta(days=SEASON_DAYS)
    return (SEASON_ANCHOR + n * timedelta(days=SEASON_DAYS)).date().isoformat()


def season_has(season, date):
    """Does the season job's leaderboards file already contain this day (squads, equipment and popular armies)?"""
    f = season / 'leaderboards' / f'{season_key(date)}.json'
    L = read_json(f)
    if not L: return False
    return all(date in ((L.get(k) or {}).get('dates') or []) for k in ('squadTrend', 'equipmentTrend', 'popularArmies'))


def archive_state(data, d):
    """-> (ready, final, generatedAt, text) for the battle-log archive of day d."""
    a = read_gz(data / 'battlelogs' / f'{d}.json.gz')
    if not a: return False, False, None, 'archive unreadable'
    tracked, fresh = a.get('playersTracked') or 0, a.get('playersRefreshedAfterReset') or 0
    final = bool(a.get('final'))
    ready = final or (tracked > 0 and fresh / tracked >= READY_FRACTION)
    return ready, final, a.get('generatedAt'), f'{fresh}/{tracked} players refreshed' + (', final' if final else '')


def decide(site, data, season, out, date, force):
    """-> (date or None, reason). date = archive date (UTC day on which the Legend Day ended)."""
    dates = archive_dates(data)
    d = date or (dates[-1] if dates else None)
    if not d: return None, 'no archived Legend Day yet'
    if d not in dates or not (data / 'battlelogs' / f'{d}.json.gz').exists(): return None, f'no battle log archive for {d} yet'
    ready, final, gen, txt = archive_state(data, d)
    if not ready: return None, f'archive of {d} not complete yet ({txt})'
    ended = datetime.fromisoformat(d + 'T05:00:00+00:00'); now = datetime.now(timezone.utc); age = now - ended
    have_extras = season_has(season, d)
    side = read_json(out / f'{d}.json') if (out / f'{d}.png').exists() else None
    if side is not None or (out / f'{d}.png').exists():
        m = (side or {}).get('meta') or {}
        if force: return d, f'forced ({txt})'
        if m.get('schema', 0) < SCHEMA: return d, 'new layout version'
        if final and not m.get('archiveFinal') and (gen or '') > (m.get('sourceGeneratedAt') or ''): return d, 'archive became final since the last drawing'
        if have_extras and not m.get('extras'): return d, 'season stats (squads / equipment / trending) are available now'
        return None, f'{d}.png is up to date'
    if not (data / 'eod' / f'{d}.json.gz').exists() and not date and age < timedelta(hours=WAIT_FOR_RANKS_H):
        return None, f'waiting for the end-of-day ranks of {d}'
    if not have_extras and not date and age < timedelta(hours=EXTRAS_WAIT_H):
        return None, f'waiting for the season stats of {d} (squads / equipment / trending armies)'
    return d, f'ok ({txt}; season stats {"included" if have_extras else "missing, will redraw when they arrive"})'


class Handler(http.server.SimpleHTTPRequestHandler):
    site = data = season = None
    def translate_path(self, path):
        p = path.split('?', 1)[0].split('#', 1)[0]
        if p.startswith('/_data/'): return str(self.data / p[len('/_data/'):])
        if p.startswith('/_season/'): return str(self.season / p[len('/_season/'):])
        return str(self.site / p.lstrip('/'))
    def log_message(self, *a): pass


def serve(site, data, season):
    h = type('H', (Handler,), {'site': site.resolve(), 'data': data.resolve(), 'season': season.resolve()})
    srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), h)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv


def launch(p):
    """GitHub's ubuntu runners ship Google Chrome, so nothing has to be downloaded (the old workflow spent a minute on `playwright install --with-deps`).
    Falls back to Playwright's own Chromium, installing it on the spot if it is missing."""
    args = ['--no-sandbox']
    try: return p.chromium.launch(channel='chrome', args=args)
    except Exception as e: print(f'system Chrome not usable ({str(e).splitlines()[0]}), trying Playwright Chromium', file=sys.stderr)
    try: return p.chromium.launch(args=args)
    except Exception:
        print('installing Playwright Chromium...', file=sys.stderr)
        subprocess.run([sys.executable, '-m', 'playwright', 'install', '--with-deps', 'chromium'], check=True)
        return p.chromium.launch(args=args)


def render(site, data, season, out, date, force=False, hook=None):
    from playwright.sync_api import sync_playwright
    srv = serve(site, data, season); port = srv.server_address[1]
    try:
        with sync_playwright() as p:
            b = launch(p)
            page = b.new_page(viewport={'width': 1200, 'height': 900})
            if hook: hook(page)
            page.on('pageerror', lambda e: print('page error:', e, file=sys.stderr))
            page.goto(f'http://127.0.0.1:{port}/daily.html?render&date={date}&data=/_data&season=/_season', wait_until='load')
            page.wait_for_function('window.__card && window.__card.ready', timeout=240_000)
            res = page.evaluate('window.__card')
            if res.get('error') or res.get('empty'): raise SystemExit(f"card not drawn: {res.get('error') or 'no battle data'}")
            if not page.evaluate('document.fonts.check(\'700 20px "Barlow Condensed"\')'): print('warning: Barlow fonts did not load (no network?), the image uses fallback fonts', file=sys.stderr)
            dims = page.evaluate("[document.getElementById('card').width, document.getElementById('card').height]")
            if tuple(dims) != SIZE: print(f'warning: card is {dims[0]}x{dims[1]}, expected {SIZE[0]}x{SIZE[1]}', file=sys.stderr)
            png = base64.b64decode(page.evaluate("document.getElementById('card').toDataURL('image/png')").split(',', 1)[1])
            b.close()
    finally:
        srv.shutdown()
    out.mkdir(parents=True, exist_ok=True)
    _, final, gen, _ = archive_state(data, date)
    summary = res['summary']
    # `meta` is what the next --decide reads to know whether this image is still the best we can draw; the bot can use it too (e.g. skip provisional images)
    summary['meta'] = {'schema': SCHEMA, 'archiveDate': date, 'archiveFinal': final, 'sourceGeneratedAt': gen, 'extras': bool(summary.get('extrasReady')),
                       'renderedAt': datetime.now(timezone.utc).isoformat(timespec='seconds'), 'png': f'{date}.png', 'size': list(SIZE)}
    (out / f'{date}.png').write_bytes(png)
    (out / f'{date}.json').write_text(json.dumps(summary, ensure_ascii=False, indent=1))
    newest = archive_dates(data)[-1] == date
    cur = out / 'latest.json'
    if newest or not cur.exists():  # a backfilled older day must not replace latest
        shutil.copyfile(out / f'{date}.png', out / 'latest.png'); shutil.copyfile(out / f'{date}.json', cur)
    write_index(out)
    print(f'wrote {out / (date + ".png")} ({len(png) // 1024} KB, {SIZE[0]}x{SIZE[1]}, extras={"yes" if summary["meta"]["extras"] else "no"}, final={final})')
    return summary


def write_index(out):
    """index.json: which day is the newest and which images exist. Handy for the bot (raw.githubusercontent.com caches files for ~5 min, so ask for index.json with ?t=<now>)."""
    days = []
    for f in sorted(out.glob('20*.png'), reverse=True):
        d = f.stem; m = (read_json(out / f'{d}.json', {}) or {}).get('meta') or {}
        days.append({'date': d, 'png': f.name, 'json': f'{d}.json', 'extras': bool(m.get('extras')), 'final': bool(m.get('archiveFinal')), 'renderedAt': m.get('renderedAt')})
    (out / 'index.json').write_text(json.dumps({'schema': SCHEMA, 'size': list(SIZE), 'latest': days[0]['date'] if days else None, 'days': days}, indent=1))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--site', default='.'); ap.add_argument('--data', default='_data'); ap.add_argument('--season', default='_season'); ap.add_argument('--out', default='_cards')
    ap.add_argument('--date', default=os.environ.get('DATE') or None, help='archive date YYYY-MM-DD (default: newest archive)')
    ap.add_argument('--force', action='store_true', default=os.environ.get('FORCE') == 'true'); ap.add_argument('--decide', action='store_true'); ap.add_argument('--index', action='store_true', help='only rebuild index.json in --out (after old days were pruned)')
    a = ap.parse_args(); site, data, season, out = pathlib.Path(a.site), pathlib.Path(a.data), pathlib.Path(a.season), pathlib.Path(a.out)
    if a.index: write_index(out); return
    d, why = decide(site, data, season, out, a.date, a.force)
    if a.decide:
        print(f'{d or "-"}: {why}')
        if os.environ.get('GITHUB_OUTPUT'):
            with open(os.environ['GITHUB_OUTPUT'], 'a') as f: f.write(f'todo={"true" if d else "false"}\ndate={d or ""}\n')
        return
    if not d: print(why); return
    render(site, data, season, out, d, a.force)


if __name__ == '__main__':
    main()
