// Difficulties: the five mission danger levels (DangerSettings.danger_levels).
// Values come only from static Lua reads; unresolved values stay unknown.
import { createSkillResolver } from '../lib/skill-lua.mjs';
import { entityId, entityName, known, unknownValue } from '../lib/entities.mjs';

export const scriptVersion = '1.0.0';
const DANGER = 'scripts/settings/difficulty/danger_settings.lua';
const PLAYER = 'scripts/settings/difficulty/player_difficulty_settings.lua';

/** Read a literal node as an entity value, remembering its source line. */
export function literalValue(r, node, files, unit) {
  const v = r.resolve(node);
  if (v?.type !== 'literal') return unknownValue(v?.reason === 'DYNAMIC_VALUE' ? 'DYNAMIC_VALUE' : 'NOT_FOUND');
  if (v.file && v.line) files.push({ path: v.file, line: v.line });
  return known(v.value, unit);
}
/** Read an array of literals (e.g. per-challenge steps). */
export function literalArray(r, node, files, unit) {
  const t = r.resolve(node);
  if (t?.type !== 'table') return unknownValue('NOT_FOUND');
  const values = t.entries.map(e => r.resolve(e.value));
  if (!values.length || values.some(v => v?.type !== 'literal')) return unknownValue('DYNAMIC_VALUE');
  if (t.file && t.line) files.push({ path: t.file, line: t.line });
  return known(values.map(v => v.value), unit);
}
export function uniqueFiles(files) {
  const seen = new Set();
  return files.filter(f => { const k = f.path + ':' + f.line; if (seen.has(k)) return false; seen.add(k); return true; })
    .sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : a.line - b.line);
}

export async function build({ reader, text, envelope }) {
  const r = createSkillResolver(reader), problems = [], items = [];
  const levels = r.get(r.returned(DANGER), 'danger_levels');
  const wounds = r.get(r.returned(PLAYER), 'archetype_wounds');
  for (const level of r.resolve(levels)?.entries ?? []) {
    const node = level.value, key = r.scalar(r.get(node, 'name'));
    if (typeof key !== 'string') { problems.push({ code: 'NAME_NOT_STATIC', message: 'danger level name 非靜態' }); continue; }
    const files = [], fields = {};
    fields.challenge = literalValue(r, r.get(node, 'challenge'), files, 'level');
    fields.resistance = literalValue(r, r.get(node, 'resistance'), files, 'level');
    fields.difficulty_rating = literalValue(r, r.get(node, 'difficulty'), files, 'level');
    fields.unlock_level = literalValue(r, r.get(node, 'unlocks_at'), files, 'level');
    fields.is_auric = literalValue(r, r.get(node, 'is_auric'), files);
    // archetype_wounds rows are indexed by challenge (1..5).
    const challenge = fields.challenge.value;
    for (const [archetype, field] of [['veteran', 'base_wounds'], ['ogryn', 'ogryn_base_wounds']]) {
      const row = r.resolve(r.get(wounds, archetype));
      const cell = Number.isInteger(challenge) && row?.type === 'table' ? row.entries[challenge - 1]?.value : null;
      fields[field] = cell ? literalValue(r, cell, files, 'count') : unknownValue('NOT_FOUND');
    }
    const name = entityName(text, r.scalar(r.get(node, 'display_name')), key);
    files.unshift({ path: DANGER, line: r.resolve(node).line });
    items.push({ id: entityId('difficulties', key), key, name, source: { commit: envelope.sourceCommit, files: uniqueFiles(files) }, values: { fields } });
  }
  return { items, problems };
}
