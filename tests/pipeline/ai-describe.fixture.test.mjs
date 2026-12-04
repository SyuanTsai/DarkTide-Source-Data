import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { loadPublished, buildAiInput, buildProvenance, makeSimulatedPrevious,
  makeCandidateAndExtract, runVerifyExplicit, failureSet } from '../../pipeline/ai-describe/lib/fixture.mjs';
import { loadSchemas } from '../../pipeline/lib/json-schema.mjs';
import { stringifyCanonical } from '../../pipeline/lib/canonical-json.mjs';
import { CATEGORIES } from '../../pipeline/lib/data-files.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const id = 'darktide:blessing:weapon_trait_bespoke_arc_rifle_p1_power_bonus_on_continuous_fire';
const backup = 'darktide:skill:adamant:adamant_charge_cooldown_reduction';
const baselineHash = 'ab64997997204585726c00114ced6063594e30fb2fb67f591df856cf8b577710';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const schemas = loadSchemas(join(root, 'pipeline/schema'));
const temp = () => mkdtemp(join(tmpdir(), 'ai-describe-'));
const status = () => execFileSync('git', ['status', '--porcelain', '--untracked-files=all'], { cwd: root, encoding: 'utf8' });
async function dataHashes(dir = join(root, 'data')) {
  const result = {};
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const file = join(dir, entry.name);
    if (entry.isDirectory()) Object.assign(result, await dataHashes(file));
    else result[file] = hash(await readFile(file));
  }
  return result;
}
async function verifyFixture(replaceItem) {
  const outDir = await temp();
  const dirs = await makeCandidateAndExtract({ root, outDir, replaceItem });
  dirs.previousDir = await makeSimulatedPrevious({ root, outDir });
  const translationPath = join(outDir, 'Translation.md');
  await writeFile(translationPath, '');
  return { dirs, translationPath };
}

// Scenario: Given published official data, when building one input. Purpose: protect schema and task-aware hashing.
test('UnitT10_T1 published primary input locks effect and hashes the official task', async () => {
  const published = await loadPublished(root);
  const old = published.categories.blessings.value.items.find(item => item.id === id);
  const input = await buildAiInput({ root, id });
  assert.deepEqual(schemas.validate('ai-input.schema.json', input).errors, []);
  assert.equal(input.lockedEffect, old.explanation.effect);
  const content = { category: 'blessings' };
  for (const field of ['key', 'name', 'official', 'values', 'aliases'])
    if (Object.hasOwn(input.item, field)) content[field] = input.item[field];
  if (input.item.source.codeRefs !== undefined)
    content.codeRefs = Object.fromEntries(Object.entries(input.item.source.codeRefs).map(([key, ref]) => [key, ref.sha256]));
  const expected = hash(stringifyCanonical({ contentHash: hash(stringifyCanonical(content)),
    effectPolicy: 'official-effect-v1', lockedEffect: old.explanation.effect }));
  assert.equal(input.inputHash, expected);
  assert.deepEqual(input.glossary, { source: null, matches: [] });
  assert.equal(input.outputFile, `ai/output/${id.replaceAll(':', '=')}.json`);
  const provenance = await buildProvenance({ root, id });
  assert.equal(provenance.inputSource, 'published-data@1.13.4');
  assert.equal(provenance.simulatedPrevious, true);
  const translationPath = join(await temp(), 'Translation.md');
  await writeFile(translationPath, `- ${old.name.en} - 測試譯名\n`);
  const translated = await buildAiInput({ root, id, translationPath, translationCommit: 'a'.repeat(40) });
  assert.equal(translated.glossary.source.commit, 'a'.repeat(40));
  assert.equal(translated.glossary.matches[0].zh, '測試譯名');
  await assert.rejects(buildAiInput({ root, id: 'darktide:skill:missing' }), /Unknown/);
});

// Scenario: Given the alternate published skill, when building input. Purpose: cover both supported target categories.
test('UnitT20_T2 backup skill produces schema-valid input', async () => {
  const input = await buildAiInput({ root, id: backup });
  assert.deepEqual(schemas.validate('ai-input.schema.json', input).errors, []);
  assert.equal(input.category, 'skills');
  assert.equal(input.lockedEffect, input.previous.explanation.effect);
});

// Scenario: Given full published bytes, when simulating history. Purpose: prevent changes beyond the header or repo writes.
test('InterT30_T3 simulated previous changes only header bytes outside repository', async () => {
  const published = await loadPublished(root);
  const previousDir = await makeSimulatedPrevious({ root, outDir: await temp() });
  for (const category of CATEGORIES) {
    const actual = await readFile(join(previousDir, `${category}.json`));
    const original = published.categories[category].bytes;
    assert.deepEqual(Buffer.from(actual.toString().replace(/("gameVersion":")1\.13\.3(")/, '$11.13.4$2')), original);
    assert.equal(JSON.parse(actual).gameVersion, '1.13.3');
  }
  assert.match(await readFile(join(previousDir, 'SIMULATED-PREVIOUS.txt'), 'utf8'), /not historical/i);
  await assert.rejects(makeSimulatedPrevious({ root, outDir: join(root, 'forbidden-proof') }), /outside|temporary/i);
});

// Scenario: Given four complete categories, when verifying unchanged candidates. Purpose: pin the established degraded baseline.
test('InterT40_T4 full published baseline passes target with exactly B failures', async () => {
  const fixture = await verifyFixture();
  const published = await loadPublished(root);
  for (const category of CATEGORIES) {
    assert.deepEqual(await readFile(join(fixture.dirs.candidateDir, `${category}.json`)), published.categories[category].bytes);
    const extract = JSON.parse(await readFile(join(fixture.dirs.extractDir, `${category}.json`)));
    assert.equal(extract.items.length, published.categories[category].value.items.length);
    assert.ok(extract.items.every(item => !('explanation' in item) && !('errata' in item) && !('citations' in item)));
  }
  const { exitCode, report } = await runVerifyExplicit({ root, ...fixture });
  assert.equal(exitCode, 0);
  assert.equal(report.result, 'degraded');
  assert.equal(report.gates.output.errors.length, 0);
  assert.equal(report.items.find(item => item.id === id).decision, 'pass');
  const failures = failureSet(report);
  assert.equal(failures.items.length, 67);
  assert.equal(failures.sha256, baselineHash);
  assert.deepEqual([...new Set(failures.items.flatMap(item => item.codes))].sort(), ['T_DIRECTION', 'T_NUMBER']);
  assert.equal(hash(failures.items.map(item => item.id).join('\n') + '\n'), baselineHash);
});

// Scenario: Given a passing non-target item, when its candidate text gains an unsupported number. Purpose: prove B detects unrelated regressions.
test('InterT50_T6 non-target numeric tampering changes the baseline failure set', async () => {
  const published = await loadPublished(root);
  const replacement = structuredClone(published.categories.skills.value.items.find(item => item.id === backup));
  replacement.explanation.notes += ' 987654321%';
  const fixture = await verifyFixture(replacement);
  const { report } = await runVerifyExplicit({ root, ...fixture });
  const failures = failureSet(report);
  assert.notEqual(failures.sha256, baselineHash);
  assert.ok(failures.items.some(item => item.id === backup && item.codes.includes('T_NUMBER')));
});

// Scenario: Given repository and data snapshots, when the full fixture workflow finishes. Purpose: ensure read-only source handling.
test('InterT60_T5 fixture workflow leaves git status and every data byte unchanged', async () => {
  const beforeStatus = status();
  const beforeData = await dataHashes();
  const fixture = await verifyFixture();
  await buildAiInput({ root, id });
  await runVerifyExplicit({ root, ...fixture });
  assert.deepEqual(await dataHashes(), beforeData);
  // During development the new delivery files are uncommitted; after commit this also asserts a clean tree.
  assert.equal(status(), beforeStatus);
  assert.equal(execFileSync('git', ['diff', '--name-only', '--', 'data'], { cwd: root, encoding: 'utf8' }), '');
});
