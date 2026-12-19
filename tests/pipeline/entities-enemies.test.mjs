import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build, BREEDS, DIFFICULTY, localFunction, pinnedSteps, HEALTH_HELPERS } from '../../pipeline/entities/enemies.mjs';
import { validateEntityItem } from '../../pipeline/lib/entities.mjs';

const reader = s => ({ exists: p => p in s, read: p => s[p], list: () => [] });
const envelope = { sourceCommit: '185d23f0469d9e90bf3db0f91dae99052ff35935' };
const text = { lookup: k => k === 'loc_grunt' ? { en: 'Grunt', zh: '雜兵' } : null };
const SETTINGS = 'scripts/settings/breed/breed_settings.lua';
const ARMOR = 'scripts/settings/damage/armor_settings.lua';
// Exact 1.14.3 helper text (pinned by sha256 in enemies.mjs).
const HORDE = 'local function _horde_health_steps(health)\n\tlocal health_steps = {\n\t\thealth * 1,\n\t\thealth * 1.25,\n\t\thealth * 1.5,\n\t\thealth * 2,\n\t\thealth * 2.5,\n\t}\n\n\treturn health_steps\nend';
const breedFile = (name, identity, type, extra = '') => `local BreedSettings = require("scripts/settings/breed/breed_settings")
local ArmorSettings = require("scripts/settings/damage/armor_settings")
local MinionDifficultySettings = require("scripts/settings/difficulty/minion_difficulty_settings")
local breed_types = BreedSettings.types
local armor_types = ArmorSettings.types
local breed_name = "${identity}"
local breed_data = {
	display_name = "loc_${identity}",
	name = ${name === identity ? 'breed_name' : `"${name}"`},
	breed_type = breed_types.${type},
	armor_type = armor_types.armored,
	hit_mass = MinionDifficultySettings.hit_mass[breed_name],
	explosion_power_multiplier = 2,
	hitzone_damage_multiplier = {
		ranged = {
			head = 0.5,
		},
	},
${extra}}
return breed_data
`;
const B = n => `scripts/settings/breed/breeds/${n}_breed`;
function fixture({ helper = HORDE, gruntHealth = '_horde_health_steps(150)' } = {}) {
  const regs = ['grunt', 'boss', 'flies', 'hound_mutator', 'human', 'dog'].map(n => `_create_breed_entry("${B(n)}")`).join('\n');
  return {
    [BREEDS]: `local breeds = {}\nlocal function _create_breed_entry(path)\n\tlocal breed_data = require(path)\n\tlocal breed_name = breed_data.name\n\n\tbreeds[breed_name] = breed_data\nend\n\n${regs}\n\nreturn breeds\n`,
    [SETTINGS]: 'local breed_settings = {}\nbreed_settings.types = table.enum("companion", "living_prop", "minion", "player")\nreturn breed_settings\n',
    [ARMOR]: 'local armor_settings = {}\narmor_settings.types = table.enum("armored", "unarmored")\nreturn armor_settings\n',
    [DIFFICULTY]: `local minion_difficulty_settings = {}\n\n${helper}\n\nminion_difficulty_settings.health = {\n\tgrunt = ${gruntHealth},\n\tboss = {\n\t\t1000,\n\t\t2000,\n\t\t3000,\n\t\t4000,\n\t\t5000,\n\t},\n\tflies = Unknown.health_table,\n\thound = _horde_health_steps(10),\n\thound_mutator = _horde_health_steps(20),\n}\nminion_difficulty_settings.hit_mass = {\n\tgrunt = 2,\n\tboss = 20,\n}\nreturn minion_difficulty_settings\n`,
    [`${B('grunt')}.lua`]: breedFile('grunt', 'grunt', 'minion'),
    [`${B('boss')}.lua`]: breedFile('boss', 'boss', 'minion', '\tis_boss = true,\n'),
    [`${B('flies')}.lua`]: breedFile('flies', 'flies', 'living_prop'),
    // Registers as hound_mutator but every lookup uses breed_name "hound".
    [`${B('hound_mutator')}.lua`]: breedFile('hound_mutator', 'hound', 'minion'),
    [`${B('human')}.lua`]: breedFile('human', 'human', 'player'),
    [`${B('dog')}.lua`]: breedFile('dog', 'dog', 'companion'),
  };
}
const byKey = out => Object.fromEntries(out.items.map(i => [i.key, i]));

// Scenario: a registry with minion, living prop, variant, player and companion
// breeds. Purpose: only non-player/non-companion breeds registered under their
// own breed_name identity are enemies.
test('UnitE10_selection rule follows breed_type and own identity', async () => {
  const out = await build({ reader: reader(fixture()), text, envelope });
  assert.deepEqual(out.items.map(i => i.key), ['grunt', 'boss', 'flies']);
  for (const item of out.items) assert.deepEqual(validateEntityItem('enemies', item), []);
});

// Scenario: pinned helper and literal health tables. Purpose: health steps,
// armor, hit mass, multipliers and official names come from the Lua source.
test('UnitE20_normal extraction reads health, armor and multipliers', async () => {
  const items = byKey(await build({ reader: reader(fixture()), text, envelope }));
  const f = items.grunt.values.fields;
  assert.deepEqual(f.health, { value: [150, 187.5, 225, 300, 375], unit: 'points' });
  assert.deepEqual(f.armor_type, { value: 'armored' });
  assert.deepEqual(f.breed_type, { value: 'minion' });
  assert.deepEqual(f.hit_mass, { value: 2 });
  assert.deepEqual(f.explosion_power_multiplier, { value: 2, unit: 'multiplier' });
  assert.deepEqual(f.ranged_head_damage_multiplier, { value: 0.5, unit: 'multiplier' });
  assert.deepEqual(items.grunt.name, { en: 'Grunt', zh: '雜兵', origin: 'official' });
  assert.deepEqual(items.boss.values.fields.health.value, [1000, 2000, 3000, 4000, 5000]);
  assert.deepEqual(items.boss.values.fields.is_boss, { value: true });
  assert.ok(items.grunt.source.files.some(s => s.path === DIFFICULTY && s.line === 3));
});

// Scenario: health is a reference the static reader cannot resolve, and a
// call to a helper that is not pinned. Purpose: both become unknown, never guessed.
test('UnitE30_unresolvable values become unknown', async () => {
  const out = await build({ reader: reader(fixture({ gruntHealth: '_mystery_steps(150)' })), text, envelope });
  const items = byKey(out);
  assert.equal(items.flies.values.fields.health.value, null);
  assert.ok(items.flies.values.fields.health.unknown);
  assert.equal(items.flies.values.fields.hit_mass.value, null);
  assert.deepEqual(items.grunt.values.fields.health, { value: null, unknown: 'FUNCTION_GENERATED' });
  assert.ok(out.problems.some(p => p.code === 'HEALTH_HELPER_UNPINNED' && p.message.includes('grunt')));
});

// Scenario: the helper body changes (one step multiplier edited). Purpose: the
// sha256 pin fails, health becomes unknown and a problem is reported.
test('UnitE40_changed helper body becomes unknown', async () => {
  const changed = HORDE.replace('health * 2.5', 'health * 3');
  const out = await build({ reader: reader(fixture({ helper: changed })), text, envelope });
  assert.deepEqual(byKey(out).grunt.values.fields.health, { value: null, unknown: 'FUNCTION_GENERATED' });
  assert.ok(out.problems.some(p => p.code === 'HEALTH_HELPER_UNPINNED' && /sha256/.test(p.message)));
  const files = fixture();
  assert.equal(localFunction(reader(files), DIFFICULTY, '_horde_health_steps').line, 3);
  assert.deepEqual(pinnedSteps(reader(files), DIFFICULTY, '_horde_health_steps', 100).value, [100, 125, 150, 200, 250]);
  assert.equal(pinnedSteps(reader(files), DIFFICULTY, '_horde_health_steps', 100, { ...HEALTH_HELPERS, _horde_health_steps: '0'.repeat(64) }).value, undefined);
});

// Scenario: a helper defined twice (shadowed). Purpose: the pinned body is not trusted.
test('UnitE50_shadowed helper is not evaluated', () => {
  const files = fixture({ helper: `${HORDE}\n\n${HORDE}` });
  assert.equal(localFunction(reader(files), DIFFICULTY, '_horde_health_steps'), null);
});
