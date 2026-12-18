import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from '../../pipeline/entities/bossPools.mjs';
import { validateEntityItem } from '../../pipeline/lib/entities.mjs';

const COMMIT = '185d23f0469d9e90bf3db0f91dae99052ff35935';
const reader = files => ({ exists: p => p in files, read: p => files[p], list: () => [] });
const text = { lookup: () => null };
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
local SET = GrudgeMarksSettings.rules.set
`;
const template = (name, set) => `	{
		buff_name = "grudge_mark_${name}",
		name = "grudge_mark_${name}",
		set = SET.${set},
	},
`;
const configs = (aoeLimit = '1', maelstromSet = 'SET.default') => ({
  [D + 'grudge_marks_configs.lua']: `${HEADER}local GrudgeMarksConfigs = {
	maelstrom_4 = {
		max_num_grudge_marks = 1,
		min_num_grudge_marks = 0,
		sets = {
			${maelstromSet},
		},
	},
	havoc_30 = {
		max_num_grudge_marks = 2,
		min_num_grudge_marks = 0,
		sets = {
			SET.default,
		},
	},
	havoc_16 = {
		max_num_grudge_marks = 1,
		min_num_grudge_marks = 0,
		sets = {
			SET.default,
		},
	},
	live_event = {
		max_num_grudge_marks = 9,
		min_num_grudge_marks = 1,
		sets = {
			SET.live_event_saints_grudge,
		},
	},
}

return GrudgeMarksConfigs
`,
  [D + 'grudge_marks_settings.lua']: `local Breeds = require("scripts/settings/breed/breeds")
local breed_tags = {}

${BREED_ENUM}

local settings = {}

settings.rules = {
	fetch_backend_settings = true,
	restrictions = {
		max_grudge_marks_applied = 3,
		max_num_aoe_buffs_applied = ${aoeLimit},
	},
	set = table.enum_from_array({
		"default",
		"not_in_use",
		"live_event_saints_grudge",
	}),
	applicable_breed = _applicable_breed_enum(),
}
settings.buffs = {}

${EXTRACT_SETTINGS}

_extract_grudge_marks_settings("${D}live_event_grudge_marks_settings")

return settings
`,
  [D + 'live_event_grudge_marks_settings.lua']: 'local buffs = {\n\tlive_event_buff = { x = 1 },\n}\n\nreturn buffs',
});
const fixture = opts => ({
  [D + 'grudge_marks_templates.lua']: `${HEADER}local GrudgeMarksTemplates = {}
local _registered_names = {}
local _registered_buff_names = {}
local _templates_by_name = {}

${EXTRACT_TEMPLATES}

_extract_grudge_marks_templates("${D}base_grudge_marks_templates")
_extract_grudge_marks_templates("${D}live_event_grudge_marks_templates")

return GrudgeMarksTemplates
`,
  [D + 'base_grudge_marks_templates.lua']: `${HEADER}local GrudgeMarksTemplates = {
${template('life_steal', 'default')}${template('dread', 'not_in_use')}${template('fuming', 'default')}}

return GrudgeMarksTemplates
`,
  [D + 'live_event_grudge_marks_templates.lua']: `${HEADER}local GrudgeMarksTemplates = {
${template('live_a', 'live_event_saints_grudge')}${template('live_b', 'live_event_saints_grudge')}}

return GrudgeMarksTemplates
`,
  ...configs(opts?.aoeLimit, opts?.maelstromSet),
});
const run = files => build({ reader: reader(files), text, envelope: { sourceCommit: COMMIT } });

// Scenario: default, not_in_use and event-set templates plus difficulty configs.
// Purpose: the default pool lists only SET.default marks, counts the others,
// reads restrictions statically and keeps only configs drawing from the pool.
test('bossPools builds the default pool from SET.default templates', async () => {
  const { items, problems } = await run(fixture());
  assert.equal(items.length, 1);
  const [pool] = items, f = pool.values.fields;
  assert.equal(pool.id, 'darktide:boss_pool:default');
  assert.deepEqual(f.enabled_templates, { value: ['fuming', 'life_steal'] });
  assert.deepEqual(f.enabled_count, { value: 2, unit: 'count' });
  assert.deepEqual(f.disabled_templates, { value: ['dread'] });
  assert.deepEqual(f.event_template_count, { value: 2, unit: 'count' });
  assert.deepEqual(f.max_grudge_marks_applied, { value: 3, unit: 'count' });
  assert.deepEqual(f.max_num_aoe_buffs_applied, { value: 1, unit: 'count' });
  assert.deepEqual(f.fetch_backend_settings, { value: true });
  assert.deepEqual(f.havoc_rank_thresholds, { value: [16, 30], unit: 'level' });
  assert.deepEqual(f.maelstrom_challenge_thresholds, { value: [4], unit: 'level' });
  assert.deepEqual(f.havoc_30_max_num_grudge_marks, { value: 2, unit: 'count' });
  assert.equal(f.live_event_max_num_grudge_marks, undefined);
  assert.deepEqual(validateEntityItem('bossPools', pool), []);
  assert.deepEqual(problems, []);
});

// Scenario: a restriction depends on a runtime table and a config's set is not
// a SET member. Purpose: the value stays unknown and the set is reported.
test('bossPools keeps unresolvable values unknown', async () => {
  const { items, problems } = await run(fixture({ aoeLimit: 'RuntimeLimits.aoe', maelstromSet: 'runtime_set' }));
  const f = items[0].values.fields;
  assert.equal(f.max_num_aoe_buffs_applied.value, null);
  assert.ok(f.max_num_aoe_buffs_applied.unknown);
  assert.equal(f.maelstrom_4_max_num_grudge_marks, undefined);
  assert.ok(problems.some(p => p.code === 'SET_NOT_STATIC'));
});
