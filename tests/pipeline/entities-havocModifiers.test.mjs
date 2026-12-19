import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build, SETTINGS, CONFIG, BUFFS } from '../../pipeline/entities/havocModifiers.mjs';
import { validateEntityItem } from '../../pipeline/lib/entities.mjs';
import { createSourceReader } from '../../pipeline/lib/source-reader.mjs';

const reader = files => ({ exists: p => p in files, read: p => files[p], list: () => [] });
const text = { lookup: () => null };
const envelope = { sourceCommit: '185d23f0469d9e90bf3db0f91dae99052ff35935' };

const settings = (ammoTier2 = '0.65') => `local SOME = require("scripts/settings/unknown")
local havoc_settings = {
	max_modifier_level = 5,
	modifier_templates = {
		ammo_pickup_modifier = {
			{
				ammo_pickup_modifier = 0.85,
			},
			{
				ammo_pickup_modifier = ${ammoTier2},
			},
		},
		reduce_toughness = {
			{
				add_player_buff = "havoc_toughness_modifier_1",
			},
			{
				add_player_buff = "havoc_toughness_modifier_2",
			},
		},
		more_elites = {
			{ add_more_elites = 0.15, },
			{ add_more_elites = 0.35, },
			{ add_more_elites = 0.5, },
		},
	},
	positive_modifier_templates = {
		positive_stamina_modifier = {
			{ add_player_buff = "havoc_positive_stamina_01", },
			{ add_player_buff = "havoc_positive_stamina_02", },
		},
	},
}

havoc_settings.modifiers = {}

for modifier_name, _ in pairs(havoc_settings.modifier_templates) do
	havoc_settings.modifiers[#havoc_settings.modifiers + 1] = modifier_name
end

return settings("HavocSettings", havoc_settings)
`;
const config = (assign = 'modifer_table[name] = tier') => `local havoc_modifier_config = {
	{
		ammo_pickup_modifier = 1,
		more_elites = 1,
		reduce_toughness = 1,
	},
	{
		reduce_toughness = 2,
	},
	{
		ammo_pickup_modifier = 2,
		more_elites = 3,
	},
}
local previous_table

for _, modifer_table in ipairs(havoc_modifier_config) do
	if previous_table ~= nil then
		for name, tier in pairs(previous_table) do
			if not modifer_table[name] then
				${assign}
			end
		end
	end

	previous_table = modifer_table
end

return settings("HavocModiferConfig", havoc_modifier_config)
`;
const buffs = (pick = 'values[tier]') => `local BuffSettings = require("scripts/settings/buff/buff_settings")
local buff_stat_buffs = BuffSettings.stat_buffs
local templates = {}

table.make_unique(templates)

local DEFAULT_TIERED_BASE_TEMPLATE = {
	class_name = "buff",
	predicted = false,
}

local function _add_tiered_stat_buff_templates(name_format, values_by_stat, optional_base_template)
	local num_tiers

	for stat_name, values in pairs(values_by_stat) do
		num_tiers = num_tiers or #values
	end

	for tier = 1, num_tiers do
		local stat_buffs = {}

		for stat_name, values in pairs(values_by_stat) do
			stat_buffs[buff_stat_buffs[stat_name]] = ${pick}
		end

		local template = table.clone(optional_base_template or DEFAULT_TIERED_BASE_TEMPLATE)

		template.stat_buffs = stat_buffs
		templates[string.format(name_format, tier)] = template
	end
end

_add_tiered_stat_buff_templates("havoc_toughness_modifier_%d", {
	toughness = {
		-10,
		-15,
	},
})
_add_tiered_stat_buff_templates("havoc_positive_stamina_%02d", {
	stamina_modifier = {
		1,
		2,
	},
})

return templates
`;
const files = (o = {}) => ({ [SETTINGS]: settings(o.ammoTier2), [CONFIG]: config(o.assign), [BUFFS]: buffs(o.pick) });
const byKey = items => Object.fromEntries(items.map(i => [i.key, i]));

// Scenario: literal tier values, buff references through the pinned tiered
// helper, and rank rows with carry-forward. Purpose: per-tier arrays and rank
// spans are read from Lua, with source lines, and pass schema validation.
test('UnitHM10_extracts tier values, helper-generated buff stats and rank spans', async () => {
  const { items, problems } = await build({ reader: reader(files()), text, envelope });
  assert.deepEqual(problems, []);
  const m = byKey(items);
  assert.deepEqual(m.ammo_pickup_modifier.values.fields.ammo_pickup_modifier, { value: [0.85, 0.65], unit: 'multiplier' });
  assert.deepEqual(m.ammo_pickup_modifier.values.fields.tier_rank_low, { value: [1, 3], unit: 'level' });
  assert.deepEqual(m.ammo_pickup_modifier.values.fields.tier_rank_high, { value: [2, 3], unit: 'level' });
  assert.deepEqual(m.reduce_toughness.values.fields.toughness, { value: [-10, -15], unit: 'points' });
  assert.deepEqual(m.reduce_toughness.values.fields.tier_rank_low.value, [1, 2]);
  assert.deepEqual(m.reduce_toughness.values.fields.tier_rank_high.value, [1, 3]);
  // A tier never assigned to a rank stays null, not interpolated.
  assert.deepEqual(m.more_elites.values.fields.tier_rank_low.value, [1, null, 3]);
  assert.deepEqual(m.positive_stamina_modifier.values.fields.stamina_modifier, { value: [1, 2], unit: 'points' });
  assert.ok(m.reduce_toughness.source.files.some(f => f.path === BUFFS && f.line > 0));
  assert.equal(m.ammo_pickup_modifier.name.origin, 'internal');
  for (const item of items) assert.deepEqual(validateEntityItem('havocModifiers', item, { commit: envelope.sourceCommit }), []);
});

// Scenario: the tiered helper body, the carry-forward loop, or a template value
// is not the audited static form. Purpose: values become unknown with a
// problem instead of being computed from an unverified body.
test('UnitHM20_changed helpers and dynamic values become unknown', async () => {
  const { items, problems } = await build({ reader: reader(files({ pick: 'values[1]', assign: 'modifer_table[name] = tier + 1', ammoTier2: 'SOME.value' })), text, envelope });
  const m = byKey(items);
  assert.deepEqual(m.reduce_toughness.values.fields.add_player_buff, { value: null, unknown: 'FUNCTION_GENERATED' });
  assert.equal(m.reduce_toughness.values.fields.toughness, undefined);
  assert.equal(m.ammo_pickup_modifier.values.fields.ammo_pickup_modifier.value, null);
  assert.equal(m.ammo_pickup_modifier.values.fields.tier_rank_low.unknown, 'FUNCTION_GENERATED');
  assert.deepEqual(problems.map(p => p.code).sort(), ['HELPER_CHANGED', 'HELPER_CHANGED']);
  for (const item of items) assert.deepEqual(validateEntityItem('havocModifiers', item, { commit: envelope.sourceCommit }), []);
});

// Scenario: two template groups. Purpose: the id set is exactly the union of
// modifier_templates and positive_modifier_templates keys; only rank-config
// modifiers carry rank spans.
test('UnitHM30_selection is the union of both template groups', async () => {
  const { items } = await build({ reader: reader(files()), text, envelope });
  assert.deepEqual(items.map(i => i.id).sort(), ['ammo_pickup_modifier', 'more_elites', 'positive_stamina_modifier', 'reduce_toughness'].map(k => `darktide:havoc_modifier:${k}`));
  assert.equal(byKey(items).positive_stamina_modifier.values.fields.tier_rank_low, undefined);
  assert.equal(byKey(items).more_elites.values.fields.tier_count.value, 3);
});

// Scenario: pinned 1.14.3 source. Purpose: 18 ranked + 8 positive modifiers, no unknowns.
test('InterHM90_real 1.14.3 havoc modifiers', { skip: !process.env.DARKTIDE_SOURCE_CODE_REPO }, async () => {
  const real = createSourceReader({ repo: process.env.DARKTIDE_SOURCE_CODE_REPO, commit: envelope.sourceCommit });
  const { items, problems } = await build({ reader: real, text, envelope });
  assert.deepEqual(problems, []);
  assert.equal(items.length, 26);
  assert.equal(items.filter(i => i.values.fields.tier_rank_low).length, 18);
  assert.equal(items.flatMap(i => Object.values(i.values.fields)).filter(v => v.value === null).length, 0);
});
