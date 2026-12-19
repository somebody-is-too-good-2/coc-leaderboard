#!/usr/bin/env node
// P.E.K.K.A Titan fix for the Legend website's army classification (stats.js, season.js).
//
// Why: deduceStrategyName (a copy of wararmies.js) has this late rule:
//     else if (troops.has('Super Yeti') || spells.has('Revive')) mainCore = 'Super Yeti Revive';
// so ANY army that carries a Revive spell and was not caught by an earlier rule is named "Super Yeti Revive", and armyFamilyKey turns that
// core into family:super yetis. P.E.K.K.A Titan Squad armies (squad 204 = 1 P.E.K.K.A + 1 Electro Titan, expanded by apply-squad-fix) have
// no earlier rule, so they landed in "Super Yetis" and became the most used army in /legendstats.
//
// Fix (same as the bot's wararmies.js):
//   1. "Pekka Titan Smash": 3 or more P.E.K.K.A and 3 or more Electro Titans (squads expanded). Checked before the Super Yeti rules.
//      (Was "more than 3": 3-squad builds fell through to "Electro Titan Smash" / "P.E.K.K.A Smash". A file patched with the old rule is upgraded.)
//   2. Super Yeti Revive now needs an actual Super Yeti; a Revive spell alone no longer makes an army a Super Yeti army.
//
// Usage:   node apply-pekka-titan-fix.mjs [dir-with-stats.js-season.js]     (default: current dir)
// Run it AFTER apply-squad-fix.mjs. Safe to run twice. A file whose rules are not found is reported and skipped (never half-written).
// The website's own copy (the private repo behind legendstats.pages.dev) needs the same change for the live page.

import fs from 'node:fs';
import path from 'node:path';

const dir = path.resolve(process.argv[2] || '.');
const MARK = 'Pekka Titan Smash';
const YETI_RULE = "else if (superYetiCount >= 5) mainCore = 'Super Yeti Revive';";
const OLD_PEKKA_COND = "(troopsMain.find(t => t.name === 'P.E.K.K.A')?.count || 0) > 3 && (troopsMain.find(t => t.name === 'Electro Titan')?.count || 0) > 3";
const NEW_PEKKA_COND = "(troopsMain.find(t => t.name === 'P.E.K.K.A')?.count || 0) >= 3 && (troopsMain.find(t => t.name === 'Electro Titan')?.count || 0) >= 3";
const PEKKA_RULE = "else if (" + NEW_PEKKA_COND + ") mainCore = 'Pekka Titan Smash';\n  ";
const OLD_REVIVE = "else if (troops.has('Super Yeti') || spells.has('Revive')) mainCore = 'Super Yeti Revive';";
const NEW_REVIVE = "else if (troops.has('Super Yeti')) mainCore = 'Super Yeti Revive';";

let failed = false;
for (const file of ['stats.js', 'season.js']) {
  const f = path.join(dir, file);
  if (!fs.existsSync(f)) { console.log(`${file}: not found, skipped`); continue; }
  let text = fs.readFileSync(f, 'utf8');
  if (text.includes(OLD_PEKKA_COND)) { fs.writeFileSync(f, text.split(OLD_PEKKA_COND).join(NEW_PEKKA_COND)); console.log(`${file}: upgraded Pekka Titan Smash rule to 3+ squads`); continue; }
  if (text.includes(MARK)) { console.log(`${file}: already patched`); continue; }
  if (!text.includes('deduceStrategyName')) { console.log(`${file}: no deduceStrategyName, skipped`); continue; }
  if (text.split(YETI_RULE).length !== 2 || text.split(OLD_REVIVE).length !== 2) {
    console.error(`${file}: expected rules not found exactly once; not patched`); failed = true; continue;
  }
  text = text.replace(YETI_RULE, () => PEKKA_RULE + YETI_RULE).replace(OLD_REVIVE, () => NEW_REVIVE);
  fs.writeFileSync(f, text);
  console.log(`${file}: patched (Pekka Titan Smash + Super Yeti needs a real Super Yeti)`);
}
if (failed) process.exit(1);
