import { test } from 'node:test';
// Baselines in this file were recorded on the 1.13.4 publication; calls pin it.
import assert from 'node:assert/strict';
import { mkdir, writeFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { cleanTestEnv } from './test-env.mjs';
import { buildAiInput } from '../../pipeline/ai-describe/lib/fixture.mjs';
import { root, temp, json, absent } from '../fixtures/ai-describe/helpers.mjs';

async function launch(id, mode = 'deny') {
  const dir = await temp(), skill = join(dir, 'skill'), out = join(dir, 'out'), marker = join(dir, 'runner-marker');
  await mkdir(join(skill, 'packages/claude-runner/claude_runner'), { recursive: true });
  await writeFile(join(skill, 'packages/claude-runner/claude_runner/client.py'), '# process probe only');
  const r = spawnSync(process.execPath, ['--import', './tests/fixtures/ai-describe/runner-probe.mjs',
    'pipeline/ai-describe/prove.mjs', '--published-version', '1.13.4', '--id', id, '--out', out, '--skill-dir', skill, '--transport', 'anthropic'],
    { cwd: root, env: { ...cleanTestEnv(), TEST_RUNNER_SENTINEL: marker, TEST_RUNNER_MODE: mode },
      encoding: 'utf8', windowsHide: true, timeout: 180000 });
  return { ...r, out, marker, summary: await json(join(out, 'run-summary.json')) };
}
for (const [number, id] of [[10, 'darktide:blessing:weapon_trait_bespoke_arc_rifle_p1_enhanced_arc_jumps_angle'],
  [20, 'darktide:weapon:arc_rifle_p1_m1']]) {
  // Scenario: Given a valid published target without lockedEffect, when requesting anthropic with a process probe.
  // Purpose: reject before any runner launch or paid call; generic input building remains supported.
  test(`InterT${number}_L${number / 10} unlocked ${id.split(':')[1]} is refused before runner starts`, async () => {
    const input = await buildAiInput({ root, version: '1.13.4', id });
    assert.equal(input.lockedEffect, undefined);
    if (number === 10) assert.equal(input.effectTask, 'translate-official-en');
    const r = await launch(id);
    assert.equal(r.status, 1, r.stderr); assert.ok(await absent(r.marker));
    assert.equal(r.summary.status, 'failed'); assert.equal(r.summary.code, 'locked_effect_required');
    assert.equal(r.summary.verifyResult, 'not-run'); assert.equal(r.summary.apiCallsStatus, 'known'); assert.equal(r.summary.apiCalls, 0); assert.equal(r.summary.simulatedRequests, 0);
    assert.deepEqual(await readdir(r.out), ['run-summary.json']);
  });
}
// Scenario: Given the default locked target and an unchanged schema-valid response, when the real proof compares adoption.
// Purpose: retain the existing new-explanation success contract despite the revised prompt.
test('InterT30_L3 completely unchanged explanation still fails proof after verify', async () => {
  const r = await launch('darktide:blessing:weapon_trait_bespoke_arc_rifle_p1_power_bonus_on_continuous_fire', 'unchanged');
  assert.equal(r.status, 1, r.stderr); assert.equal(await absent(r.marker), false);
  assert.equal(r.summary.status, 'failed'); assert.equal(r.summary.code, 'proof_failed');
  assert.equal(r.summary.verifyResult, 'degraded'); assert.equal(r.summary.apiCalls, 0);
  assert.equal((await json(join(r.out, 'verify-report.json'))).items.find(x => x.id === r.summary.itemId).decision, 'pass');
});
