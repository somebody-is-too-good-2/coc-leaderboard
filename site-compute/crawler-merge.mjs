// Adds legend-ranked-crawler players (compact files from scripts/build-crawler-shards.mjs) to the old ranked shards for town halls >= minTh.
// The crawler keeps no single battles: per player it stores attack / defense counts by star, summed destruction and the newest army.
// Those totals are turned back into battle rows in the old shard format ([time, atk, stars, pct, oppTag, code, type, firstSeen, duration, oppTh, oppName]),
// with the whole week's offense credited to the newest army (the same approximation the crawler's own stats make). Battle time and
// duration are unknown (0), so these battles count everywhere except the per-day chart and the fastest-3-star lists.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const SHARED = new Map(); // defense rows carry no army, so identical rows are shared between players (they are never mutated)
// [count, 3*, 2*, 1*, 0*, summed destruction %] -> [[stars, pct], ...] with the destruction total preserved. Non-3* attacks get a share of
// the remaining destruction proportional to a typical value per star class, kept inside that class's possible range (2*: 50-99, 1*: 1-99, 0*: 0-49).
function split(row) {
  const [, s3, s2, s1, s0, sum] = (row || []).map((x) => x | 0), out = [];
  for (let i = 0; i < s3; i++) out.push([3, 100]);
  const C = [[2, 85, 50, 99, s2], [1, 50, 1, 99, s1], [0, 15, 0, 49, s0]], rem = Math.max(0, sum - 100 * s3);
  const at = (t) => C.reduce((a, [, w, lo, hi, k]) => a + k * Math.min(hi, Math.max(lo, w * t)), 0);
  let lo = 0, hi = 20;
  for (let i = 0; i < 50; i++) { const mid = (lo + hi) / 2; if (at(mid) < rem) lo = mid; else hi = mid; }
  let want = 0, got = 0;
  for (const [st, w, l, h, k] of C) for (let i = 0; i < k; i++) {
    want += Math.min(h, Math.max(l, w * hi));
    const p = Math.round(want - got); got += p; out.push([st, Math.max(0, Math.min(99, p))]);
  }
  return out;
}
export function expandRecord(c) {
  const code = c.a || '', mine = new Map(), b = [];
  for (const [st, pct] of split(c.o)) { const k = st + '|' + pct; let t = mine.get(k); if (!t) mine.set(k, (t = [0, 1, st, pct, '', code, 'ranked', 0, 0, 0, ''])); b.push(t); }
  for (const [st, pct] of split(c.d)) { const k = st + '|' + pct; let t = SHARED.get(k); if (!t) SHARED.set(k, (t = [0, 0, st, pct, '', '', 'ranked', 0, 0, 0, ''])); b.push(t); }
  const rec = { th: c.th, n: c.n, b, tr: c.tr, gr: c.gr, gf: c.gf, gw: c.gw };
  if (c.lg) rec.lg = c.lg;
  return rec;
}

// shards: Map(th -> { "#TAG": record }) of one week, already filled from the old data. Players already present with at least as many battles
// as the crawler counted (or filed under another town hall) keep their old, more detailed record; everyone else comes from the crawler.
export function mergeCrawler(shards, dir, weekKey, minTh, maxTh) {
  const where = new Map();
  for (const [th, raw] of shards) if (raw) for (const [tag, rec] of Object.entries(raw)) where.set(tag, { th, n: (rec.b || []).length });
  let added = 0, replaced = 0, kept = 0;
  for (let th = minTh; th <= maxTh; th++) {
    const file = path.join(dir, weekKey, `th${th}.json.gz`);
    if (!fs.existsSync(file)) continue;
    const comp = JSON.parse(zlib.gunzipSync(fs.readFileSync(file)).toString('utf8'));
    let raw = shards.get(th); if (!raw) shards.set(th, (raw = {}));
    for (const [tag, c] of Object.entries(comp)) {
      const old = where.get(tag), total = (c.o?.[0] | 0) + (c.d?.[0] | 0);
      if (old && (old.th !== th || old.n >= total)) { kept++; continue; }
      raw[tag] = expandRecord(c); old ? replaced++ : added++;
    }
  }
  console.log(`[crawler-merge] ${weekKey}: +${added} players from the crawler, ${replaced} old records replaced (fewer battles than the crawler counted), ${kept} kept from old data`);
}
