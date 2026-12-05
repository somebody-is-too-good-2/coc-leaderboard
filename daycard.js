// daycard.js - the daily Legend Day recap image, drawn on a canvas (same look as the season card).
// Layout: 1920x1080 (16:9), so it fits X / Discord / Facebook / LinkedIn / Telegram posts without being cropped (Instagram shows 16:9 too).
// Needs (loaded before it): armyids.js, army.js, legend.js, stats.js (computeStats + its helpers). Exposes window.DayCard = { draw, loadExtras, extrasOf, SIZE }.
// draw(canvas, S, meta) -> summary object (the same facts as JSON, handy for a Discord caption; the bot reads it as <date>.json / latest.json).
//   S    = result of computeStats(dd, ranks, prevRanks)
//   meta = { start, end, eodDate, archiveDate, extras }
//          start/end   = Legend Day bounds in ms
//          archiveDate = the day the Legend Day ended, YYYY-MM-DD (the name of the archive / battle log file)
//          extras      = the season's precomputed leaderboards file (computed-season branch, leaderboards/<season>.json), or null.
//                        Squads, equipment and trending armies are READ from it (they are already precomputed there), nothing is recomputed.
(function () {
'use strict';
const GOLD = '#e0a526', GREEN = '#3ddc84', RED = '#ff6b6b', ACC = '#8b6cf6', LIME = '#9be564', SKY = '#7fd4ff';
const W = 1920, H = 1080, M = 48, GAP = 14, SIZE = { w: W, h: H };
const FC = '"Barlow Condensed", "Arial Narrow", system-ui, sans-serif', FB = 'Barlow, system-ui, -apple-system, "Segoe UI", sans-serif';
const font = (w, s, fam = FB) => `${w} ${s}px ${fam}`;
const MON = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const dmy = (ms) => { const d = new Date(ms); return `${MON[d.getUTCMonth()]} ${d.getUTCDate()}`; };
const TREND_DAYS = 7;       // "trending" = usage today compared with the average of the previous 7 days
const TREND_MIN_USAGE = 1;  // an army needs at least this % of the day's coded attacks to be listed

// ---------- small canvas helpers ----------
const imgCache = new Map();
const loadImg = (url) => {
  if (!url) return Promise.resolve(null);
  if (!imgCache.has(url)) imgCache.set(url, new Promise((res) => {
    const im = new Image(); im.crossOrigin = 'anonymous'; const t = setTimeout(() => res(null), 12000);
    im.onload = () => { clearTimeout(t); res(im); }; im.onerror = () => { clearTimeout(t); res(null); }; im.src = url;
  }));
  return imgCache.get(url);
};
function rr(c, x, y, w, h, r) { c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath(); }
function star(c, cx, cy, R, r = R * 0.45) { c.beginPath(); for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + (i * Math.PI) / 5, rad = i % 2 ? r : R; c[i ? 'lineTo' : 'moveTo'](cx + rad * Math.cos(a), cy + rad * Math.sin(a)); } c.closePath(); }
const spacing = (c, px) => { if ('letterSpacing' in c) c.letterSpacing = px + 'px'; };
function fitText(c, s, maxW) { // ellipsis when too long (code points, so emoji don't get cut in half)
  s = String(s ?? ''); if (c.measureText(s).width <= maxW) return s;
  const a = Array.from(s); while (a.length > 1 && c.measureText(a.join('') + '…').width > maxW) a.pop(); return a.join('') + '…';
}
function text(c, s, x, y, f, color, o = {}) { // o: align, maxW, shrink (shrink the font instead of cutting), ls
  let size = +/(\d+)px/.exec(f)[1]; c.font = f; c.fillStyle = color; c.textAlign = o.align || 'left'; spacing(c, o.ls || 0);
  if (o.maxW && o.shrink) while (c.measureText(s).width > o.maxW && size > (o.min || 20)) { size -= 2; c.font = f.replace(/\d+px/, size + 'px'); }
  c.fillText(o.maxW && !o.shrink ? fitText(c, s, o.maxW) : s, x, y); spacing(c, 0); c.textAlign = 'left';
}
function panel(c, x, y, w, h, fill = 'rgba(255,255,255,.07)', line = 'rgba(255,255,255,.16)', r = 24) { rr(c, x, y, w, h, r); c.fillStyle = fill; c.fill(); c.lineWidth = 1.5; c.strokeStyle = line; c.stroke(); }
function icon(c, im, x, y, w, h, r = 12, bg = 'rgba(255,255,255,.08)') { rr(c, x, y, w, h, r); c.save(); c.clip(); c.fillStyle = bg; c.fillRect(x, y, w, h); if (im) { const s = Math.min(w / im.width, h / im.height); c.drawImage(im, x + (w - im.width * s) / 2, y + (h - im.height * s) / 2, im.width * s, im.height * s); } c.restore(); }
function badge(c, s, x, y) { c.font = font(700, 16); const w = c.measureText(s).width + 9; c.fillStyle = 'rgba(8,6,24,.82)'; rr(c, x, y, w, 20, 7); c.fill(); c.fillStyle = '#fff'; c.textAlign = 'left'; c.fillText(s, x + 4.5, y + 15); }
const num = (v, d = 1) => (v == null || !Number.isFinite(v) ? '–' : v.toFixed(d));
const arrow = (d, digits = 1) => (d == null || !Number.isFinite(d) ? '' : Math.abs(d) < 0.05 ? '＝' : `${d > 0 ? '▲' : '▼'} ${Math.abs(d).toFixed(digits)}`);
const arrowCol = (d) => (d == null || Math.abs(d) < 0.05 ? 'rgba(255,255,255,.5)' : d > 0 ? GREEN : RED);

// ---------- the season's precomputed extras (squads, equipment, trending armies) ----------
// The Legend Day named <archiveDate> belongs to the season whose branch/leaderboards file is named after the season start (same maths as scanner/archive.mjs).
function seasonKeyOf(archiveDate) {
  const DAY = 864e5, span = CONFIG.SEASON_DAYS * DAY, anchor = Date.parse(CONFIG.SEASON_ANCHOR);
  const idx = Math.floor((Date.parse(archiveDate + 'T05:00:00Z') - DAY - anchor) / span);
  return new Date(anchor + idx * span).toISOString().slice(0, 10);
}
async function loadExtras(archiveDate) { // -> leaderboards JSON or null (missing file / day not in it yet is fine: the card just shows "not computed yet")
  if (!archiveDate) return null;
  try {
    const r = await fetch(`${CONFIG.COMPUTED_URL.season}/leaderboards/${seasonKeyOf(archiveDate)}.json?t=${Date.now()}`);
    return r.ok ? await r.json() : null;
  } catch { return null; }
}
// usage today vs the average of the previous TREND_DAYS days (percentage points); null when there is no earlier day
function baseline(i, uses, coded) {
  let u = 0, c = 0; for (let j = Math.max(0, i - TREND_DAYS); j < i; j++) { u += uses(j) || 0; c += coded[j] || 0; }
  return c ? (100 * u) / c : null;
}
function extrasOf(L, date) { // -> { squads, equipment, trending } (each null when that block is not available for this day)
  const out = { squads: null, equipment: null, trending: null };
  if (!L || !date) return out;
  const st = L.squadTrend, si = st && st.dates ? st.dates.indexOf(date) : -1;
  if (si >= 0 && st.codedAttacks[si] > 0) {
    const coded = st.codedAttacks[si], pc = (a, t) => (a ? (100 * t) / a : null);
    const rows = (st.squads || []).map((s) => { const uses = s.attacks[si] || 0, usage = (100 * uses) / coded, b = baseline(si, (j) => s.attacks[j], st.codedAttacks);
      return { id: s.id, name: s.name, uses, usage, tripleRate: pc(uses, s.triples[si] || 0), delta: b == null ? null : usage - b }; })
      .filter((r) => r.uses > 0).sort((a, b) => b.uses - a.uses);
    out.squads = { codedAttacks: coded, any: { usage: (100 * st.any.attacks[si]) / coded, tripleRate: pc(st.any.attacks[si], st.any.triples[si]) }, none: { usage: (100 * st.none.attacks[si]) / coded, tripleRate: pc(st.none.attacks[si], st.none.triples[si]) }, rows: rows.slice(0, 5) };
  }
  const et = L.equipmentTrend, ei = et && et.dates ? et.dates.indexOf(date) : -1;
  if (ei >= 0 && et.codedAttacks[ei] > 0) {
    const rows = (et.equipment || []).map((x) => { const d = x.daily[ei] || {}, b = baseline(ei, (j) => (x.daily[j] || {}).uses, et.codedAttacks);
      return { name: x.name, hero: x.hero, uses: d.uses || 0, usage: d.usageRate || 0, tripleRate: d.tripleRate, delta: b == null ? null : (d.usageRate || 0) - b }; })
      .filter((r) => r.uses > 0).sort((a, b) => b.uses - a.uses);
    out.equipment = { codedAttacks: et.codedAttacks[ei], rows: rows.slice(0, 6) };
  }
  const pt = L.popularArmies, pi = pt && pt.dates ? pt.dates.indexOf(date) : -1;
  if (pi >= 0 && pt.codedAttacks[pi] > 0) {
    const rows = (pt.strategies || []).map((s) => { const d = s.daily[pi] || {}, b = baseline(pi, (j) => (s.daily[j] || {}).uses, pt.codedAttacks);
      return { label: s.label, code: s.bestCode || s.code, uses: d.uses || 0, usage: d.usageRate || 0, tripleRate: d.tripleRate, delta: b == null ? null : (d.usageRate || 0) - b, baseline: b }; })
      .filter((r) => r.usage >= TREND_MIN_USAGE && r.code);
    // risers first; a day with no earlier days (first day of a season) falls back to the most used armies
    const risers = rows.filter((r) => r.delta != null).sort((a, b) => b.delta - a.delta || b.uses - a.uses);
    out.trending = { codedAttacks: pt.codedAttacks[pi], compared: risers.length > 0, rows: (risers.length ? risers : rows.sort((a, b) => b.uses - a.uses)).slice(0, 3) };
  }
  return out;
}

// ---------- the facts of the day ----------
function facts(S, meta) {
  const { G, B, rows } = S, A = B[ALL], rk = (a, b) => tieRank(a.rank) - tieRank(b.rank);
  const pick = (arr, cmp, key) => { if (!arr.length) return null; const s = [...arr].sort(cmp), r = s[0]; return { r, tied: arr.filter((x) => key(x) === key(r)).length - 1 }; };
  // a player is on the records only with a full day: 8 attacks AND 8 defenses (the fastest triple is the one record without this rule)
  const full = rows.filter((r) => r.na >= 8 && r.nd >= 8), okTags = new Set(full.map((r) => r.tag));
  const net = pick(full, (a, b) => b.net - a.net || rk(a, b), (r) => r.net);
  const off = pick(full, (a, b) => a.a - b.a || rk(a, b), (r) => r.a); // lowest offense
  const wall = pick(full, (a, b) => a.d - b.d || b.dz - a.dz || rk(a, b), (r) => r.d);
  const zero = pick(full.filter((r) => r.dz > 0), (a, b) => b.dz - a.dz || b.nd - a.nd || a.d - b.d || rk(a, b), (r) => r.dz);
  const fast = pick(S.fast, (a, b) => a.time - b.time || rk(a, b), (r) => r.time);
  const moved = full.filter((r) => r.delta > 0 && Math.min(r.rank, r.prev) <= 2500);
  const climb = pick(moved, (a, b) => b.delta - a.delta || rk(a, b), (r) => r.delta);
  const giant = pick(S.upsets.filter((u) => okTags.has(u.tag)), (a, b) => (b.rank - b.oppRank) - (a.rank - a.oppRank) || rk(a, b), (r) => r.rank - r.oppRank);
  // golden hour: hour of the day (UTC) with the highest 3★ rate, only hours with a fair number of attacks
  const minN = Math.max(30, G.att * 0.01); let gh = -1;
  for (let h = 0; h < 24; h++) if (G.hours[h] >= minN && (gh < 0 || G.hours3[h] / G.hours[h] > G.hours3[gh] / G.hours[gh])) gh = h;
  // army of the day: best 3★ rate (adjusted for sample size) among armies a real number of players used
  const list = [...A.armies.values()], mp0 = Math.max(5, Math.round(A.withCode * 0.004));
  let aod = null;
  for (const [mp, mu] of [[mp0, mp0 * 4], [3, 15], [2, 8], [1, 1]]) {
    const c = list.filter((g) => g.players >= mp && g.uses >= mu);
    if (c.length) { aod = c.sort((a, b) => wilson(b.s3, b.uses) - wilson(a.s3, a.uses) || b.players - a.players)[0]; aod.minPlayers = mp; break; }
  }
  const pop = [...list].sort((a, b) => b.players - a.players || b.uses - a.uses)[0] || null;
  return { G, A, net, off, wall, zero, fast, climb, giant, gh, aod, pop };
}
// Same naming as the season precompute (installStrategyLabeler in site-compute/precompute-site-stats.mjs): many balloons = LaLo / Drag LaLo.
// Keep in sync with that function so "army of the day" and "trending armies" never call the same army by two names.
const LALO_MIN_BALLOONS = 15, DRAG_LALO_MIN_DRAGONS = 2;
function strategyLabel(code) {
  try {
    const inf = infoOf(code), cls = inf.cls || {}, counts = new Map(), raw = armyCounts(secOf(code, /u([\dx-]*)/));
    for (const [id, n] of (typeof expandSquads === 'function' ? expandSquads(raw) : raw)) { if (isSiegeId(id)) continue; const name = (ARMY_IDS.troop[id] || [])[0]; if (name) counts.set(name, (counts.get(name) || 0) + n); }
    const balloons = (counts.get('Balloon') || 0) + (counts.get('Rocket Balloon') || 0), dragons = counts.get('Dragon') || 0;
    const rawStrategy = cls.strategy || 'Unknown Build';
    let label = (rawStrategy.includes('Super Minion') && rawStrategy.includes('Rocket Balloons')) ? rawStrategy : rawStrategy.replace(/Rocket Balloons?/g, 'LaLo');
    if (balloons >= LALO_MIN_BALLOONS) {
      const core = dragons >= DRAG_LALO_MIN_DRAGONS ? 'Drag LaLo' : 'LaLo', opener = cls.openerRaw || 'Spam Opener';
      label = opener === 'Spam' ? 'Totem Spam + ' + core : opener === 'Spam Opener' ? core : cls.opener + ' + ' + core;
    }
    return label;
  } catch { return ''; }
}
function armyView(code) { // everything the card draws for one army link
  const cc = canonCode(code), merge = (arr) => { const m = new Map(); for (const [id, n] of arr) m.set(id, (m.get(id) || 0) + n); return [...m]; };
  const unit = ([id, n]) => { const [name, ic] = (isSiegeId(id) ? ARMY_IDS.siege[id] : ARMY_IDS.troop[id]) || ARMY_IDS.siege[id] || [`#${id}`, '']; return { name, n, url: ckUrl(ic) }; };
  const spell = ([id, n]) => { const [name, ic] = ARMY_IDS.spell[id] || [`#${id}`, '']; return { name, n, url: ckUrl(ic) }; };
  const sg = (a, b) => isSiegeId(a[0]) - isSiegeId(b[0]);
  const v = { troops: merge(armyCounts(secOf(cc, /u([\dx-]*)/))).sort(sg).map(unit), spells: merge(armyCounts(secOf(cc, /s([\dx-]*)/))).map(spell),
    ccUnits: merge(armyCounts(secLetter(cc, CC_UNITS))).sort(sg).map(unit), ccSpells: merge(armyCounts(secLetter(cc, CC_SPELLS))).map(spell), heroes: [] };
  try {
    v.heroes = decodeHeroes(code).map((hh) => { const nm = heroNameOf(hh);
      return { name: nm, url: heroIconUrl(nm), gear: [hh.pet ? { name: hh.pet.name, url: ckUrl(hh.pet.icon) } : null, ...(hh.equip || []).map((e) => ({ name: e.name, url: ckUrl(e.icon) }))].filter(Boolean) }; });
  } catch { /* no hero data in this link */ }
  return v;
}
const equipIcon = (name) => { for (const e of Object.values(ARMY_IDS.equip || {})) if (e[0] === name) return ckUrl(e[1]); return ''; };
const squadIcon = (id) => { const e = ARMY_IDS.troop[id]; return e ? ckUrl(e[1]) : ''; };

// ---------- drawing ----------
async function draw(cv, S, meta) {
  try { await Promise.all([font(500, 40, FC), font(700, 40, FC), font(800, 40, FC), font(400, 20), font(500, 20), font(600, 20), font(700, 20)].map((f) => document.fonts.load(f))); await document.fonts.ready; } catch { /* fall back to system fonts */ }
  const F = facts(S, meta), { G, A } = F, c = cv.getContext('2d'), X = extrasOf(meta.extras, meta.archiveDate);
  const aodCode = F.aod ? repOf(F.aod).code : '', popCode = F.pop ? repOf(F.pop).code : '';
  const av = aodCode ? armyView(aodCode) : null;
  const aodName = aodCode ? strategyLabel(aodCode) || infoOf(aodCode).cls.strategy : '', popName = popCode ? strategyLabel(popCode) || infoOf(popCode).cls.strategy : '';
  const troops = av ? av.troops.slice(0, 7) : [], spells = av ? av.spells.slice(0, 7) : [], ccAll = av ? av.ccUnits.concat(av.ccSpells).slice(0, 10) : [], heroes = av ? av.heroes.slice(0, 4) : [];
  const trend = X.trending ? X.trending.rows.map((r) => ({ ...r, view: armyView(r.code) })) : [];
  // load every picture first, in parallel
  const pics = new Map(), want = new Set();
  [...troops, ...spells, ...ccAll].forEach((u) => want.add(u.url)); heroes.forEach((h) => { want.add(h.url); h.gear.forEach((g) => want.add(g.url)); });
  trend.forEach((t) => { t.view.troops.slice(0, 5).forEach((u) => want.add(u.url)); });
  if (X.squads) X.squads.rows.forEach((r) => want.add(squadIcon(r.id)));
  if (X.equipment) X.equipment.rows.forEach((r) => want.add(equipIcon(r.name)));
  await Promise.all([...want].map(async (u) => pics.set(u, await loadImg(u))));
  const im = (u) => pics.get(u) || null;
  cv.width = W; cv.height = H; c.clearRect(0, 0, W, H); c.textBaseline = 'alphabetic';

  // ----- background -----
  let g = c.createLinearGradient(0, 0, W, H); g.addColorStop(0, '#1f1850'); g.addColorStop(0.55, '#130f32'); g.addColorStop(1, '#0a0822'); c.fillStyle = g; c.fillRect(0, 0, W, H);
  g = c.createRadialGradient(W * 0.88, 80, 0, W * 0.88, 80, 760); g.addColorStop(0, 'rgba(139,108,246,.40)'); g.addColorStop(1, 'rgba(139,108,246,0)'); c.fillStyle = g; c.fillRect(0, 0, W, H);
  g = c.createRadialGradient(W * 0.04, H * 0.6, 0, W * 0.04, H * 0.6, 620); g.addColorStop(0, 'rgba(139,108,246,.16)'); g.addColorStop(1, 'rgba(139,108,246,0)'); c.fillStyle = g; c.fillRect(0, 0, W, H);
  g = c.createRadialGradient(W * 0.1, H, 0, W * 0.1, H, 640); g.addColorStop(0, 'rgba(224,165,38,.22)'); g.addColorStop(1, 'rgba(224,165,38,0)'); c.fillStyle = g; c.fillRect(0, 0, W, H);
  c.fillStyle = 'rgba(224,165,38,.05)'; star(c, W - 190, 200, 260); c.fill(); star(c, 420, 140, 80); c.fill(); star(c, W - 560, 960, 110); c.fill();
  rr(c, 16, 16, W - 32, H - 32, 30); c.lineWidth = 3; c.strokeStyle = 'rgba(224,165,38,.55)'; c.stroke();

  // ----- header (left) -----
  const HX = M, TOP = 40, TILE_H = 194;
  text(c, 'LEGEND DAY RECAP', HX, TOP + 40, font(700, 22), GOLD, { ls: 5 });
  const sd = ((Math.floor((meta.start - Date.parse(CONFIG.SEASON_ANCHOR)) / CONFIG.DAY) % CONFIG.SEASON_DAYS) + CONFIG.SEASON_DAYS) % CONFIG.SEASON_DAYS + 1;
  const pill = `DAY ${sd} / ${CONFIG.SEASON_DAYS}`; c.font = font(700, 20); spacing(c, 2); const pw = c.measureText(pill).width + 34; spacing(c, 0);
  rr(c, HX + 330, TOP + 14, pw, 38, 19); c.fillStyle = 'rgba(224,165,38,.16)'; c.fill(); c.lineWidth = 2; c.strokeStyle = 'rgba(224,165,38,.7)'; c.stroke();
  text(c, pill, HX + 330 + pw / 2, TOP + 41, font(700, 20), GOLD, { align: 'center', ls: 2 });
  text(c, dmy(meta.start), HX - 3, TOP + 152, font(800, 124, FC), '#fff');
  text(c, `${dmy(meta.start)} 05:00 UTC → ${dmy(meta.end)} 05:00 UTC`, HX, TOP + 186, font(500, 21), 'rgba(255,255,255,.62)');
  text(c, `${fmtN(G.players)} players · ${fmtN(G.att)} attacks · ${fmtN(G.def)} defenses`, HX, TOP + 214, font(600, 22), 'rgba(255,255,255,.88)');

  // ----- 4 headline tiles (right of the title) -----
  const pending = S.checkAt > Date.now(), trk = A.players + A.shield;
  const tiles = [
    ['PERFECT DAYS', fmtN(G.perfect), GOLD, `8 attacks, all 3★`],
    ['0★ DEFENSES', fmtN(G.dstars[0]), RED, `${pctOf(G.dstars[0], G.def)} of all defenses`],
    ['3★ RATE', pctOf(G.astars[3], G.att), GREEN, `${avgOf(G.astars[1] + 2 * G.astars[2] + 3 * G.astars[3], G.att, 2)} stars per attack`],
    ['SHIELDED', pending ? '–' : fmtN(A.shield), SKY, pending ? 'check not done yet' : `${pctOf(A.shield, trk)} of ${fmtN(trk)} players`]];
  const tx0 = HX + 540 + 24, tw = (W - M - tx0 - 3 * 16) / 4;
  tiles.forEach(([lab, val, col, sub], i) => {
    const x = tx0 + i * (tw + 16), y = TOP; panel(c, x, y, tw, TILE_H, 'rgba(255,255,255,.07)', 'rgba(255,255,255,.16)', 24);
    c.save(); rr(c, x, y, tw, TILE_H, 24); c.clip(); c.fillStyle = col; c.globalAlpha = 0.9; c.fillRect(x, y, tw, 5); c.restore();
    text(c, lab, x + 22, y + 44, font(700, 20), 'rgba(255,255,255,.6)', { ls: 1.5 });
    text(c, val, x + 22, y + 118, font(800, 78, FC), col, { maxW: tw - 44, shrink: true, min: 36 });
    text(c, sub, x + 22, y + 156, font(500, 19), 'rgba(255,255,255,.55)', { maxW: tw - 40 });
  });

  const BY = TOP + TILE_H + 34, BH = H - 52 - BY - 38;      // body: y 268 .. 990
  const AX = M, AW = 880, BX = AX + AW + GAP, BW = 520, CX = BX + BW + GAP, CW = W - M - CX;
  const ARMY_H = 446, LOW_H = BH - ARMY_H - GAP, LOW_Y = BY + ARMY_H + GAP;

  // ----- army of the day (left, top) -----
  panel(c, AX, BY, AW, ARMY_H, 'rgba(139,108,246,.17)', 'rgba(139,108,246,.6)', 28);
  text(c, 'ARMY OF THE DAY', AX + 30, BY + 44, font(700, 21), GOLD, { ls: 4 });
  const summary = { schema: 2, layout: { width: W, height: H }, date: new Date(meta.start).toISOString().slice(0, 10), archiveDate: meta.archiveDate || null, players: G.players, attacks: G.att, defenses: G.def, perfectDays: G.perfect, zeroStarDefenses: G.dstars[0], tripleRate: G.att ? G.astars[3] / G.att : 0, shielded: pending ? null : A.shield, records: [] };
  if (F.aod) {
    const a = F.aod;
    if (F.pop && popName) text(c, F.pop === a ? `Also the most used army · ${pctOf(a.players, A.withCode)} of players` : `Most used: ${popName} · ${pctOf(F.pop.players, A.withCode)} of players`, AX + AW - 30, BY + 44, font(600, 19), 'rgba(255,255,255,.72)', { align: 'right', maxW: 520 });
    text(c, aodName, AX + 30, BY + 108, font(800, 62, FC), '#fff', { maxW: AW - 60, shrink: true, min: 34 });
    text(c, `Best 3★ rate among armies used by ${a.minPlayers}+ players`, AX + 30, BY + 138, font(500, 20), 'rgba(255,255,255,.62)');
    const st = [['PLAYERS', fmtN(a.players), '#fff'], ['3★ RATE', pctOf(a.s3, a.uses), GREEN], ['AVG STARS', avgOf(a.st, a.uses, 2), '#fff'], ['AVG ATTACK', '+' + avgOf(a.t, a.uses), GREEN], ['AVG TIME', a.dur ? dur(Math.round(a.dur / a.uses)) : '–', '#fff']];
    const sw = (AW - 60) / st.length;
    st.forEach(([lab, val, col], i) => { const x = AX + 30 + i * sw; text(c, val, x, BY + 200, font(800, 46, FC), col, { maxW: sw - 14, shrink: true, min: 28 }); text(c, lab, x, BY + 224, font(700, 16), 'rgba(255,255,255,.5)', { ls: 1.5 }); });
    c.strokeStyle = 'rgba(255,255,255,.14)'; c.lineWidth = 1.5; c.beginPath(); c.moveTo(AX + 30, BY + 242); c.lineTo(AX + AW - 30, BY + 242); c.stroke();
    const ry = BY + 262;
    heroes.forEach((h, i) => { const x = AX + 30 + i * 84;   // hero icon + pet + equipment underneath
      icon(c, im(h.url), x, ry, 72, 72, 16); rr(c, x, ry, 72, 72, 16); c.lineWidth = 2.5; c.strokeStyle = GOLD; c.stroke();
      h.gear.slice(0, 3).forEach((gr, k) => icon(c, im(gr.url), x + k * 25, ry + 78, 23, 23, 6)); });
    const rx = AX + 30 + 4 * 84 + 24;
    troops.forEach((u, i) => { const ux = rx + i * 64; icon(c, im(u.url), ux, ry, 56, 56, 11, 'rgba(255,255,255,.1)'); rr(c, ux, ry, 56, 56, 11); c.lineWidth = 2; c.strokeStyle = 'rgba(201,162,74,.9)'; c.stroke(); if (u.n > 1) badge(c, 'x' + u.n, ux + 2, ry + 2); });
    spells.forEach((u, i) => { const ux = rx + i * 52, uy = ry + 66; icon(c, im(u.url), ux, uy, 44, 44, 9, 'rgba(255,255,255,.1)'); rr(c, ux, uy, 44, 44, 9); c.lineWidth = 2; c.strokeStyle = 'rgba(138,99,210,.95)'; c.stroke(); if (u.n > 1) badge(c, 'x' + u.n, ux + 2, uy + 2); });
    if (ccAll.length) {
      const cy = BY + 384; text(c, 'CLAN CASTLE', AX + 30, cy + 27, font(700, 16), 'rgba(255,255,255,.55)', { ls: 2 });
      ccAll.forEach((u, i) => { const ux = AX + 30 + 150 + i * 46; icon(c, im(u.url), ux, cy, 40, 40, 8, 'rgba(255,255,255,.1)'); if (u.n > 1) badge(c, 'x' + u.n, ux, cy); });
    }
  } else text(c, 'No army links recorded for this day', AX + 30, BY + 130, font(600, 28), 'rgba(255,255,255,.6)');

  // ----- trending armies + squads (left, bottom) -----
  const LW = (AW - GAP) / 2, soon = (x, y, w) => text(c, meta.archiveDate ? 'Season stats not computed for this day yet' : 'Available once the day is final', x, y, font(600, 20), 'rgba(255,255,255,.45)', { maxW: w });
  panel(c, AX, LOW_Y, LW, LOW_H, 'rgba(255,255,255,.06)', 'rgba(255,255,255,.16)', 24);
  text(c, 'TRENDING ARMIES', AX + 22, LOW_Y + 38, font(700, 20), GOLD, { ls: 2 });
  if (X.trending && trend.length) {
    text(c, X.trending.compared ? `vs last ${TREND_DAYS} days` : 'most used today', AX + LW - 22, LOW_Y + 38, font(500, 15), 'rgba(255,255,255,.5)', { align: 'right' });
    trend.forEach((t, i) => { const y = LOW_Y + 54 + i * 66;
      text(c, t.label, AX + 22, y + 22, font(700, 21), '#fff', { maxW: LW - 44 });
      t.view.troops.slice(0, 4).forEach((u, k) => icon(c, im(u.url), AX + 22 + k * 31, y + 30, 28, 28, 6, 'rgba(255,255,255,.1)'));
      const tx = AX + 22 + 4 * 31 + 8;
      const us = num(t.usage) + '%'; text(c, us, tx, y + 51, font(800, 22, FC), '#fff');
      c.font = font(800, 22, FC); const uw = c.measureText(us).width; let px = tx + uw + 10;
      if (X.trending.compared && t.delta != null) { const s = arrow(t.delta) + ' pts'; text(c, s, px, y + 50, font(700, 16), arrowCol(t.delta)); c.font = font(700, 16); px += c.measureText(s).width + 10; }
      if (t.tripleRate != null) text(c, `${num(t.tripleRate, 0)}% 3★`, px, y + 50, font(600, 16), 'rgba(255,255,255,.7)');
    });
    summary.trending = X.trending.rows.map((t) => ({ label: t.label, code: t.code, usage: +t.usage.toFixed(2), deltaPts: t.delta == null ? null : +t.delta.toFixed(2), tripleRate: t.tripleRate == null ? null : +t.tripleRate.toFixed(1), attacks: t.uses }));
  } else soon(AX + 22, LOW_Y + 100, LW - 44);

  const SXL = AX + LW + GAP;
  panel(c, SXL, LOW_Y, LW, LOW_H, 'rgba(255,255,255,.06)', 'rgba(255,255,255,.16)', 24);
  text(c, 'SQUADS', SXL + 22, LOW_Y + 38, font(700, 20), GOLD, { ls: 2 });
  if (X.squads && X.squads.rows.length) {
    text(c, `any squad: ${num(X.squads.any.usage, 0)}% of attacks · ${num(X.squads.any.tripleRate, 0)}% 3★`, SXL + LW - 22, LOW_Y + 38, font(500, 15), 'rgba(255,255,255,.55)', { align: 'right', maxW: LW - 150, shrink: true, min: 12 });
    const mx = Math.max(...X.squads.rows.map((r) => r.usage));
    X.squads.rows.slice(0, 4).forEach((r, i) => { const y = LOW_Y + 54 + i * 52;
      icon(c, im(squadIcon(r.id)), SXL + 22, y + 4, 40, 40, 9, 'rgba(255,255,255,.1)');
      text(c, r.name.replace(/ Squad$/, ''), SXL + 74, y + 21, font(700, 20), '#fff', { maxW: 190 });
      c.fillStyle = 'rgba(255,255,255,.1)'; rr(c, SXL + 74, y + 30, 170, 8, 4); c.fill(); c.fillStyle = ACC; rr(c, SXL + 74, y + 30, Math.max(6, 170 * r.usage / mx), 8, 4); c.fill();
      text(c, num(r.usage) + '%', SXL + LW - 22, y + 24, font(800, 26, FC), '#fff', { align: 'right' });
      const tail = `${r.delta != null ? arrow(r.delta) + '  ' : ''}${r.tripleRate != null ? num(r.tripleRate, 0) + '% 3★' : ''}`;
      text(c, tail, SXL + LW - 22, y + 43, font(600, 15), r.delta != null ? arrowCol(r.delta) : 'rgba(255,255,255,.6)', { align: 'right' }); });
    summary.squads = { anyUsage: +X.squads.any.usage.toFixed(2), anyTripleRate: X.squads.any.tripleRate == null ? null : +X.squads.any.tripleRate.toFixed(1), noSquadTripleRate: X.squads.none.tripleRate == null ? null : +X.squads.none.tripleRate.toFixed(1),
      top: X.squads.rows.map((r) => ({ id: r.id, name: r.name, usage: +r.usage.toFixed(2), deltaPts: r.delta == null ? null : +r.delta.toFixed(2), tripleRate: r.tripleRate == null ? null : +r.tripleRate.toFixed(1), attacks: r.uses })) };
  } else if (X.squads) text(c, 'No squads used this day', SXL + 22, LOW_Y + 100, font(600, 20), 'rgba(255,255,255,.45)'); else soon(SXL + 22, LOW_Y + 100, LW - 44);

  // ----- records (middle column) -----
  text(c, 'RECORDS OF THE DAY', BX + 4, BY + 20, font(700, 20), GOLD, { ls: 4 });
  const nm = (o) => (o ? o.r.name : ''), more = (o) => (o && o.tied ? ` · +${fmtN(o.tied)} tied` : '');
  const aw = [
    { lab: 'MOST NET GAIN', o: F.net, col: GREEN, val: (r) => '+' + fmtN(r.net), sub: (o) => `+${o.r.a} / −${o.r.d}${more(o)}` },
    { lab: 'FASTEST TRIPLE', o: F.fast, col: GOLD, val: (r) => dur(r.time), sub: (o) => `${o.r.pct}% vs ${o.r.opp}${more(o)}` },
    { lab: 'BEST DEFENSE', o: F.wall, col: SKY, val: (r) => '−' + fmtN(r.d), sub: (o) => `8/8 defenses · ${o.r.dz}×0★${more(o)}` },
    { lab: 'MOST 0★ DEFENSES', o: F.zero, col: RED, val: (r) => r.dz + '×0★', sub: (o) => `${o.r.nd} defenses · −${o.r.d}${more(o)}` },
    { lab: 'BIGGEST CLIMBER', o: F.climb, col: LIME, val: (r) => '▲ ' + fmtN(r.delta), sub: (o) => `#${fmtN(o.r.prev)} → #${fmtN(o.r.rank)}${more(o)}` },
    { lab: 'GIANT KILLER', o: F.giant, col: '#ff9f43', val: (r) => '+' + fmtN(r.rank - r.oppRank), sub: (o) => `3★ vs ${o.r.opp} (eod #${fmtN(o.r.oppRank)})${more(o)}` },
    { lab: 'LOWEST OFFENSE', o: F.off, col: RED, val: (r) => '+' + fmtN(r.a), sub: (o) => `${o.r.s3}×3★ out of ${o.r.na}${more(o)}` },
    { lab: 'GOLDEN HOUR', gold: true }];
  const RH = 80, RG = 6, RY = BY + 34;
  for (let i = 0; i < aw.length; i++) {
    const a = aw[i], x = BX, yy = RY + i * (RH + RG);
    panel(c, x, yy, BW, RH, 'rgba(255,255,255,.07)', 'rgba(255,255,255,.16)', 18);
    c.save(); rr(c, x, yy, BW, RH, 18); c.clip(); c.fillStyle = a.col || GOLD; c.fillRect(x, yy, 6, RH); c.restore();
    let val = '–', name = 'Nothing yet', sub = '', col = 'rgba(255,255,255,.35)';
    if (a.gold) {
      if (F.gh >= 0) { const h = F.gh; col = GOLD; val = String(h).padStart(2, '0') + ':00'; name = `${Math.round((100 * G.hours3[h]) / G.hours[h])}% were 3★`; sub = `UTC · ${fmtN(G.hours[h])} attacks`; summary.records.push({ label: a.lab, value: val + ' UTC' }); }
    } else if (a.o) { col = a.col; val = a.val(a.o.r); name = nm(a.o); sub = a.sub(a.o); summary.records.push({ label: a.lab, value: val, name: a.o.r.name, tag: a.o.r.tag, tied: a.o.tied }); }
    text(c, a.lab, x + 24, yy + 27, font(700, 16), 'rgba(255,255,255,.6)', { ls: 1.4, maxW: 150, shrink: true, min: 11 });
    text(c, val, x + 24, yy + 68, font(800, 44, FC), col, { maxW: 150, shrink: true, min: 26 });
    const tx = x + 24 + 160, tmax = x + BW - 18 - tx;
    text(c, name, tx, yy + 37, font(700, 24), '#fff', { maxW: tmax }); text(c, sub, tx, yy + 62, font(500, 17), 'rgba(255,255,255,.58)', { maxW: tmax });
  }

  // ----- equipment (right column, top) -----
  const EQ_H = 364;
  panel(c, CX, BY, CW, EQ_H, 'rgba(255,255,255,.06)', 'rgba(255,255,255,.16)', 24);
  text(c, 'HERO EQUIPMENT', CX + 22, BY + 38, font(700, 20), GOLD, { ls: 2 });
  if (X.equipment && X.equipment.rows.length) {
    text(c, '% of attacks', CX + CW - 22, BY + 38, font(500, 15), 'rgba(255,255,255,.5)', { align: 'right' });
    X.equipment.rows.forEach((r, i) => { const y = BY + 54 + i * 50;
      icon(c, im(equipIcon(r.name)), CX + 22, y + 3, 40, 40, 9, 'rgba(255,255,255,.1)');
      text(c, r.name, CX + 74, y + 21, font(700, 20), '#fff', { maxW: 190 }); text(c, r.hero || '', CX + 74, y + 40, font(500, 15), 'rgba(255,255,255,.5)', { maxW: 150 });
      text(c, num(r.usage) + '%', CX + CW - 22, y + 24, font(800, 26, FC), '#fff', { align: 'right' });
      const tail = `${r.delta != null ? arrow(r.delta) + '  ' : ''}${r.tripleRate != null ? num(r.tripleRate, 0) + '% 3★' : ''}`;
      text(c, tail, CX + CW - 22, y + 42, font(600, 15), r.delta != null ? arrowCol(r.delta) : 'rgba(255,255,255,.6)', { align: 'right' }); });
    summary.equipment = X.equipment.rows.map((r) => ({ name: r.name, hero: r.hero, usage: +r.usage.toFixed(2), deltaPts: r.delta == null ? null : +r.delta.toFixed(2), tripleRate: r.tripleRate == null ? null : +r.tripleRate, attacks: r.uses }));
  } else soon(CX + 22, BY + 100, CW - 44);

  // ----- 3★ rate by hour (right column, middle) -----
  const HY = BY + EQ_H + GAP, HH = 190;
  panel(c, CX, HY, CW, HH, 'rgba(255,255,255,.06)', 'rgba(255,255,255,.16)', 24);
  text(c, '3★ RATE BY HOUR (UTC)', CX + 22, HY + 36, font(700, 18), GOLD, { ls: 2 });
  const hrs = Array.from({ length: 24 }, (_, i) => (5 + i) % 24), rate3 = hrs.map((h) => (G.hours[h] ? G.hours3[h] / G.hours[h] : 0)), mx = Math.max(0.01, ...rate3);
  const bx0 = CX + 22, bw = (CW - 44) / 24, top = HY + 66, base = HY + HH - 32;
  hrs.forEach((h, i) => { const bh = Math.max(2, ((base - top) * rate3[i]) / mx), isG = h === F.gh; c.fillStyle = isG ? GOLD : 'rgba(139,108,246,.85)'; rr(c, bx0 + i * bw + 1.5, base - bh, bw - 3, bh, 3); c.fill();
    if (i % 3 === 0) text(c, String(h).padStart(2, '0'), bx0 + i * bw + bw / 2, base + 21, font(500, 14), 'rgba(255,255,255,.5)', { align: 'center' });
    if (isG) text(c, Math.round(rate3[i] * 100) + '%', bx0 + i * bw + bw / 2, base - bh - 7, font(700, 16), GOLD, { align: 'center' }); });

  // ----- how attacks ended (right column, bottom) -----
  const SY = HY + HH + GAP, SH = BY + BH - SY;
  panel(c, CX, SY, CW, SH, 'rgba(255,255,255,.06)', 'rgba(255,255,255,.16)', 24);
  text(c, 'HOW ATTACKS ENDED', CX + 22, SY + 34, font(700, 18), GOLD, { ls: 2 });
  const sc = [[3, GREEN], [2, LIME], [1, GOLD], [0, RED]], smax = Math.max(1, ...G.astars);
  sc.forEach(([s, col], i) => { const ry2 = SY + 46 + i * 24, n = G.astars[s], bwid = CW - 44 - 130;
    text(c, s + '★', CX + 22, ry2 + 18, font(700, 18), '#fff'); c.fillStyle = 'rgba(255,255,255,.1)'; rr(c, CX + 62, ry2 + 5, bwid, 13, 6); c.fill();
    c.fillStyle = col; rr(c, CX + 62, ry2 + 5, Math.max(7, (bwid * n) / smax), 13, 6); c.fill();
    text(c, pctOf(n, G.att), CX + CW - 22, ry2 + 18, font(700, 18), '#fff', { align: 'right' }); });

  // ----- footer -----
  text(c, `legendstats.pages.dev · icons by ClashKing`, W / 2, H - 36, font(500, 18), 'rgba(255,255,255,.4)', { align: 'center' });
  summary.army = F.aod ? { name: aodName, players: F.aod.players, attacks: F.aod.uses, tripleRate: F.aod.s3 / F.aod.uses, avgStars: F.aod.st / F.aod.uses, code: aodCode } : null;
  summary.mostUsed = F.pop ? { name: popName, players: F.pop.players, share: A.withCode ? F.pop.players / A.withCode : 0 } : null;
  summary.extrasReady = !!(X.squads && X.equipment && X.trending);   // false = the season stats did not have this day yet (the renderer redraws once they do)
  return summary;
}
window.DayCard = { draw, loadExtras, extrasOf, seasonKeyOf, SIZE };
})();
