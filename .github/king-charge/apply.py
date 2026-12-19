import os, sys

EDITS_ICE = [
    ('iceBlockCount >= 3;', 'iceBlockCount >= 2;'),
    ('with at least 3 Ice Blocks', 'with at least 2 Ice Blocks'),
]
KING_LOOKUP = ("  const duke = (army.heroes || []).find(h => h.name === 'Dragon Duke');\n",
               "  const duke = (army.heroes || []).find(h => h.name === 'Dragon Duke');\n  const king = (army.heroes || []).find(h => h.name === 'Barbarian King');\n")
KING_GEAR = ("  const dukeGear = heroGear(duke);\n", "  const dukeGear = heroGear(duke);\n  const kingGear = heroGear(king);\n")
Q_COMMENT = "  // Monolith Arrow on the queen, paired with one of the three pets that\n"
KING_COND = ("  // King Charge (Blizzard Axe): Barbarian King with Blizzard Axe + Stick Horse and the Angry Jelly pet, backed by\n"
             "  // 3+ Invisibility spells (main + clan castle).\n"
             "  const hasKingCharge = king && king.pet === 'Angry Jelly' && kingGear.has('Blizzard Axe') && kingGear.has('Stick Horse') && invisCount >= 3;\n")
CHAIN = ("  else if (hasQueenCharge) openerName = 'Queen Charge';\n",
         "  else if (hasKingCharge) openerName = 'King Charge (Blizzard Axe)';\n  else if (hasQueenCharge) openerName = 'Queen Charge';\n")
PARTS = ("  'Queen Charge': [['equip', 'Monolith Arrow'], ['pet', '@queen']],\n",
         "  'Queen Charge': [['equip', 'Monolith Arrow'], ['pet', '@queen']],\n"
         "  'King Charge (Blizzard Axe)': [['equip', 'Blizzard Axe'], ['pet', 'Angry Jelly'], ['equip', 'Stick Horse'], ['spell', 'Invisibility']],\n")

def sub1(s, old, new, label, path):
    assert s.count(old) == 1, f'{path}: {label}: anchor found {s.count(old)} times'
    return s.replace(old, new)

candidates = []
for root, dirs, files in os.walk('.'):
    dirs[:] = [d for d in dirs if d not in ('.git', 'node_modules', 'battlelogs')]
    for f in files:
        if f.endswith(('.js', '.mjs', '.html')):
            candidates.append(os.path.join(root, f))

patched = []
for path in sorted(candidates):
    try:
        s = open(path, encoding='utf-8').read()
    except Exception:
        continue
    if 'function deduceStrategyName' not in s or 'hasKingCharge' in s:
        continue
    for old, new in EDITS_ICE:
        if s.count(old) == 1:
            s = s.replace(old, new)
    s = sub1(s, *KING_LOOKUP, 'king lookup', path)
    s = sub1(s, *KING_GEAR, 'king gear', path)
    s = sub1(s, Q_COMMENT, KING_COND + Q_COMMENT, 'king condition', path)
    s = sub1(s, *CHAIN, 'opener chain', path)
    if s.count(PARTS[0]) == 1:
        s = s.replace(*PARTS)
    open(path, 'w', encoding='utf-8').write(s)
    patched.append(path)
    print('patched', path)

# Files that only hold OPENER_PARTS (icon table) without their own classifier.
for path in sorted(candidates):
    if path in patched:
        continue
    try:
        s = open(path, encoding='utf-8').read()
    except Exception:
        continue
    if "'Queen Charge': [['equip', 'Monolith Arrow']" in s and "'King Charge (Blizzard Axe)'" not in s and s.count(PARTS[0]) == 1:
        open(path, 'w', encoding='utf-8').write(s.replace(*PARTS))
        patched.append(path)
        print('patched icons only', path)

open('.github/king-charge/patched.txt', 'w').write('\n'.join(patched))
assert patched, 'no file contained the classifier'
