#!/usr/bin/env node
// LaLo family fix for the Legend website's army grouping (stats.js, season.js).
//
// Why: stats.js groups every player's army by the "core" name that deduceStrategyName picks (armyFamilyKey(cls.core)). That name is chosen
// by the first matching rule, so ONE kind of army ends up in several families purely by accident of the rules:
//   * Lava Hound / Ice Hound + Balloons            -> "LaLo Precision Dive"        (family:lalo)
//   * Balloons, but no hound                       -> "Balloon Smash"              (its own family)
//   * LaLo with a Revive spell (or a Super Yeti)   -> "Super Yeti Revive"          (the rule runs before the LaLo rules)
//   * LaLo with 1-4 Dragons                        -> "Hydra Air Smash"
//   * Fireball / Rocket Balloon builds             -> "Rocket Balloon Snipe" / "Fireball Rocketballoons"
// The recap image and the site NAME all of those "LaLo" (balloons >= 15 = LaLo, see installStrategyLabeler in
// site-compute/precompute-site-stats.mjs) but counted them separately, so "Army of the day: LaLo" showed only the one small family
// (125 players on 2026-12-03) while ~3,500 players actually brought a LaLo. This groups them the way they are named.
//
// Rule (same as the labeller): Balloons + Rocket Balloons >= 15 (Squads expanded) = family:lalo, except the Fireball + Super Minions +
// Rocket Balloons army (Norman), which only brings 7-9 Rocket Balloons and stays what the classifier says.
//
// Usage:   node apply-lalo-fix.mjs [dir-with-stats.js-season.js]     (default: current dir)
// Run it AFTER apply-squad-fix.mjs (it needs expandSquads). Safe to run twice: files that already contain the fix are skipped.
// The website's own copy (the private repo behind legendstats.pages.dev) needs the same change, otherwise the live page keeps the old grouping.
//
// This script also runs apply-pekka-titan-fix.mjs at the end (see the bottom), so the workflows that already call this file pick it up.

import fs from 'node:fs';
import path from 'node:path';

const dir = path.resolve(process.argv[2] || '.');
const MARK = 'armyGroupOf';
const OLD_GROUP = 'group: armyFamilyKey(cls.core),';
const NEW_GROUP = 'group: armyGroupOf(code, cls),';
const BEFORE = 'function infoOf(code) {';

const HELPER = `// ---- LaLo family fix: a balloon-heavy army is ONE family, however the classifier happened to name its core ----
// Keep in sync with installStrategyLabeler (site-compute/precompute-site-stats.mjs) so the name and the grouping never disagree.
const LALO_MIN_BALLOONS = 15;
function armyGroupOf(code, cls) {
  try {
    let balloons = 0, superMinions = 0;
    for (const [id, n] of expandSquads(armyCounts(secOf(code, /u([\\dx-]*)/)))) {
      if (isSiegeId(id)) continue;
      const nm = (ARMY_IDS.troop[id] || [])[0];
      if (nm === 'Balloon' || nm === 'Rocket Balloon') balloons += n;
      if (nm === 'Super Minion') superMinions += n;
    }
    const raw = (cls && cls.strategy) || '';
    if (balloons >= LALO_MIN_BALLOONS && !(raw.includes('Super Minion') && raw.includes('Rocket Balloons'))) return 'family:lalo';
    // Fireball Super Minions is its own army. Without this it lands in "rocket balloons", which is shown as LaLo.
    if (superMinions > 0 && armyFamilyKey(cls && cls.core) === 'family:rocket balloons') return 'family:fireball super minions';
  } catch { /* fall through to the classifier's family */ }
  return armyFamilyKey(cls && cls.core);
}
`;

let failed = false;
for (const file of ['stats.js', 'season.js']) {
  const f = path.join(dir, file);
  if (!fs.existsSync(f)) { console.log(`${file}: not found, skipped`); continue; }
  const text = fs.readFileSync(f, 'utf8');
  if (text.includes(MARK + '(code, cls)')) { console.log(`${file}: already patched`); continue; }
  if (!text.includes('expandSquads')) { console.error(`${file}: run apply-squad-fix.mjs first (expandSquads is missing)`); failed = true; continue; }
  if (text.split(OLD_GROUP).length !== 2 || text.split(BEFORE).length !== 2) { console.error(`${file}: expected lines not found exactly once; not patched`); failed = true; continue; }
  fs.writeFileSync(f, text.replace(BEFORE, HELPER + BEFORE).replace(OLD_GROUP, NEW_GROUP));
  console.log(`${file}: patched (LaLo family grouping)`);
}
if (failed) process.exit(1);

// P.E.K.K.A Titan fix (armies were being named "Super Yetis"); reads the same directory argument from process.argv.
await import('./apply-pekka-titan-fix.mjs');

// King Charge (Blizzard Axe) = King + Angry Jelly + Blizzard Axe (the site still asks for Stick Horse + 3 Invisibility).
await import('./apply-king-charge-fix.mjs');
