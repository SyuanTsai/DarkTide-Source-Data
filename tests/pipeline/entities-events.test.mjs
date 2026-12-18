import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build, registeredEvents, LIVE_EVENTS } from '../../pipeline/entities/events.mjs';
import { EVENT_FIELDS } from '../../pipeline/entities/events-fields.mjs';
import { readField, sha256, sourceBlock, topLocal } from '../../pipeline/entities/events-lua.mjs';
import { createSkillResolver } from '../../pipeline/lib/skill-lua.mjs';
import { validateEntityItem } from '../../pipeline/lib/entities.mjs';

const reader = files => ({ exists: p => p in files, read: p => files[p], list: () => [] });
const text = { lookup: k => k === 'loc_abhuman_event_name' ? { en: 'The Waking Giants', zh: '甦醒的巨人' } : null };
const envelope = { sourceCommit: 'a'.repeat(40) };
const MT = 'scripts/settings/mutator/templates/mutator_extra_trickle_templates.lua';
const MP = 'scripts/settings/mutator/templates/mutator_modify_pacing_templates.lua';
const TORMENT = 'scripts/managers/mutator/mutators/mutator_gameplay/mutator_gameplay_live_event_torment.lua';
const registry = names => `local live_events = {}\n\nlocal function _add_live_event(event_name)\n\tlocal event_config = require("scripts/settings/live_event/" .. event_name)\n\tlocal id = event_config.id\n\n\tlive_events[id] = event_config\nend\n\n${names.map(n => `_add_live_event("${n}")`).join('\n')}\n\nreturn settings("LiveEvents", live_events)\n`;
const config = (id, extra = '') => `local e = {\n\tid = "${id}",\n\tname = "loc_${id}_event_name",\n${extra}}\n\nreturn e\n`;
const trickle = alive => `local t = {\n\tmutator_live_abhuman_trickle = {\n\t\ttrickle_horde_templates = {\n\t\t\t{\n\t\t\t\tmin_players_alive = ${alive},\n\t\t\t\tnot_during_terror_events = true,\n\t\t\t},\n\t\t},\n\t},\n}\n\nreturn t\n`;
const pacing = 'local t = {\n\tmutator_live_abhuman_monster = {\n\t\tmodify_pacing = {\n\t\t\tmonster_breed_name = {\n\t\t\t\t"chaos_plague_ogryn",\n\t\t\t},\n\t\t},\n\t},\n}\n\nreturn t\n';
const fixture = (over = {}) => ({
  [LIVE_EVENTS]: registry(['abhuman', 'moebian_21', 'torment']),
  'scripts/settings/live_event/abhuman.lua': config('abhuman', '\tstat = "live_event_abhuman_won",\n'),
  'scripts/settings/live_event/moebian_21.lua': config('infected_moebian', '\tstat = "live_event_moebian_21_deliveries",\n'),
  'scripts/settings/live_event/torment.lua': config('torment', '\tobjectives = {\n\t\t{\n\t\t\tstat = "a_stat",\n\t\t},\n\t\t{\n\t\t\tstat = "b_stat",\n\t\t},\n\t},\n'),
  [MT]: trickle(2), [MP]: pacing,
  [TORMENT]: 'local M = {}\nlocal TORMENT_SPAWN_DELAY = 5\n\nM.start = function (self)\n\tself.t = TORMENT_SPAWN_DELAY\nend\n\nreturn M\n',
  ...over,
});

// Scenario: three registered live event files, one whose file name differs from its id.
// Purpose: the event set and keys come from live_events.lua and each file's `id`.
test('events: selection follows _add_live_event registrations and config ids', async () => {
  const { items, problems } = await build({ reader: reader(fixture()), text, envelope });
  assert.deepEqual(items.map(i => i.key), ['abhuman', 'infected_moebian', 'torment']);
  assert.equal(items[1].id, 'darktide:event:infected_moebian');
  assert.deepEqual(registeredEvents(reader(fixture())).files.map(f => f.name), ['abhuman', 'moebian_21', 'torment']);
  // Field sources for events absent from the registry are reported, not invented.
  const orphan = problems.filter(p => p.code === 'FIELDS_WITHOUT_EVENT');
  assert.equal(orphan.length, Object.keys(EVENT_FIELDS).filter(k => !['abhuman', 'infected_moebian', 'torment'].includes(k)).length);
  for (const item of items) assert.deepEqual(validateEntityItem('events', item, { commit: envelope.sourceCommit }), []);
});

// Scenario: literal values at resolver paths and a top-level class constant.
// Purpose: normal extraction keeps value, unit and source line.
test('events: reads literal fields, objective stats and official names', async () => {
  const { items } = await build({ reader: reader(fixture()), text, envelope });
  const [abhuman, , torment] = items;
  assert.deepEqual(abhuman.name, { en: 'The Waking Giants', zh: '甦醒的巨人', origin: 'official' });
  assert.deepEqual(abhuman.values.fields.progress_stat, { value: 'live_event_abhuman_won' });
  assert.deepEqual(abhuman.values.fields.extra_wave_min_players_alive, { value: 2, unit: 'count' });
  assert.deepEqual(abhuman.values.fields.extra_wave_paused_during_terror_events, { value: true });
  assert.deepEqual(abhuman.values.fields.monster_breeds, { value: ['chaos_plague_ogryn'] });
  assert.ok(abhuman.source.files.some(f => f.path === MT && f.line === 5));
  assert.ok(abhuman.source.files.some(f => f.path === LIVE_EVENTS && f.line === 10));
  assert.deepEqual(torment.values.fields.progress_stat, { value: ['a_stat', 'b_stat'] });
  assert.deepEqual(torment.values.fields.boss_spawn_delay, { value: 5, unit: 'seconds' });
  assert.equal(torment.name.origin, 'internal');
});

// Scenario: values the static reader cannot prove.
// Purpose: a call result, a missing file and a later-written constant stay unknown.
test('events: unresolvable values become unknown, never guessed', async () => {
  const files = fixture({
    [MT]: trickle('compute_alive()'),
    [TORMENT]: 'local M = {}\nlocal TORMENT_SPAWN_DELAY = 5\n\nM.start = function (self)\n\tTORMENT_SPAWN_DELAY = 9\nend\n\nreturn M\n',
  });
  const { items } = await build({ reader: reader(files), text, envelope });
  const [abhuman, , torment] = items;
  assert.equal(abhuman.values.fields.extra_wave_min_players_alive.value, null);
  assert.equal(abhuman.values.fields.extra_wave_min_players_alive.unknown, 'FUNCTION_GENERATED');
  assert.deepEqual(torment.values.fields.boss_spawn_delay, { value: null, unknown: 'DYNAMIC_VALUE' });
  assert.deepEqual(torment.values.fields.witch_trigger_distance, { value: null, unknown: 'NOT_FOUND' });
  for (const item of items) assert.deepEqual(validateEntityItem('events', item, { commit: envelope.sourceCommit }), []);
});

// Scenario: a value read from inside a Lua function body.
// Purpose: it is only read while the whole block matches its pinned sha256.
test('events: pinned function literal is read only while its body hash matches', () => {
  const file = 'scripts/x.lua';
  const body = 'stat_definitions.won = {\n\ttrigger = function (self)\n\t\tif level < 30 then\n\t\t\treturn 1\n\t\tend\n\tend,\n}';
  const src = `local stat_definitions = {}\n\n${body}\n\nreturn stat_definitions\n`;
  const block = sourceBlock(reader({ [file]: src }), file, 'stat_definitions.won = {');
  assert.equal(block.text, body);
  const spec = { block: file, anchor: 'stat_definitions.won = {', sha: sha256(body), re: /level < (\d+)/, unit: 'level' };
  const r = createSkillResolver(reader({ [file]: src })), files = [], problems = [];
  assert.deepEqual(readField(r, reader({ [file]: src }), spec, files, problems, 't'), { value: 30, unit: 'level' });
  assert.deepEqual(files, [{ path: file, line: 5 }]);
  const changed = src.replace('< 30', '< 25');
  const out = readField(createSkillResolver(reader({ [file]: changed })), reader({ [file]: changed }), spec, [], problems, 't');
  assert.deepEqual(out, { value: null, unknown: 'FUNCTION_GENERATED' });
  assert.equal(problems[0].code, 'PINNED_BLOCK_CHANGED');
});

// Scenario: top-level constant tables in class files.
// Purpose: literal arrays are read; mutating table calls make them dynamic.
test('events: top-level local arrays are static only without later mutation', () => {
  const file = 'scripts/c.lua';
  const src = rest => `local A = {\n\t0.15,\n\t0.35,\n\t1,\n}\n${rest}\nreturn {}\n`;
  assert.deepEqual(topLocal(reader({ [file]: src('local x = A[1]') }), file, 'A'), { type: 'table', values: [0.15, 0.35, 1], line: 1 });
  assert.deepEqual(topLocal(reader({ [file]: src('local x = table.remove(A, 1)') }), file, 'A'), { reason: 'DYNAMIC_VALUE' });
  assert.deepEqual(topLocal(reader({ [file]: src('') }), file, 'B'), { reason: 'NOT_FOUND' });
});
