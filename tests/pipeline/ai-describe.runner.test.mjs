import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { describe, response, publishedInput, json, absent, temp } from '../fixtures/ai-describe/helpers.mjs';
const runner = process.env.SYP365_SKILL_DIR ? {} : { skip: 'SYP365_SKILL_DIR is not configured' };
// Scenario: Given validated input, when the real Client uses FakeTransport. Purpose: prove adoption and usage without an API.
test('InterT10_D1 shared runner returns a schema-valid new explanation', runner, async () => {
  const input = await publishedInput(), answer = response(input), r = await describe(input, answer);
  assert.equal(r.status, 0, r.stderr);
  const output = await json(join(r.out, 'ai-output.json')), summary = await json(join(r.out, 'describe-summary.json'));
  assert.equal(output.id, input.id); assert.equal(output.inputHash, input.inputHash);
  assert.deepEqual(output.explanation, answer.items[0].explanation);
  assert.equal(summary.simulatedRequests, 1); assert.equal(summary.apiCalls, 0); assert.equal(summary.retries, 0);
});
// Scenario: Given malformed responses, when the shared schema and identity gates run. Purpose: leave no partial output or retries.
for (const [number, kind, code] of [[20, 'section', 'invalid_output'], [30, 'identity', 'unit_id_mismatch'], [40, 'api', 'authentication']]) {
  test(`InterT${number}_D${number / 10} ${kind} failure produces no ai-output`, runner, async () => {
    const input = await publishedInput(), answer = response(input);
    if (kind === 'section') delete answer.items[0].explanation.extra;
    if (kind === 'identity') answer.items[0].unitId += ':wrong';
    const r = await describe(input, kind === 'api' ? { apiError: 'authentication' } : answer);
    assert.equal(r.status, 1, r.stderr); assert.ok(await absent(join(r.out, 'ai-output.json')));
    const summary = await json(join(r.out, 'describe-summary.json'));
    assert.equal(summary.code, code); assert.equal(summary.simulatedRequests, 1); assert.equal(summary.apiCalls, 0);
    assert.equal(summary.retries, 0); assert.equal(summary.verifyResult, 'not-run');
    assert.ok(!r.stderr.includes(input.item.official.en));
  });
}
// Scenario: Given invalid Skill configuration, when launching Python. Purpose: configuration errors fail instead of skipping.
test('InterT50_D5 configured invalid Skill path fails', async () => {
  const input = await publishedInput();
  const r = await describe(input, response(input), { skillDir: join(await temp(), 'missing') });
  assert.notEqual(r.status, 0); assert.ok(await absent(join(r.out, 'ai-output.json')));
});
// Scenario: Given an old output, when calling describe again. Purpose: refuse stale artifacts without deletion.
test('InterT60_D6 stale output is refused and preserved', runner, async () => {
  const input = await publishedInput(), out = join(await temp(), 'old'); await mkdir(out);
  await writeFile(join(out, 'ai-output.json'), 'old');
  const r = await describe(input, response(input), { out });
  assert.notEqual(r.status, 0); assert.equal(await import('node:fs/promises').then(fs => fs.readFile(join(out, 'ai-output.json'), 'utf8')), 'old');
});
