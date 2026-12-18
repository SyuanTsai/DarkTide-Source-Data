// Perks: curio (gadget) traits, one item per entry of gadget_traits_common.
// Tiered traits carry per-tier stat_buffs overrides; traits whose tiers are
// empty read their buff template (lerped, stepped or flat). Values come only
// from static Lua reads; unresolved values stay unknown.
import { createHash } from 'node:crypto';
import { createSkillResolver, manipulate } from '../lib/skill-lua.mjs';
import { entityId, entityName, known, unknownValue } from '../lib/entities.mjs';
import { literalValue, uniqueFiles } from './difficulties.mjs';
import { statKey, unitOf } from './perks-stat-buffs.mjs';

export const scriptVersion = '1.0.0';
export const TRAITS = 'scripts/settings/equipment/gadget_traits/gadget_traits_common.lua';
export const TEMPLATES = 'scripts/settings/buff/gadget_buff_templates.lua';
export const STEPPED = 'scripts/extension_systems/buff/buffs/stepped_range_buff.lua';
// Pinned helper bodies (CRLF normalised, trimmed). A change means the JS
// derivation below may no longer match Lua, so the derived value goes unknown.
export const LERP_2DP_SHA256 = '09db87555c3470eaa0e274488e5242be89dbb2bef220ec91727c450ed7945a57';
export const STEPPED_INIT_SHA256 = '9739f0eb543d722b92c4e77d3c8b23ed4b4425562d344f4bbb333ab5e66f16c8';

const sha = s => createHash('sha256').update(s).digest('hex');
const tidy = v => Number(v.toFixed(10));


/** Source text of a helper, matched by its header line; null if absent. */
export function helperSource(reader, file, header) {
  if (!reader.exists(file)) return null;
  const text = reader.read(file).replace(/\r\n/g, '\n');
  const at = text.indexOf('\n' + header);
  if (at < 0) return null;
  const end = text.indexOf('\nend\n', at + 1);
  if (end < 0) return null;
  return { body: text.slice(at, end + 5).trim(), line: text.slice(0, at + 1).split('\n').length };
}

function statRows(r, row) {
  const t = r.get(row, 'stat_buffs');
  if (t?.type !== 'table') return new Map();
  return new Map(t.entries.map(e => [statKey(r, e.resolvedKey ?? e.key), e.value]));
}

function tierFields(r, tiers, fields, files, format, problems, key) {
  const rows = r.entries(tiers).map(([, v]) => statRows(r, v));
  fields.tier_count = known(rows.length, 'count');
  const stats = [];
  for (const row of rows) for (const stat of row.keys()) if (!stats.includes(stat)) stats.push(stat);
  if (stats.includes(undefined)) problems.push({ code: 'STAT_KEY_NOT_STATIC', key, message: `${key} 有無法辨識的 stat key` });
  for (const stat of stats.filter(Boolean)) {
    const cells = rows.map(row => r.resolve(row.get(stat)));
    if (cells.some(c => c?.type !== 'literal' || typeof c.value !== 'number')) { fields[stat] = unknownValue('DYNAMIC_VALUE'); continue; }
    for (const c of cells) files.push({ path: c.file, line: c.line });
    fields[stat] = known(cells.map(c => c.value), unitOf(stat));
  }
  // Displayed numbers: the trait's own format_values value_manipulation.
  for (const [name, fv] of r.entries(format)) {
    const pathNode = r.get(r.get(fv, 'find_value'), 'path');
    const path = (pathNode?.type === 'table' ? pathNode.entries : []).map(e => statKey(r, e.value) ?? r.scalar(e.value));
    const fn = r.get(fv, 'value_manipulation');
    if (!fn) continue;
    const raw = fields[path[1]]?.value;
    const shown = Array.isArray(raw) ? raw.map(v => manipulate(fn, v)) : null;
    if (path[0] !== 'stat_buffs' || !shown || shown.some(v => !Number.isFinite(v))) {
      fields[`${name}_display`] = unknownValue('FUNCTION_GENERATED');
      problems.push({ code: 'DISPLAY_NOT_STATIC', key, message: `${key}.${name} value_manipulation 無法靜態計算` });
      continue;
    }
    files.push({ path: fn.file, line: fn.line });
    fields[`${name}_display`] = known(shown.map(tidy), 'percent');
  }
}

function templateFields(r, reader, template, fields, files, problems, key) {
  const t = r.resolve(template);
  if (t?.type !== 'table') { fields.buff_template = unknownValue('NOT_FOUND'); return; }
  files.push({ path: t.file, line: t.line });
  const cls = r.scalar(r.get(t, 'class_name'));
  for (const [stat, v] of r.entries(r.get(t, 'stat_buffs'))) {
    const node = r.resolve(v);
    if (node?.type === 'table') {
      const steps = r.entries(node).map(([, s]) => r.resolve(s));
      if (!steps.length || steps.some(s => s?.type !== 'literal')) { fields[`${stat}_steps`] = unknownValue('DYNAMIC_VALUE'); continue; }
      files.push({ path: node.file, line: node.line });
      fields[`${stat}_steps`] = known(steps.map(s => s.value), 'count');
      // SteppedRangeBuff.init: lerp rounded to 0.01, index = round(lerp(1, n, t)).
      // Step k (k >= 2) is reached when t >= (k - 1.5) / (n - 1).
      const init = helperSource(reader, STEPPED, 'SteppedRangeBuff.init = function');
      if (cls !== 'stepped_range_buff' || !init || sha(init.body) !== STEPPED_INIT_SHA256 || steps.length < 2) {
        fields[`${stat}_step_thresholds`] = unknownValue('FUNCTION_GENERATED');
        problems.push({ code: 'HELPER_CHANGED', key, message: 'SteppedRangeBuff.init 與釘選版本不同' });
      } else {
        files.push({ path: STEPPED, line: init.line });
        fields[`${stat}_step_thresholds`] = known(steps.slice(1).map((_, i) => tidy((i + 0.5) / (steps.length - 1))), 'ratio');
      }
    } else fields[stat] = literalValue(r, v, files, /wounds/.test(stat) ? 'count' : unitOf(stat));
  }
  for (const [stat, spec] of r.entries(r.get(t, 'lerped_stat_buffs'))) {
    fields[`${stat}_min`] = literalValue(r, r.get(spec, 'min'), files, unitOf(stat));
    fields[`${stat}_max`] = literalValue(r, r.get(spec, 'max'), files, unitOf(stat));
    const ref = r.field(r.resolve(spec), 'lerp_value_func');
    if (!ref) continue;
    const helper = ref.type === 'reference' ? helperSource(reader, ref.file, `local function ${ref.name}(`) : null;
    if (ref.name === 'value_lerp_2dp' && helper && sha(helper.body) === LERP_2DP_SHA256) {
      files.push({ path: ref.file, line: helper.line });
      fields[`${stat}_round_decimals`] = known(2, 'count');
    } else {
      fields[`${stat}_round_decimals`] = unknownValue('FUNCTION_GENERATED');
      problems.push({ code: 'HELPER_CHANGED', key, message: `${ref.name ?? 'lerp_value_func'} 與釘選版本不同` });
    }
  }
}

export async function build({ reader, text, envelope }) {
  const r = createSkillResolver(reader), problems = [], items = [];
  const traits = r.returned(TRAITS), templates = r.returned(TEMPLATES);
  if (r.resolve(traits)?.type !== 'table') return { items, problems: [{ code: 'REGISTRY_NOT_STATIC', message: `${TRAITS} 非靜態` }] };
  for (const [key, node] of r.entries(traits)) {
    if (typeof key !== 'string') continue;
    const trait = r.resolve(node), files = [{ path: TRAITS, line: trait.line }], fields = {};
    const buffs = r.entries(r.get(trait, 'buffs'));
    if (buffs.length !== 1) { problems.push({ code: 'BUFFS_SHAPE', key, message: `${key} buffs 數量 ${buffs.length}` }); continue; }
    const [templateName, tiers] = buffs[0];
    const rows = r.entries(tiers).map(([, v]) => r.resolve(v));
    const tiered = rows.some(row => r.entries(row).length);
    if (tiered) tierFields(r, tiers, fields, files, r.get(trait, 'format_values'), problems, key);
    else {
      fields.tier_count = known(rows.length, 'count');
      templateFields(r, reader, r.get(templates, templateName), fields, files, problems, key);
    }
    items.push({ id: entityId('perks', key), key, name: entityName(text, null, key),
      source: { commit: envelope.sourceCommit, files: uniqueFiles(files) }, values: { fields } });
  }
  return { items, problems };
}
