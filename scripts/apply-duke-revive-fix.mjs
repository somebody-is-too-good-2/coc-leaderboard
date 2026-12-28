// "Duke Fang Revive Spam" opener: Dragon Duke with the Phoenix pet and Electro Fangs, in an army with 3+ Revive spells.
// It is the last resort before plain spam: it only replaces the 'Spam Opener' fallback, so every other opener is tried first.
// The live site's sources don't have this rule, so sync-site-sources.mjs adds it again on every download.
const NAME = 'Duke Fang Revive Spam';
const RULE = `  // Last resort before plain spam: only when no other opener matched.
  if (openerName === 'Spam Opener') {
    const d = (army.heroes || []).find(h => h.name === 'Dragon Duke');
    const revives = [...(army.spells || []), ...(army.ccSpells || [])].reduce((n, s) => (s.name === 'Revive' ? n + (s.count || 0) : n), 0);
    if (d && d.pet === 'Phoenix' && [d.equip1, d.equip2].includes('Electro Fangs') && revives >= 3) openerName = '${NAME}';
  }

`;
const ANCHOR = '  let finalStrategy = mainCore;';
const SPAM_PARTS = "  'Spam': [['spell', 'Totem']],\n";

export function addDukeReviveOpener(text, file) {
  if (text.includes(`'${NAME}'`)) return text;
  if (text.split(ANCHOR).length !== 2) { console.warn(`${file}: could not place the ${NAME} rule; left unchanged`); return text; }
  return text
    .replace(ANCHOR, () => RULE + ANCHOR)
    .replace(SPAM_PARTS, () => SPAM_PARTS + `  '${NAME}': [['pet', 'Phoenix'], ['equip', 'Electro Fangs'], ['spell', 'Revive']],\n`);
}
