import { test } from 'node:test';
// Baselines in this file were recorded on the 1.13.4 publication; calls pin it.
import assert from 'node:assert/strict';
import { mkdir, writeFile, readFile, lstat, realpath } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cleanTestEnv } from './test-env.mjs';
import { ownedFixture } from '../fixtures/ai-describe/owned-fixture.mjs';
import { json, absent, root, publishedInput, response } from '../fixtures/ai-describe/helpers.mjs';

async function launch(t, mode, transport = 'anthropic', extra = []) {
  const dir = await ownedFixture(t), out = join(dir, 'out'), skill = join(dir, 'skill'), events = join(dir, 'events');
  await mkdir(join(skill, 'packages/claude-runner/claude_runner'), { recursive: true });
  await writeFile(join(skill, 'packages/claude-runner/claude_runner/client.py'), '# local process probe');
  const run = spawnSync(process.execPath, ['--import', './tests/fixtures/ai-describe/usage-probe.mjs',
    'pipeline/ai-describe/prove.mjs', '--published-version', '1.13.4', '--out', out, '--skill-dir', mode === 'python-close' ? process.env.SYP365_SKILL_DIR : mode === 'missing-skill' ? join(dir, 'missing') : skill, '--transport', transport, ...extra],
    { cwd: root, env: { ...cleanTestEnv(), APPDATA: process.env.APPDATA, LOCALAPPDATA: process.env.LOCALAPPDATA,
      TEST_USAGE_MODE: mode, TEST_USAGE_EVENTS: events }, encoding: 'utf8', windowsHide: true, timeout: 180000 });
  return { ...run, out, summary: await json(join(out, 'run-summary.json')), events: await absent(events) ? '' : await readFile(events, 'utf8') };
}

// Scenario: Given an isolated parent, when the actual usage launch ends normally or fails an assertion.
// Purpose: Record the live root identity outside it before the test's teardown runs.
test('InterT80_L1 usage launch child records its owned root', { skip: !process.env.TEST_USAGE_FIXTURE_MODE }, async t => {
  const r = await launch(t, 'sync-refusal');
  const dir = dirname(r.out), stat = await lstat(dir, { bigint: true });
  await writeFile(process.env.TEST_USAGE_FIXTURE_RECORD, JSON.stringify({ dir, parent: await realpath(dirname(dir)), dev: String(stat.dev), ino: String(stat.ino) }));
  assert.equal(r.summary.status, 'failed');
  if (process.env.TEST_USAGE_FIXTURE_MODE === 'assertion') {
    process.stderr.write('usage-fixture-phase: assertion\n');
    assert.fail('expected usage fixture assertion failure');
  }
});

// Scenario: Given old, adjacent, audit and staging data, when each usage child test ends.
// Purpose: Reclaim only the current identified root after success and assertion failure.
for (const [number, mode] of [[81, 'success'], [82, 'assertion']]) test(`InterT${number}_L2 usage launch ${mode} teardown preserves surrounding data`, async t => {
  const parent = await ownedFixture(t);
  const outerStat = await lstat(parent, { bigint: true });
  t.diagnostic(JSON.stringify({ outer: { dir: parent, parent: await realpath(dirname(parent)), dev: String(outerStat.dev), ino: String(outerStat.ino), directory: outerStat.isDirectory(), symlink: outerStat.isSymbolicLink() } }));
  const names = ['ai-proof-old', 'adjacent', 'audit', '.build-input-staging'];
  for (const name of names) {
    await mkdir(join(parent, name)); await writeFile(join(parent, name, 'marker'), name);
  }
  const digest = async name => createHash('sha256').update(await readFile(join(parent, name, 'marker'))).digest('hex');
  const before = await Promise.all(names.map(digest));
  {
    const record = join(parent, `${mode}.json`);
    const r = spawnSync(process.execPath, ['--test-name-pattern', 'InterT80_L1', 'tests/pipeline/ai-describe.usage.test.mjs'], {
      cwd: root, env: { ...cleanTestEnv(), TEMP: parent, TMP: parent, TEST_USAGE_FIXTURE_MODE: mode, TEST_USAGE_FIXTURE_RECORD: record },
      encoding: 'utf8', windowsHide: true, timeout: 180000,
    });
    if (process.env.FIX13_OBSERVE) t.diagnostic(JSON.stringify({ innerStdout: r.stdout }));
    assert.equal(r.status, mode === 'success' ? 0 : 1, r.stdout + r.stderr);
    if (mode === 'assertion') {
      assert.match(r.stderr, /usage-fixture-phase: assertion/);
      assert.match(r.stdout, /AssertionError.*expected usage fixture assertion failure/);
    } else assert.doesNotMatch(r.stderr, /usage-fixture-phase: assertion/);
    const proof = await json(record);
    t.diagnostic(JSON.stringify({ mode, status: r.status, stderr: r.stderr, proof, before, after: await Promise.all(names.map(digest)) }));
    assert.equal(proof.parent, await realpath(parent));
    assert.equal(dirname(proof.dir), proof.parent);
    assert.notEqual(proof.ino, '0'); assert.ok(proof.dev);
    assert.deepEqual(await Promise.all(names.map(digest)), before);
    assert.ok(await absent(proof.dir), `${mode}: identified usage root must be reclaimed`);
  }
});
for (const [number, mode] of [[10, 'sync-refusal'], [11, 'spawn-failure']]) {
  // Scenario: Given a local child that cannot be created, when proof attempts it.
  // Purpose: allow known zero only with evidence of no process, preserving failure.
  test(`InterT${number}_U1 ${mode} proves no child and known zero`, async t => {
    const r = await launch(t, mode);
    assert.equal(r.status, 1, r.stderr); assert.equal(r.summary.status, 'failed');
    assert.equal(r.summary.apiCallsStatus, 'known'); assert.equal(r.summary.apiCalls, 0);
    assert.doesNotMatch(r.events, /spawn\n/);
    if (mode === 'spawn-failure') assert.match(r.events, /not-created/);
  });
}
// Scenario: Given an absent Skill, when proof performs its read-only preflight.
// Purpose: establish known zero before any attempt to create a runner.
test('InterT12_U1 missing Skill is failed known zero before spawn', async t => {
  const r = await launch(t, 'missing-skill');
  assert.equal(r.status, 1, r.stderr); assert.equal(r.summary.status, 'failed');
  assert.equal(r.summary.apiCallsStatus, 'known'); assert.equal(r.summary.apiCalls, 0); assert.equal(r.events, '');
});
for (const [i, mode] of ['missing', 'signal-missing', 'bad-json', 'string', 'bool', 'two', 'missing-key', 'negative', 'fraction', 'null', 'success-missing', 'empty', 'unreadable'].entries()) {
  // Scenario: Given a confirmed local process and absent or invalid current count, when it ends.
  // Purpose: fail unknown without fabricating apiCalls, regardless of child exit code.
  test(`InterT${20 + i}_U2 ${mode} formal summary is unknown with no count`, async t => {
    const r = await launch(t, mode);
    assert.equal(r.status, 1, r.stderr); assert.equal(r.summary.status, 'failed');
    assert.equal(r.summary.apiCallsStatus, 'unknown'); assert.equal(r.summary.code, 'api_calls_unknown');
    assert.equal(Object.hasOwn(r.summary, 'apiCalls'), false); assert.match(r.events, /spawn\n/);
  });
}
for (const [number, mode, count] of [[40, 'known-zero', 0], [41, 'known-one', 1], [42, 'late-error-zero', 0], [43, 'late-error-one', 1], [44, 'late-error-missing', null], [45, 'late-error-success-one', 1]]) {
  // Scenario: Given a started child, including an error before its delayed summary, when close completes.
  // Purpose: wait for close, preserve valid counts and never turn cleanup errors into success or known zero.
  test(`InterT${number}_U3 ${mode} waits for close and preserves failure`, async t => {
    const r = await launch(t, mode);
    assert.equal(r.status, 1, r.stderr); assert.equal(r.summary.status, 'failed'); assert.match(r.events, /spawn\n/);
    assert.equal(r.summary.apiCallsStatus, count === null ? 'unknown' : 'known');
    if (count === null) assert.equal(Object.hasOwn(r.summary, 'apiCalls'), false);
    else assert.equal(r.summary.apiCalls, count);
    if (mode.startsWith('late-error') && count !== null) assert.match(r.events, /spawn\nerror\nsummary\nclose\n/);
  });
}
for (const [i, mode] of ['raw-near-above', 'raw-near-below', 'raw-underflow', 'raw-negative-underflow',
  'raw-huge-exponent', 'raw-duplicate-invalid', 'raw-duplicate-string'].entries()) {
  // Scenario: Given raw JSON with an invalid effective top-level count, when a started runner closes.
  // Purpose: reject original nonintegers even when binary floating point rounds them to zero or one.
  test(`InterT46_R${i + 1} ${mode} raw count fails unknown`, async t => {
    const r = await launch(t, mode);
    const raw = await readFile(join(r.out, 'runner/describe-summary.json'), 'utf8');
    assert.ok(raw.includes(mode.includes('near') ? (mode.endsWith('above') ? '1.0000000000000001' : '0.99999999999999999')
      : mode === 'raw-duplicate-string' ? '"apiCalls":"1"' : mode === 'raw-huge-exponent' ? '1e999999999999999999999' : '1e-400'));
    assert.equal(r.status, 1, r.stderr); assert.equal(r.summary.status, 'failed');
    assert.equal(r.summary.apiCallsStatus, 'unknown'); assert.equal(r.summary.code, 'api_calls_unknown');
    assert.equal(Object.hasOwn(r.summary, 'apiCalls'), false); assert.match(r.events, /spawn\n/);
    assert.equal(r.summary.verifyResult, 'not-run');
  });
}
for (const [i, mode, count] of [
  [1, 'raw-zero', 0], [2, 'raw-negative-zero', 0], [3, 'raw-one', 1], [4, 'raw-decimal-one', 1],
  [5, 'raw-exponent-one', 1], [6, 'raw-balanced-one', 1], [7, 'raw-nested', 1], [8, 'raw-string', 1],
  [9, 'raw-escaped-key', 1], [10, 'raw-duplicate-valid', 1], [11, 'raw-other-fields', 1],
]) {
  // Scenario: Given equivalent exact counts or unrelated nested/string data, when the local runner fails.
  // Purpose: preserve exact zero/one, last-key-wins semantics and ordinary JSON parsing of other fields.
  test(`InterT47_R${i} ${mode} preserves known ${count} and ordinary JSON`, async t => {
    const r = await launch(t, mode);
    assert.equal(r.status, 1, r.stderr); assert.equal(r.summary.status, 'failed');
    assert.equal(r.summary.apiCallsStatus, 'known'); assert.equal(r.summary.apiCalls, count);
    assert.match(r.events, /spawn\n/);
    if (mode === 'raw-other-fields') {
      assert.equal(Object.hasOwn(r.summary, 'inputTokens'), false); assert.equal(Object.hasOwn(r.summary, 'outputTokens'), false);
    }
  });
}
// Scenario: Given otherwise valid published proof output, when the formal substitute reports zero or one.
// Purpose: reject zero at the final success gate while proving synthetic one passes the same full path.
test('InterT50_U4 formal success requires known one even when verification passes', async t => {
  const one = await launch(t, 'success-one'), zero = await launch(t, 'success-zero');
  assert.equal(one.status, 0, one.stderr); assert.equal(one.summary.status, 'passed');
  assert.equal(one.summary.apiCallsStatus, 'known'); assert.equal(one.summary.apiCalls, 1);
  assert.equal(one.summary.baseline.ids.length, 67);
  assert.equal(zero.status, 1, zero.stderr); assert.equal(zero.summary.status, 'failed');
  assert.equal(zero.summary.apiCallsStatus, 'known'); assert.equal(zero.summary.apiCalls, 0);
  assert.equal(zero.summary.verifyResult, 'degraded');
});
for (const [number, transport, extra] of [[60, 'fake', []], [61, 'anthropic', ['--failure-drill']]]) {
  // Scenario: Given offline fake or drill, when its summary is missing after spawn.
  // Purpose: keep failure but use structurally proven zero formal calls.
  test(`InterT${number}_U5 ${extra.length ? 'drill' : 'fake'} missing summary is failed known zero`, async t => {
    const r = await launch(t, 'missing', transport, extra);
    assert.equal(r.status, 1, r.stderr); assert.equal(r.summary.status, 'failed');
    assert.equal(r.summary.apiCallsStatus, 'known'); assert.equal(r.summary.apiCalls, 0);
  });
}
const runner = process.env.SYP365_SKILL_DIR ? {} : { skip: 'SYP365_SKILL_DIR is not configured' };
// Scenario: Given a real Python child with counted FakeTransport and a failing close, when proof awaits it.
// Purpose: ensure the final proof fails while retaining the actual runner's saved synthetic count.
test('InterT65_U6 real Python close failure remains failed known one in proof', runner, async t => {
  const r = await launch(t, 'python-close');
  assert.equal(r.status, 1, r.stderr); assert.equal(r.summary.status, 'failed');
  assert.equal(r.summary.apiCallsStatus, 'known'); assert.equal(r.summary.apiCalls, 1);
  assert.equal((await json(join(r.out, 'runner/describe-summary.json'))).apiCalls, 1);
  assert.match(r.events, /spawn\nclose/);
});
for (const [number, mode] of [[70, 'close-failure'], [71, 'write-failure']]) {
  // Scenario: Given real Client plus an offline FakeTransport, when cleanup or summary writing fails.
  // Purpose: save a counted attempt before close, and release transport even when saving fails.
  test(`InterT${number}_U6 Python ${mode} preserves count or releases transport`, runner, async t => {
    const dir = await ownedFixture(t), out = join(dir, 'out'), marker = join(dir, 'closed'), input = await publishedInput();
    const stat = await lstat(dir, { bigint: true });
    t.diagnostic(JSON.stringify({ fixture: { dir, parent: await realpath(dirname(dir)), dev: String(stat.dev), ino: String(stat.ino), directory: stat.isDirectory(), symlink: stat.isSymbolicLink() } }));
    await writeFile(join(dir, 'input.json'), JSON.stringify(input));
    await writeFile(join(dir, 'answer.json'), JSON.stringify(response(input)));
    const run = spawnSync('python', ['-B', 'tests/fixtures/ai-describe/close-offline.py', join(dir, 'input.json'), out, join(dir, 'answer.json'), marker, mode],
      { cwd: root, env: { ...cleanTestEnv(), APPDATA: process.env.APPDATA, LOCALAPPDATA: process.env.LOCALAPPDATA,
        PYTHONDONTWRITEBYTECODE: '1', PYTHONPATH: join(process.env.SYP365_SKILL_DIR, 'packages/claude-runner'),
        GITHUB_ACTIONS: 'true', ANTHROPIC_API_KEY: 'offline-test-key' }, encoding: 'utf8', windowsHide: true });
    assert.equal(run.status, 1, run.stderr); assert.equal(await readFile(marker, 'utf8'), 'closed');
    if (mode === 'close-failure') {
      const summary = await json(join(out, 'describe-summary.json'));
      assert.equal(summary.apiCalls, 1); assert.equal(summary.retries, 0);
    } else assert.ok(await absent(join(out, 'describe-summary.json')));
    t.diagnostic(JSON.stringify({ python: { status: run.status, stdout: run.stdout, stderr: run.stderr, marker: await readFile(marker, 'utf8'), summary: mode === 'close-failure' ? await json(join(out, 'describe-summary.json')) : null, summaryAbsent: await absent(join(out, 'describe-summary.json')) } }));
  });
}

for (const [i, mode, count, values, code] of [
  [1, 'aux-count-zero', 0, {}], [2, 'aux-count-one', 1, {}],
  [3, 'aux-partial-timeout', 1, { inputTokens: 123 }, 'timeout'],
  [4, 'aux-zero', 1, { inputTokens: 0, outputTokens: 0, simulatedRequests: 0 }],
  [5, 'aux-invalid', 1, {}], [6, 'aux-near-integer', 1, {}],
  [7, 'aux-unsafe-exact', 1, { inputTokens: 9007199254740992 }],
  [8, 'aux-equivalent', 1, { inputTokens: 123, outputTokens: 0, simulatedRequests: 1 }],
  [9, 'aux-effective-keys', 1, { inputTokens: 12 }],
  [10, 'aux-invalid-count', null, { inputTokens: 12, outputTokens: 0, simulatedRequests: 7 }],
  [11, 'aux-no-count', null, { inputTokens: 12, outputTokens: 0 }],
  [12, 'missing', null, {}], [13, 'bad-json', null, {}], [14, 'unreadable', null, {}],
  [15, 'aux-roundtrip', 1, { outputTokens: 1e21 }],
]) {
  // Scenario: Given a started offline formal substitute, when its current summary is incomplete or invalid.
  // Purpose: Preserve independently proven counts and auxiliary values without initial zeros or rounded numbers.
  test(`InterT48_A${i} ${mode} preserves only proven current usage`, async t => {
    // Given / When: exercise the original CLI and real local child boundary.
    const r = await launch(t, mode);
    // Then: every field is checked for both ownership and value after disk serialization.
    assert.equal(r.status, 1, r.stdout + r.stderr); assert.equal(r.summary.status, 'failed');
    assert.equal(r.summary.apiCallsStatus, count === null ? 'unknown' : 'known');
    assert.equal(Object.hasOwn(r.summary, 'apiCalls'), count !== null);
    if (count !== null) assert.equal(r.summary.apiCalls, count);
    assert.equal(r.summary.code, count === null ? 'api_calls_unknown' : code ?? 'proof_failed');
    for (const key of ['inputTokens', 'outputTokens', 'simulatedRequests']) {
      assert.equal(Object.hasOwn(r.summary, key), Object.hasOwn(values, key), key);
      if (Object.hasOwn(values, key)) assert.equal(r.summary[key], values[key], key);
    }
    assert.match(r.events, /spawn\n/);
  });
}
for (const [i, mode] of ['absent', 'invalid', 'near', 'output-absent', 'output-invalid', 'complete'].entries()) {
  // Scenario: Given exit zero and otherwise valid full proof data, when token evidence is missing or illegal.
  // Purpose: Require both proven tokens before passed; a complete valid summary remains successful.
  test(`InterT49_A${i + 1} success ${mode} requires proven token evidence`, async t => {
    // Given / When
    const r = await launch(t, 'aux-success-' + mode);
    // Then
    assert.equal(r.status, mode === 'complete' ? 0 : 1, r.stdout + r.stderr);
    assert.equal(r.summary.status, mode === 'complete' ? 'passed' : 'failed');
    assert.equal(r.summary.apiCallsStatus, 'known'); assert.equal(r.summary.apiCalls, 1);
    if (mode === 'complete') {
      assert.equal(r.summary.inputTokens, 12); assert.equal(r.summary.outputTokens, 3);
      assert.equal(r.summary.baseline.ids.length, 67);
    } else assert.equal(r.summary.code, 'proof_failed');
  });
}
