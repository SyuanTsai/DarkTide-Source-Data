import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { cleanTestEnv } from './test-env.mjs';
import { temp, json, absent, root, publishedInput, response } from '../fixtures/ai-describe/helpers.mjs';

async function launch(mode, transport = 'anthropic', extra = []) {
  const dir = await temp(), out = join(dir, 'out'), skill = join(dir, 'skill'), events = join(dir, 'events');
  await mkdir(join(skill, 'packages/claude-runner/claude_runner'), { recursive: true });
  await writeFile(join(skill, 'packages/claude-runner/claude_runner/client.py'), '# local process probe');
  const run = spawnSync(process.execPath, ['--import', './tests/fixtures/ai-describe/usage-probe.mjs',
    'pipeline/ai-describe/prove.mjs', '--out', out, '--skill-dir', mode === 'python-close' ? process.env.SYP365_SKILL_DIR : mode === 'missing-skill' ? join(dir, 'missing') : skill, '--transport', transport, ...extra],
    { cwd: root, env: { ...cleanTestEnv(), APPDATA: process.env.APPDATA, LOCALAPPDATA: process.env.LOCALAPPDATA,
      TEST_USAGE_MODE: mode, TEST_USAGE_EVENTS: events }, encoding: 'utf8', windowsHide: true, timeout: 180000 });
  return { ...run, out, summary: await json(join(out, 'run-summary.json')), events: await absent(events) ? '' : await readFile(events, 'utf8') };
}
for (const [number, mode] of [[10, 'sync-refusal'], [11, 'spawn-failure']]) {
  // Scenario: Given a local child that cannot be created, when proof attempts it.
  // Purpose: allow known zero only with evidence of no process, preserving failure.
  test(`InterT${number}_U1 ${mode} proves no child and known zero`, async () => {
    const r = await launch(mode);
    assert.equal(r.status, 1, r.stderr); assert.equal(r.summary.status, 'failed');
    assert.equal(r.summary.apiCallsStatus, 'known'); assert.equal(r.summary.apiCalls, 0);
    assert.doesNotMatch(r.events, /spawn\n/);
    if (mode === 'spawn-failure') assert.match(r.events, /not-created/);
  });
}
// Scenario: Given an absent Skill, when proof performs its read-only preflight.
// Purpose: establish known zero before any attempt to create a runner.
test('InterT12_U1 missing Skill is failed known zero before spawn', async () => {
  const r = await launch('missing-skill');
  assert.equal(r.status, 1, r.stderr); assert.equal(r.summary.status, 'failed');
  assert.equal(r.summary.apiCallsStatus, 'known'); assert.equal(r.summary.apiCalls, 0); assert.equal(r.events, '');
});
for (const [i, mode] of ['missing', 'signal-missing', 'bad-json', 'string', 'bool', 'two', 'missing-key', 'negative', 'fraction', 'null', 'success-missing', 'empty', 'unreadable'].entries()) {
  // Scenario: Given a confirmed local process and absent or invalid current count, when it ends.
  // Purpose: fail unknown without fabricating apiCalls, regardless of child exit code.
  test(`InterT${20 + i}_U2 ${mode} formal summary is unknown with no count`, async () => {
    const r = await launch(mode);
    assert.equal(r.status, 1, r.stderr); assert.equal(r.summary.status, 'failed');
    assert.equal(r.summary.apiCallsStatus, 'unknown'); assert.equal(r.summary.code, 'api_calls_unknown');
    assert.equal(Object.hasOwn(r.summary, 'apiCalls'), false); assert.match(r.events, /spawn\n/);
  });
}
for (const [number, mode, count] of [[40, 'known-zero', 0], [41, 'known-one', 1], [42, 'late-error-zero', 0], [43, 'late-error-one', 1], [44, 'late-error-missing', null], [45, 'late-error-success-one', 1]]) {
  // Scenario: Given a started child, including an error before its delayed summary, when close completes.
  // Purpose: wait for close, preserve valid counts and never turn cleanup errors into success or known zero.
  test(`InterT${number}_U3 ${mode} waits for close and preserves failure`, async () => {
    const r = await launch(mode);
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
  test(`InterT46_R${i + 1} ${mode} raw count fails unknown`, async () => {
    const r = await launch(mode);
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
  test(`InterT47_R${i} ${mode} preserves known ${count} and ordinary JSON`, async () => {
    const r = await launch(mode);
    assert.equal(r.status, 1, r.stderr); assert.equal(r.summary.status, 'failed');
    assert.equal(r.summary.apiCallsStatus, 'known'); assert.equal(r.summary.apiCalls, count);
    assert.match(r.events, /spawn\n/);
    if (mode === 'raw-other-fields') {
      assert.equal(r.summary.inputTokens, 1); assert.equal(r.summary.outputTokens, 'unchanged');
    }
  });
}
// Scenario: Given otherwise valid published proof output, when the formal substitute reports zero or one.
// Purpose: reject zero at the final success gate while proving synthetic one passes the same full path.
test('InterT50_U4 formal success requires known one even when verification passes', async () => {
  const one = await launch('success-one'), zero = await launch('success-zero');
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
  test(`InterT${number}_U5 ${extra.length ? 'drill' : 'fake'} missing summary is failed known zero`, async () => {
    const r = await launch('missing', transport, extra);
    assert.equal(r.status, 1, r.stderr); assert.equal(r.summary.status, 'failed');
    assert.equal(r.summary.apiCallsStatus, 'known'); assert.equal(r.summary.apiCalls, 0);
  });
}
const runner = process.env.SYP365_SKILL_DIR ? {} : { skip: 'SYP365_SKILL_DIR is not configured' };
// Scenario: Given a real Python child with counted FakeTransport and a failing close, when proof awaits it.
// Purpose: ensure the final proof fails while retaining the actual runner's saved synthetic count.
test('InterT65_U6 real Python close failure remains failed known one in proof', runner, async () => {
  const r = await launch('python-close');
  assert.equal(r.status, 1, r.stderr); assert.equal(r.summary.status, 'failed');
  assert.equal(r.summary.apiCallsStatus, 'known'); assert.equal(r.summary.apiCalls, 1);
  assert.equal((await json(join(r.out, 'runner/describe-summary.json'))).apiCalls, 1);
  assert.match(r.events, /spawn\nclose/);
});
for (const [number, mode] of [[70, 'close-failure'], [71, 'write-failure']]) {
  // Scenario: Given real Client plus an offline FakeTransport, when cleanup or summary writing fails.
  // Purpose: save a counted attempt before close, and release transport even when saving fails.
  test(`InterT${number}_U6 Python ${mode} preserves count or releases transport`, runner, async () => {
    const dir = await temp(), out = join(dir, 'out'), marker = join(dir, 'closed'), input = await publishedInput();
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
  });
}
