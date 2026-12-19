// Modes: the grudge-mark mission types (GrudgeMarksSettings.rules.mission_type).
// Static values: grudge-mark caps per mode, Auric danger level, and for Havoc
// the rank structure. Rank thresholds written as code are read only from the
// pinned generate_havoc_data / get_difficulty bodies.
import { createSkillResolver } from '../lib/skill-lua.mjs';
import { entityId, entityName, known, unknownValue, lineOf } from '../lib/entities.mjs';
import { literalValue, uniqueFiles } from './difficulties.mjs';
import { readPinned } from './havoc-lua-pins.mjs';
import { rankTiers } from './havocModifiers.mjs';

export const scriptVersion = '1.0.0';
export const MARK_SETTINGS = 'scripts/settings/boss/grudge_marks/grudge_marks_settings.lua';
export const MARK_CONFIGS = 'scripts/settings/boss/grudge_marks/grudge_marks_configs.lua';
const DANGER = 'scripts/settings/difficulty/danger_settings.lua';
const HAVOC = 'scripts/settings/havoc_settings.lua';
const MUTATORS = 'scripts/settings/mutator/templates/mutator_modify_pacing_templates.lua';
const CIRCUMSTANCES = 'scripts/settings/circumstance/templates/havoc_circumstance_template.lua';
/** UI name keys, verified to occur in the cited source file. */
const NAMES = {
  havoc: { key: 'loc_havoc_name', file: 'scripts/ui/views/havoc_play_view/havoc_play_view_definitions.lua' },
  maelstrom: { key: 'loc_mission_board_maelstrom_header', file: 'scripts/ui/views/mission_board_view/mission_board_view_settings.lua' },
};

/** Grudge-mark caps keyed `<mode>_<n>`, sorted by n. */
function markCaps(r, mode, files) {
  const rows = r.entries(r.returned(MARK_CONFIGS)).filter(([k]) => typeof k === 'string' && k.startsWith(mode + '_') && /^\d+$/.test(k.slice(mode.length + 1)))
    .map(([k, n]) => [Number(k.slice(mode.length + 1)), n]).sort((a, b) => a[0] - b[0]);
  if (!rows.length) return [unknownValue('NOT_FOUND'), unknownValue('NOT_FOUND')];
  const caps = rows.map(([, n]) => r.resolve(r.get(n, 'max_num_grudge_marks')));
  if (caps.some(c => c?.type !== 'literal')) return [known(rows.map(([t]) => t), 'level'), unknownValue('DYNAMIC_VALUE')];
  for (const c of caps) files.push({ path: c.file, line: c.line });
  return [known(rows.map(([t]) => t), 'level'), known(caps.map(c => c.value), 'count')];
}

function auricFields(r, reader, fields, files, problems) {
  const level = (r.resolve(r.get(r.returned(DANGER), 'danger_levels'))?.entries ?? []).map(e => e.value).find(n => r.scalar(r.get(n, 'is_auric')) === true);
  if (!level) { fields.auric_challenge = fields.auric_resistance = fields.auric_difficulty = unknownValue('NOT_FOUND'); return; }
  fields.auric_challenge = literalValue(r, r.get(level, 'challenge'), files, 'level');
  fields.auric_resistance = literalValue(r, r.get(level, 'resistance'), files, 'level');
  const pin = readPinned(reader, 'getDifficulty');
  const step = pin.ok && pin.text.match(/if danger_settings \. is_auric then difficulty = difficulty \+ (\d+) end/);
  if (!pin.ok) problems.push({ code: 'HELPER_CHANGED', message: `get_difficulty 與稽核版本不同（${pin.signature ?? 'missing'}）` });
  if (!step || fields.auric_challenge.value === null) { fields.auric_difficulty = unknownValue('FUNCTION_GENERATED'); return; }
  files.push({ path: pin.file, line: pin.line });
  fields.auric_difficulty = known(fields.auric_challenge.value + Number(step[1]), 'level');
}

function havocFields(r, reader, fields, files, problems) {
  const settings = r.returned(HAVOC);
  fields.max_circumstances = literalValue(r, r.get(settings, 'max_circumstances'), files, 'count');
  fields.num_ranks_per_circumstance = literalValue(r, r.get(settings, 'num_ranks_per_circumstance'), files, 'level');
  fields.max_modifier_level = literalValue(r, r.get(settings, 'max_modifier_level'), files, 'level');
  const ranks = rankTiers(reader, r, problems);
  fields.max_rank = ranks ? known(ranks.maxRank, 'level') : unknownValue('FUNCTION_GENERATED');
  if (ranks) files.push({ path: 'scripts/settings/havoc/havoc_modifier_config.lua', line: ranks.line });
  const pin = readPinned(reader, 'generateHavocData');
  if (!pin.ok) problems.push({ code: 'HELPER_CHANGED', message: `generate_havoc_data 與稽核版本不同（${pin.signature ?? 'missing'}）` });
  const t = pin.ok ? pin.text : '';
  // First rank drawing max_circumstances: min(floor(rank / per) + 1, max).
  const formula = /local num_circumstances = math \. min \( math \. floor \( havoc_rank \/ HavocSettings \. num_ranks_per_circumstance \) \+ 1 , HavocSettings \. max_circumstances \)/.test(t);
  const per = fields.num_ranks_per_circumstance.value, max = fields.max_circumstances.value;
  fields.max_circumstances_from_rank = formula && Number.isInteger(per) && Number.isInteger(max) ? known(per * (max - 1), 'level') : unknownValue('FUNCTION_GENERATED');
  const increased = t.match(/if havoc_rank >= (\d+) and havoc_rank <= (\d+) then increased_difficulty = "mutator_increased_difficulty" .*? elseif havoc_rank >= (\d+) then increased_difficulty = "mutator_highest_difficulty"/);
  fields.increased_difficulty_rank = increased ? known(Number(increased[1]), 'level') : unknownValue('FUNCTION_GENERATED');
  fields.highest_difficulty_rank = increased ? known(Number(increased[3]), 'level') : unknownValue('FUNCTION_GENERATED');
  // Starting challenge/resistance by rank range (if/elseif/else chain).
  const chain = t.match(/local difficulty = \{ \} (if .*? end) local data/);
  const branches = chain ? [...chain[1].matchAll(/(?:if|elseif|else)((?: havoc_rank [<>]= \d+(?: and)?)*) (?:then )?difficulty \. challenge = (\d+) difficulty \. resistance = (\d+)/g)] : [];
  if (branches.length && ranks) {
    const low = [], high = [], challenge = [], resistance = [];
    for (const [, cond, c, res] of branches) {
      const ge = cond.match(/havoc_rank >= (\d+)/), le = cond.match(/havoc_rank <= (\d+)/);
      low.push(ge ? Number(ge[1]) : (high.length ? high.at(-1) + 1 : 1));
      high.push(le ? Number(le[1]) : ranks.maxRank);
      challenge.push(Number(c)); resistance.push(Number(res));
    }
    Object.assign(fields, { rank_range_low: known(low, 'level'), rank_range_high: known(high, 'level'),
      rank_range_challenge: known(challenge, 'level'), rank_range_resistance: known(resistance, 'level') });
  } else for (const k of ['rank_range_low', 'rank_range_high', 'rank_range_challenge', 'rank_range_resistance']) fields[k] = unknownValue('FUNCTION_GENERATED');
  if (pin.ok) files.push({ path: pin.file, line: pin.line });
  // Highest-difficulty circumstance adds resistance through mutator_add_resistance.
  const mutators = r.entries(r.get(r.get(r.returned(CIRCUMSTANCES), 'mutator_highest_difficulty'), 'mutators')).map(([, n]) => r.scalar(n));
  fields.highest_difficulty_resistance_bonus = mutators.includes('mutator_add_resistance')
    ? literalValue(r, r.get(r.get(r.get(r.returned(MUTATORS), 'mutator_add_resistance'), 'init_modify_pacing'), 'modify_resistance'), files, 'level')
    : unknownValue('NOT_FOUND');
  if (mutators.includes('mutator_add_resistance')) files.push({ path: CIRCUMSTANCES, line: lineOf(reader, CIRCUMSTANCES, 'mutator_highest_difficulty = {') });
  const horde = ranks?.byName.get('horde_spawn_rate_increase');
  const top = horde && [...horde].find(([, span]) => span.high === ranks.maxRank);
  fields.max_rank_horde_spawn_rate_tier = top ? known(top[0], 'level') : unknownValue('NOT_FOUND');
}

export async function build({ reader, text, envelope }) {
  const r = createSkillResolver(reader), problems = [], items = [];
  const rules = r.get(r.returned(MARK_SETTINGS), 'rules');
  // table.enum_from_array keys are the mode names (values mirror keys).
  const modes = r.entries(r.get(rules, 'mission_type')).map(([k]) => k);
  if (!modes.length || modes.some(m => typeof m !== 'string')) problems.push({ code: 'MODES_NOT_STATIC', message: `${MARK_SETTINGS} rules.mission_type` });
  for (const key of modes.filter(m => typeof m === 'string')) {
    const files = [{ path: MARK_SETTINGS, line: lineOf(reader, MARK_SETTINGS, 'mission_type = ') }], fields = {};
    [fields.grudge_mark_thresholds, fields.max_grudge_marks] = markCaps(r, key, files);
    fields.max_aoe_grudge_marks = literalValue(r, r.get(r.get(rules, 'restrictions'), 'max_num_aoe_buffs_applied'), files, 'count');
    auricFields(r, reader, fields, files, problems);
    if (key === 'havoc') havocFields(r, reader, fields, files, problems);
    const name = NAMES[key];
    const named = name && reader.exists(name.file) && reader.read(name.file).includes(`"${name.key}"`);
    if (named) files.push({ path: name.file, line: lineOf(reader, name.file, `"${name.key}"`) });
    items.push({ id: entityId('modes', key), key, name: entityName(text, named ? name.key : null, key),
      source: { commit: envelope.sourceCommit, files: uniqueFiles(files) }, values: { fields } });
  }
  // Shared pins are checked once per mode; report each distinct problem once.
  const seen = new Set();
  return { items, problems: problems.filter(p => { const k = p.code + '\n' + p.message; return !seen.has(k) && seen.add(k); }) };
}
