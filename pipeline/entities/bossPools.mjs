// Boss pools: the "default" grudge mark set, i.e. the registered templates
// whose set is SET.default, plus the shared restrictions and the
// mission-difficulty configs that draw from that set. Values come only from
// static Lua reads; unresolved values stay unknown.
import { createSkillResolver } from '../lib/skill-lua.mjs';
import { entityId, entityName, known, lineOf, unknownValue } from '../lib/entities.mjs';
import { literalValue, uniqueFiles } from './difficulties.mjs';
import {
  BASE_SETS, GRUDGE_CONFIGS, GRUDGE_TEMPLATES, enumKeyOf, rawField, readGrudgeSettings, readGrudgeTemplates, viewGet, viewValue,
} from './grudge-static.mjs';

export const scriptVersion = '1.0.0';
const POOL = 'default';
const PREFIX = 'grudge_mark_';

export async function build({ reader, text, envelope }) {
  const problems = [], files = [], fields = {};
  const templates = readGrudgeTemplates(reader, problems);
  const strip = n => n.startsWith(PREFIX) ? n.slice(PREFIX.length) : n;
  const named = templates.filter(t => typeof t.name === 'string');
  if (named.length !== templates.length || templates.some(t => !t.set)) problems.push({ code: 'SET_NOT_STATIC', message: '部分模板的名稱或 set 非靜態' });
  const enabled = named.filter(t => t.set === POOL), disabled = named.filter(t => t.set && t.set !== POOL && BASE_SETS.includes(t.set));
  const event = named.filter(t => t.set && !BASE_SETS.includes(t.set));
  for (const t of [...enabled, ...disabled]) files.push({ path: t.file, line: t.line });
  const list = ts => ts.length ? known(ts.map(t => strip(t.name)).sort()) : unknownValue('NOT_FOUND');
  fields.enabled_templates = list(enabled);
  fields.enabled_count = known(enabled.length, 'count');
  fields.disabled_templates = list(disabled);
  fields.disabled_count = known(disabled.length, 'count');
  fields.event_template_count = known(event.length, 'count');
  if (reader.exists(GRUDGE_TEMPLATES)) files.push({ path: GRUDGE_TEMPLATES, line: lineOf(reader, GRUDGE_TEMPLATES, '_extract_grudge_marks_templates("') });

  const { rules } = readGrudgeSettings(reader, problems);
  fields.max_grudge_marks_applied = viewValue(viewGet(rules, 'restrictions', 'max_grudge_marks_applied'), files, 'count');
  fields.max_num_aoe_buffs_applied = viewValue(viewGet(rules, 'restrictions', 'max_num_aoe_buffs_applied'), files, 'count');
  fields.fetch_backend_settings = viewValue(viewGet(rules, 'fetch_backend_settings'), files);

  // Difficulty configs whose sets include the default pool. GrudgeMarksUtils
  // looks up "<havoc_|maelstrom_><level>", so the key suffix is the threshold.
  const thresholds = { havoc: [], maelstrom: [] };
  const r = createSkillResolver(reader), configs = r.returned(GRUDGE_CONFIGS);
  if (r.resolve(configs)?.type !== 'table') problems.push({ code: 'CONFIGS_NOT_STATIC', message: `${GRUDGE_CONFIGS} 非靜態` });
  for (const [name, node] of r.entries(configs)) {
    const sets = r.resolve(rawField(r, node, 'sets'));
    const keys = sets?.type === 'table' ? sets.entries.map(e => enumKeyOf(e.value, 'set')) : [];
    if (!keys.length || keys.some(k => k === undefined)) { problems.push({ code: 'SET_NOT_STATIC', message: `${GRUDGE_CONFIGS} ${name}.sets 非靜態` }); continue; }
    if (!keys.includes(POOL) || !/^[a-z0-9_]+$/.test(name)) continue;
    const m = /^(havoc|maelstrom)_([0-9]+)$/.exec(name);
    if (m) { thresholds[m[1]].push(Number(m[2])); files.push({ path: GRUDGE_CONFIGS, line: r.resolve(node).line }); }
    fields[`${name}_max_num_grudge_marks`] = literalValue(r, r.get(node, 'max_num_grudge_marks'), files, 'count');
    fields[`${name}_min_num_grudge_marks`] = literalValue(r, r.get(node, 'min_num_grudge_marks'), files, 'count');
  }
  fields.havoc_rank_thresholds = thresholds.havoc.length ? known(thresholds.havoc.sort((a, b) => a - b), 'level') : unknownValue('NOT_FOUND');
  fields.maelstrom_challenge_thresholds = thresholds.maelstrom.length ? known(thresholds.maelstrom.sort((a, b) => a - b), 'level') : unknownValue('NOT_FOUND');
  const item = { id: entityId('bossPools', POOL), key: POOL, name: entityName(text, null, POOL),
    source: { commit: envelope.sourceCommit, files: uniqueFiles(files) }, values: { fields } };
  return { items: [item], problems };
}
