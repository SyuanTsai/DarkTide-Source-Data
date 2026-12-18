// Blight marks: the regular grudge mark templates (sets default/not_in_use)
// registered by grudge_marks_templates.lua, with their grudge_marks_settings
// buff parameters. Values come only from static Lua reads; unresolved values
// stay unknown.
import { createSkillResolver } from '../lib/skill-lua.mjs';
import { entityId, entityName, known, unknownValue } from '../lib/entities.mjs';
import { literalValue, uniqueFiles } from './difficulties.mjs';
import {
  BASE_SETS, GRUDGE_SETTINGS, callPaths, enumKeyOf, flattenView, pinned, readGrudgeSettings,
  readGrudgeTemplates, viewKeys,
} from './grudge-static.mjs';

export const scriptVersion = '1.0.0';
const LIQUID = 'scripts/settings/liquid_area/liquid_area_templates.lua';
const PREFIX = 'grudge_mark_';

/** Array of enum keys (SET/CATEGORY/MISSION_TYPE/APPLICABLE_BREED members). */
function enumArray(r, raw, group, files) {
  if (raw === undefined) return undefined;
  const t = r.resolve(raw);
  if (t?.type !== 'table') return unknownValue('NOT_FOUND');
  const keys = t.entries.map(e => group ? enumKeyOf(e.value, group) : r.scalar(e.value));
  if (!keys.length || keys.some(k => typeof k !== 'string')) return unknownValue('DYNAMIC_VALUE');
  files.push({ path: t.file, line: t.line });
  return known(keys.map(k => k.startsWith(PREFIX) ? k.slice(PREFIX.length) : k));
}

/** Liquid area template name -> {file,line,value} of its life_time, via the pinned registry. */
function liquidLifeTimes(reader, problems) {
  const r = createSkillResolver(reader), out = new Map();
  if (!reader.exists(LIQUID)) return { r, out };
  const source = reader.read(LIQUID);
  if (!pinned(source, '_add_template_entries', LIQUID, problems)) return { r, out };
  for (const path of callPaths(source, '_add_template_entries')) {
    for (const [name, node] of r.entries(r.returned(path + '.lua'))) out.set(name, r.get(node, 'life_time'));
  }
  return { r, out };
}

export async function build({ reader, text, envelope }) {
  const problems = [], items = [];
  const settings = readGrudgeSettings(reader, problems);
  const liquids = liquidLifeTimes(reader, problems);
  for (const t of readGrudgeTemplates(reader, problems)) {
    const { r } = t;
    if (!BASE_SETS.includes(t.set)) continue; // event-only sets are separate pools
    if (typeof t.name !== 'string' || !t.name.startsWith(PREFIX)) { problems.push({ code: 'NAME_NOT_STATIC', message: `${t.file}:${t.line} 模板名稱非靜態` }); continue; }
    const key = t.name.slice(PREFIX.length), files = [{ path: t.file, line: t.line }], fields = {};
    fields.set = known(t.set);
    fields.in_default_pool = known(t.set === 'default');
    const category = enumKeyOf(t.raw('category'), 'category');
    fields.category = category ? known(category) : unknownValue('NOT_FOUND');
    fields.min_challenge_rating = literalValue(r, r.get(t.node, 'min_challenge_rating'), files, 'level');
    for (const [field, group] of [['required_mission_types', 'mission_type'], ['required_breeds', 'applicable_breed'], ['forbidden_breeds', 'applicable_breed'], ['mutually_exclusive_with', null]]) {
      const v = enumArray(r, t.raw(field), group, files);
      if (v) fields[field] = v;
    }
    // Buff parameters: settings.buffs[buff_name] plus the sub-buffs it names.
    const buffName = r.scalar(r.get(t.node, 'buff_name'));
    const buff = typeof buffName === 'string' ? settings.buff(buffName) : undefined;
    if (buff?.kind !== 'table') {
      // A mark without a settings entry (e.g. stagger_immunity) has no parameters;
      // only an unreadable settings table is a problem.
      if (settings.buffs?.kind !== 'table' || buff) problems.push({ code: 'SETTINGS_NOT_FOUND', message: `${GRUDGE_SETTINGS} 找不到 ${buffName} 的靜態設定` });
    } else {
      files.push({ path: GRUDGE_SETTINGS, line: buff.line });
      flattenView(buff, '', fields, files, problems);
      for (const [field, child] of buff.rows) {
        if (!/(^|_)(buff_name|debuff_name)$/.test(field) || child.kind !== 'literal' || typeof child.value !== 'string') continue;
        const sub = [child.value, child.value.startsWith(PREFIX) ? child.value.slice(PREFIX.length) : null].find(n => n && viewKeys(settings.buffs).includes(n));
        if (!sub) continue;
        const prefix = sub.startsWith(buffName + '_') ? sub.slice(buffName.length + 1) : sub.startsWith(PREFIX) ? sub.slice(PREFIX.length) : sub;
        const view = settings.buff(sub);
        if (view?.kind === 'table') { files.push({ path: GRUDGE_SETTINGS, line: view.line }); flattenView(view, prefix, fields, files, problems); }
      }
      // Ground liquid lifetime from the liquid area registry.
      for (const [field, child] of buff.rows) {
        const liquid = child.kind === 'literal' && field === 'liquid_area_template_name' ? child.value
          : /^LiquidAreaTemplates\.([a-z0-9_]+)$/.exec(child.ref ?? '')?.[1];
        if (typeof liquid !== 'string') continue;
        const node = liquids.out.get(liquid);
        fields.liquid_life_time = node ? literalValue(liquids.r, node, files, 'seconds') : unknownValue('NOT_FOUND');
      }
    }
    const name = entityName(text, r.scalar(r.get(t.node, 'loc_string')), key);
    items.push({ id: entityId('blightMarks', key), key, name, source: { commit: envelope.sourceCommit, files: uniqueFiles(files) }, values: { fields } });
  }
  return { items, problems };
}
