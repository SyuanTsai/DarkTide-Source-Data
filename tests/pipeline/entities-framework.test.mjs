import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ENTITY_CATEGORIES, entityId, validateEntityFile, unbackedNumbers, checkEntityExplanation, composeEntityFile } from '../../pipeline/lib/entities.mjs';
import { build as buildDifficulties } from '../../pipeline/entities/difficulties.mjs';

const commit = '185d23f0469d9e90bf3db0f91dae99052ff35935';
const item = (key, fields) => ({ id: `darktide:difficulty:${key}`, key, name: { en: key, zh: null, origin: 'internal' },
  source: { commit, files: [{ path: 'scripts/settings/difficulty/danger_settings.lua', line: 3 }] }, values: { fields } });
const extract = items => ({ schemaVersion: '1.3.0', category: 'difficulties', gameVersion: '1.14.3', sourceCommit: commit, textBatch: '27321032', items });
const explanation = (effect, calculation = '') => ({ effect, conditions: '', calculation, notes: '', extra: '' });

test('UnitE01 entity ids are built from the category kind and key', () => {
  assert.equal(Object.keys(ENTITY_CATEGORIES).length, 11);
  assert.equal(entityId('havocModifiers', 'buff_elites'), 'darktide:havoc_modifier:buff_elites');
  assert.throws(() => entityId('skills', 'x'));
  assert.throws(() => entityId('perks', 'Bad Key'));
});

test('UnitE02 extract validation rejects unsorted items, unknown reasons and foreign commits', () => {
  assert.deepEqual(validateEntityFile('difficulties', extract([item('a', { x: { value: 1 } }), item('b', { y: { value: null, unknown: 'DYNAMIC_VALUE' } })])), []);
  assert.ok(validateEntityFile('difficulties', extract([item('b', {}), item('a', {})])).some(e => /遞增/.test(e.message)));
  assert.ok(validateEntityFile('difficulties', extract([item('a', { x: { value: null, unknown: 'GUESS' } })])).some(e => /unknown/.test(e.message)));
  const foreign = item('a', {}); foreign.source.commit = '0'.repeat(40);
  assert.ok(validateEntityFile('difficulties', extract([foreign])).some(e => /source\/commit/.test(e.path)));
});

test('UnitE03 numbers in text must come from values, including percent and complement forms', () => {
  const fields = { reduction: { value: 0.94 }, ranks: { value: [3, 13] }, duration: { value: 15 }, unknown: { value: null, unknown: 'NOT_FOUND' } };
  assert.deepEqual(unbackedNumbers('降低6%，持續15秒，3至13級', fields), []);
  assert.deepEqual(unbackedNumbers('持續20秒', fields), [20]);
});

test('UnitE04 compose rejects missing, orphan and unbacked explanations', () => {
  const ex = extract([item('a', { x: { value: 5 } })]);
  assert.deepEqual(composeEntityFile(ex, { 'darktide:difficulty:a': explanation('提升5級。') }).errors, []);
  assert.ok(composeEntityFile(ex, {}).errors.some(e => /缺少說明/.test(e.message)));
  assert.ok(composeEntityFile(ex, { 'darktide:difficulty:a': explanation('提升5級。'), 'darktide:difficulty:z': explanation('x') }).errors.some(e => /對應/.test(e.message)));
  assert.ok(checkEntityExplanation(ex.items[0], explanation('提升7級。')).length);
  assert.ok(checkEntityExplanation(ex.items[0], explanation('')).length);
});

const DANGER = `local danger_levels = {
	{
		challenge = 2,
		difficulty = 2,
		display_name = "loc_low",
		is_auric = false,
		name = "uprising",
		resistance = 2,
		unlocks_at = 1,
	},
	{
		challenge = CHALLENGE,
		difficulty = 3,
		display_name = "loc_mid",
		is_auric = false,
		name = "malice",
		resistance = 3,
		unlocks_at = 3,
	},
}
return settings("DangerSettings", { danger_levels = danger_levels })`;
const PLAYER = `local player_difficulty_settings = {}
player_difficulty_settings.archetype_wounds = {
	veteran = { 4, 3, 3, 2, 2 },
	ogryn = { 5, 4, 4, 3, 3 },
}
return player_difficulty_settings`;
const files = { 'scripts/settings/difficulty/danger_settings.lua': DANGER, 'scripts/settings/difficulty/player_difficulty_settings.lua': PLAYER };
const reader = { exists: p => p in files, read: p => files[p], list: () => [] };
const names = { loc_low: { en: 'Uprising', zh: '起義' } };
const text = { lookup: k => names[k] ?? null };

test('UnitE05 difficulties read danger levels and wounds by challenge; runtime values stay unknown', async () => {
  const { items, problems } = await buildDifficulties({ reader, text, envelope: { sourceCommit: commit } });
  assert.deepEqual(problems, []);
  assert.deepEqual(items.map(i => i.key), ['uprising', 'malice']);
  const [up, mal] = items;
  assert.deepEqual(up.name, { en: 'Uprising', zh: '起義', origin: 'official' });
  assert.equal(up.values.fields.challenge.value, 2);
  assert.equal(up.values.fields.base_wounds.value, 3);
  assert.equal(up.values.fields.ogryn_base_wounds.value, 4);
  assert.equal(mal.name.origin, 'internal');
  assert.equal(mal.values.fields.challenge.value, null);
  assert.equal(mal.values.fields.base_wounds.value, null);
  assert.equal(mal.values.fields.unlock_level.value, 3);
});

test('UnitE06 a 1.3.0 version directory requires every entity file and backed numbers', async () => {
  const { mkdtempSync, cpSync, rmSync, readFileSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { checkVersionDir } = await import('../../pipeline/lib/data-files.mjs');
  const { stringifyCanonical } = await import('../../pipeline/lib/canonical-json.mjs');
  const src = new URL('../../data/1.14.3/', import.meta.url);
  const root = mkdtempSync(join(tmpdir(), 'entity-dir-')), dir = join(root, '1.14.3');
  try {
    cpSync(src, dir, { recursive: true });
    if (JSON.parse(readFileSync(join(dir, 'terms.json'), 'utf8')).schemaVersion !== '1.3.0') return;
    assert.deepEqual(checkVersionDir(dir, '1.3.0').errors, []);
    const perks = JSON.parse(readFileSync(join(dir, 'perks.json'), 'utf8'));
    perks.items[0].explanation.effect += '持續987654秒。';
    writeFileSync(join(dir, 'perks.json'), stringifyCanonical(perks));
    assert.ok(checkVersionDir(dir, '1.3.0').errors.some(e => e.path.startsWith('/perks.json') && /987654/.test(e.message)));
    rmSync(join(dir, 'modes.json'));
    assert.ok(checkVersionDir(dir, '1.3.0').errors.some(e => e.path === '/modes.json'));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// Scenario: an entity carries the game's description text. Purpose: official is optional, but when present it must hold text.
test('UnitE07 entity official text is optional and must hold text', () => {
  const x = { ...item('a', {}), official: { en: 'Extra barrels.', zh: '額外爆桶。' } };
  assert.deepEqual(validateEntityFile('difficulties', extract([x])), []);
  assert.ok(validateEntityFile('difficulties', extract([{ ...x, official: { en: null, zh: null } }])).some(e => e.path.endsWith('/official')));
  assert.ok(validateEntityFile('difficulties', extract([{ ...x, official: { en: 'a' } }])).some(e => e.path.endsWith('/official')));
});

// Scenario: text errata on a published entity. Purpose: accept verbatim quotes with own sources; reject unbacked numbers, foreign sources and missing official text.
test('UnitE08 entity text errata follow the text erratum rules', () => {
  const base = { ...item('a', { cooldown: { value: 0.8 } }), official: { en: 'Extra barrels. Cooldown reduced.', zh: null } };
  const entry = (patch = {}) => ({ kind: 'text', locale: 'en', official: 'Extra barrels.', corrected: 'Empty barrels are removed; cooldown drops by 20%.', sources: [{ path: 'scripts/settings/difficulty/danger_settings.lua', line: 9 }], ...patch });
  const compose = errata => composeEntityFile(extract([base]), { [base.id]: explanation('效果') }, { [base.id]: errata });
  assert.deepEqual(compose([entry()]).errors, []);
  assert.deepEqual(compose([entry()]).file.items[0].errata, [entry()]);
  assert.ok(compose([entry({ corrected: 'Lasts 7 seconds.' })]).errors.some(e => /values/.test(e.message)));
  assert.ok(compose([entry({ sources: [{ path: 'scripts/other.lua', line: 1 }] })]).errors.some(e => e.path.endsWith('/sources')));
  assert.ok(compose([entry({ official: 'Not in the text.' })]).errors.some(e => e.path.endsWith('/official')));
  assert.ok(compose([entry({ locale: 'zh' })]).errors.some(e => e.path.endsWith('/official')));
  assert.ok(compose([{ ...entry(), valueRefs: ['/x'] }]).errors.length > 0);
  assert.ok(composeEntityFile(extract([base]), { [base.id]: explanation('效果') }, { 'darktide:difficulty:zz': [entry()] }).errors.some(e => /勘誤沒有對應/.test(e.message)));
});
