import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertOfficialEffect, assertRetained, assertRunsMatch, parse, defaultId } from '../../pipeline/ai-describe/prove.mjs';
// Scenario: Given published locking policy, when text or origin changes. Purpose: independently protect the outer lock.
test('UnitT10_P1 published effect and origin changes are rejected', () => {
  const input = { lockedEffect: '官方效果' };
  assertOfficialEffect(input, { effect: '官方效果', effectOrigin: 'official' });
  assert.throws(() => assertOfficialEffect(input, { effect: '官方效果改寫', effectOrigin: 'official' }));
  assert.throws(() => assertOfficialEffect(input, { effect: '官方效果', effectOrigin: 'unofficial-translation' }));
});
// Scenario: Given previous content, when any retained field differs. Purpose: check the whole item and precise history metadata.
test('UnitT20_P2 retained comparison rejects every unauthorized difference', () => {
  const previous = { gameVersion: '1.13.3', sourceCommit: 'a'.repeat(40), textBatch: '1' };
  const item = { id: 'target', explanation: { effect: '效果' }, errata: [], citations: [], official: { zh: '原文' } };
  const retained = { ...structuredClone(item), retainedFrom: previous };
  assertRetained(retained, item, previous);
  for (const field of ['explanation', 'errata', 'citations', 'official', 'retainedFrom']) {
    const changed = structuredClone(retained); changed[field] = {};
    assert.throws(() => assertRetained(changed, item, previous), field);
  }
});
// Scenario: Given equal reports, when non-target bytes or failure codes change. Purpose: prevent unrelated output drift.
test('UnitT30_P3 baseline comparison rejects non-target output and failure-code drift', () => {
  const report = { result: 'degraded', items: [{ id: 'other', failures: [{ code: 'T_NUMBER' }] }] };
  const outputs = { skills: { items: [{ id: 'other', explanation: { notes: '原文' } }] } };
  assertRunsMatch(report, report, outputs, outputs, 'target', false);
  const changed = structuredClone(outputs); changed.skills.items[0].explanation.notes = '不同';
  assert.throws(() => assertRunsMatch(report, report, outputs, changed, 'target', false));
  const codes = structuredClone(report); codes.items[0].failures[0].code = 'T_DIRECTION';
  assert.throws(() => assertRunsMatch(report, codes, outputs, outputs, 'target', false));
});
// Scenario: Given a cited numeric sentence, when preparing the offline drill. Purpose: mutate one number and preserve citation references and all other text.
test('UnitT40_P4 numeric drill changes one cited value without changing reference identities', async () => {
  const { buildFakeResponse } = await import('../../pipeline/ai-describe/prove.mjs');
  const input = { id: 'target', previous: { explanation: { effect: '官方10%', effectOrigin: 'official', conditions: '條件', calculation: '最大10%，最低1次', notes: '', extra: '' }, errata: [],
    citations: [{ section: 'calculation', text: '最大10%，最低1次', valueRefs: ['/params/n/value'], codeRefs: ['code'] }] } };
  const item = buildFakeResponse(input, true).items[0];
  assert.equal(item.explanation.calculation, '最大987654321%，最低1次');
  assert.equal(item.explanation.conditions, '條件'); assert.equal(item.explanation.effect, '官方10%');
  assert.deepEqual(item.citations[0], { ...input.previous.citations[0], text: item.explanation.calculation });
  assert.equal(input.previous.explanation.calculation, '最大10%，最低1次');
});

// Scenario: Given explicit malformed IDs, when parsing CLI arguments. Purpose: reject before output preparation, Skill loading or lookup.
test('UnitT50_P5 parser rejects malformed IDs and preserves defaults and valid multi-part IDs', () => {
  // Given / When / Then
  for (const id of ['invalid', 'darktide:skill:bad/value', 'darktide:skill:', 'darktide:other:test'])
    assert.throws(() => parse(['--out', 'unused', '--id', id]), /Invalid arguments/, id);
  assert.equal(parse(['--out', 'unused']).id ?? defaultId, defaultId);
  for (const category of ['skill', 'weapon', 'blessing', 'term']) {
    const id = `darktide:${category}:part_one.two:three-four`;
    assert.equal(parse(['--out', 'unused', '--id', id]).id, id);
  }
});
