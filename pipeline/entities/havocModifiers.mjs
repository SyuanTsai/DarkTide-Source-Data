// Havoc modifiers: every key of HavocSettings.modifier_templates and
// positive_modifier_templates. Per-tier values come from static Lua reads; buff
// references are followed into havoc_modifier_buff_templates.lua, whose tiered
// helper is evaluated in JS only while its body matches the audited pin.
import { createSkillResolver, callName } from '../lib/skill-lua.mjs';
import { entityId, entityName, known, unknownValue } from '../lib/entities.mjs';
import { uniqueFiles } from './difficulties.mjs';
import { readPinned, formatTier } from './havoc-lua-pins.mjs';

export const scriptVersion = '1.0.0';
export const SETTINGS = 'scripts/settings/havoc_settings.lua';
export const CONFIG = 'scripts/settings/havoc/havoc_modifier_config.lua';
export const BUFFS = 'scripts/settings/buff/havoc_modifier_buff_templates.lua';
const GROUPS = ['modifier_templates', 'positive_modifier_templates'];
const BUFF_REF = /^(add_player_buff|[a-z_]+_buff)$/;
const UNITS = {
  ammo_pickup_modifier: 'multiplier', vent_warp_charge_speed: 'multiplier', minion_num_shots_modifier: 'multiplier',
  warp_charge_amount_smite: 'multiplier', add_num_monsters: 'count', add_max_alive_specials: 'count',
  extra_max_amount_of_grenades: 'count', toughness: 'points', stamina_modifier: 'points',
};
const unitOf = name => UNITS[name] ?? 'ratio';

/** Numeric literal, including a unary minus on a literal (e.g. `-10`). */
function rawNumber(node) {
  if (node?.type === 'literal' && typeof node.value === 'number') return node.value;
  if (node?.type === 'unary' && node.op === '-' && node.arg?.type === 'literal' && typeof node.arg.value === 'number') return -node.arg.value;
  return undefined;
}

/** buff name -> {stats: {stat: {value, line}}} from the pinned tiered helper calls. */
export function tieredBuffIndex(reader, r, problems) {
  const index = new Map();
  if (!reader.exists(BUFFS)) return index;
  const pin = readPinned(reader, 'tieredStatBuffs');
  if (!pin.ok) {
    problems.push({ code: 'HELPER_CHANGED', message: `${BUFFS} _add_tiered_stat_buff_templates 內容與稽核版本不同（${pin.signature ?? 'missing'}）` });
    return index;
  }
  for (const call of r.load(BUFFS).calls ?? []) {
    if (callName(call.callee) !== '_add_tiered_stat_buff_templates') continue;
    const [fmt, byStat] = call.args;
    if (fmt?.type !== 'literal' || byStat?.type !== 'table') { problems.push({ code: 'BUFF_CALL_NOT_STATIC', message: `${BUFFS}:${call.line}` }); continue; }
    const stats = byStat.entries.map(e => ({ stat: e.key?.value, values: e.value?.type === 'table' ? e.value.entries.map(v => ({ value: rawNumber(v.value), line: v.value?.line })) : null }));
    // The helper takes num_tiers from whichever stat pairs() yields first; only
    // equal-length stat lists make that order irrelevant.
    const lengths = new Set(stats.map(s => s.values?.length));
    if (stats.some(s => typeof s.stat !== 'string' || !s.values) || lengths.size !== 1) { problems.push({ code: 'BUFF_CALL_NOT_STATIC', message: `${BUFFS}:${call.line}` }); continue; }
    const tiers = [...lengths][0];
    for (let tier = 1; tier <= tiers; tier++) {
      const name = formatTier(fmt.value, tier);
      if (!name) { problems.push({ code: 'BUFF_FORMAT_UNSUPPORTED', message: `${BUFFS}:${call.line} ${fmt.value}` }); break; }
      index.set(name, { line: call.line, stats: Object.fromEntries(stats.map(s => [s.stat, s.values[tier - 1]])) });
    }
  }
  return index;
}

/** Explicit rank rows plus the pinned carry-forward loop -> per-modifier {low, high} per tier. */
export function rankTiers(reader, r, problems) {
  if (!reader.exists(CONFIG)) return null;
  const pin = readPinned(reader, 'modifierCarryForward');
  if (!pin.ok) { problems.push({ code: 'HELPER_CHANGED', message: `${CONFIG} carry-forward 迴圈與稽核版本不同（${pin.signature ?? 'missing'}）` }); return null; }
  const rows = r.entries(r.returned(CONFIG));
  const ranks = [], ok = rows.every(([rank], i) => rank === i + 1);
  if (!rows.length || !ok) { problems.push({ code: 'RANK_ROWS_NOT_STATIC', message: CONFIG }); return null; }
  let previous = {};
  for (const [rank, node] of rows) {
    const current = {};
    for (const [name, tierNode] of r.entries(node)) {
      const tier = r.resolve(tierNode);
      if (tier?.type !== 'literal' || !Number.isInteger(tier.value)) { problems.push({ code: 'RANK_ROWS_NOT_STATIC', message: `${CONFIG} rank ${rank} ${name}` }); return null; }
      current[name] = tier.value;
    }
    for (const [name, tier] of Object.entries(previous)) if (!(name in current)) current[name] = tier;
    ranks.push(current); previous = current;
  }
  const byName = new Map();
  ranks.forEach((row, i) => {
    for (const [name, tier] of Object.entries(row)) {
      if (!byName.has(name)) byName.set(name, new Map());
      const t = byName.get(name);
      if (!t.has(tier)) t.set(tier, { low: i + 1, high: i + 1 }); else t.get(tier).high = i + 1;
    }
  });
  return { byName, maxRank: ranks.length, line: r.resolve(r.returned(CONFIG)).line };
}

export async function build({ reader, text, envelope }) {
  const r = createSkillResolver(reader), problems = [], items = [];
  const settings = r.returned(SETTINGS);
  const buffs = tieredBuffIndex(reader, r, problems);
  const ranks = rankTiers(reader, r, problems);
  for (const group of GROUPS) {
    const templates = r.get(settings, group);
    if (r.resolve(templates)?.type !== 'table') { problems.push({ code: 'GROUP_NOT_FOUND', message: `${SETTINGS} ${group}` }); continue; }
    for (const [key, templateNode] of r.entries(templates)) {
      if (typeof key !== 'string') continue;
      const template = r.resolve(templateNode), files = [{ path: SETTINGS, line: template?.line ?? 1 }], fields = {};
      const tiers = r.entries(template).filter(([k]) => Number.isInteger(k)).map(([, n]) => n);
      // Parameter names in tier order; numeric (positional) keys are not parameters.
      const params = [...new Set(tiers.flatMap(t => r.entries(t).map(([k]) => k).filter(k => typeof k === 'string')))].sort();
      for (const param of params) {
        const cells = tiers.map(t => r.resolve(r.get(t, param)));
        if (BUFF_REF.test(param)) {
          const refs = cells.map(c => c?.type === 'literal' ? buffs.get(c.value) : undefined);
          const stats = [...new Set(refs.flatMap(ref => ref ? Object.keys(ref.stats) : []))].sort();
          if (!stats.length) { fields[param] = unknownValue(buffs.size ? 'NOT_FOUND' : 'FUNCTION_GENERATED'); continue; }
          for (const stat of stats) {
            const values = refs.map(ref => ref?.stats[stat]);
            if (values.some(v => typeof v?.value !== 'number')) { fields[stat] = unknownValue('NOT_FOUND'); continue; }
            for (const v of values) files.push({ path: BUFFS, line: v.line });
            fields[stat] = known(values.map(v => v.value), unitOf(stat));
          }
          continue;
        }
        if (cells.some(c => c?.type !== 'literal' || typeof c.value !== 'number')) { fields[param] = unknownValue(cells.some(c => c?.type === 'unknown') ? 'DYNAMIC_VALUE' : 'NOT_FOUND'); continue; }
        for (const c of cells) files.push({ path: c.file ?? SETTINGS, line: c.line });
        fields[param] = known(cells.map(c => c.value), unitOf(param));
      }
      // Rank assignment exists only for modifiers listed in the rank config.
      if (group === 'modifier_templates') {
        const byTier = ranks?.byName.get(key);
        if (!ranks) { fields.tier_rank_low = unknownValue('FUNCTION_GENERATED'); fields.tier_rank_high = unknownValue('FUNCTION_GENERATED'); }
        else if (!byTier) { fields.tier_rank_low = unknownValue('NOT_FOUND'); fields.tier_rank_high = unknownValue('NOT_FOUND'); }
        else {
          const count = Math.max(tiers.length, ...byTier.keys());
          const at = (t, k) => byTier.get(t)?.[k] ?? null;
          fields.tier_rank_low = known(Array.from({ length: count }, (_, i) => at(i + 1, 'low')), 'level');
          fields.tier_rank_high = known(Array.from({ length: count }, (_, i) => at(i + 1, 'high')), 'level');
          files.push({ path: CONFIG, line: ranks.line });
        }
      }
      fields.tier_count = known(tiers.length, 'count');
      items.push({ id: entityId('havocModifiers', key), key, name: entityName(text, null, key),
        source: { commit: envelope.sourceCommit, files: uniqueFiles(files) }, values: { fields } });
    }
  }
  return { items, problems };
}
