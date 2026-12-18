// Encounters: dedicated boss-encounter missions. A mission is an encounter when
// one of its terror_event_templates files issues the "start_twin_fight" node
// (TerrorEventNodes → MutatorToxicGasTwins:start_boss_fight). The entity key is
// the mission's `objectives` set (km_enforcer for km_enforcer_twins).
// Values come only from static Lua reads; unresolved values stay unknown.
import { createSkillResolver } from '../lib/skill-lua.mjs';
import { entityId, entityName, lineOf } from '../lib/entities.mjs';
import { uniqueFiles } from './difficulties.mjs';
import { readField } from './events-lua.mjs';

export const scriptVersion = '1.0.0';
export const MISSION_TEMPLATES = 'scripts/settings/mission/mission_templates.lua';
const TERROR_DIR = 'scripts/settings/terror_event/terror_event_templates/';
const FIGHT_NODE = '"start_twin_fight"';
const TWINS = 'scripts/managers/mutator/mutators/mutator_toxic_gas_twins.lua';
const SHIELD = 'scripts/extension_systems/behavior/nodes/actions/bt_renegade_twin_captain_shield_down_action.lua';
const ACTIONS = 'scripts/settings/breed/breed_actions/renegade/renegade_twin_captain_actions.lua';
const MUTATOR_BUFFS = 'scripts/settings/buff/mutator_buff_templates.lua';
const MARKS = 'scripts/settings/boss/grudge_marks/grudge_marks_settings.lua';
const STATS = 'scripts/managers/stats/stat_definitions.lua';

const mark = (name, sha, key, unit) => ({ block: MARKS, anchor: `\t${name} = {`, sha, re: new RegExp(`\\b${key} = ([\\d.]+)`), unit });
const SHARED_FLESH = 'a72ac3602a4887ef621aba38dd9f84f0004113483c7f4665d77106236fc2bf98';
const MIRROR_STEP = '82480a6f217fc9ea9dcf22a17f1c3ff36d551b812b8c4aa800681965dddfd3bf';
const SEPARATION = '9d0ec7dc0678e3baddb569b7ae82692ee1508cb362d575f335442cd6cadab7f0';

/** Field sources per encounter key; terror-event fields use the matched file. */
export const ENCOUNTER_FIELDS = {
  km_enforcer: terror => ({
    traversal_health_modifier: { local: TWINS, name: 'TWIN_TRAVERSAL_SPAWN_HEALTH_MODIFIER', unit: 'multiplier' },
    retreat_health_threshold: { block: TWINS, anchor: 'MutatorToxicGasTwins._update_twins = function',
      sha: 'd9c3da87afa4f6cf6e3079b8a2d250cc3ed606e8305d3fe52caee88d5a813ea0', re: /current_health_percent < ([\d.]+)/, unit: 'ratio' },
    gas_phase_health_thresholds: { block: TWINS, anchor: 'MutatorToxicGasTwins._update_boss_fight = function',
      sha: '8a27ff1bc9549f2b2be046fca8616e831f91f3f33567a8a5f02c8cdcb2583d14', re: /local health_threshold = ([\d.]+)/, all: true, unit: 'ratio' },
    gas_alarm_duration: { local: TWINS, name: 'GAS_ALARM_DURATION', unit: 'seconds' },
    gas_phase_durations: { local: TWINS, name: 'GAS_EVENT_DURATION', unit: 'seconds' },
    first_gas_buildup_delay: { local: TWINS, name: 'FIRST_GAS_PHASE_BUILDUP_DELAY', unit: 'seconds' },
    gas_buildup_delay: { local: TWINS, name: 'GAS_PHASE_BUILDUP_DELAY', unit: 'seconds' },
    alternating_gas_warning: { local: TWINS, name: 'ALTERNATING_GAS_ALARM_TIMING', unit: 'seconds' },
    alternating_gas_warning_hard: { local: TWINS, name: 'ALTERNATING_GAS_ALARM_TIMING_HARD', unit: 'seconds' },
    hard_mode_by_challenge: { local: TWINS, name: 'HARD_MODE_AVAILABLE' },
    hard_mode_flag_delay: { lua: terror, path: ['events', 'activate_hard_mode', 1, 'duration'], unit: 'seconds' },
    shield_regen_speed: { lua: ACTIONS, path: ['shield_down_recharge', 'regen_speed'], unit: 'points' },
    shield_regen_speed_hard: { local: SHIELD, name: 'HARD_MODE_REGEN_SPEED', unit: 'points' },
    shield_partner_drain: { local: SHIELD, name: 'DRAIN_SPEED', unit: 'points' },
    shield_partner_drain_hard: { local: SHIELD, name: 'HARD_MODE_DRAIN_SPEED', unit: 'points' },
    shield_full_regen_delay: { lua: ACTIONS, path: ['shield_down_recharge', 'regenerate_full_delay'], unit: 'seconds' },
    empowered_melee_attack_speed: { lua: MUTATOR_BUFFS, path: ['empowered_twin', 'stat_buffs', 'melee_attack_speed'], unit: 'ratio' },
    empowered_ranged_attack_speed: { lua: MUTATOR_BUFFS, path: ['empowered_twin', 'stat_buffs', 'ranged_attack_speed'], unit: 'ratio' },
    empowered_hit_mass_multiplier: { block: MUTATOR_BUFFS, anchor: 'templates.empowered_twin = {',
      sha: '1cb349bfadbb50105cae65fe2609d67362b4897daaa9d8f6dbc114cc12607a94', re: /hit_mass \* (\d+)/, unit: 'multiplier' },
    shared_flesh_damage_bonus: mark('grudge_mark_shared_flesh', SHARED_FLESH, 'damage', 'ratio'),
    shared_flesh_damage_taken_multiplier: mark('grudge_mark_shared_flesh', SHARED_FLESH, 'damage_taken_multiplier', 'multiplier'),
    mirror_step_swap_interval: mark('grudge_mark_mirror_step', MIRROR_STEP, 'swap_interval', 'seconds'),
    mirror_step_retry_interval: mark('grudge_mark_mirror_step', MIRROR_STEP, 'blocked_retry_interval', 'seconds'),
    separation_break_distance: mark('grudge_mark_separation_anxiety', SEPARATION, 'break_distance', 'meters'),
    separation_reunite_distance: mark('grudge_mark_separation_anxiety', SEPARATION, 'reunite_distance', 'meters'),
    separation_enrage_delay: mark('grudge_mark_separation_anxiety', SEPARATION, 'enrage_delay', 'seconds'),
    separation_enrage_damage_bonus: mark('grudge_mark_separation_anxiety_enraged', '90599d9eef86d1b145f87ca3ee325dfbbc548bea51745865aaf9c0e544e16565', 'damage', 'ratio'),
    // Mine allowance counts down from `default` per mine after the boss fight starts;
    // the no-mines stat checks it is still above zero at mission_won (both pinned).
    mine_trigger_allowance: { block: STATS, anchor: 'stat_definitions.mission_twins_mine_triggered_count = {',
      sha: 'c158f945026b13d4789e66444358474033acfbb7546d376b616c4c350449da88', re: /default = (\d+)/, unit: 'count',
      pins: [{ file: STATS, anchor: 'stat_definitions.mission_twins_no_mines_triggered = {', sha: '031dcb9adee26e41a6420a4b88a85ba7b89ee1894e874f29f0b4b21700d686e1' }] },
    twin_kill_window: { block: STATS, anchor: 'stat_definitions.mission_twins_kills_within_x = {',
      sha: 'b4548daa8386df084815cacaee796595c301ec0d0012c26c3bc2554e86768350', re: /delay = seconds\((\d+)\)/, unit: 'seconds' },
  }),
};

/** Missions whose terror events start the twin boss fight. */
export function encounterMissions(r, reader) {
  const out = [], problems = [];
  if (!reader.exists(MISSION_TEMPLATES)) return { out, problems: [{ code: 'REGISTRY_MISSING', message: `找不到 ${MISSION_TEMPLATES}` }] };
  for (const m of reader.read(MISSION_TEMPLATES).matchAll(/_extract_mission_templates\("([^"]+)"\)/g)) {
    const file = `${m[1]}.lua`;
    if (!reader.exists(file)) continue;
    for (const [mission, node] of r.entries(r.returned(file))) {
      const list = r.resolve(r.get(node, 'terror_event_templates'));
      if (list?.type !== 'table') continue;
      for (const entry of list.entries) {
        const name = r.scalar(entry.value), terror = `${TERROR_DIR}${name}.lua`;
        if (typeof name !== 'string' || !reader.exists(terror) || !reader.read(terror).includes(FIGHT_NODE)) continue;
        out.push({ mission, node, file, terror, line: r.resolve(node)?.line ?? 1 });
      }
    }
  }
  return { out, problems };
}

export async function build({ reader, text, envelope }) {
  const r = createSkillResolver(reader), items = [];
  const { out, problems } = encounterMissions(r, reader);
  for (const { mission, node, file, terror, line } of out) {
    const key = r.scalar(r.get(node, 'objectives'));
    if (typeof key !== 'string') { problems.push({ code: 'KEY_NOT_STATIC', message: `${mission} 的 objectives 非靜態` }); continue; }
    const files = [{ path: file, line }, { path: terror, line: lineOf(reader, terror, FIGHT_NODE) }], fields = {};
    const specs = ENCOUNTER_FIELDS[key]?.(terror);
    if (!specs) problems.push({ code: 'NO_FIELD_SOURCES', message: `encounter ${key} 沒有欄位來源設定` });
    for (const [field, spec] of Object.entries(specs ?? {})) fields[field] = readField(r, reader, spec, files, problems, `${key}.${field}`);
    items.push({ id: entityId('encounters', key), key, name: entityName(text, r.scalar(r.get(node, 'mission_name')), key),
      source: { commit: envelope.sourceCommit, files: uniqueFiles(files) }, values: { fields } });
  }
  return { items, problems };
}
