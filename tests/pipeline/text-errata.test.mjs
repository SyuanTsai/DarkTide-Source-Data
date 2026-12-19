import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadSchemas } from '../../pipeline/lib/json-schema.mjs';
import { checkErrata, checkText, checkTextErratum } from '../../pipeline/lib/verify/text.mjs';

const schemas = loadSchemas('pipeline/schema');
const official = 'Gain {damage:%s} Damage for {duration:%s}s.';
const textEntry = (patch = {}) => ({ kind: 'text', locale: 'en', official, corrected: 'Only melee kills trigger the bonus.', sources: [{ path: 'scripts/a.lua', line: 3 }], ...patch });
const item = (errata = [textEntry()]) => ({
  id: 'darktide:skill:test:alpha', key: 'alpha', name: { en: 'Alpha', zh: '阿法', origin: 'official' },
  official: { en: official, zh: '獲得{damage:%s}傷害，持續{duration:%s}秒。' },
  values: { params: { damage: { value: 0.1 }, duration: { value: 5 } } },
  explanation: { effect: '效果', conditions: '', calculation: '', notes: '', extra: '' }, errata,
  source: { commit: 'a'.repeat(40), files: [{ path: 'scripts/a.lua', line: 1 }], scriptVersion: 'pipeline/extract-skills.mjs@1.0.0' },
});
// Schema checks use a real published 1.13.4 skill so every required values field is present.
const published = JSON.parse(readFileSync('data/1.13.4/skills.json', 'utf8'));
const realItem = errata => ({ ...structuredClone(published.items.find(x => typeof x.official.en === 'string' && x.official.en.length > 0)), errata });
const realText = (patch = {}) => { const base = realItem([]); return { kind: 'text', locale: 'en', official: base.official.en, corrected: 'Only melee kills trigger the bonus.', sources: [{ path: base.source.files[0].path, line: 1 }], ...patch }; };
const dataFile = (schemaVersion, items) => ({ ...published, schemaVersion, items });
const codes = failures => failures.map(f => f.code);

// Scenario: a wording correction in a 1.3.0 data file. Purpose: text errata need no valueRefs.
test('UnitTE01_text erratum validates in schema 1.3.0 without valueRefs', () => {
  assert.equal(schemas.validate('skills.schema.json', dataFile('1.3.0', [realItem([realText()])])).valid, true);
});
// Scenario: the same entry in an older data file. Purpose: older schema versions keep their numeric-only contract.
test('UnitTE02_text erratum is rejected before schema 1.3.0', () => {
  assert.equal(schemas.validate('skills.schema.json', dataFile('1.2.0', [realItem([realText()])])).valid, false);
  const { kind, ...numericShape } = realText();
  assert.equal(schemas.validate('skills.schema.json', dataFile('1.2.0', [realItem([{ ...numericShape, valueRefs: ['/params'] }])])).valid, true);
});
// Scenario: a numeric erratum without valueRefs. Purpose: the numeric contract still requires a value reference.
test('UnitTE03_numeric erratum still requires valueRefs', () => {
  const { kind, ...numeric } = realText();
  assert.equal(schemas.validate('skills.schema.json', dataFile('1.3.0', [realItem([numeric])])).valid, false);
});
// Scenario: a valid wording correction. Purpose: accept verbatim official text, a new sentence and own sources.
test('UnitTE04_valid text erratum passes verification', () => {
  assert.deepEqual(checkErrata(item()), []);
});
// Scenario: the quoted text is not in the official tooltip. Purpose: text errata must quote the official text verbatim.
test('UnitTE05_text erratum must quote official text', () => {
  assert.deepEqual(codes(checkTextErratum(textEntry({ official: 'Gain 10% Damage.' }), item(), '/errata/0')), ['T_ERRATA_INVALID']);
});
// Scenario: the correction repeats the official text. Purpose: an erratum must change something.
test('UnitTE06_text erratum must differ from official text', () => {
  assert.deepEqual(codes(checkTextErratum(textEntry({ corrected: official }), item(), '/errata/0')), ['T_ERRATA_INVALID']);
});
// Scenario: the correction states a number no value produces. Purpose: numbers still come only from extracted values.
test('UnitTE07_text erratum numbers must derive from values', () => {
  assert.deepEqual(codes(checkTextErratum(textEntry({ corrected: 'The bonus lasts 7 seconds.' }), item(), '/errata/0')), ['T_ERRATA_INVALID']);
  assert.deepEqual(checkTextErratum(textEntry({ corrected: 'The bonus is 10% and lasts 5 seconds.' }), item(), '/errata/0'), []);
});
// Scenario: the cited file is not one the item uses. Purpose: sources must belong to the item.
test('UnitTE08_text erratum sources must belong to the item', () => {
  assert.deepEqual(codes(checkTextErratum(textEntry({ sources: [{ path: 'scripts/other.lua', line: 1 }] }), item(), '/errata/0')), ['T_ERRATA_SOURCE']);
});
// Scenario: the correction keeps a template marker. Purpose: reject unreplaced placeholders.
test('UnitTE09_text erratum rejects placeholders', () => {
  assert.deepEqual(codes(checkTextErratum(textEntry({ corrected: 'Gain {damage:%s} more.' }), item(), '/errata/0')), ['T_ERRATA_INVALID']);
});
// Scenario: a text erratum quotes an official number that no value backs. Purpose: text errata do not cover missing numeric errata.
test('UnitTE10_text erratum does not satisfy numeric errata coverage', () => {
  const x = item([textEntry({ official: 'Gain 30% Damage.' })]);
  x.official.en = 'Gain 30% Damage.';
  const failures = checkText(x, null, [], [], new Map()).failures;
  assert.ok(failures.some(f => f.code === 'T_ERRATA_MISSING' && f.path === '/official/en'));
});
// Scenario: a correction whose number no extracted value backs, marked unverified. Purpose: the claim is kept but flagged; other checks still apply.
test('UnitTE11_unverified text erratum skips only the number check', () => {
  assert.deepEqual(checkTextErratum(textEntry({ corrected: 'The bonus lasts 7 seconds.', verification: 'unverified' }), item(), '/errata/0'), []);
  assert.deepEqual(codes(checkTextErratum(textEntry({ corrected: 'Gain {damage:%s} more.', verification: 'unverified' }), item(), '/errata/0')), ['T_ERRATA_INVALID']);
  assert.deepEqual(codes(checkTextErratum(textEntry({ official: 'Gain 10% Damage.', verification: 'unverified' }), item(), '/errata/0')), ['T_ERRATA_INVALID']);
  assert.deepEqual(codes(checkTextErratum(textEntry({ sources: [{ path: 'scripts/other.lua', line: 1 }], verification: 'unverified' }), item(), '/errata/0')), ['T_ERRATA_SOURCE']);
  assert.deepEqual(codes(checkTextErratum(textEntry({ verification: 'checked' }), item(), '/errata/0')), ['T_ERRATA_INVALID']);
});
// Scenario: verification on a numeric erratum or an unknown value. Purpose: only text errata may be marked unverified.
test('UnitTE12_verification is limited to text errata', () => {
  assert.equal(schemas.validate('skills.schema.json', dataFile('1.3.0', [realItem([realText({ verification: 'unverified' })])])).valid, true);
  assert.equal(schemas.validate('skills.schema.json', dataFile('1.3.0', [realItem([realText({ verification: 'checked' })])])).valid, false);
  const { kind, ...numeric } = realText();
  assert.equal(schemas.validate('skills.schema.json', dataFile('1.3.0', [realItem([{ ...numeric, valueRefs: ['/params'], verification: 'unverified' }])])).valid, false);
  const x = item([{ locale: 'en', official, corrected: 'Gain 10% Damage.', valueRefs: ['/params/damage'], sources: [{ path: 'scripts/a.lua', line: 3 }], verification: 'unverified' }]);
  assert.ok(codes(checkErrata(x)).includes('T_ERRATA_INVALID'));
});
