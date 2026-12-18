// Shared stat_buffs helpers for the perks and stimms entity extractors.

// Descriptive unit only. BuffSettings.stat_buff_types is load-time dynamic, so
// the *_multiplier suffix is used; every *rending_multiplier there is additive.
export const unitOf = name => /_multiplier$/.test(name) && !/rending_multiplier$/.test(name) ? 'multiplier' : /duration|interval/.test(name) ? 'seconds' : 'ratio';

/**
 * Stat key of a stat_buffs entry. Keys written as stat_buffs.<name> whose enum
 * member is generated at load time (e.g. damage_taken_by_<breed>_multiplier)
 * fall back to the member name: table.enum maps every member to itself, and an
 * absent member would make the Lua table key nil and fail to load.
 */
export function statKey(r, node) {
  const v = r.scalar(node);
  if (typeof v === 'string') return v;
  if (node?.type === 'index' && node.key?.type === 'literal' && typeof node.key.value === 'string' &&
    node.base?.type === 'reference' && ['stat_buffs', 'meta_stat_buffs'].includes(node.base.name)) return node.key.value;
  return undefined;
}
