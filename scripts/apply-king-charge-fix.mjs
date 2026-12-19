#!/usr/bin/env node
// King Charge (Blizzard Axe) fix for the Legend website's army classification (stats.js, season.js).
//
// Why: the site's deduceStrategyName names the opener "King Charge (Blizzard Axe)" only when the Barbarian King has the Blizzard Axe AND
// the Stick Horse AND the Angry Jelly pet AND 3+ Invisibility spells. The opener is the King, the Angry Jelly and the Blizzard Axe; the
// Stick Horse and the Invisibility count are not part of it, so most King Charge armies were filed under another opener.
//
// Fix (same as the bot's wararmies.js): hasKingCharge = Barbarian King + Angry Jelly pet + Blizzard Axe. The opener icons lose the
// Stick Horse and Invisibility parts to match.
//
// Usage:   node apply-king-charge-fix.mjs [dir-with-stats.js-season.js]     (default: current dir)
// Safe to run twice. A file that has no King Charge rule is skipped (nothing to fix); a file whose rule is not found exactly once is
// reported and not written. Run by apply-lalo-fix.mjs (which every workflow already calls), after apply-squad-fix.mjs.

import fs from 'node:fs';
import path from 'node:path';

const dir = path.resolve(process.argv[2] || '.');
const NEW_RULE = "const hasKingCharge = !!(king && king.pet === 'Angry Jelly' && kingGear.has('Blizzard Axe'));";
const RULE_RE = /const hasKingCharge = [^\n]*;/g;
const OLD_PARTS = "'King Charge (Blizzard Axe)': [['equip', 'Blizzard Axe'], ['pet', 'Angry Jelly'], ['equip', 'Stick Horse'], ['spell', 'Invisibility']],";
const NEW_PARTS = "'King Charge (Blizzard Axe)': [['equip', 'Blizzard Axe'], ['pet', 'Angry Jelly']],";

let failed = false;
for (const file of ['stats.js', 'season.js']) {
  const f = path.join(dir, file);
  if (!fs.existsSync(f)) { console.log(`${file}: not found, skipped`); continue; }
  let text = fs.readFileSync(f, 'utf8');
  const found = text.match(RULE_RE) || [];
  if (found.length === 0) { console.log(`${file}: no King Charge rule, skipped`); continue; }
  if (found.length !== 1) { console.error(`${file}: King Charge rule found ${found.length} times; not patched`); failed = true; continue; }
  const before = text;
  text = text.replace(RULE_RE, () => NEW_RULE).split(OLD_PARTS).join(NEW_PARTS);
  if (text === before) { console.log(`${file}: already patched`); continue; }
  fs.writeFileSync(f, text);
  console.log(`${file}: patched (King Charge = King + Angry Jelly + Blizzard Axe)`);
}
if (failed) process.exit(1);
