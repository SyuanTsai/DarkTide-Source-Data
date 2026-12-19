// Maelstrom modifiers: the flash (Maelstrom) circumstances flash_mission_NN
// and high_flash_mission_NN registered by circumstance_templates.lua, with the
// static parameters of each mutator they enable, the mutator buffs' stat
// values, the Maelstrom grudge mark configs and the darkness/ventilation LOS
// distances and detection radius multipliers. Values come only from static
// Lua reads; unresolved values stay unknown.
import { createSkillResolver } from '../lib/skill-lua.mjs';
import { entityId, entityName, entityOfficial, known, unknownValue } from '../lib/entities.mjs';
import { literalValue, uniqueFiles } from './difficulties.mjs';
import { tokenizeLua } from '../lib/lua-static-reader.mjs';
import { GRUDGE_CONFIGS, callPaths, flattenView, literalTableView, pinned, resolverView, viewGet, viewKeys, viewValue } from './grudge-static.mjs';

export const scriptVersion = '1.1.0';
const CIRCUMSTANCES = 'scripts/settings/circumstance/circumstance_templates.lua';
const FLASH = 'scripts/settings/circumstance/templates/flash_mission_circumstance_template.lua';
const MUTATORS = 'scripts/settings/mutator/mutator_templates.lua';
const MUTATOR_BUFFS = 'scripts/settings/buff/mutator_buff_templates.lua';
const PERCEPTION = 'scripts/extension_systems/perception/minion_perception_extension.lua';
const TARGET_SELECTION = 'scripts/utilities/minion_target_selection.lua';
const MISSION_OVERRIDES = 'scripts/settings/circumstance/mission_overrides';
/** Selection: the regular and high-intensity Maelstrom flash circumstances. */
/** Container keys that only group parameters; they do not extend field names. */
const WRAPPERS = new Set(['init_modify_pacing', 'modify_pacing', 'specials_monster_spawn_config', 'random_spawn_buff_templates', 'gas_settings', 'trickle_horde_templates']);
export const FLASH_KEY = /^(high_)?flash_mission_[0-9]+$/;

/** name -> {r, node} for a pinned `_extract_*(path)` registry (later paths win). */
function registry(reader, file, helper, problems) {
  const r = createSkillResolver(reader), out = new Map();
  if (!reader.exists(file)) { problems.push({ code: 'REGISTRY_NOT_FOUND', message: `找不到 ${file}` }); return out; }
  if (!pinned(reader.read(file), helper, file, problems)) return out;
  const source = reader.read(file);
  for (const path of callPaths(source, helper)) {
    const table = r.returned(path + '.lua');
    if (r.resolve(table)?.type !== 'table') { problems.push({ code: 'REGISTRY_NOT_STATIC', message: `${path}.lua 非靜態` }); continue; }
    for (const [name, node] of r.entries(table)) out.set(name, { r, node, file: path + '.lua' });
  }
  return out;
}

/**
 * Override names for a circumstance's mission_overrides: `MissionOverrides.x`
 * or a single-assignment local `local v = MissionOverrides.merge("a", ...)`.
 * Only names are read; MissionOverrides itself is not evaluated.
 */
function overrideNames(source, view) {
  const t = tokenizeLua(source);
  const required = t.some((x, i) => x.value === 'MissionOverrides' && t[i - 1]?.value === 'local' && t[i + 1]?.value === '=' && t[i + 2]?.value === 'require' && t[i + 4]?.value === MISSION_OVERRIDES);
  const m = /^MissionOverrides\.([a-z0-9_]+)$/.exec(view?.ref ?? '');
  if (required && m) return [m[1]];
  if (!required || !/^[a-z_][a-z0-9_]*$/.test(view?.ref ?? '')) return null;
  const at = t.flatMap((x, i) => x.value === view.ref && t[i + 1]?.value === '=' ? [i] : []);
  if (at.length !== 1 || t[at[0] - 1]?.value !== 'local') return null;
  const i = at[0] + 2;
  if (t[i]?.value !== 'MissionOverrides' || t[i + 1]?.value !== '.' || t[i + 2]?.value !== 'merge' || t[i + 3]?.value !== '(') return null;
  const names = [];
  for (let j = i + 4; ; j += 2) {
    if (t[j]?.type !== 'string') return null;
    names.push(t[j].value);
    if (t[j + 1]?.value === ')') return names;
    if (t[j + 1]?.value !== ',') return null;
  }
}

export async function build({ reader, text, envelope }) {
  const problems = [], items = [];
  // The flash module is read as a literal table (its top-level MissionOverrides
  // call makes the module dynamic). It must be the last registered circumstance
  // module so no later registration can replace its entries.
  const paths = reader.exists(CIRCUMSTANCES) && pinned(reader.read(CIRCUMSTANCES), '_extract_circumstance_templates', CIRCUMSTANCES, problems) ? callPaths(reader.read(CIRCUMSTANCES), '_extract_circumstance_templates') : [];
  if (paths.at(-1) !== FLASH.replace(/\.lua$/, '')) problems.push({ code: 'REGISTRY_ORDER', message: `${FLASH} 不是最後註冊的 circumstance 模組` });
  const flashSource = reader.exists(FLASH) ? reader.read(FLASH) : '', flash = literalTableView(reader, FLASH, 'circumstance_templates');
  if (flash?.kind !== 'table') problems.push({ code: 'TEMPLATES_NOT_STATIC', message: `${FLASH} 非靜態` });
  const mutators = registry(reader, MUTATORS, '_extract_mutator_templates', problems);
  const br = createSkillResolver(reader), buffs = br.returned(MUTATOR_BUFFS);
  const los = literalTableView(reader, PERCEPTION, 'CIRCUMSTANCE_DETECTION_DISTANCE_LOS_REQUIREMENTS');
  const radius = literalTableView(reader, TARGET_SELECTION, 'CIRCUMSTANCE_DETECTION_RADIUS_MODIFIERS');
  const cr = createSkillResolver(reader), configs = cr.returned(GRUDGE_CONFIGS);
  const maelstromConfigs = cr.entries(configs).filter(([k]) => /^maelstrom_[0-9]+$/.test(k));
  if (!maelstromConfigs.length) problems.push({ code: 'CONFIGS_NOT_STATIC', message: `${GRUDGE_CONFIGS} 找不到 maelstrom 設定` });

  for (const key of viewKeys(flash).filter(k => FLASH_KEY.test(k))) {
    const t = viewGet(flash, key), files = [{ path: FLASH, line: t.line }], fields = {};
    const list = viewGet(t, 'mutators');
    const names = list?.kind === 'table' ? list.rows.map(([, v]) => v.kind === 'literal' ? v.value : undefined) : [];
    fields.mutators = viewValue(list, files);
    if (fields.mutators.value === null || names.some(n => typeof n !== 'string')) problems.push({ code: 'MUTATORS_NOT_STATIC', message: `${key}.mutators 非靜態` });
    // Mission overrides are named only (their contents live in the mission data).
    const rawOverrides = viewGet(t, 'mission_overrides');
    if (rawOverrides) {
      const o = overrideNames(flashSource, rawOverrides);
      fields.mission_overrides = o ? known(o) : unknownValue('DYNAMIC_VALUE');
    }
    // GrudgeMarksUtils looks up "maelstrom_<challenge>": the key suffix is the threshold.
    if (maelstromConfigs.length) {
      for (const [, cnode] of maelstromConfigs) files.push({ path: GRUDGE_CONFIGS, line: cr.resolve(cnode).line });
      fields.grudge_marks_challenge_thresholds = known(maelstromConfigs.map(([k]) => Number(k.split('_')[1])).sort((a, b) => a - b), 'level');
    }
    for (const [cfg, cnode] of maelstromConfigs) {
      fields[`grudge_marks_${cfg}_max_num_grudge_marks`] = literalValue(cr, cr.get(cnode, 'max_num_grudge_marks'), files, 'count');
      fields[`grudge_marks_${cfg}_min_num_grudge_marks`] = literalValue(cr, cr.get(cnode, 'min_num_grudge_marks'), files, 'count');
    }
    for (const name of names.filter(n => typeof n === 'string')) {
      const short = name.replace(/^mutator_/, '');
      const m = mutators.get(name);
      if (!m) { fields[`${short}_template`] = unknownValue('NOT_FOUND'); problems.push({ code: 'MUTATOR_NOT_FOUND', message: `${key} 的 ${name} 不在靜態 mutator registry` }); continue; }
      const view = resolverView(m.r, m.node);
      if (view.kind !== 'table') { fields[`${short}_template`] = unknownValue(view.reason); continue; }
      files.push({ path: m.file, line: view.line });
      flattenView(view, short, fields, files, problems, { skip: k => k === 'buff_templates', transparent: WRAPPERS });
      // Stat buffs of the buffs the mutator applies.
      const buffNames = [...(viewGet(view, 'buff_templates')?.rows ?? []), ...(viewGet(view, 'random_spawn_buff_templates', 'buffs')?.rows ?? [])]
        .map(([, v]) => v.kind === 'literal' ? v.value : undefined);
      for (const b of buffNames) {
        const stats = typeof b === 'string' ? resolverView(br, br.get(br.get(buffs, b), 'stat_buffs')) : undefined;
        if (stats?.kind !== 'table') { fields[`${short}_buff_stats`] = unknownValue('NOT_FOUND'); continue; }
        for (const [stat, v] of stats.rows) fields[`${short}_${String(stat).toLowerCase()}`] = viewValue(v, files);
      }
      const distance = viewGet(los, name);
      if (distance) fields[`${short}_detection_los_distance`] = viewValue(distance, files, 'meters');
      const scale = viewGet(radius, name);
      if (scale) fields[`${short}_detection_radius_multiplier`] = viewValue(scale, files, 'multiplier');
    }
    const title = viewGet(t, 'ui', 'display_name');
    const name = entityName(text, title?.kind === 'literal' ? title.value : null, key);
    const description = viewGet(t, 'ui', 'description');
    const official = entityOfficial(text, description?.kind === 'literal' ? description.value : null);
    items.push({ id: entityId('maelstromModifiers', key), key, name, ...(official ? { official } : {}), source: { commit: envelope.sourceCommit, files: uniqueFiles(files) }, values: { fields } });
  }
  return { items, problems };
}
