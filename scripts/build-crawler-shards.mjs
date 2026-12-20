#!/usr/bin/env node
// Converts legend-ranked-crawler data (branch crawl-data: weeks/<season>/groups/<group>.json.gz) into compact per-town-hall files:
//   <out>/<YYYY-MM-DD>/th<N>.json.gz = { "#TAG": { th, n, tr, gr, gf, gw:[aw,al,dw,dl], lg?:[id,name], o, d, a } }
// site-compute/crawler-merge.mjs expands these into the old ranked-shard format. Only town halls >= --min-th and players whose
// league-group log was read completely (ok = 1) are kept.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const args = Object.fromEntries(process.argv.slice(2).map((x, i, a) => (x.startsWith('--') ? [x.slice(2), a[i + 1]] : null)).filter(Boolean));
const crawler = path.resolve(args.crawler || 'crawler'), out = path.resolve(args.out || 'crawler-shards');
const minTh = +(args['min-th'] || 15), weeks = +(args.weeks || 2), WEEK = 604800;
const current = JSON.parse(fs.readFileSync(path.join(crawler, 'stats', 'current.json'), 'utf8')).season;

const NAMES = { skeleton: 'Skeleton', barbarian: 'Barbarian', archer: 'Archer', wizard: 'Wizard', valkyrie: 'Valkyrie', witch: 'Witch', golem: 'Golem', pekka: 'P.E.K.K.A', titan: 'Titan', dragon: 'Dragon', electro: 'Electro' };
const ROMAN = { 1: 'I', 2: 'II', 3: 'III' };
// crawler league slug ("electro-31", "L2") -> [league id, display name] in the old data's format ("Electro League 31", id 105000031)
function league(slug) {
  if (!slug) return null;
  const s = String(slug).trim().toLowerCase();
  const m = /^([a-z.]+)-(\d+)$/.exec(s);
  if (m && NAMES[m[1].replace(/[^a-z]/g, '')]) return [105000000 + +m[2], `${NAMES[m[1].replace(/[^a-z]/g, '')]} League ${+m[2]}`];
  const l = /^(?:l|legend[-_ ]?(?:league[-_ ]?)?)(i{1,3}|[123])$/.exec(s);
  if (l) { const n = ROMAN[l[1]] ? l[1] : { i: 1, ii: 2, iii: 3 }[l[1]]; return [105000034, `Legend League ${ROMAN[n]}`]; }
  return null;
}

for (let k = 0; k < weeks; k++) {
  const season = current - k * WEEK, key = new Date(season * 1000).toISOString().slice(0, 10), dir = path.join(crawler, 'weeks', String(season), 'groups');
  if (!fs.existsSync(dir)) { console.log(`[crawler-shards] ${key}: no data (${dir})`); continue; }
  const byTh = new Map(); let files = 0, kept = 0, skipped = 0;
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith('.json.gz')) continue;
    files++;
    const g = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(dir, f))).toString('utf8'));
    for (const [tag, p] of Object.entries(g.p || {})) {
      const th = p.th | 0, atk = (p.o && p.o[0]) | 0, def = (p.d && p.d[0]) | 0;
      if (th < minTh || !p.ok || (!atk && !def)) { skipped++; continue; }
      const rec = { th, n: p.n || '', tr: p.tr || 0, gr: p.r || 0, gf: g.fetched || p.ts || 0, gw: [p.aw | 0, p.al | 0, p.dw | 0, p.dl | 0], o: p.o || [], d: p.d || [], a: p.a || '' };
      const lg = league(p.l || g.league); if (lg) rec.lg = lg;
      if (!byTh.has(th)) byTh.set(th, {});
      byTh.get(th)[tag] = rec; kept++;
    }
  }
  fs.mkdirSync(path.join(out, key), { recursive: true });
  for (const [th, recs] of byTh) fs.writeFileSync(path.join(out, key, `th${th}.json.gz`), zlib.gzipSync(JSON.stringify(recs)));
  console.log(`[crawler-shards] ${key} (season ${season}): ${files} groups, ${kept} players kept, ${skipped} skipped; ` + [...byTh].sort((a, b) => a[0] - b[0]).map(([th, r]) => `TH${th}=${Object.keys(r).length}`).join(' '));
}
