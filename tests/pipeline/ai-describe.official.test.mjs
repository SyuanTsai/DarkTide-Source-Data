import { officialPercentageFixture } from '../fixtures/official-effect.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { verifyFixture } from '../fixtures/ai-describe/verify-fixture.mjs';
import { describe, response, json } from '../fixtures/ai-describe/helpers.mjs';
import { buildAiInput } from '../../pipeline/ai-describe/lib/fixture.mjs';
import { CATEGORIES } from '../../pipeline/lib/data-files.mjs';
import { stringifyCanonical } from '../../pipeline/lib/canonical-json.mjs';
import { expandOfficialEffect } from '../../pipeline/lib/official-effect.mjs';
const runner = process.env.SYP365_SKILL_DIR ? {} : { skip: 'SYP365_SKILL_DIR is not configured' };
async function officialFixture() {
  const shared = officialPercentageFixture();
  const f = await verifyFixture({ textBatch: shared.item.source.text.batch });
  // Reuse verify InterT09 schema transition, and official-effect UnitT60's percentage item and format, without a text index (no loc_string).
  const example = await json(new URL('../../pipeline/schema/examples/1.1.0-example/weapons.json', import.meta.url));
  for (const c of CATEGORIES) {
    f.data[c].schemaVersion = f.previous[c].schemaVersion = f.extracts[c].schemaVersion = '1.1.0';
  }
  for (const files of [f.data, f.previous]) for (const weapon of files.weapons.items) {
    weapon.values.curves = structuredClone(example.items[0].values.curves);
    weapon.values.attackCombos = structuredClone(example.items[0].values.attackCombos);
    weapon.values.bars[0].stats[0].curveId = 'example.example';
  }
  f.extracts.weapons.items = f.data.weapons.items.map(({ explanation, errata, ...item }) => item);
  // InterT09's schema envelope supplies only fields absent from the UnitT60 source.
  const shell = f.data.skills.items[0], source = shared.extract.items[0];
  const extracted = { ...shell, ...source, values: { ...shell.values, ...source.values },
    source: { ...shell.source, ...source.source, text: { ...shell.source.text, ...source.source.text } } };
  delete extracted.explanation; delete extracted.errata;
  const item = { ...structuredClone(extracted), errata: [], explanation: {
    effect: expandOfficialEffect(source, undefined, shared.formats).text, effectOrigin: 'official',
    conditions: '依本次資料說明。', calculation: '', notes: '', extra: '' } };
  f.data.skills.items[0] = item;
  f.extracts.skills.items[0] = structuredClone(extracted);
  f.extracts.skills.effectFormats = structuredClone(shared.extract.effectFormats);
  // Use the same official fixture as previous; only version metadata differs.
  f.previous.skills.items[0] = structuredClone(item);
  f.previous.skills.items[0].source.commit = f.previous.skills.sourceCommit;
  f.previous.skills.items[0].source.text.batch = f.previous.skills.textBatch;
  await f.save();
  const inputRoot = join(f.root, 'input-root'); await mkdir(join(inputRoot, 'data'), { recursive: true });
  for (const c of CATEGORIES) await writeFile(join(inputRoot, 'data', `${c}.json`), stringifyCanonical(f.data[c]));
  await writeFile(join(inputRoot, 'data/current.json'), JSON.stringify({ path: 'data', gameVersion: '1.2.0', sourceCommit: 'a'.repeat(40), textBatch: shared.item.source.text.batch }));
  assert.equal(expandOfficialEffect(item, undefined, shared.formats).text, item.explanation.effect);
  const targetSource = { id: extracted.id, key: extracted.key, official: extracted.official,
    values: { params: extracted.values.params }, source: { commit: extracted.source.commit, text: { batch: extracted.source.text.batch } } };
  assert.equal(stringifyCanonical(targetSource), stringifyCanonical(shared.extract.items[0]), 'target extract must equal UnitT60 source');
  assert.equal(stringifyCanonical(f.extracts.skills.effectFormats), stringifyCanonical(shared.extract.effectFormats), 'formats must equal UnitT60 source');
  await writeFile(join(f.root, 'source-canonical.json'), stringifyCanonical({ source: shared.extract, target: f.extracts.skills, targetSource, sourceCanonical: stringifyCanonical(shared.extract.items[0]), targetCanonical: stringifyCanonical(targetSource), formatsCanonical: stringifyCanonical(f.extracts.skills.effectFormats) }));
  const input = await buildAiInput({ root: inputRoot, id: item.id });
  return { f, item, input };
}
for (const [n, mode, code] of [[10, 'exact', null], [20, 'effect', 'T_OFFICIAL_CHANGED'], [30, 'number', 'T_NUMBER']]) {
  // Scenario: Given shared official percentage fixture, when raw runner output reaches verify. Purpose: isolate the actual locked-effect branch from prove's outer gate.
  test(`InterT${n}_O${n / 10} official fixture ${mode} runs build-input describe verify`, runner, async t => {
    const { f, item, input } = await officialFixture(), answer = response(input);
    if (mode === 'effect') answer.items[0].explanation.effect += '改寫';
    if (mode === 'number') answer.items[0].explanation.notes = '數值987654321';
    t.diagnostic(`fixture evidence: ${join(f.root, 'source-canonical.json')}`);
    const described = await describe(input, answer);
    assert.equal(described.status, 0, described.stderr);
    const output = await json(join(described.out, 'ai-output.json'));
    item.explanation = { ...output.explanation, effectOrigin: 'official' }; item.errata = output.errata;
    const r = await f.run({ issues: 'off' }), row = r.report.items.find(x => x.id === item.id);
    assert.equal(r.exitCode, 0, JSON.stringify(r.report)); assert.notEqual(r.report.result, 'halted');
    if (!code) { assert.equal(output.explanation.effect, input.lockedEffect); assert.equal(r.merged.skills.items.find(x => x.id === item.id).explanation.effect, input.lockedEffect); assert.equal(row.decision, 'pass'); assert.deepEqual(row.failures, []); }
    else {
      assert.deepEqual([...new Set(row.failures.map(x => x.code))], [code]);
      if (mode === 'effect') assert.deepEqual(row.failures.map(x => x.path), ['/explanation/effect']);
      assert.ok(['kept-previous', 'combined'].includes(row.decision));
      const final = r.merged.skills.items.find(x => x.id === item.id), previous = f.previous.skills.items[0];
      for (const key of ['explanation', 'errata', 'citations']) assert.deepEqual(final[key], previous[key]);
    }
  });
}
