// Enemies: hostile breeds registered in scripts/settings/breed/breeds.lua.
// Selection (all read from Lua): every _create_breed_entry(path) registration
// whose breed_type is not a player or companion type, and whose registry name
// (breed_data.name) equals the file's own `breed_name` identity. A breed file
// that registers under another name while its lookups use a different
// breed_name (e.g. a mutator variant reusing chaos_hound's lookups) is a
// variant of that breed, not a separate enemy.
// Values come only from static Lua reads; unresolved values stay unknown.
import { createHash } from 'node:crypto';
import { createSkillResolver } from '../lib/skill-lua.mjs';
import { entityId, entityName, known, unknownValue } from '../lib/entities.mjs';
import { literalArray, uniqueFiles } from './difficulties.mjs';

export const scriptVersion = '1.0.0';
export const BREEDS = 'scripts/settings/breed/breeds.lua';
export const DIFFICULTY = 'scripts/settings/difficulty/minion_difficulty_settings.lua';
/** Breed types that are not enemies (read as strings from BreedSettings.types). */
export const EXCLUDED_BREED_TYPES = Object.freeze(['player', 'companion']);

// Health-step helpers in minion_difficulty_settings.lua. Each helper body is
// pinned by sha256 of its exact source text (LF line endings). The multipliers
// are then read from that pinned body; any change makes health unknown.
export const HEALTH_HELPERS = Object.freeze({
  _monster_health_steps: 'fa01b9f48bb24bc9df121c18a57511aad61024260d57a75520b541128a428204',
  _roamer_health_steps: '07355efd08b15897db1d89e0de7968b43de7c98772b6d2c18c8e3c587b4986f6',
  _horde_health_steps: '57ee2274b1887ec55edfbd7bf98f5b62d5e20b4c396999bf6ce8f59ba40aa6f7',
  _special_health_steps: 'b3d23d6bd4d01ff3201d4ff29d542edffcd77479536a4fb2d9909642f182a479',
  _elite_health_steps: 'a1a458970106a77598286caf50ea530c9e8e12e85fb930f567dc389d71d8d2d8',
});

const sha256 = s => createHash('sha256').update(s).digest('hex');
const lineAt = (source, index) => source.slice(0, index).split('\n').length;
const round = v => Number(v.toPrecision(12));
const fieldKey = s => String(s).toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '');

/**
 * Locate a top-level `local function name(param)` in a file and return its
 * exact text, line and parameter, or null when it is absent or defined/assigned
 * more than once (shadowing would make the pinned body unreliable).
 */
export function localFunction(reader, file, name) {
  const source = reader.read(file).replace(/\r\n/g, '\n');
  const re = new RegExp(`^local function ${name}\\(([^)]*)\\)\\n[\\s\\S]*?^end$`, 'gm');
  const defs = [...source.matchAll(re)];
  const writes = source.match(new RegExp(`(^|[^\\w.])${name}\\s*=[^=]`, 'g')) ?? [];
  if (defs.length !== 1 || writes.length) return null;
  return { text: defs[0][0], param: defs[0][1].trim(), line: lineAt(source, defs[0].index) };
}

/**
 * Evaluate `helper(<literal>)` for a pinned health-step helper. The body must
 * hash to the pinned value and consist only of `param * <number>` entries.
 */
export function pinnedSteps(reader, file, name, arg, pins = HEALTH_HELPERS) {
  if (!Object.hasOwn(pins, name)) return { reason: 'FUNCTION_GENERATED', problem: `未釘選的 helper ${name}` };
  const fn = localFunction(reader, file, name);
  if (!fn) return { reason: 'NOT_FOUND', problem: `找不到唯一的 helper ${name}` };
  if (sha256(fn.text) !== pins[name]) return { reason: 'FUNCTION_GENERATED', problem: `helper ${name} 內容已變更（sha256 不符）` };
  const body = /\{\n([\s\S]*?)\n\t\}/.exec(fn.text)?.[1] ?? '';
  const rows = body.split('\n').map(l => l.trim()).filter(Boolean);
  const factors = rows.map(l => new RegExp(`^${fn.param} \\* ([0-9]+(?:\\.[0-9]+)?),$`).exec(l)?.[1]);
  if (!factors.length || factors.some(f => f === undefined)) return { reason: 'FUNCTION_GENERATED', problem: `helper ${name} 無法靜態解讀` };
  if (typeof arg !== 'number') return { reason: 'DYNAMIC_VALUE', problem: `helper ${name} 參數非靜態` };
  return { value: factors.map(f => round(arg * Number(f))), line: fn.line };
}

/** Read breed_data.<key>, citing the line where the breed file assigns it. */
function own(r, table, key, files, unit) {
  const raw = r.field(r.resolve(table), key);
  if (raw === undefined) return undefined;
  const v = r.resolve(raw);
  if (raw?.file?.startsWith('scripts/') && raw.line) files.push({ path: raw.file, line: raw.line });
  if (v?.type === 'literal') return known(typeof v.value === 'number' ? round(v.value) : v.value, unit);
  if (v?.type === 'table') return literalArray(r, v, files, unit);
  return unknownValue(v?.reason === 'DYNAMIC_VALUE' ? 'DYNAMIC_VALUE' : 'NOT_FOUND');
}
/** Flatten a `{[enum_key] = literal}` table into prefixed fields. */
function flatTable(r, table, files, prefix, suffix, unit, fields) {
  const t = r.resolve(table);
  if (t?.type !== 'table') return;
  if (t.file?.startsWith('scripts/') && t.line) files.push({ path: t.file, line: t.line });
  for (const [k, node] of r.entries(t)) {
    const name = fieldKey(`${prefix}${k}${suffix}`), v = r.resolve(node);
    fields[name] = v?.type === 'literal' ? known(typeof v.value === 'number' ? round(v.value) : v.value, unit) : unknownValue('DYNAMIC_VALUE');
  }
}

/** Registry entries (path, breed file) in source order, from _create_breed_entry calls. */
export function registryEntries(r, reader, problems) {
  const source = reader.read(BREEDS);
  // Registry key is breed_data.name (pinned shape of _create_breed_entry).
  if (!/local breed_name = breed_data\.name\b/.test(source) || !/breeds\[breed_name\] = breed_data\b/.test(source))
    problems.push({ code: 'REGISTRY_SHAPE_CHANGED', message: 'breeds.lua 不再以 breed_data.name 作為註冊鍵' });
  const out = [];
  for (const c of r.load(BREEDS).calls ?? []) {
    if (c.callee?.type !== 'reference' || c.callee.name !== '_create_breed_entry') continue;
    const path = r.scalar(c.args?.[0]);
    if (typeof path !== 'string') { problems.push({ code: 'REGISTRY_PATH_NOT_STATIC', message: `breeds.lua 第 ${c.line} 行註冊路徑非靜態` }); continue; }
    out.push({ file: `${path}.lua`, line: c.line });
  }
  return out;
}

/** Apply the selection rule to one registered breed file. */
export function selectBreed(r, entry) {
  const data = r.returned(entry.file);
  if (data?.type !== 'table') return { selected: false, reason: 'breed data 非靜態' };
  const name = r.scalar(r.get(data, 'name')), type = r.scalar(r.get(data, 'breed_type'));
  const identity = r.scalar(r.load(entry.file).env?.get('breed_name'));
  if (typeof name !== 'string') return { selected: false, reason: 'name 非靜態' };
  if (typeof type !== 'string') return { selected: false, name, reason: 'breed_type 非靜態' };
  if (EXCLUDED_BREED_TYPES.includes(type)) return { selected: false, name, reason: `breed_type ${type}` };
  if (identity !== name) return { selected: false, name, reason: `variant of ${identity ?? '?'}` };
  return { selected: true, name, type, data };
}

function healthField(r, reader, name, files, problems) {
  const table = r.get(r.returned(DIFFICULTY), 'health');
  const raw = r.field(table, name);
  if (raw === undefined) return unknownValue('NOT_FOUND');
  if (raw.file?.startsWith('scripts/') && raw.line) files.push({ path: raw.file, line: raw.line });
  if (raw.type === 'call' && raw.callee?.type === 'reference') {
    const helper = raw.callee.name, arg = raw.args?.length === 1 ? r.scalar(raw.args[0]) : undefined;
    const out = pinnedSteps(reader, DIFFICULTY, helper, arg);
    if (out.problem) { problems.push({ code: 'HEALTH_HELPER_UNPINNED', message: `${name}：${out.problem}` }); return unknownValue(out.reason); }
    files.push({ path: DIFFICULTY, line: out.line });
    return known(out.value, 'points');
  }
  return literalArray(r, raw, files, 'points');
}

export async function build({ reader, text, envelope }) {
  const r = createSkillResolver(reader), problems = [], items = [];
  for (const entry of registryEntries(r, reader, problems)) {
    const sel = selectBreed(r, entry);
    if (!sel.selected) continue;
    const { name: key, data } = sel, files = [{ path: BREEDS, line: entry.line }], fields = {};
    const t = r.resolve(data);
    if (t.line) files.push({ path: entry.file, line: t.line });
    fields.breed_type = own(r, data, 'breed_type', files);
    fields.health = healthField(r, reader, key, files, problems);
    fields.armor_type = own(r, data, 'armor_type', files) ?? unknownValue('NOT_FOUND');
    fields.hit_mass = own(r, data, 'hit_mass', files) ?? unknownValue('NOT_FOUND');
    const optional = [['is_boss'], ['is_untargetable'], ['stagger_resistance', 'multiplier'], ['explosion_power_multiplier', 'multiplier'],
      ['clamp_health_percent_damage', 'ratio'], ['boss_health_bar_disabled'], ['trigger_boss_health_bar_on_aggro'], ['trigger_boss_health_bar_on_damaged'],
      ['toughness_armor_type']];
    for (const [k, unit] of optional) { const v = own(r, data, k, files, unit); if (v) fields[k] = v; }
    const tags = r.resolve(r.field(t, 'tags'));
    if (tags?.type === 'table') {
      files.push({ path: tags.file, line: tags.line });
      const names = r.entries(tags).filter(([, v]) => r.scalar(v) === true).map(([k]) => k).sort();
      fields.tags = names.length && !tags.hasUnknownKeys ? known(names) : unknownValue('DYNAMIC_VALUE');
    }
    flatTable(r, r.field(t, 'hitzone_armor_override'), files, '', '_armor_override', undefined, fields);
    flatTable(r, r.field(t, 'hit_zone_weakspot_types'), files, '', '_weakspot_type', undefined, fields);
    flatTable(r, r.field(t, 'dot_damage_multiplier'), files, '', '_dot_damage_multiplier', 'multiplier', fields);
    const zones = r.resolve(r.field(t, 'hitzone_damage_multiplier'));
    if (zones?.type === 'table') for (const [attack, table] of r.entries(zones))
      flatTable(r, table, files, `${attack}_`, '_damage_multiplier', 'multiplier', fields);
    const toughness = r.resolve(r.field(t, 'toughness_template'));
    if (toughness?.type === 'table') {
      fields.shield_max = literalArray(r, r.field(toughness, 'max'), files, 'points');
      fields.shield_max_hit_percent = literalArray(r, r.field(toughness, 'max_hit_percent'), files, 'ratio');
      const depleted = r.resolve(r.field(toughness, 'start_depleted'));
      if (depleted?.type === 'literal') fields.shield_start_depleted = known(depleted.value);
    } else if (r.field(t, 'toughness_template') !== undefined) fields.shield_max = unknownValue('DYNAMIC_VALUE');
    const name = entityName(text, r.scalar(r.get(data, 'display_name')), key);
    items.push({ id: entityId('enemies', key), key, name, source: { commit: envelope.sourceCommit, files: uniqueFiles(files.filter(f => f.path?.startsWith('scripts/') && Number.isInteger(f.line) && f.line > 0)) }, values: { fields } });
  }
  return { items, problems };
}
