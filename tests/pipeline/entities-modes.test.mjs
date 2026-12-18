import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build, MARK_SETTINGS, MARK_CONFIGS } from '../../pipeline/entities/modes.mjs';
import { validateEntityItem } from '../../pipeline/lib/entities.mjs';
import { createSourceReader } from '../../pipeline/lib/source-reader.mjs';

const reader = files => ({ exists: p => p in files, read: p => files[p], list: () => [] });
const names = { loc_havoc_name: { en: 'Havoc', zh: '浩劫' }, loc_mission_board_maelstrom_header: { en: 'Maelstrom', zh: '大漩渦' } };
const text = { lookup: k => names[k] ?? null };
const envelope = { sourceCommit: '185d23f0469d9e90bf3db0f91dae99052ff35935' };

// Token-identical (whitespace-condensed) copy of the audited 1.14.3 body.
const GENERATE = `local Havoc = {}

Havoc.generate_havoc_data = function (havoc_rank, seed)
seed = seed or math . random ( 23062419930608 , 2023062419930608 ) SEED = seed local num_circumstances = math . min ( math . floor (
havoc_rank / HavocSettings . num_ranks_per_circumstance ) + 1 , HavocSettings . max_circumstances ) local extra_circumstance ,
increased_difficulty , theme local themes = HavocSettings . themes local chance_for_default_theme = HavocSettings . chance_for_default_theme
local forced_themes_ranks = HavocSettings . forced_themes_ranks local circumstances_per_theme = HavocSettings . circumstances_per_theme
local use_theme = false for ii = 1 , # forced_themes_ranks do local checked_rank = forced_themes_ranks [ ii ] if havoc_rank == checked_rank
then use_theme = true break end end local value = _random ( 0 , 100 ) value = value * 0.01 if chance_for_default_theme < value then
use_theme = true end if not use_theme then theme = "default" else theme = themes [ _random ( 1 , # themes ) ] local possible_circumstances =
circumstances_per_theme [ theme ] extra_circumstance = possible_circumstances [ _random ( 1 , # possible_circumstances ) ] end local
missions = HavocSettings . missions [ theme ] local mission = missions [ _random ( 1 , # missions ) ] local factions = HavocSettings .
factions local faction = factions [ _random ( 1 , # factions ) ] local chosen_circumstances = "" local circumstances = table . clone (
HavocSettings . circumstances ) for ii = 1 , num_circumstances do local random_index = _random ( 1 , # circumstances ) local circumstance =
circumstances [ random_index ] if ii == 1 then chosen_circumstances = circumstance else chosen_circumstances = chosen_circumstances .. ":"
.. circumstance end table . remove ( circumstances , random_index ) if # circumstances == 0 then break end end if extra_circumstance then if
num_circumstances > 0 then chosen_circumstances = chosen_circumstances .. ":" .. extra_circumstance else chosen_circumstances =
extra_circumstance end end if havoc_rank >= 16 and havoc_rank <= 29 then increased_difficulty = "mutator_increased_difficulty"
chosen_circumstances = chosen_circumstances .. ":" .. increased_difficulty elseif havoc_rank >= 30 then increased_difficulty =
"mutator_highest_difficulty" chosen_circumstances = chosen_circumstances .. ":" .. increased_difficulty end local chosen_modifiers = ""
local current_modifer_level = HavocModifierConfig [ havoc_rank ] local index = 1 for name , tier_level in pairs ( current_modifer_level ) do
local hashed_modifier_name = NetworkLookup . havoc_modifiers [ name ] if index == 1 then chosen_modifiers = hashed_modifier_name .. "." ..
tier_level else chosen_modifiers = chosen_modifiers .. ":" .. hashed_modifier_name .. "." .. tier_level end index = index + 1 if index == #
current_modifer_level then break end end local difficulty = { } if havoc_rank <= 10 then difficulty . challenge = 3 difficulty . resistance
= 3 elseif havoc_rank >= 11 and havoc_rank <= 20 then difficulty . challenge = 4 difficulty . resistance = 4 elseif havoc_rank >= 21 and
havoc_rank <= 30 then difficulty . challenge = 5 difficulty . resistance = 4 else difficulty . challenge = 5 difficulty . resistance = 5 end
local data = string . format ( "%s;%d;%s;%s;%s;%s;%s;%s" , mission , havoc_rank , theme , faction , chosen_circumstances , chosen_modifiers
, difficulty . challenge , difficulty . resistance ) return data
end

return Havoc
`;
const DIFFICULTY = (step = 1) => `local DifficultyManager = class("DifficultyManager")

DifficultyManager.get_difficulty = function (self)
	local difficulty = self._challenge
	local danger_settings = self:get_danger_settings()

	if danger_settings.is_auric then
		difficulty = difficulty + ${step}
	end

	return difficulty
end

return DifficultyManager
`;
const fixture = (o = {}) => ({
  [MARK_SETTINGS]: `local settings = {}

settings.rules = {
	restrictions = {
		max_grudge_marks_applied = 3,
		max_num_aoe_buffs_applied = 1,
	},
	mission_type = table.enum_from_array({
		"havoc",
		"maelstrom",
	}),
}

return settings
`,
  [MARK_CONFIGS]: `local GrudgeMarksConfigs = {
	maelstrom_4 = { max_num_grudge_marks = 1, },
	maelstrom_5 = { max_num_grudge_marks = 2, },
	havoc_30 = { max_num_grudge_marks = 2, },
	havoc_16 = { max_num_grudge_marks = 1, },
	live_event_saints_grudge = { max_num_grudge_marks = 1, },
}

return GrudgeMarksConfigs
`,
  'scripts/settings/difficulty/danger_settings.lua': `local danger_levels = {
	{ challenge = 4, resistance = 4, is_auric = false, name = "damnation", },
	{ challenge = 5, resistance = 5, is_auric = true, name = "auric", },
}
local danger_settings = {
	danger_levels = danger_levels,
}

return settings("DangerSettings", danger_settings)
`,
  'scripts/settings/havoc_settings.lua': `local havoc_settings = {
	max_circumstances = 2,
	max_modifier_level = 5,
	num_ranks_per_circumstance = 5,
}

return settings("HavocSettings", havoc_settings)
`,
  'scripts/settings/havoc/havoc_modifier_config.lua': `local havoc_modifier_config = {
	{ horde_spawn_rate_increase = 1, },
	{ more_elites = 1, },
	{ horde_spawn_rate_increase = 2, },
}
local previous_table

for _, modifer_table in ipairs(havoc_modifier_config) do
	if previous_table ~= nil then
		for name, tier in pairs(previous_table) do
			if not modifer_table[name] then
				modifer_table[name] = tier
			end
		end
	end

	previous_table = modifer_table
end

return settings("HavocModiferConfig", havoc_modifier_config)
`,
  'scripts/settings/mutator/templates/mutator_modify_pacing_templates.lua': `local templates = {
	mutator_add_resistance = {
		init_modify_pacing = {
			modify_resistance = 1,
		},
	},
}

return templates
`,
  'scripts/settings/circumstance/templates/havoc_circumstance_template.lua': `local circumstance_templates = {
	mutator_highest_difficulty = {
		mutators = {
			"mutator_enable_auric",
			"mutator_add_resistance",
		},
	},
}

return circumstance_templates
`,
  'scripts/managers/difficulty/difficulty_manager.lua': DIFFICULTY(o.step),
  ...(o.noHavocLua ? {} : { 'scripts/utilities/havoc.lua': GENERATE }),
  'scripts/ui/views/havoc_play_view/havoc_play_view_definitions.lua': 'local v = Localize("loc_havoc_name")\nreturn v\n',
  'scripts/ui/views/mission_board_view/mission_board_view_settings.lua': 'local s = { maelstrom = "loc_mission_board_maelstrom_header" }\nreturn s\n',
});
const byKey = items => Object.fromEntries(items.map(i => [i.key, i]));
const values = item => Object.fromEntries(Object.entries(item.values.fields).map(([k, v]) => [k, v.value]));

// Scenario: grudge-mark configs, Auric danger level, Havoc settings and the
// pinned generate_havoc_data/get_difficulty bodies. Purpose: per-mode caps and
// Havoc rank structure come from Lua with source lines and official names.
test('UnitMD10_extracts mode caps, auric level and havoc rank structure', async () => {
  const { items, problems } = await build({ reader: reader(fixture()), text, envelope });
  assert.deepEqual(problems, []);
  const m = byKey(items);
  assert.deepEqual(m.maelstrom.name, { en: 'Maelstrom', zh: '大漩渦', origin: 'official' });
  const ma = values(m.maelstrom), hv = values(m.havoc);
  assert.deepEqual([ma.grudge_mark_thresholds, ma.max_grudge_marks], [[4, 5], [1, 2]]);
  assert.deepEqual([hv.grudge_mark_thresholds, hv.max_grudge_marks], [[16, 30], [1, 2]]);
  assert.deepEqual([ma.auric_challenge, ma.auric_resistance, ma.auric_difficulty], [5, 5, 6]);
  assert.equal(ma.max_aoe_grudge_marks, 1);
  assert.equal(ma.rank_range_low, undefined);
  assert.deepEqual(hv.rank_range_low, [1, 11, 21, 31]);
  assert.deepEqual(hv.rank_range_high, [10, 20, 30, 3]);
  assert.deepEqual(hv.rank_range_challenge, [3, 4, 5, 5]);
  assert.deepEqual(hv.rank_range_resistance, [3, 4, 4, 5]);
  assert.deepEqual([hv.increased_difficulty_rank, hv.highest_difficulty_rank, hv.highest_difficulty_resistance_bonus], [16, 30, 1]);
  assert.deepEqual([hv.max_circumstances, hv.max_circumstances_from_rank, hv.max_rank, hv.max_rank_horde_spawn_rate_tier], [2, 5, 3, 2]);
  assert.ok(m.havoc.source.files.some(f => f.path === 'scripts/utilities/havoc.lua' && f.line === 3));
  for (const item of items) assert.deepEqual(validateEntityItem('modes', item, { commit: envelope.sourceCommit }), []);
});

// Scenario: the havoc.lua body is missing and get_difficulty changed. Purpose:
// code-derived values become unknown with a problem; literal reads remain.
test('UnitMD20_unpinned code yields unknown values', async () => {
  const { items, problems } = await build({ reader: reader(fixture({ noHavocLua: true, step: 2 })), text, envelope });
  const h = byKey(items).havoc.values.fields;
  for (const k of ['rank_range_low', 'increased_difficulty_rank', 'max_circumstances_from_rank', 'auric_difficulty']) assert.deepEqual(h[k], { value: null, unknown: 'FUNCTION_GENERATED' }, k);
  assert.equal(h.max_circumstances.value, 2);
  assert.deepEqual(problems.map(p => p.code).sort(), ['HELPER_CHANGED', 'HELPER_CHANGED']);
  for (const item of items) assert.deepEqual(validateEntityItem('modes', item, { commit: envelope.sourceCommit }), []);
});

// Scenario: grudge-mark mission types define the modes. Purpose: exactly the
// enum keys become ids, and non-mode config keys are not counted as thresholds.
test('UnitMD30_selection is GrudgeMarksSettings.rules.mission_type', async () => {
  const files = fixture();
  files[MARK_SETTINGS] = files[MARK_SETTINGS].replace('"maelstrom",', '');
  const { items } = await build({ reader: reader(files), text, envelope });
  assert.deepEqual(items.map(i => i.id), ['darktide:mode:havoc']);
  const all = await build({ reader: reader(fixture()), text, envelope });
  assert.deepEqual(all.items.map(i => i.id).sort(), ['darktide:mode:havoc', 'darktide:mode:maelstrom']);
});

// Scenario: pinned 1.14.3 source. Purpose: both modes, only the AOE restriction
// (tainted by an unaudited helper in grudge_marks_settings.lua) is unknown.
test('InterMD90_real 1.14.3 modes', { skip: !process.env.DARKTIDE_SOURCE_CODE_REPO }, async () => {
  const real = createSourceReader({ repo: process.env.DARKTIDE_SOURCE_CODE_REPO, commit: envelope.sourceCommit });
  const { items, problems } = await build({ reader: real, text, envelope });
  assert.deepEqual(problems, []);
  const m = byKey(items);
  assert.deepEqual(Object.keys(m).sort(), ['havoc', 'maelstrom']);
  assert.deepEqual(values(m.havoc).rank_range_high, [10, 20, 30, 40]);
  assert.deepEqual(values(m.havoc).max_grudge_marks, [1, 2, 3]);
  assert.deepEqual(items.flatMap(i => Object.entries(i.values.fields).filter(([, v]) => v.value === null).map(([k]) => i.key + '.' + k)), ['havoc.max_aoe_grudge_marks', 'maelstrom.max_aoe_grudge_marks']);
});
