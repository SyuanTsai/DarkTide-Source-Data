import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from '../../pipeline/entities/maelstromModifiers.mjs';
import { validateEntityItem } from '../../pipeline/lib/entities.mjs';

const COMMIT = '185d23f0469d9e90bf3db0f91dae99052ff35935';
const reader = files => ({ exists: p => p in files, read: p => files[p], list: () => [] });
const text = { lookup: k => k === 'loc_circumstance_flash_mission_01_title' ? { en: 'Maelstrom One', zh: '漩渦一' }
  : k === 'loc_circumstance_flash_mission_01_description' ? { en: 'Waves of Specialist Enemies.', zh: '專家敵人波次。' } : null };
const C = 'scripts/settings/circumstance/';
const M = 'scripts/settings/mutator/';

// Helper bodies copied verbatim from 1.14.3; the extractor pins their sha256.
const EXTRACT_CIRCUMSTANCES = `local function _extract_circumstance_templates(path)
	local circumstances = require(path)

	for name, circumstance_data in pairs(circumstances) do
		circumstance_templates[name] = circumstance_data
	end
end`;
const EXTRACT_MUTATORS = `local function _extract_mutator_templates(path)
	local mutators = require(path)

	for name, mutator_data in pairs(mutators) do
		mutator_templates[name] = mutator_data
	end
end`;

const fixture = ({ order = ['other', 'flash_mission'] } = {}) => ({
  [C + 'circumstance_templates.lua']: `local circumstance_templates = {}

${EXTRACT_CIRCUMSTANCES}

${order.map(n => `_extract_circumstance_templates("${C}templates/${n}_circumstance_template")`).join('\n')}

return settings("CircumstanceTemplates", circumstance_templates)
`,
  [C + 'templates/other_circumstance_template.lua']: 'local t = {\n\tdefault = { mutators = {} },\n}\n\nreturn t\n',
  [C + 'templates/flash_mission_circumstance_template.lua']: `local MissionOverrides = require("scripts/settings/circumstance/mission_overrides")
local only_melee_mission_overrides = MissionOverrides.merge("no_ammo_pickups", "more_grenade_pickups")
local circumstance_templates = {
	flash_mission_01 = {
		theme_tag = "darkness",
		mutators = {
			"mutator_waves_of_specials",
			"mutator_darkness_los",
			"mutator_missing",
		},
		ui = {
			description = "loc_circumstance_flash_mission_01_description",
			display_name = "loc_circumstance_flash_mission_01_title",
		},
	},
	high_flash_mission_01 = {
		mutators = {
			"mutator_ability_cooldown_reduction",
		},
		ui = {
			display_name = "loc_circumstance_flash_mission_01_title",
		},
		mission_overrides = only_melee_mission_overrides,
	},
	six_one_flash_mission_01 = {
		mutators = {
			"mutator_waves_of_specials",
		},
	},
}

return circumstance_templates
`,
  [M + 'mutator_templates.lua']: `local mutator_templates = {}

${EXTRACT_MUTATORS}

_extract_mutator_templates("${M}templates/mutator_modify_pacing_templates")
_extract_mutator_templates("${M}templates/mutator_positive_templates")

return settings("MutatorTemplates", mutator_templates)
`,
  [M + 'templates/mutator_modify_pacing_templates.lua']: `local HordeCompositions = require("scripts/managers/pacing/horde_pacing/horde_compositions")
local mutator_templates = {
	mutator_waves_of_specials = {
		class = "scripts/managers/mutator/mutators/mutator_modify_pacing",
		init_modify_pacing = {
			max_alive_specials_multiplier = 1.6,
			specials_timer_modifier = 0.75,
			chance_of_coordinated_strike = 2 * RuntimeScale,
			composition = HordeCompositions.mutator_chaos_hounds,
			max_of_same_override = {
				chaos_hound = 4,
			},
		},
	},
	mutator_darkness_los = {
		class = "scripts/managers/mutator/mutators/mutator_modify_pacing",
	},
}

return mutator_templates
`,
  [M + 'templates/mutator_positive_templates.lua']: `local mutator_templates = {
	mutator_ability_cooldown_reduction = {
		class = "scripts/managers/mutator/mutators/mutator_positive",
		buff_templates = {
			"mutator_player_cooldown_reduction",
		},
	},
}

return mutator_templates
`,
  'scripts/settings/buff/mutator_buff_templates.lua': `local templates = {}

templates.mutator_player_cooldown_reduction = {
	class_name = "buff",
	stat_buffs = {
		combat_ability_resource_cost_per_use_modifier = -0.2,
	},
}

return templates
`,
  'scripts/settings/boss/grudge_marks/grudge_marks_configs.lua': `local GrudgeMarksConfigs = {
	maelstrom_4 = {
		max_num_grudge_marks = 1,
		min_num_grudge_marks = 0,
	},
	maelstrom_5 = {
		max_num_grudge_marks = 2,
		min_num_grudge_marks = 0,
	},
	havoc_16 = {
		max_num_grudge_marks = 1,
		min_num_grudge_marks = 0,
	},
}

return GrudgeMarksConfigs
`,
  'scripts/extension_systems/perception/minion_perception_extension.lua': `local MinionPerceptionExtension = class("MinionPerceptionExtension")
local CIRCUMSTANCE_DETECTION_DISTANCE_LOS_REQUIREMENTS = {
	mutator_darkness_los = 15,
	mutator_ventilation_purge_los = 30,
}

return MinionPerceptionExtension
`,
  'scripts/utilities/minion_target_selection.lua': `local MinionTargetSelection = {}
local CIRCUMSTANCE_DETECTION_RADIUS_MODIFIERS = {
	mutator_darkness_los = 0.5,
	mutator_ventilation_purge_los = 0.7,
}

return MinionTargetSelection
`,
});
const run = files => build({ reader: reader(files), text, envelope: { sourceCommit: COMMIT } });
const byKey = items => Object.fromEntries(items.map(i => [i.key, i]));

// Scenario: a flash module with regular, high and six_one circumstances.
// Purpose: only (high_)flash_mission_NN are selected; mutator parameters,
// buff stats, LOS tables, grudge configs and override names are read statically.
test('maelstromModifiers reads flash circumstances and their mutators', async () => {
  const { items, problems } = await run(fixture());
  const m = byKey(items);
  assert.deepEqual(Object.keys(m).sort(), ['flash_mission_01', 'high_flash_mission_01']);
  const f = m.flash_mission_01.values.fields;
  assert.equal(m.flash_mission_01.id, 'darktide:maelstrom_modifier:flash_mission_01');
  assert.deepEqual(m.flash_mission_01.name, { en: 'Maelstrom One', zh: '漩渦一', origin: 'official' });
  // The description loc key becomes the entity's official text; an entity without one has none.
  assert.deepEqual(m.flash_mission_01.official, { en: 'Waves of Specialist Enemies.', zh: '專家敵人波次。' });
  assert.equal(Object.hasOwn(m.high_flash_mission_01, 'official'), false);
  assert.deepEqual(f.mutators, { value: ['mutator_waves_of_specials', 'mutator_darkness_los', 'mutator_missing'] });
  assert.deepEqual(f.waves_of_specials_specials_timer_modifier, { value: 0.75 });
  assert.deepEqual(f.waves_of_specials_max_alive_specials_multiplier, { value: 1.6, unit: 'multiplier' });
  assert.deepEqual(f.waves_of_specials_max_of_same_override_chaos_hound, { value: 4 });
  assert.equal(f.waves_of_specials_composition, undefined); // registry link, not a value
  assert.deepEqual(f.darkness_los_detection_los_distance, { value: 15, unit: 'meters' });
  assert.deepEqual(f.darkness_los_detection_radius_multiplier, { value: 0.5, unit: 'multiplier' });
  assert.deepEqual(f.grudge_marks_challenge_thresholds, { value: [4, 5], unit: 'level' });
  assert.deepEqual(f.grudge_marks_maelstrom_5_max_num_grudge_marks, { value: 2, unit: 'count' });
  assert.equal(f.grudge_marks_havoc_16_max_num_grudge_marks, undefined);
  const h = m.high_flash_mission_01.values.fields;
  assert.deepEqual(h.mission_overrides, { value: ['no_ammo_pickups', 'more_grenade_pickups'] });
  assert.deepEqual(h.ability_cooldown_reduction_combat_ability_resource_cost_per_use_modifier, { value: -0.2 });
  for (const i of items) assert.deepEqual(validateEntityItem('maelstromModifiers', i), []);
  assert.ok(!problems.some(p => ['HELPER_CHANGED', 'REGISTRY_ORDER'].includes(p.code)), JSON.stringify(problems));
});

// Scenario: arithmetic on a runtime name and a mutator missing from the registry.
// Purpose: both stay unknown with a problem instead of being guessed or dropped.
test('maelstromModifiers keeps unresolvable values unknown', async () => {
  const { items, problems } = await run(fixture());
  const f = byKey(items).flash_mission_01.values.fields;
  assert.deepEqual(f.waves_of_specials_chance_of_coordinated_strike, { value: null, unknown: 'DYNAMIC_VALUE' });
  assert.deepEqual(f.missing_template, { value: null, unknown: 'NOT_FOUND' });
  assert.ok(problems.some(p => p.code === 'VALUE_NOT_STATIC'));
  assert.ok(problems.some(p => p.code === 'MUTATOR_NOT_FOUND'));
});

// Scenario: another circumstance module is registered after the flash module.
// Purpose: a possible later override of the selected entries is reported.
test('maelstromModifiers reports a flash module that is not registered last', async () => {
  const { problems } = await run(fixture({ order: ['flash_mission', 'other'] }));
  assert.ok(problems.some(p => p.code === 'REGISTRY_ORDER'));
});
