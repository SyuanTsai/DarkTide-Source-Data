// Shared static readers for blightMarks, bossPools and maelstromModifiers.
// Nothing here evaluates Lua. Tables are read from literal constructors and
// anything the readers cannot resolve stays unknown.
import { createHash } from 'node:crypto';
import { createSkillResolver } from '../lib/skill-lua.mjs';
import { findLuaTableAssignment, parseLuaStatic, tokenizeLua } from '../lib/lua-static-reader.mjs';
import { analyzeLuaEffects, luaBlockEnd } from '../lib/lua-effects.mjs';
import { known, unknownValue } from '../lib/entities.mjs';

export const GRUDGE_DIR = 'scripts/settings/boss/grudge_marks/';
export const GRUDGE_SETTINGS = GRUDGE_DIR + 'grudge_marks_settings.lua';
export const GRUDGE_TEMPLATES = GRUDGE_DIR + 'grudge_marks_templates.lua';
export const GRUDGE_CONFIGS = GRUDGE_DIR + 'grudge_marks_configs.lua';
export const GRUDGE_SETTINGS_REQUIRE = 'scripts/settings/boss/grudge_marks/grudge_marks_settings';
/** Sets that make up the regular (non-event) grudge mark registry. */
export const BASE_SETS = Object.freeze(['default', 'not_in_use']);

// Pinned bodies of the small local Lua helpers whose effect we model.
// A changed body is never assumed to keep the same meaning.
export const PINNED = Object.freeze({
  // grudge_marks_templates.lua: appends every template of a required module.
  _extract_grudge_marks_templates: '279032f40a4676ff1c6d78c97928f415bb39f83e8bce10bd5e91204893db4e6b',
  // grudge_marks_settings.lua: copies a required module's buffs into settings.buffs.
  _extract_grudge_marks_settings: '88b11c5fd25eb2df753fa21c058000ca5e152e5f764c072847d0a7104ad34d7f',
  // grudge_marks_settings.lua: builds the applicable breed enum (read-only scan of Breeds).
  _applicable_breed_enum: '41f5d9d4116ff148b4b2fd0cd2049b190cfba0186fbfc9427b6198fe8b8a6fb9',
  // liquid_area_templates.lua: copies each required module's templates by name.
  _add_template_entries: 'dd792cba7c9385fef5b95dcdb51f9adddd5f57679335543f7d558ffde9208615',
  // circumstance_templates.lua: copies each required module's circumstances by name.
  _extract_circumstance_templates: '3e7b88b3602fa7076b9d6b5da2f96997c0bb76cd470dae481206cc603a5cbbed',
  // mutator_templates.lua: copies each required module's mutators by name.
  _extract_mutator_templates: '47913240ddad4ef042ea3c5f5343a34f9b16478b243ef9ae1df9c9569acd5148',
});

/** sha256 of a local function's token stream (whitespace/comments ignored). */
export function localFunctionHash(source, name) {
  const t = tokenizeLua(source);
  for (let i = 0; i < t.length; i++) {
    if (t[i].value === 'local' && t[i + 1]?.value === 'function' && t[i + 2]?.value === name) {
      const end = luaBlockEnd(t, i + 1);
      return createHash('sha256').update(t.slice(i + 1, end + 1).map(x => x.value).join(' ')).digest('hex');
    }
  }
  return null;
}
/** Check a pinned helper; push a problem when it changed or disappeared. */
export function pinned(source, name, file, problems) {
  const hash = localFunctionHash(source, name);
  if (hash === PINNED[name]) return true;
  problems.push({ code: 'HELPER_CHANGED', message: `${file} 的 ${name} 內容與釘選不符（${hash ?? '找不到'}）` });
  return false;
}
/** Literal string arguments of top-level `name("...")` calls, in order. */
export function callPaths(source, name) {
  const t = tokenizeLua(source), out = [];
  for (let i = 0; i < t.length; i++) {
    if (t[i].type === 'keyword' && t[i].value === 'function') { i = luaBlockEnd(t, i); continue; }
    if (t[i].value === name && t[i - 1]?.value !== 'function' && t[i + 1]?.value === '(' && t[i + 2]?.type === 'string' && t[i + 3]?.value === ')') out.push(t[i + 2].value);
  }
  return out;
}

// ---- Uniform views over the two static readers ------------------------------
// view: {kind:'literal', value, file, line} | {kind:'table', rows:[[key, view]], file, line}
//     | {kind:'unknown', reason, expression:boolean}

/** View over a parseLuaStatic node. */
export function staticView(node, file) {
  if (!node) return { kind: 'unknown', reason: 'NOT_FOUND', expression: false };
  if (['number', 'string', 'boolean'].includes(node.type)) return { kind: 'literal', value: node.value, file, line: node.startLine };
  if (node.type === 'nil') return { kind: 'literal', value: null, file, line: node.startLine };
  if (node.type === 'table' && !node.hasUnknownKeys && !node.possibleValues) {
    let index = 0;
    const rows = [];
    for (const e of node.entries) {
      const k = e.key == null ? ++index : (e.resolvedKey ?? e.key);
      const key = typeof k === 'number' ? k : ['string', 'number'].includes(k.type) ? k.value : undefined;
      if (key === undefined) return { kind: 'unknown', reason: 'DYNAMIC_VALUE', expression: false };
      rows.push([key, staticView(e.value, file)]);
    }
    return { kind: 'table', rows, file, line: node.startLine };
  }
  if (node.type === 'reference') return { kind: 'unknown', reason: 'NOT_FOUND', expression: false, ref: node.ref };
  // Unsupported constructs (arithmetic on unbound names, calls) are values the
  // reader could not fold; they stay unknown rather than disappearing.
  const expression = ['binary', 'unary', 'arithmetic', 'unsupported'].includes(node.type);
  return { kind: 'unknown', reason: expression || node.reason === 'DYNAMIC_VALUE' ? 'DYNAMIC_VALUE' : 'NOT_FOUND', expression };
}

/** View over a createSkillResolver node (lazily resolved). */
export function resolverView(r, node) {
  const v = r.resolve(node);
  if (v?.type === 'literal') return { kind: 'literal', value: v.value, file: v.file, line: v.line };
  if (v?.type === 'table') return { kind: 'table', rows: r.entries(v).map(([k, n]) => [k, resolverView(r, n)]), file: v.file, line: v.line };
  const expression = ['binary', 'unary'].includes(node?.type);
  return { kind: 'unknown', reason: expression || v?.reason === 'DYNAMIC_VALUE' ? 'DYNAMIC_VALUE' : 'NOT_FOUND', expression };
}

export const viewGet = (view, ...keys) => {
  for (const k of keys) { if (view?.kind !== 'table') return undefined; view = view.rows.findLast(([key]) => key === k)?.[1]; }
  return view;
};
export const viewKeys = view => view?.kind === 'table' ? [...new Set(view.rows.map(([k]) => k))] : [];

/**
 * Read one literal table constructor `reference = { ... }` with parseLuaStatic.
 * The constructor is re-served at its original line so nodes keep the real
 * line. `pure` names only calls inside the constructor that are known to write
 * nothing (engine constructors, pinned read-only helpers).
 */
export function literalTableView(reader, file, reference, pure = []) {
  if (!reader.exists(file)) return null;
  let table;
  try { table = findLuaTableAssignment(reader.read(file), reference, { filename: file }); } catch { return null; }
  const synthetic = '\n'.repeat(table.startLine - 1) + 'return ' + table.raw + '\n';
  const effects = analyzeLuaEffects(synthetic, { file, pureBindings: new Set(pure) });
  const chunk = parseLuaStatic(synthetic, { filename: file, allowUnsupported: true, staticArithmetic: true, effects });
  if (chunk.moduleDynamic) return { kind: 'unknown', reason: 'DYNAMIC_VALUE', expression: false };
  return staticView(chunk.returned, file);
}

/** A literal view as an entity value; tables of scalars become arrays. */
export function viewValue(view, files, unit) {
  if (view?.kind === 'literal' && view.value !== null) {
    if (view.file && view.line) files.push({ path: view.file, line: view.line });
    return known(view.value, unit);
  }
  if (view?.kind === 'table' && view.rows.length && view.rows.every(([k, v]) => typeof k === 'number' && v.kind === 'literal' && v.value !== null)) {
    if (view.file && view.line) files.push({ path: view.file, line: view.line });
    return known(view.rows.map(([, v]) => v.value), unit);
  }
  return unknownValue(view?.reason === 'DYNAMIC_VALUE' ? 'DYNAMIC_VALUE' : 'NOT_FOUND');
}

// Presentation-only data: colours always; node/vfx/sfx/event names when they are strings.
const SKIP_KEY = /color|^(class|ui|theme_tag)$/;
const SKIP_STRING_KEY = /(^|_)(vfx|sfx|unit|units|node|node_name|particle_name|particle_effect|effect|event|icon|stinger)$|_vfx_|_sfx_/;
const SECONDS = /(^|_)(duration|interval|delay|time|t|life_time|half_life|cooldown|dissolve_in|gap)$|time_until|_interval_/;
const METERS = /(^|_)(radius|distance|distance_range|height|height_difference|depth|size)$|(^|_)(forward|vertical|back|height)_offset$|_distance_|travel_distance/;

/** Descriptive unit from a Lua field name; omitted when unclear. */
export function unitFor(name) {
  if (/multiplier/.test(name)) return 'multiplier';
  if (/(^|_)num_|(^|_)max_(stacks|targets|monsters)$|_counted$/.test(name)) return 'count';
  if (SECONDS.test(name)) return 'seconds';
  if (METERS.test(name)) return 'meters';
  if (/challenge_rating$/.test(name)) return 'level';
  return undefined;
}

const fieldName = (prefix, key) => {
  const seg = String(key).toLowerCase().replace(/[^a-z0-9_]/g, '_');
  return prefix ? `${prefix}_${seg}` : seg;
};

/**
 * Flatten a table view into snake_case fields. Scalars and arrays of scalars
 * become values; nested tables extend the name. Asset paths, colours and node
 * names are presentation data and are skipped. An unresolved arithmetic leaf
 * stays unknown (with a problem); references to other registries (horde
 * compositions, roamer packs, unit lists) are object links and are skipped.
 */
export function flattenView(view, prefix, fields, files, problems, opts = {}) {
  if (view?.kind !== 'table') return;
  const singleArray = view.rows.length === 1 && view.rows[0][0] === 1;
  for (const [key, child] of view.rows) {
    if (typeof key === 'string' && (SKIP_KEY.test(key) || opts.skip?.(key))) continue;
    const name = singleArray && child.kind === 'table' || opts.transparent?.has(key) ? prefix : fieldName(prefix, key);
    if (Object.hasOwn(fields, name) && child.kind !== 'table') { problems?.push({ code: 'DUPLICATE_FIELD', message: `${name} 重複` }); continue; }
    if (child.kind === 'literal') {
      if (child.value === null || typeof child.value === 'string' && (child.value.includes('/') || SKIP_STRING_KEY.test(String(key)))) continue;
      fields[name] = viewValue(child, files, typeof child.value === 'number' ? unitFor(String(key)) : undefined);
    } else if (child.kind === 'table') {
      const scalarArray = child.rows.length && child.rows.every(([k, v]) => typeof k === 'number' && v.kind === 'literal' && v.value !== null);
      if (scalarArray) {
        if (child.rows.some(([, v]) => typeof v.value === 'string' && v.value.includes('/'))) continue;
        fields[name] = viewValue(child, files, typeof child.rows[0][1].value === 'number' ? unitFor(String(key)) : undefined);
      } else flattenView(child, name, fields, files, problems, opts);
    } else if (child.expression) {
      fields[name] = unknownValue(child.reason);
      problems?.push({ code: 'VALUE_NOT_STATIC', message: `${name} 無法靜態解析` });
    }
  }
}

/** `X.key` where X aliases `require(grudge settings).rules.<group>`; returns key or undefined. */
export function enumKeyOf(node, group) {
  if (node?.type !== 'index' || node.key?.type !== 'literal' || typeof node.key.value !== 'string') return undefined;
  let b = node.base;
  const path = [];
  for (let depth = 0; depth < 8 && b; depth++) {
    if (b.type === 'reference') { if (!b.binding) return undefined; b = b.binding; continue; }
    if (b.type === 'index' && b.key?.type === 'literal') { path.unshift(b.key.value); b = b.base; continue; }
    if (b.type === 'call' && b.callee?.type === 'reference' && b.callee.name === 'require' && b.args[0]?.type === 'literal' && b.args[0].value === GRUDGE_SETTINGS_REQUIRE)
      return path.length === 2 && path[0] === 'rules' && path[1] === group ? node.key.value : undefined;
    return undefined;
  }
  return undefined;
}
/** Raw (unresolved) value node of `key` in a resolved table. */
export function rawField(r, table, key) {
  const t = r.resolve(table);
  if (t?.type !== 'table') return undefined;
  for (let i = t.entries.length - 1; i >= 0; i--) {
    const e = t.entries[i];
    if (r.scalar(e.resolvedKey ?? e.key) === key) return e.value;
  }
  return undefined;
}

/**
 * Static grudge mark settings: `settings.rules` and `settings.buffs`.
 * The module itself is dynamic (Quaternion call, local helpers) so the two
 * literal constructors are read on their own. The only later writer is the
 * pinned `_extract_grudge_marks_settings`, which copies other modules' buff
 * keys in; any key it would overwrite is reported and dropped (unknown).
 */
export function readGrudgeSettings(reader, problems) {
  if (!reader.exists(GRUDGE_SETTINGS)) {
    problems.push({ code: 'SETTINGS_NOT_FOUND', message: `找不到 ${GRUDGE_SETTINGS}` });
    return { rules: null, buffs: null, buff: () => undefined };
  }
  const source = reader.read(GRUDGE_SETTINGS);
  const enumPure = pinned(source, '_applicable_breed_enum', GRUDGE_SETTINGS, problems);
  const rules = literalTableView(reader, GRUDGE_SETTINGS, 'settings.rules', enumPure ? ['_applicable_breed_enum'] : []);
  const buffs = literalTableView(reader, GRUDGE_SETTINGS, 'settings.buffs', ['Quaternion.axis_angle']);
  const overwritten = new Set();
  const mergeOk = pinned(source, '_extract_grudge_marks_settings', GRUDGE_SETTINGS, problems);
  const r = createSkillResolver(reader);
  for (const path of callPaths(source, '_extract_grudge_marks_settings')) {
    const keys = r.entries(r.returned(path + '.lua')).map(([k]) => k);
    if (!mergeOk || !keys.length) { for (const k of viewKeys(buffs)) overwritten.add(k); continue; }
    for (const k of keys) if (viewKeys(buffs).includes(k)) overwritten.add(k);
  }
  for (const k of overwritten) problems.push({ code: 'OVERWRITTEN_AT_RUNTIME', message: `settings.buffs.${k} 會被後續模組覆寫` });
  const buff = name => overwritten.has(name) ? { kind: 'unknown', reason: 'DYNAMIC_VALUE', expression: false } : viewGet(buffs, name);
  return { rules, buffs, buff };
}

/**
 * Registered grudge mark templates in registration order: the literal paths
 * passed to the pinned `_extract_grudge_marks_templates` helper.
 * Returns [{r, node, raw(key), set, file, line}] using raw enum keys.
 */
export function readGrudgeTemplates(reader, problems) {
  if (!reader.exists(GRUDGE_TEMPLATES)) { problems.push({ code: 'TEMPLATES_NOT_FOUND', message: `找不到 ${GRUDGE_TEMPLATES}` }); return []; }
  const source = reader.read(GRUDGE_TEMPLATES);
  pinned(source, '_extract_grudge_marks_templates', GRUDGE_TEMPLATES, problems);
  const r = createSkillResolver(reader), out = [];
  for (const path of callPaths(source, '_extract_grudge_marks_templates')) {
    const file = path + '.lua', list = r.returned(file);
    if (r.resolve(list)?.type !== 'table') { problems.push({ code: 'TEMPLATES_NOT_STATIC', message: `${file} 非靜態` }); continue; }
    for (const [, node] of r.entries(list)) {
      const t = r.resolve(node), raw = key => rawField(r, t, key);
      out.push({ r, node: t, raw, file, line: t?.line, set: enumKeyOf(raw('set'), 'set'), name: r.scalar(r.get(t, 'name')) });
    }
  }
  return out;
}
