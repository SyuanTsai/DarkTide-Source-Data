import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build, POCKETABLES, PICKUPS, BUFF_FILES, ABILITIES, BROKER_TALENTS } from '../../pipeline/entities/stimms.mjs';
import { validateEntityItem } from '../../pipeline/lib/entities.mjs';

const reader = files => ({ exists: p => p in files, read: p => files[p], list: prefix => Object.keys(files).filter(p => p.startsWith(prefix)) });
const text = { lookup: k => k === 'loc_pickup_syringe_pocketable_03' ? { en: 'Combat Stimm', zh: '作戰興奮劑' } : null };
const envelope = { sourceCommit: 'b'.repeat(40) };
const GEN = 'syringe_pocketable_weapon_template_generator';
const pocketable = (buff, { consume = true, givable = true, cost = false, generator = true } = {}) => `local ${GEN} = require("scripts/settings/equipment/weapon_templates/weapon_template_generators/${GEN}")
local buff_name = "${buff}"
local hud_icon_small = "icon"
local pickup_name = "x"
local assist_notification_type = "x"
local vo_event
local consume_on_use = ${consume}
local givable = ${givable}
local consume_ability_usage_cost = ${cost}
local pause_ability_resource_regen = ${cost}
local undroppable = false
local auto_use = false
local weapon_template = ${generator ? GEN : 'other_generator'}(buff_name, nil, hud_icon_small, pickup_name, assist_notification_type, vo_event, consume_on_use, givable, consume_ability_usage_cost, pause_ability_resource_regen, undroppable, auto_use)

return weapon_template
`;
const settings = 'local s = {}\ns.stat_buffs = table.enum("power_level_modifier", "rending_multiplier", "fov_multiplier")\nreturn s';
const syringeBuffs = (duration = '15') => `local BuffSettings = require("scripts/settings/buff/buff_settings")
local stat_buffs = BuffSettings.stat_buffs
local templates = {}

templates.syringe_power_boost_buff = {
	class_name = "buff",
	duration = ${duration},
	unique_buff_id = "syringe_stimm",
	stat_buffs = {
		[stat_buffs.power_level_modifier] = 0.25,
		[stat_buffs.rending_multiplier] = 0.25,
		[stat_buffs.fov_multiplier] = 0.985,
	},
}

return templates`;
const brokerBuffs = `local BuffSettings = require("scripts/settings/buff/buff_settings")
local stat_buffs = BuffSettings.stat_buffs
local stimm_talent_settings = require("scripts/settings/talent/talent_settings_broker").broker_stimm
local templates = {}

templates.syringe_broker_buff = {
	class_name = "buff",
	duration = 15,
	unique_buff_id = "syringe_stimm",
	stat_buffs = {
		[stat_buffs.fov_multiplier] = 0.985,
	},
}

for talent_name, data in pairs(stimm_talent_settings) do
	local syringe_stat_buffs = templates.syringe_broker_buff.stat_buffs

	for stat_name, stat_value in pairs(data.buff_data.stat_buffs) do
		syringe_stat_buffs[stat_name] = 1
	end
end

return templates`;
const abilities = `local abilities = {
	broker_ability_syringe = {
		inventory_item_name = "content/items/pocketable/syringe_broker_pocketable",
		max_charges = 1,
		resource_regen_per_second = 1,
		resource_cost_per_charge = {
			max = 75,
			min = 15,
		},
	},
}

return abilities`;
const talents = `local talent_settings = {}

local function _generate_stimm_talent(talent_name, display_name, tier, description, icon_group)
	local modifier = {}

	return modifier
end

talent_settings.broker = {
	combat_ability = {
		stimm_field = {
			corruption_heal_amount = 0.5,
			interval = 0.25,
		},
	},
}
talent_settings.broker_stimm = {}

_generate_stimm_talent("broker_stimm_celerity_2", "loc_a", 2, nil).stat("attack_speed", {
	format_type = "percentage",
	value = 0.04,
}, "stamina_cost_multiplier", {
	format_type = "percentage",
	value = 0.85,
	value_manipulation = function (value)
		return (value - 1) * 100
	end,
})
_generate_stimm_talent("broker_stimm_durability_5b", "loc_b", nil, nil).buff("broker_syringe_toughness_over_time", {
	toughness_amount = 0.05,
}, "loc_desc", "toughness_amount", {
	format_type = "percentage",
	value = 0.05,
}, "interval", {
	format_type = "number",
	value = 1,
})

return talent_settings`;
const fixture = (o = {}) => ({
  'scripts/settings/buff/buff_settings.lua': settings,
  [`${POCKETABLES}syringe_power_boost_pocketable.lua`]: pocketable('syringe_power_boost_buff'),
  [`${POCKETABLES}syringe_broker_pocketable.lua`]: pocketable('syringe_broker_buff', { consume: false, givable: false, cost: true }),
  [`${POCKETABLES}syringe_fake_pocketable.lua`]: pocketable('syringe_power_boost_buff', { generator: false }),
  [`${POCKETABLES}grimoire_pocketable.lua`]: pocketable('grimoire_buff'),
  [`${PICKUPS}syringe_power_boost_pocketable_pickup.lua`]: 'local pickup_data = {\n\tdescription = "loc_pickup_syringe_pocketable_03",\n}\n\nreturn pickup_data',
  [BUFF_FILES[0]]: syringeBuffs(o.duration),
  [BUFF_FILES[1]]: brokerBuffs,
  [`${ABILITIES}broker_abilities.lua`]: abilities,
  [BROKER_TALENTS]: talents,
});
const run = async o => build({ reader: reader(fixture(o)), text, envelope });
const byKey = items => Object.fromEntries(items.map(i => [i.key, i]));

// Scenario: a syringe pocketable with a static buff template and pickup name.
// Purpose: template, stat and pocketable values plus the official name are read.
test('stimms: extracts buff, pocketable and name values', async () => {
  const { items } = await run();
  const power = byKey(items).syringe_power_boost_pocketable;
  assert.deepEqual(power.name, { en: 'Combat Stimm', zh: '作戰興奮劑', origin: 'official' });
  const f = power.values.fields;
  assert.deepEqual(f.duration, { value: 15, unit: 'seconds' });
  assert.deepEqual(f.unique_buff_id, { value: 'syringe_stimm' });
  assert.deepEqual(f.power_level_modifier, { value: 0.25, unit: 'ratio' });
  assert.deepEqual(f.rending_multiplier, { value: 0.25, unit: 'ratio' });
  assert.deepEqual(f.fov_multiplier, { value: 0.985, unit: 'multiplier' });
  assert.deepEqual([f.consume_on_use.value, f.givable.value, f.consume_ability_usage_cost.value], [true, true, false]);
  for (const item of items) assert.deepEqual(validateEntityItem('stimms', item, { commit: envelope.sourceCommit }), []);
});

// Scenario: the broker buff template is rewritten by a load-time loop and the
// power stimm duration is a runtime call. Purpose: both become unknown, while
// ability and talent DSL values stay static.
test('stimms: load-time rewritten and runtime values become unknown', async () => {
  const { items, problems } = await run({ duration: 'get_duration()' });
  const s = byKey(items);
  assert.deepEqual(s.syringe_power_boost_pocketable.values.fields.duration, { value: null, unknown: 'DYNAMIC_VALUE' });
  const b = s.syringe_broker_pocketable.values.fields;
  assert.equal(s.syringe_broker_pocketable.name.origin, 'internal');
  assert.equal(b.duration.unknown, 'DYNAMIC_VALUE');
  assert.ok(problems.some(p => p.code === 'BUFF_DYNAMIC' && p.key === 'syringe_broker_pocketable'));
  assert.deepEqual([b.ability_cost_per_charge_min.value, b.ability_cost_per_charge_max.value, b.ability_max_charges.value], [15, 75, 1]);
  assert.deepEqual(b.stimm_field_interval, { value: 0.25, unit: 'seconds' });
  assert.deepEqual(b.broker_stimm_celerity_2_attack_speed, { value: 0.04, unit: 'ratio' });
  assert.deepEqual(b.broker_stimm_celerity_2_stamina_cost_multiplier, { value: 0.85, unit: 'multiplier' });
  assert.deepEqual(b.broker_stimm_celerity_2_stamina_cost_multiplier_display, { value: -15, unit: 'percent' });
  assert.deepEqual(b.broker_stimm_durability_5b_toughness_amount, { value: 0.05, unit: 'ratio' });
  assert.deepEqual(b.broker_stimm_durability_5b_interval, { value: 1, unit: 'seconds' });
});

// Scenario: pocketable folder holds syringe and non-syringe files. Purpose:
// only syringe_*_pocketable files built by the syringe generator are items.
test('stimms: selection is syringe pocketables built by the syringe generator', async () => {
  const { items, problems } = await run();
  assert.deepEqual(items.map(i => i.id).sort(), ['darktide:stimm:syringe_broker_pocketable', 'darktide:stimm:syringe_power_boost_pocketable']);
  assert.ok(problems.some(p => p.code === 'NOT_SYRINGE_TEMPLATE' && p.key === 'syringe_fake_pocketable'));
});
