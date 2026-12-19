import { test } from 'node:test';
// Baselines in this file were recorded on the 1.13.4 publication; calls pin it.
import { spawnSync } from 'node:child_process';
import { cleanTestEnv } from './test-env.mjs';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { describe, describeSdk, response, publishedInput, json, absent, temp } from '../fixtures/ai-describe/helpers.mjs';
import { makeCandidateAndExtract, makeSimulatedPrevious, runVerifyExplicit, failureSet } from '../../pipeline/ai-describe/lib/fixture.mjs';
import { root } from '../fixtures/ai-describe/helpers.mjs';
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
// Scenario: Given a valid fake answer and the fixed shared runner, when describe executes offline.
// Purpose: the fake producer supplies a successful stop reason accepted by the existing strict decoder.
test('InterT15_D1 fake response is accepted by the fixed runner', runner, async () => {
  const input = await publishedInput(), answer = response(input), result = await describe(input, answer);
  assert.equal(result.status, 0, result.stderr);
  const output = await json(join(result.out, 'ai-output.json'));
  const summary = await json(join(result.out, 'describe-summary.json'));
  assert.equal(output.id, input.id);
  assert.deepEqual(output.explanation, answer.items[0].explanation);
  assert.equal(summary.apiCalls, 0);
  assert.equal(summary.simulatedRequests, 1);
});

// Scenario: Given a response without a stop reason, when the fixed Skill decodes it.
// Purpose: preserve the Skill's rejection of incomplete provider responses.
test('InterT16_D1 missing stop reason remains rejected by the fixed runner', runner, () => {
  const program = `from claude_runner.client import Response, _decode, ApiError
from jsonschema import Draft202012Validator
try:
    _decode(Response(text='{"items":[]}', model='test', usage={}), Draft202012Validator({'type':'object'}), set())
except ApiError as error:
    assert error.code == 'api_request_failed', error.code
else:
    raise AssertionError('missing stop reason was accepted')`;
  const result = spawnSync('python', ['-B', '-c', program], { encoding: 'utf8', windowsHide: true,
    env: { ...cleanTestEnv(), APPDATA: process.env.APPDATA, LOCALAPPDATA: process.env.LOCALAPPDATA, PYTHONDONTWRITEBYTECODE: '1', PYTHONPATH: join(process.env.SYP365_SKILL_DIR, 'packages/claude-runner') } });
  assert.equal(result.status, 0, result.stderr);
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

function nestedResponse(input) {
  const answer = response(input);
  answer.items[0].errata = [{ locale: 'en', official: 'source', corrected: 'correction',
    valueRefs: ['/values/power'], sources: [{ path: 'scripts/example.lua', line: 1 }],
    anchor: { field: 'displayParameter', locale: 'en', text: 'power', occurrence: 1, param: 'power', tier: 1, itemId: input.id } }];
  answer.items[0].citations = [{ section: 'effect', text: 'source', codeRefs: [], valueRefs: ['/values/power'] }];
  return answer;
}

// A schema-node walker deliberately treats property names as data, not schema keywords.
function assertWireSchema(schema) {
  const supported = new Set(['type', 'properties', 'required', 'additionalProperties', 'items', 'enum', 'const', 'description', 'title', 'minItems', 'pattern']);
  for (const [key, value] of Object.entries(schema)) {
    assert.ok(supported.has(key), `Unsupported wire keyword: ${key}`);
    if (key === 'properties') for (const child of Object.values(value)) assertWireSchema(child);
    if (key === 'items') assertWireSchema(value);
    if (key === 'minItems') assert.ok(value === 0 || value === 1);
  }
  if (schema.type === 'object') assert.equal(schema.additionalProperties, false);
}

// Scenario: Given published input and nonempty nested output, when real SDK serializes the Actions branch offline.
// Purpose: protect provider compatibility without weakening the Client schema or changing the output envelope.
test('InterT70_D7 actual SDK sends compatible nested schema and retains strict local validation', runner, async t => {
  const input = await publishedInput(), answer = nestedResponse(input), r = await describeSdk(input, answer);
  assert.equal(r.status, 0, r.stderr);
  const { strictSchema: strict, wireSchema: wire } = r.capture;
  assertWireSchema(wire);
  const system = JSON.stringify(r.capture.system);
  assert.match(system, /清楚改述至少一個非 effect 節/);
  assert.match(system, /不得將五節說明全部原樣回傳/);
  assert.match(system, /空白、標點或無實質資訊/);
  assert.doesNotMatch(system, /數值及正確說明相同時可保留/);
  const fields = wire.properties.items.items.properties, original = strict.properties.items.items.properties;
  assert.equal(strict.properties.items.maxItems, 1);
  assert.equal(original.explanation.properties.effect.minLength, 1);
  assert.equal(original.errata.items.properties.anchor.properties.occurrence.minimum, 1);
  assert.ok(original.errata.items.properties.anchor.if);
  assert.ok(original.citations.items.anyOf);
  assert.equal(wire.properties.items.minItems, 1);
  assert.deepEqual(fields.explanation.required, original.explanation.required);
  assert.deepEqual(fields.errata.items.properties.anchor.required, original.errata.items.properties.anchor.required);
  assert.deepEqual(fields.citations.items.required, original.citations.items.required);
  assert.deepEqual(Object.keys(fields), Object.keys(original));
  assert.deepEqual(fields.citations.items.properties.section.enum, original.citations.items.properties.section.enum);
  assert.equal(wire.properties.items.items.required.includes('citations'), false);
  assert.match(fields.explanation.properties.effect.description, /minLength/);
  assert.match(fields.errata.items.properties.anchor.description, /displayParameter/);
  assert.match(fields.citations.items.description, /valueRefs/);
  assert.deepEqual(r.capture.requestSettings, { model: 'claude-sonnet-5-5', maxTokens: 8192, effort: 'medium' });
  assert.equal(r.capture.offline, true); assert.equal(r.capture.requests, 1);
  assert.equal(r.capture.clientCalls, 1); assert.equal(r.capture.closed, true);
  const output = await json(join(r.out, 'ai-output.json')), summary = await json(join(r.out, 'describe-summary.json'));
  assert.deepEqual(output, { schemaVersion: '1.0.0', id: input.id, inputHash: input.inputHash,
    explanation: answer.items[0].explanation, errata: answer.items[0].errata, citations: answer.items[0].citations });
  assert.equal(summary.status, 'passed'); assert.equal(summary.retries, 0);
  assert.equal(summary.apiCalls, 1); assert.equal(summary.simulatedRequests, 0);
  t.diagnostic(`offline SDK schema evidence: ${join(r.dir, 'schema-capture.json')}`);
});

// Scenario: Given a faithful rephrasing of the primary conditions, when the real SDK substitute and verify run.
// Purpose: demonstrate that substantive new wording can be adopted without altering official effect or failure baseline.
test('InterT75_D7 faithful SDK paraphrase is adopted by existing verify', runner, async () => {
  const input = await publishedInput(), answer = response(input);
  answer.items[0].explanation.conditions = '持續使用這把武器射擊會依連射計數累積威力；裝填期間增益不生效。';
  for (const citation of answer.items[0].citations ?? [])
    if (citation.section === 'conditions') citation.text = answer.items[0].explanation.conditions;
  const r = await describeSdk(input, answer); assert.equal(r.status, 0, r.stderr);
  const output = await json(join(r.out, 'ai-output.json'));
  const candidate = { ...input.item, explanation: { ...output.explanation, effectOrigin: 'official' }, errata: output.errata,
    ...(output.citations === undefined ? {} : { citations: output.citations }) };
  const dir = await temp(), dirs = await makeCandidateAndExtract({ root, version: '1.13.4', outDir: dir, replaceItem: candidate });
  dirs.previousDir = await makeSimulatedPrevious({ root, version: '1.13.4', outDir: dir });
  const translationPath = join(dir, 'Translation.md'); await writeFile(translationPath, '');
  const verified = await runVerifyExplicit({ root, dirs, translationPath });
  assert.equal(verified.exitCode, 0); assert.equal(verified.report.items.find(x => x.id === input.id).decision, 'pass');
  assert.equal(failureSet(verified.report).sha256, 'ab64997997204585726c00114ced6063594e30fb2fb67f591df856cf8b577710');
  const final = (await json(join(dirs.outDir, 'data', input.gameVersion, 'blessings.json'))).items.find(x => x.id === input.id);
  assert.deepEqual(final.explanation, candidate.explanation);
  assert.notEqual(final.explanation.conditions, input.previous.explanation.conditions);
  assert.equal(final.explanation.effect, input.lockedEffect);
});

const invalidSdkResponses = [
  ['effect', answer => { answer.items[0].explanation.effect = ''; }, 'invalid_output'],
  ['anchor', answer => { answer.items[0].errata[0].anchor.occurrence = 0; }, 'invalid_output'],
  ['anchor-condition', answer => { delete answer.items[0].errata[0].anchor.param; }, 'invalid_output'],
  ['citation', answer => { answer.items[0].citations[0].valueRefs = []; }, 'invalid_output'],
  ['zero', answer => { answer.items = []; }, 'invalid_output'],
  ['duplicate', answer => { answer.items.push(structuredClone(answer.items[0])); }, 'invalid_output'],
  ['identity', answer => { answer.items[0].unitId += ':wrong'; }, 'unit_id_mismatch'],
];
for (const [kind, mutate, code] of invalidSdkResponses) {
  // Scenario: Given one invalid response, when the real SDK returns it after wire relaxation.
  // Purpose: independently prove original local validation and identity checks still reject without partial output or retries.
  test(`InterT80_D8 ${kind} SDK response is rejected by strict local guards`, runner, async () => {
    const input = await publishedInput(), answer = nestedResponse(input); mutate(answer);
    const r = await describeSdk(input, answer);
    assert.equal(r.status, 1, r.stderr); assert.ok(await absent(join(r.out, 'ai-output.json')));
    const summary = await json(join(r.out, 'describe-summary.json'));
    assert.equal(summary.code, code); assert.equal(summary.verifyResult, 'not-run');
    assert.equal(summary.retries, 0); assert.equal(summary.apiCalls, 1);
    assert.equal(r.capture.requests, 1); assert.equal(r.capture.closed, true);
    assert.ok(!r.stderr.includes(input.item.official.en));
  });
}
