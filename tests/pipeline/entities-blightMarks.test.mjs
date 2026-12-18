import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from '../../pipeline/entities/blightMarks.mjs';
import { validateEntityItem } from '../../pipeline/lib/entities.mjs';

const COMMIT = '185d23f0469d9e90bf3db0f91dae99052ff35935';
const reader = files => ({ exists: p => p in files, read: p => files[p], list: () => [] });
const text = { lookup: k => k === 'loc_grudge_marks_cursed_aura' ? { en: 'Cursed Aura', zh: '詛咒光環' } : null };
const D = 'scripts/settings/boss/grudge_marks/';

// Helper bodies copied verbatim from 1.14.3; the extractor pins their sha256.
const EXTRACT_TEMPLATES = `local function _extract_grudge_marks_templates(path)
	local templates = require(path)

	for i = 1, #templates do
		local template = templates[i]
		local name = template.name
		local buff_name = template.buff_name
		local required_mission_types = template.required_mission_types

		if required_mission_types then
			for j = 1, #required_mission_types do
				-- Nothing
			end
		end

		_registered_names[name] = path
		_registered_buff_names[buff_name] = name
		_templates_by_name[name] = template
		GrudgeMarksTemplates[#GrudgeMarksTemplates + 1] = template
	end
end`;
const BREED_ENUM = `local function _applicable_breed_enum()
	local breed_names = {}

	for _, breed in pairs(Breeds) do
		local tags = breed.tags
		local has_required_tag = tags and (tags[breed_tags.monster] or tags[breed_tags.captain] or tags[breed_tags.cultist_captain] or tags[breed_tags.witch])

		if has_required_tag then
			breed_names[#breed_names + 1] = breed.name
		end
	end

	table.sort(breed_names)

	return table.enum_from_array(breed_names)
end`;
const EXTRACT_SETTINGS = `local function _extract_grudge_marks_settings(path)
	local buffs = require(path)

	for buff_name, buff_settings in pairs(buffs) do
		settings.buffs[buff_name] = buff_settings
	end
end`;

const HEADER = `local GrudgeMarksSettings = require("scripts/settings/boss/grudge_marks/grudge_marks_settings")
local rules = GrudgeMarksSettings.rules
local SET = rules.set
local CATEGORY = rules.category
local APPLICABLE_BREED = rules.applicable_breed
local MISSION_TYPE = rules.mission_type
`;
const template = (name, set, extra = '') => `	{
		buff_name = "grudge_mark_${name}",
		loc_string = "loc_grudge_marks_${name}",
		min_challenge_rating = 0,
		name = "grudge_mark_${name}",
		set = SET.${set},
		category = CATEGORY.AOE,${extra}
	},
`;

function grudgeFixture({ templates = EXTRACT_TEMPLATES, buffs, liveSettings = 'local buffs = {\n\tlive_event_buff = { x = 1 },\n}\n\nreturn buffs' } = {}) {
  return {
    [D + 'grudge_marks_templates.lua']: `${HEADER}local GrudgeMarksTemplates = {}
local _registered_names = {}
local _registered_buff_names = {}
local _templates_by_name = {}

${templates}

_extract_grudge_marks_templates("${D}base_grudge_marks_templates")
_extract_grudge_marks_templates("${D}live_event_grudge_marks_templates")

return GrudgeMarksTemplates
`,
    [D + 'base_grudge_marks_templates.lua']: `${HEADER}local GrudgeMarksTemplates = {
${template('cursed_aura', 'default', `
		required_mission_types = {
			MISSION_TYPE.maelstrom,
		},
		required_breeds = {
			APPLICABLE_BREED.chaos_spawn,
		},`)}${template('dread', 'not_in_use')}${template('stagger_immunity', 'default')}${template('ghost', 'default').replace('min_challenge_rating = 0', 'min_challenge_rating = RuntimeRatings.ghost')}}

return GrudgeMarksTemplates
`,
    [D + 'live_event_grudge_marks_templates.lua']: `${HEADER}local GrudgeMarksTemplates = {
${template('live_only', 'live_event_saints_grudge')}}

return GrudgeMarksTemplates
`,
    [D + 'grudge_marks_settings.lua']: `local Breeds = require("scripts/settings/breed/breeds")
local breed_tags = {}

${BREED_ENUM}

local settings = {}

settings.rules = {
	restrictions = {
		max_grudge_marks_applied = 3,
		max_num_aoe_buffs_applied = 1,
	},
	set = table.enum_from_array({
		"default",
		"not_in_use",
		"live_event_saints_grudge",
	}),
	applicable_breed = _applicable_breed_enum(),
}
settings.buffs = ${buffs ?? `{
	grudge_marked_visual = {
		local_rotation = QuaternionBox(Quaternion.axis_angle(Vector3(0, 1, 0), math.pi * 0.5)),
	},
	grudge_mark_cursed_aura = {
		curse_buff_name = "grudge_mark_cursed_aura_curse",
		decal_particle_name = "content/fx/particles/enemies/grudgemarks/grudge_mark_aura_cursed",
		radius = 5,
		tick_interval = 2,
	},
	grudge_mark_cursed_aura_curse = {
		duration = 5,
		max_stacks = 15,
		eye_color = {
			1,
			0,
			0,
		},
	},
	grudge_mark_dread = {
		radius = 8,
		toughness_damage_per_tick = RuntimeDamage.dread,
		suppression_per_tick = 3 * scale,
	},
	grudge_mark_ghost = {
		radius = 1,
	},
}`}

${EXTRACT_SETTINGS}

_extract_grudge_marks_settings("${D}live_event_grudge_marks_settings")

return settings
`,
    [D + 'live_event_grudge_marks_settings.lua']: liveSettings,
  };
}

const run = files => build({ reader: reader(files), text, envelope: { sourceCommit: COMMIT } });
const byKey = items => Object.fromEntries(items.map(i => [i.key, i]));

// Scenario: base templates (default + not_in_use) registered next to an event
// set module. Purpose: only regular-set marks become items; settings values,
// sub-buff values, enum keys and official names are read statically.
test('blightMarks reads regular grudge mark templates and their settings', async () => {
  const { items, problems } = await run(grudgeFixture());
  const m = byKey(items);
  assert.deepEqual(Object.keys(m).sort(), ['cursed_aura', 'dread', 'ghost', 'stagger_immunity']);
  const c = m.cursed_aura;
  assert.equal(c.id, 'darktide:blight_mark:cursed_aura');
  assert.deepEqual(c.name, { en: 'Cursed Aura', zh: '詛咒光環', origin: 'official' });
  assert.deepEqual(c.values.fields.set, { value: 'default' });
  assert.deepEqual(c.values.fields.in_default_pool, { value: true });
  assert.deepEqual(c.values.fields.category, { value: 'AOE' });
  assert.deepEqual(c.values.fields.required_mission_types, { value: ['maelstrom'] });
  assert.deepEqual(c.values.fields.required_breeds, { value: ['chaos_spawn'] });
  assert.deepEqual(c.values.fields.radius, { value: 5, unit: 'meters' });
  assert.deepEqual(c.values.fields.tick_interval, { value: 2, unit: 'seconds' });
  assert.deepEqual(c.values.fields.curse_duration, { value: 5, unit: 'seconds' });
  assert.deepEqual(c.values.fields.curse_max_stacks, { value: 15, unit: 'count' });
  assert.equal(c.values.fields.decal_particle_name, undefined);
  assert.equal(c.values.fields.curse_eye_color, undefined);
  assert.ok(c.source.files.some(f => f.path === D + 'grudge_marks_settings.lua' && f.line > 1));
  assert.deepEqual(m.dread.values.fields.in_default_pool, { value: false });
  assert.equal(m.dread.name.origin, 'internal');
  assert.equal(m.stagger_immunity.values.fields.radius, undefined); // no settings entry is not a problem
  for (const i of items) assert.deepEqual(validateEntityItem('blightMarks', i), []);
  assert.ok(!problems.some(p => p.code === 'HELPER_CHANGED'), JSON.stringify(problems));
});

// Scenario: values bound to runtime tables and arithmetic on unbound names.
// Purpose: they stay unknown instead of being guessed.
test('blightMarks keeps unresolvable values unknown', async () => {
  const { items, problems } = await run(grudgeFixture());
  const m = byKey(items);
  assert.equal(m.ghost.values.fields.min_challenge_rating.value, null);
  assert.ok(m.ghost.values.fields.min_challenge_rating.unknown);
  assert.deepEqual(m.dread.values.fields.radius, { value: 8, unit: 'meters' });
  assert.equal(m.dread.values.fields.suppression_per_tick.value, null);
  assert.ok(problems.some(p => p.code === 'VALUE_NOT_STATIC' && /suppression_per_tick/.test(p.message)));
});

// Scenario: a later merged settings module overwrites a base buff key.
// Purpose: the overwritten parameters are not reported as static values.
test('blightMarks drops settings overwritten by a merged module', async () => {
  const live = 'local buffs = {\n\tgrudge_mark_cursed_aura = { radius = 9 },\n}\n\nreturn buffs';
  const { items, problems } = await run(grudgeFixture({ liveSettings: live }));
  assert.equal(byKey(items).cursed_aura.values.fields.radius, undefined);
  assert.ok(problems.some(p => p.code === 'OVERWRITTEN_AT_RUNTIME'));
});

// Scenario: the registry helper body changed. Purpose: the pin reports it.
test('blightMarks reports a changed registry helper', async () => {
  const changed = EXTRACT_TEMPLATES.replace('GrudgeMarksTemplates[#GrudgeMarksTemplates + 1] = template', 'GrudgeMarksTemplates[name] = template');
  const { problems } = await run(grudgeFixture({ templates: changed }));
  assert.ok(problems.some(p => p.code === 'HELPER_CHANGED'));
});
