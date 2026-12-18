import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build, MISSION_TEMPLATES } from '../../pipeline/entities/encounters.mjs';
import { validateEntityItem } from '../../pipeline/lib/entities.mjs';

const reader = files => ({ exists: p => p in files, read: p => files[p], list: () => [] });
const text = { lookup: k => k === 'loc_mission_name_km_enforcer_twins' ? { en: 'The Orthus Offensive', zh: '雙頭犬攻勢' } : null };
const envelope = { sourceCommit: 'b'.repeat(40) };
const TERROR = 'scripts/settings/terror_event/terror_event_templates/';
const TWINS = 'scripts/managers/mutator/mutators/mutator_toxic_gas_twins.lua';
const missions = objectives => `local m = {\n\tkm_enforcer_twins = {\n\t\tmission_name = "loc_mission_name_km_enforcer_twins",\n\t\tobjectives = ${objectives},\n\t\tterror_event_templates = {\n\t\t\t"terror_events_km_enforcer_twins",\n\t\t},\n\t},\n\tkm_enforcer = {\n\t\tobjectives = "km_enforcer",\n\t\tterror_event_templates = {\n\t\t\t"terror_events_km_enforcer",\n\t\t},\n\t},\n}\n\nreturn m\n`;
const fight = 'local t = {\n\tevents = {\n\t\tstart_fight = {\n\t\t\t{\n\t\t\t\t"start_twin_fight",\n\t\t\t},\n\t\t},\n\t\tactivate_hard_mode = {\n\t\t\t{\n\t\t\t\t"delay",\n\t\t\t\tduration = 1,\n\t\t\t},\n\t\t},\n\t},\n}\n\nreturn t\n';
const fixture = (over = {}) => ({
  [MISSION_TEMPLATES]: 'local mission_templates = {}\n\n_extract_mission_templates("scripts/settings/mission/templates/watertown_mission_templates")\n\nreturn mission_templates\n',
  'scripts/settings/mission/templates/watertown_mission_templates.lua': missions('"km_enforcer"'),
  [`${TERROR}terror_events_km_enforcer_twins.lua`]: fight,
  [`${TERROR}terror_events_km_enforcer.lua`]: 'local t = {\n\tevents = {\n\t\tx = {\n\t\t\t{\n\t\t\t\t"delay",\n\t\t\t\tduration = 2,\n\t\t\t},\n\t\t},\n\t},\n}\n\nreturn t\n',
  [TWINS]: 'local M = {}\nlocal TWIN_TRAVERSAL_SPAWN_HEALTH_MODIFIER = 0.8\nlocal GAS_EVENT_DURATION = {\n\t30,\n\t40,\n\t50,\n}\n\nreturn M\n',
  ...over,
});

// Scenario: two missions on one map, only one whose terror events start the twin fight.
// Purpose: selection follows the "start_twin_fight" node; key is the mission's objectives.
test('encounters: selection is the mission whose terror events start the twin fight', async () => {
  const { items, problems } = await build({ reader: reader(fixture()), text, envelope });
  assert.deepEqual(items.map(i => i.id), ['darktide:encounter:km_enforcer']);
  assert.deepEqual(problems, []);
  assert.deepEqual(items[0].name, { en: 'The Orthus Offensive', zh: '雙頭犬攻勢', origin: 'official' });
  assert.deepEqual(validateEntityItem('encounters', items[0], { commit: envelope.sourceCommit }), []);
});

// Scenario: twin constants and terror-event delay present as literals.
// Purpose: normal extraction keeps values, units and source lines.
test('encounters: reads twin constants and hard mode delay', async () => {
  const [item] = (await build({ reader: reader(fixture()), text, envelope })).items;
  const f = item.values.fields;
  assert.deepEqual(f.traversal_health_modifier, { value: 0.8, unit: 'multiplier' });
  assert.deepEqual(f.gas_phase_durations, { value: [30, 40, 50], unit: 'seconds' });
  assert.deepEqual(f.hard_mode_flag_delay, { value: 1, unit: 'seconds' });
  assert.ok(item.source.files.some(s => s.path === `${TERROR}terror_events_km_enforcer_twins.lua` && s.line === 5));
  assert.ok(item.source.files.some(s => s.path === TWINS && s.line === 3));
});

// Scenario: missing source files, a runtime-generated value and a non-static key.
// Purpose: values stay unknown and a dynamic key is reported instead of guessed.
test('encounters: unresolvable values and keys stay unknown', async () => {
  const dyn = fixture({ [`${TERROR}terror_events_km_enforcer_twins.lua`]: fight.replace('duration = 1', 'duration = get_delay()') });
  const [item] = (await build({ reader: reader(dyn), text, envelope })).items;
  assert.deepEqual(item.values.fields.hard_mode_flag_delay, { value: null, unknown: 'FUNCTION_GENERATED' });
  assert.deepEqual(item.values.fields.shield_regen_speed, { value: null, unknown: 'NOT_FOUND' });
  assert.deepEqual(item.values.fields.retreat_health_threshold, { value: null, unknown: 'NOT_FOUND' });
  assert.deepEqual(validateEntityItem('encounters', item, { commit: envelope.sourceCommit }), []);
  const { items, problems } = await build({ reader: reader(fixture({ 'scripts/settings/mission/templates/watertown_mission_templates.lua': missions('MissionObjectives.km_enforcer') })), text, envelope });
  assert.deepEqual(items, []);
  assert.equal(problems[0].code, 'KEY_NOT_STATIC');
});
