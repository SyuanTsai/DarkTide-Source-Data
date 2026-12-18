import { test } from 'node:test';
// Baselines in this file were recorded on the 1.13.4 publication; calls pin it.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { prove, assertRunsMatch, assertRetained } from '../../pipeline/ai-describe/prove.mjs';
import { makeCandidateAndExtract, makeSimulatedPrevious, runVerifyExplicit, failureSet, loadPublished } from '../../pipeline/ai-describe/lib/fixture.mjs';
import { cleanTestEnv } from './test-env.mjs';
import { CATEGORIES } from '../../pipeline/lib/data-files.mjs';
import { temp, json, root, id } from '../fixtures/ai-describe/helpers.mjs';
const runner = process.env.SYP365_SKILL_DIR ? {} : { skip: 'SYP365_SKILL_DIR is not configured' };
const baselineHash = 'ab64997997204585726c00114ced6063594e30fb2fb67f591df856cf8b577710';
const outputs = async (dirs, version='1.13.4') => Object.fromEntries(await Promise.all(CATEGORIES.map(async c => [c, await json(join(dirs.outDir, 'data', version, `${c}.json`))])));
// Scenario: Given published primary data, when successful proof and CLI numeric drill run. Purpose: establish B, adoption, retention and identical non-target output.
test('InterT10_F1 published baseline success and independent CLI drill preserve B and all non-target bytes', runner, async () => {
  const success = await temp(), drill = await temp();
  assert.equal(await prove({ publishedVersion: '1.13.4', out: success, skillDir: process.env.SYP365_SKILL_DIR }), 0);
  const summary = await json(join(success, 'run-summary.json'));
  assert.equal(summary.status, 'passed'); assert.equal(summary.verifyResult, 'degraded');
  assert.equal(summary.apiCallsStatus, 'known'); assert.equal(summary.apiCalls, 0); assert.equal(summary.simulatedRequests, 1);
  assert.equal(summary.baseline.items.length, 67); assert.equal(summary.baseline.sha256, baselineHash);
  const env = { ...cleanTestEnv(), APPDATA: process.env.APPDATA, LOCALAPPDATA: process.env.LOCALAPPDATA,
    SYP365_SKILL_DIR: process.env.SYP365_SKILL_DIR };
  const r = spawnSync(process.execPath, ['pipeline/ai-describe/prove.mjs', '--published-version', '1.13.4', '--failure-drill', '--id', id, '--out', drill],
    { cwd: root, env, encoding: 'utf8', windowsHide: true, timeout: 180000 });
  assert.equal(r.status, 0, r.stderr + JSON.stringify(await json(join(drill, 'run-summary.json'))));
  const failed = await json(join(drill, 'run-summary.json'));
  assert.equal(failed.keptPrevious, true); assert.equal(failed.apiCallsStatus, 'known'); assert.equal(failed.apiCalls, 0); assert.equal(failed.simulatedRequests, 1);
  const baseline = await json(join(success, 'baseline/verify-report.json'));
  const result = await json(join(drill, 'verify-report.json'));
  const before = await outputs({ outDir: join(success, 'baseline/verify/out') }), after = await outputs({ outDir: join(drill, 'verify/out') });
  assertRunsMatch(baseline, result, before, after, id, true);
  const successOutput = await outputs({ outDir: join(success, 'verify/out') });
  assertRunsMatch(await json(join(success, 'verify-report.json')), result, successOutput, after, id, true);
  assert.deepEqual(failureSet(result).items.filter(x => x.id === id), [{ id, codes: ['T_NUMBER'] }]);
});
// Scenario: Given otherwise unchanged real input, when a candidate loses a section or changes one official character. Purpose: verify rejects and retains with exact B union target.
for (const [number, mode, code] of [[20, 'section', 'T_FORMAT'], [30, 'official', 'T_OFFICIAL_CHANGED']]) {
  test(`InterT${number}_F${number / 10} published ${mode} negative retains previous with exact B`, async () => {
    const out = await temp(), published = await loadPublished(root, '1.13.4');
    const previous = published.categories.blessings.value.items.find(x => x.id === id), candidate = structuredClone(previous);
    if (mode === 'section') delete candidate.explanation.extra; else candidate.official.en = candidate.official.en + '.';
    const dirs = await makeCandidateAndExtract({ root, version: '1.13.4', outDir: out, replaceItem: candidate });
    dirs.previousDir = await makeSimulatedPrevious({ root, version: '1.13.4', outDir: out });
    const translationPath = join(out, 'Translation.md'); await writeFile(translationPath, '');
    const r = await runVerifyExplicit({ root, dirs, translationPath });
    assert.equal(r.exitCode, 0); assert.equal(r.report.result, 'degraded');
    const row = r.report.items.find(x => x.id === id);
    assert.ok(row.failures.some(x => x.code === code));
    if (mode === 'official') assert.ok(row.failures.filter(x => x.code === code).every(x => x.path.startsWith('/official/')));
    assert.ok(['kept-previous', 'combined'].includes(row.decision));
    const set = failureSet(r.report); assert.equal(set.items.length, 68);
    const nonTarget = { ...r.report, items: r.report.items.filter(x => x.id !== id) };
    assert.equal(failureSet(nonTarget).sha256, baselineHash);
    const final = (await outputs(dirs)).blessings.items.find(x => x.id === id);
    assertRetained(final, previous, await json(join(dirs.previousDir, 'blessings.json')));
  });
}
// Scenario: Given complete published baseline, when only one non-target candidate changes. Purpose: prove the comparison actively rejects unrelated candidate drift.
test('InterT40_F4 non-target candidate injection is rejected by baseline comparison', async () => {
  const base = await temp(), changed = await temp(), published = await loadPublished(root, '1.13.4');
  const candidate = structuredClone(published.categories.skills.value.items.find(x => x.id === 'darktide:skill:adamant:adamant_charge_cooldown_reduction'));
  candidate.explanation.notes += ' 987654321%';
  const baselineDirs = await makeCandidateAndExtract({ root, version: '1.13.4', outDir: base });
  baselineDirs.previousDir = await makeSimulatedPrevious({ root, version: '1.13.4', outDir: base });
  const dirs = await makeCandidateAndExtract({ root, version: '1.13.4', outDir: changed, replaceItem: candidate }); dirs.previousDir = baselineDirs.previousDir;
  const translationPath = join(base, 'Translation.md'); await writeFile(translationPath, '');
  const baseline = await runVerifyExplicit({ root, dirs: baselineDirs, translationPath });
  const result = await runVerifyExplicit({ root, dirs, translationPath });
  assert.equal(baseline.exitCode, 0); assert.equal(result.exitCode, 0);
  assert.ok(failureSet(result.report).items.some(x => x.id === candidate.id && x.codes.includes('T_NUMBER')));
  assert.throws(() => assertRunsMatch(baseline.report, result.report, {}, {}, id, false), /Non-target failure set changed/);
});
