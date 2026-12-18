import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build, TRAITS, TEMPLATES, STEPPED } from '../../pipeline/entities/perks.mjs';
import { validateEntityItem } from '../../pipeline/lib/entities.mjs';

const reader = files => ({ exists: p => p in files, read: p => files[p], list: () => [] });
const text = { lookup: () => null };
const envelope = { sourceCommit: 'a'.repeat(40) };
const SETTINGS = 'scripts/settings/buff/buff_settings.lua';
const settings = 'local s = {}\ns.stat_buffs = table.enum("toughness_bonus", "block_cost_multiplier", "stamina_modifier", "max_health_modifier")\ns.meta_stat_buffs = table.enum("mission_reward_xp_modifier")\nreturn s';
const tier = body => `\t\t\t{\n\t\t\t\tstat_buffs = {\n${body}\n\t\t\t\t},\n\t\t\t},`;
const traits = (blockTier2 = '0.92') => `local BuffSettings = require("scripts/settings/buff/buff_settings")
local stat_buffs = BuffSettings.stat_buffs
local t = {}

table.make_unique(t)

t.gadget_block_cost_reduction = {
	format_values = {
		block_cost_multiplier = {
			format_type = "percentage",
			find_value = {
				buff_template_name = "gadget_block_cost_reduction",
				find_value_type = "trait_override",
				path = {
					"stat_buffs",
					stat_buffs.block_cost_multiplier,
				},
			},
			value_manipulation = function (value)
				return 100 - value * 100
			end,
		},
	},
	buffs = {
		gadget_block_cost_reduction = {
${tier('[stat_buffs.block_cost_multiplier] = 0.94,')}
${tier(`[stat_buffs.block_cost_multiplier] = ${blockTier2},`)}
		},
	},
}
t.gadget_damage_reduction_vs_hounds = {
	buffs = {
		gadget_damage_reduction_vs_hounds = {
${tier('[stat_buffs.damage_taken_by_chaos_hound_multiplier] = 0.95,')}
${tier('[stat_buffs.damage_taken_by_chaos_hound_multiplier] = 0.9,')}
		},
	},
}
t.gadget_innate_health_increase = {
	buffs = {
		gadget_innate_health_increase = {
			{},
			{},
		},
	},
}
t.gadget_stamina_increase = {
	buffs = {
		gadget_stamina_increase = {
			{},
			{},
		},
	},
}

return t`;
const lerp = (digits = 2) => `local function value_lerp_2dp(min, max, lerp_t)\n\tlocal value = math.lerp(min, max, lerp_t)\n\n\tvalue = math.round_with_precision(value, ${digits})\n\n\treturn value\nend\n`;
const templates = (digits) => `local BuffSettings = require("scripts/settings/buff/buff_settings")
local stat_buffs = BuffSettings.stat_buffs

${lerp(digits)}
local templates = {}

templates.gadget_innate_health_increase = {
	class_name = "buff",
	lerped_stat_buffs = {
		[stat_buffs.max_health_modifier] = {
			max = 0.25,
			min = 0.05,
			lerp_value_func = value_lerp_2dp,
		},
	},
}
templates.gadget_stamina_increase = {
	class_name = "stepped_range_buff",
	stat_buffs = {
		[stat_buffs.stamina_modifier] = {
			1,
			2,
			3,
		},
	},
}

return templates`;
// Body copied from the pinned 1.14.3 SteppedRangeBuff.init.
const stepped = `local SteppedRangeBuff = class("SteppedRangeBuff", "Buff")

SteppedRangeBuff.init = function (self, context, template, start_time, instance_id, ...)
	SteppedRangeBuff.super.init(self, context, template, start_time, instance_id, ...)

	local lerp_value = self._template_context.buff_lerp_value

	lerp_value = math.round(lerp_value * 100) * 0.01
	self._duration_progress = 0
	self._start_time = start_time
	self._instance_id = instance_id
	self._finished = false
	self._lerped_stat_buffs = {}

	local stat_buffs = {}

	for key, range in pairs(template.stat_buffs) do
		local min = 1
		local max = #range
		local value = math.lerp(min, max, lerp_value)
		local index = math.round(value)

		stat_buffs[key] = range[index]
	end

	self._lerp_value = lerp_value
	self._stat_buffs = stat_buffs
end

return SteppedRangeBuff
`;
const fixture = (o = {}) => ({ [SETTINGS]: settings, [TRAITS]: traits(o.blockTier2), [TEMPLATES]: templates(o.digits), [STEPPED]: o.stepped ?? stepped });
const byKey = items => Object.fromEntries(items.map(i => [i.key, i.values.fields]));

// Scenario: tiered, generated-key, lerped and stepped curio traits. Purpose:
// every value is read from the fixture Lua and items validate.
test('perks: extracts tier arrays, display values, lerp and stepped values', async () => {
  const { items, problems } = await build({ reader: reader(fixture()), text, envelope });
  assert.deepEqual(problems, []);
  const f = byKey(items);
  assert.deepEqual(f.gadget_block_cost_reduction.block_cost_multiplier, { value: [0.94, 0.92], unit: 'multiplier' });
  assert.deepEqual(f.gadget_block_cost_reduction.block_cost_multiplier_display, { value: [6, 8], unit: 'percent' });
  assert.deepEqual(f.gadget_block_cost_reduction.tier_count, { value: 2, unit: 'count' });
  assert.deepEqual(f.gadget_damage_reduction_vs_hounds.damage_taken_by_chaos_hound_multiplier.value, [0.95, 0.9]);
  assert.deepEqual(f.gadget_innate_health_increase.max_health_modifier_min, { value: 0.05, unit: 'ratio' });
  assert.deepEqual(f.gadget_innate_health_increase.max_health_modifier_max, { value: 0.25, unit: 'ratio' });
  assert.deepEqual(f.gadget_innate_health_increase.max_health_modifier_round_decimals, { value: 2, unit: 'count' });
  assert.deepEqual(f.gadget_stamina_increase.stamina_modifier_steps, { value: [1, 2, 3], unit: 'count' });
  assert.deepEqual(f.gadget_stamina_increase.stamina_modifier_step_thresholds, { value: [0.25, 0.75], unit: 'ratio' });
  for (const item of items) assert.deepEqual(validateEntityItem('perks', item, { commit: envelope.sourceCommit }), []);
});

// Scenario: a tier value is a runtime call and both pinned helpers changed.
// Purpose: none of them is guessed; they become unknown with problems.
test('perks: dynamic tier value and changed helpers become unknown', async () => {
  const changed = stepped.replace('math.round(value)', 'math.floor(value)');
  const { items, problems } = await build({ reader: reader(fixture({ blockTier2: 'compute_cost()', digits: 3, stepped: changed })), text, envelope });
  const f = byKey(items);
  assert.deepEqual(f.gadget_block_cost_reduction.block_cost_multiplier, { value: null, unknown: 'DYNAMIC_VALUE' });
  assert.equal(f.gadget_block_cost_reduction.block_cost_multiplier_display.unknown, 'FUNCTION_GENERATED');
  assert.equal(f.gadget_innate_health_increase.max_health_modifier_round_decimals.unknown, 'FUNCTION_GENERATED');
  assert.equal(f.gadget_stamina_increase.stamina_modifier_step_thresholds.unknown, 'FUNCTION_GENERATED');
  assert.deepEqual(f.gadget_stamina_increase.stamina_modifier_steps.value, [1, 2, 3]);
  assert.deepEqual(problems.map(p => p.code).sort(), ['DISPLAY_NOT_STATIC', 'HELPER_CHANGED', 'HELPER_CHANGED']);
});

// Scenario: the trait registry decides the item set. Purpose: one item per
// gadget_traits_common entry, ids derived from the registry keys.
test('perks: selection is every gadget_traits_common entry', async () => {
  const { items } = await build({ reader: reader(fixture()), text, envelope });
  assert.deepEqual(items.map(i => i.id).sort(), ['gadget_block_cost_reduction', 'gadget_damage_reduction_vs_hounds', 'gadget_innate_health_increase', 'gadget_stamina_increase'].map(k => `darktide:perk:${k}`));
  assert.ok(items.every(i => i.name.origin === 'internal' && i.name.en === i.key));
  const empty = await build({ reader: reader({ ...fixture(), [TRAITS]: 'local t = {}\nreturn t' }), text, envelope });
  assert.equal(empty.items.length, 0);
});
