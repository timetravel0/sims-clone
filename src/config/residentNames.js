/**
 * Names offered to founders whose name the player leaves blank.
 *
 * Kept apart from the names newborns and visitors get (PopulationSystem,
 * defaultPopulation), so two people in one story are not called the same.
 */
export const RESIDENT_NAMES = {
  male:   ['Hugo', 'Oscar', 'Felix', 'Jonah', 'Marco', 'Arlo', 'Dario', 'Silas', 'Bruno', 'Milo', 'Emil', 'Tom'],
  female: ['Greta', 'Clara', 'Elsa', 'June', 'Livia', 'Maya', 'Tess', 'Ines', 'Flora', 'Hazel', 'Ruth', 'Anna'],
  other:  ['Robin', 'Sasha', 'Quinn', 'Remy', 'Jules', 'Noor', 'Ari', 'Wren', 'Sage', 'Rowan', 'Billie', 'Juno'],
};

/** A random name for this gender that nobody in `taken` already has. */
export function suggestName(gender, taken = [], random = Math.random) {
  const g = String(gender ?? '').toLowerCase();
  const pool = /female|♀/.test(g) ? RESIDENT_NAMES.female : /male|♂/.test(g) ? RESIDENT_NAMES.male : RESIDENT_NAMES.other;
  const used = new Set(taken.map(n => String(n).trim().toLowerCase()));
  const free = pool.filter(n => !used.has(n.toLowerCase()));
  const from = free.length ? free : pool;
  return from[Math.floor(random() * from.length)];
}
