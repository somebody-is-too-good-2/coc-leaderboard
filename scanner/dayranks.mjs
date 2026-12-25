// Global offense / defense rankings for one Legend I day, built from the battle logs.
// Offense: most trophies won on attack (tie: fewer attacks used).
// Defense: lowest average trophies lost per defense (tie: more defenses taken).
// players[tag] = [offRank, offTrophies, attacks, defRank, defLost, defenses]; a rank is 0 if there are no battles.
export function dayRanks(day, gain) {
  const rows = Object.entries(day.players).map(([tag, p]) => ({
    tag,
    off: p.attacks.reduce((n, h) => n + gain(h.stars, h.destruction), 0), a: p.attacks.length,
    lost: p.defenses.reduce((n, h) => n + gain(h.stars, h.destruction), 0), d: p.defenses.length,
    offRank: 0, defRank: 0,
  }));
  const rank = (list, cmp, key) => list.sort(cmp).forEach((r, i) => {
    r[key] = i && cmp(r, list[i - 1]) === 0 ? list[i - 1][key] : i + 1;
  });
  const off = rows.filter(r => r.a), def = rows.filter(r => r.d);
  rank(off, (x, y) => y.off - x.off || x.a - y.a, 'offRank');
  rank(def, (x, y) => x.lost / x.d - y.lost / y.d || y.d - x.d, 'defRank');
  return {
    date: day.date, dayStart: day.dayStart, generatedAt: day.generatedAt,
    offensePlayers: off.length, defensePlayers: def.length,
    players: Object.fromEntries(rows.map(r => [r.tag, [r.offRank, r.off, r.a, r.defRank, r.lost, r.d]])),
  };
}
