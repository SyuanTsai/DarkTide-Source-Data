import assert from 'node:assert/strict';
import { realpathSync } from 'node:fs';
import { mkdir, readFile, writeFile, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { buildAiInput, buildProvenance, loadPublished, makeCandidateAndExtract, makeSimulatedPrevious,
  runVerifyExplicit, failureSet, outsideRepository } from './lib/fixture.mjs';
import { stringifyCanonical } from '../lib/canonical-json.mjs';
import { CATEGORIES, checkDataFile } from '../lib/data-files.mjs';
import { loadSchemas } from '../lib/json-schema.mjs';
const root = fileURLToPath(new URL('../../', import.meta.url));
const schemas = loadSchemas(join(root, 'pipeline/schema'));
const idPattern = new RegExp(JSON.parse(await readFile(join(root, 'pipeline/schema/ai-input.schema.json'), 'utf8')).properties.id.pattern, 'u');
const json = async path => JSON.parse(await readFile(path, 'utf8'));
const write = async (path, value) => writeFile(path, stringifyCanonical(value));
export const defaultId = 'darktide:blessing:weapon_trait_bespoke_arc_rifle_p1_power_bonus_on_continuous_fire';

function exactCallCount(source) {
  if (typeof source !== 'string') return undefined;
  const match = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(source);
  if (!match) return undefined;
  const digits = (match[2] + (match[3] ?? '')).replace(/^0+/, '');
  if (!digits) return 0;
  if (match[1]) return undefined;
  const significant = digits.replace(/0+$/, '');
  if (significant !== '1') return undefined;
  // Compare decimal exponents as text; never expand a power or allocate by its value.
  const required = String((match[3]?.length ?? 0) - (digits.length - significant.length));
  const exponent = match[4] ?? '0';
  const magnitude = exponent.replace(/^[+-]/, '').replace(/^0+/, '') || '0';
  const normalized = exponent.startsWith('-') && magnitude !== '0' ? '-' + magnitude : magnitude;
  return normalized === required ? 1 : undefined;
}
const auxiliaryKeys = ['inputTokens', 'outputTokens', 'simulatedRequests'];
function exactAuxiliaryInteger(source, value) {
  if (typeof source !== 'string' || !Number.isInteger(value) || value < 0) return undefined;
  const match = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(source);
  if (!match) return undefined;
  const digits = (match[2] + (match[3] ?? '')).replace(/^0+/, '');
  if (!digits) return 0;
  if (match[1]) return undefined;
  const significant = digits.replace(/0+$/, '');
  // BigInt(number) describes the actual integer, without expanding an untrusted exponent.
  const integer = BigInt(value).toString(), expected = integer.replace(/0+$/, '');
  const emitted = JSON.stringify(value).split(/[eE]/)[0].replace('.', '').replace(/^0+/, '').replace(/0+$/, '');
  if (significant !== expected || emitted !== expected) return undefined;
  const required = String((match[3]?.length ?? 0) - (digits.length - significant.length) + (integer.length - expected.length));
  const exponent = match[4] ?? '0';
  const magnitude = exponent.replace(/^[+-]/, '').replace(/^0+/, '') || '0';
  const normalized = exponent.startsWith('-') && magnitude !== '0' ? '-' + magnitude : magnitude;
  return normalized === required ? value : undefined;
}
async function runnerUsage(path, requireExactCount) {
  const text = await readFile(path, 'utf8');
  if (!requireExactCount) return JSON.parse(text);
  const sources = new WeakMap();
  const usage = JSON.parse(text, function (key, value, context) {
    // The parser selects effective own keys, including escaped and duplicate keys.
    if (key === 'apiCalls' || auxiliaryKeys.includes(key)) {
      let fields = sources.get(this);
      if (!fields) { fields = {}; sources.set(this, fields); }
      fields[key] = typeof value === 'number' ? context?.source : undefined;
    }
    return value;
  });
  if (usage === null || typeof usage !== 'object' || Array.isArray(usage)) return {};
  const fields = sources.get(usage) ?? {};
  const count = Object.hasOwn(usage, 'apiCalls') ? exactCallCount(fields.apiCalls) : undefined;
  if (count === undefined) delete usage.apiCalls; else usage.apiCalls = count;
  for (const key of auxiliaryKeys) {
    const value = Object.hasOwn(usage, key) ? exactAuxiliaryInteger(fields[key], usage[key]) : undefined;
    if (value === undefined) delete usage[key]; else usage[key] = value;
  }
  return usage;
}

export function assertOfficialEffect(input, explanation) {
  assert.equal(typeof input.lockedEffect, 'string', 'Published proof requires a locked official effect');
  assert.equal(explanation.effect, input.lockedEffect, 'Official effect changed');
  assert.equal(explanation.effectOrigin, 'official', 'Official origin changed');
}
export function assertRetained(actual, previousItem, previousMeta) {
  const { retainedFrom, ...content } = actual;
  const { retainedFrom: oldRetained, ...previousContent } = previousItem;
  assert.equal(stringifyCanonical(content), stringifyCanonical(previousContent), 'Retained content changed');
  if (retainedFrom !== undefined) assert.deepEqual(retainedFrom, {
    gameVersion: previousMeta.gameVersion, sourceCommit: previousMeta.sourceCommit, textBatch: previousMeta.textBatch,
  }, 'Wrong retainedFrom');
}
export function assertRunsMatch(baseline, report, before, after, id, failureDrill) {
  assert.notEqual(report.result, 'halted');
  assert.equal(report.result, baseline.result);
  const baseFailures = failureSet(baseline).items;
  const actual = failureSet(report).items;
  assert.deepEqual(actual.filter(row => row.id !== id), baseFailures, 'Non-target failure set changed');
  if (!failureDrill) assert.deepEqual(actual, baseFailures, 'Success failure set changed');
  else assert.ok(actual.some(row => row.id === id), 'Drill must fail the target');
  assert.deepEqual(Object.keys(after).sort(), Object.keys(before).sort());
  for (const category of Object.keys(before)) {
    const withoutTarget = file => file.items.filter(item => item.id !== id).map(item => stringifyCanonical(item));
    assert.deepEqual(withoutTarget(after[category]), withoutTarget(before[category]), `Non-target ${category} changed`);
  }
}
async function outputs(dirs, gameVersion) {
  return Object.fromEntries(await Promise.all(CATEGORIES.map(async category => [category,
    await json(join(dirs.outDir, 'data', gameVersion, `${category}.json`))])));
}
function runPython(args, skillDir) {
  return new Promise(done => {
    let child, started = false, creationFailed = false, failed = false;
    try {
      child = spawn('python', ['-B', join(root, 'pipeline/ai-describe/describe.py'), ...args], {
        cwd: root, windowsHide: true, stdio: 'ignore',
        env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1', PYTHONPATH: join(skillDir, 'packages/claude-runner') },
      });
    } catch {
      // A synchronous spawn refusal did not return a child process.
      done({ started: false, notStarted: true, exitCode: 1 }); return;
    }
    child.once('spawn', () => { started = true; });
    child.on('error', error => {
      failed = true;
      // Later handling/termination errors do not prove that the runner never ran.
      if (!started && child.pid === undefined && error.syscall === 'spawn python') creationFailed = true;
    });
    // An error may precede the runner's final summary. Complete only once, at close.
    child.once('close', code => done({ started, notStarted: !started && creationFailed,
      exitCode: failed || code !== 0 ? 1 : 0 }));
  });
}
export function buildFakeResponse(input, failureDrill) {
  const previous = structuredClone(input.previous);
  const { effectOrigin, ...explanation } = previous.explanation;
  if (failureDrill) {
    const section = ['conditions', 'calculation', 'notes', 'extra'].find(key => /\d/.test(explanation[key]));
    if (!section) throw new Error('No numeric token for failure drill');
    const original = explanation[section];
    const match = /\d+(?:\.\d+)?/.exec(original);
    explanation[section] = original.slice(0, match.index) + '987654321' + original.slice(match.index + match[0].length);
    // Citation text follows the same single corrupted value; keep all valueRefs/codeRefs intact.
    for (const citation of previous.citations ?? []) {
      if (citation.section !== section) continue;
      const start = original.indexOf(citation.text);
      if (start >= 0 && start <= match.index && start + citation.text.length >= match.index + match[0].length) {
        const offset = match.index - start;
        citation.text = citation.text.slice(0, offset) + '987654321' + citation.text.slice(offset + match[0].length);
      }
    }
  } else explanation.conditions += '依本次資料說明。';
  return { items: [{ unitId: input.id, explanation, errata: previous.errata,
    ...(previous.citations === undefined ? {} : { citations: previous.citations }) }] };
}
export async function prove(options) {
  const out = resolve(options.out);
  await outsideRepository(root, out);
  try { if ((await readdir(out)).length) throw new Error('Output directory must be new or empty'); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  await mkdir(out, { recursive: true });
  const id = options.id ?? defaultId, model = options.model ?? 'claude-sonnet-5-5';
  const summary = { status: 'failed', itemId: id, model, inputTokens: 0, outputTokens: 0,
    verifyResult: 'not-run', inputSource: 'published-data@1.13.4', apiCallsStatus: 'known', apiCalls: 0, simulatedRequests: 0 };
  try {
    const skillDir = options.skillDir ?? process.env.SYP365_SKILL_DIR;
    if (!skillDir) throw new Error('Skill directory is required');
    await readFile(join(skillDir, 'packages/claude-runner/claude_runner/client.py'));
    const version = options.publishedVersion;
    const input = await buildAiInput({ root, id, version, translationPath: options.translationPath, translationCommit: options.translationCommit });
    if (typeof input.lockedEffect !== 'string' || !input.lockedEffect.trim()) {
      summary.code = 'locked_effect_required';
      throw new Error('Published proof requires a locked official effect');
    }
    const provenance = await buildProvenance({ root, id, version });
    summary.inputSource = provenance.inputSource;
    await write(join(out, 'ai-input.json'), input); await write(join(out, 'input-provenance.json'), provenance);
    let translationPath = options.translationPath;
    if (!translationPath) { translationPath = join(out, 'empty-Translation.md'); await writeFile(translationPath, ''); }
    const published = await loadPublished(root, version), previous = published.categories[input.category].value.items.find(item => item.id === id);
    const transport = options.failureDrill ? 'fake' : options.transport ?? 'fake';
    const args = ['--input', join(out, 'ai-input.json'), '--out', join(out, 'runner'), '--transport', transport,
      '--model', model, '--max-tokens', String(options.maxTokens ?? 8192), '--timeout', String(options.timeout ?? 300)];
    if (transport === 'fake') {
      const answer = buildFakeResponse(input, !!options.failureDrill);
      await write(join(out, 'fake-response.json'), answer); args.push('--fake-response', join(out, 'fake-response.json'));
    }
    const runner = await runPython(args, resolve(skillDir));
    if (!runner.started && !runner.notStarted) {
      // Outside the agreed known/unknown boundary: preserve artifacts for investigation.
      throw Object.assign(new Error('Runner start state unconfirmed'), { code: 'runner_start_unconfirmed' });
    }
    const formalStarted = transport === 'anthropic' && runner.started;
    if (formalStarted) {
      for (const key of auxiliaryKeys) delete summary[key];
    }
    let usage;
    try {
      usage = await runnerUsage(join(out, 'runner/describe-summary.json'), transport === 'anthropic' && runner.started);
      // Only independently proven fields may enter the formal summary.
      if (formalStarted) {
        for (const key of auxiliaryKeys) if (Object.hasOwn(usage, key)) summary[key] = usage[key];
      }
      if (transport === 'anthropic' && runner.started &&
          (!Number.isInteger(usage?.apiCalls) || ![0, 1].includes(usage.apiCalls))) throw new Error('Invalid runner count');
    } catch (error) {
      if (transport === 'anthropic' && runner.started) {
        summary.apiCallsStatus = 'unknown'; delete summary.apiCalls;
        summary.code = 'api_calls_unknown';
      }
      throw error;
    }
    if (formalStarted) summary.apiCalls = usage.apiCalls;
    else Object.assign(summary, { inputTokens: usage.inputTokens, outputTokens: usage.outputTokens,
      apiCalls: 0, simulatedRequests: usage.simulatedRequests });
    if (runner.exitCode !== 0) { summary.code = usage.code; throw new Error('Runner failed'); }
    if (formalStarted) {
      assert.ok(auxiliaryKeys.slice(0, 2).every(key => Object.hasOwn(summary, key)), 'Missing proven token usage');
    }
    const output = await json(join(out, 'runner/ai-output.json'));
    assert.deepEqual(schemas.validate('ai-output.schema.json', output).errors, []);
    assert.equal(output.id, id); assert.equal(output.inputHash, input.inputHash);
    // Check the raw response before setting the provenance label. Never applyEffectTask to repair text.
    assert.equal(output.explanation.effect, input.lockedEffect, 'Raw official effect changed');
    const candidate = { ...structuredClone(previous), explanation: { ...output.explanation, effectOrigin: previous.explanation.effectOrigin }, errata: output.errata };
    if (output.citations === undefined) delete candidate.citations; else candidate.citations = output.citations;
    assertOfficialEffect(input, candidate.explanation);
    await write(join(out, 'ai-output.json'), output);
    const baselineDirs = await makeCandidateAndExtract({ root, version, outDir: join(out, 'baseline') });
    baselineDirs.previousDir = await makeSimulatedPrevious({ root, version, outDir: out });
    const baseline = await runVerifyExplicit({ root, dirs: baselineDirs, translationPath });
    assert.equal(baseline.exitCode, 0); assert.notEqual(baseline.report.result, 'halted');
    assert.equal(baseline.report.items.find(row => row.id === id)?.decision, 'pass');
    const before = await outputs(baselineDirs, input.gameVersion);
    const dirs = await makeCandidateAndExtract({ root, version, outDir: out, replaceItem: candidate });
    dirs.previousDir = baselineDirs.previousDir;
    const checked = checkDataFile(input.category, await readFile(join(dirs.candidateDir, `${input.category}.json`), 'utf8'));
    assert.deepEqual(checked.errors, []);
    const result = await runVerifyExplicit({ root, dirs, translationPath });
    summary.verifyResult = result.report.result;
    const after = await outputs(dirs, input.gameVersion), row = result.report.items.find(row => row.id === id);
    assert.equal(result.exitCode, 0); assert.deepEqual(result.report.gates.output.errors, []);
    assertRunsMatch(baseline.report, result.report, before, after, id, !!options.failureDrill);
    const final = after[input.category].items.find(item => item.id === id);
    assertOfficialEffect(input, final.explanation);
    if (options.failureDrill) {
      assert.ok(['kept-previous', 'combined'].includes(row.decision));
      assert.deepEqual([...new Set(row.failures.map(f => f.code))], ['T_NUMBER']);
      const previousFile = await json(join(dirs.previousDir, `${input.category}.json`));
      assertRetained(final, previousFile.items.find(item => item.id === id), previousFile);
      summary.keptPrevious = true;
    } else {
      assert.equal(row.decision, 'pass'); assert.notEqual(stringifyCanonical(output.explanation), stringifyCanonical(
        Object.fromEntries(Object.entries(previous.explanation).filter(([key]) => key !== 'effectOrigin'))));
      assert.deepEqual(final.explanation, candidate.explanation);
    }
    if (transport === 'anthropic') assert.equal(summary.apiCalls, 1, 'Formal success requires one known call');
    summary.status = 'passed'; summary.baseline = { result: baseline.report.result, ...failureSet(baseline.report) };
  } catch (error) {
    if (error.code === 'runner_start_unconfirmed') throw error;
    summary.code ??= 'proof_failed';
  }
  await write(join(out, 'run-summary.json'), summary);
  return summary.status === 'passed' ? 0 : 1;
}
export function parse(args) {
  const names = { '--id': 'id', '--out': 'out', '--skill-dir': 'skillDir', '--translation': 'translationPath',
    '--translation-commit': 'translationCommit', '--transport': 'transport', '--model': 'model', '--max-tokens': 'maxTokens', '--timeout': 'timeout', '--published-version': 'publishedVersion' };
  const options = {};
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--failure-drill' && !options.failureDrill) { options.failureDrill = true; continue; }
    const key = Object.hasOwn(names, args[i]) && names[args[i]];
    if (!key || Object.hasOwn(options, key) || !args[i + 1] || args[i + 1].startsWith('--')) throw new Error('Invalid arguments');
    options[key] = args[++i];
  }
  if ((options.id !== undefined && !idPattern.test(options.id)) || !options.out || (options.transport && !['fake', 'anthropic'].includes(options.transport)) ||
      (options.maxTokens && (!/^\d+$/.test(options.maxTokens) || +options.maxTokens < 1 || +options.maxTokens > 8192)) ||
      (options.timeout && options.timeout !== '300') ||
      (options.publishedVersion && !/^[0-9]+(\.[0-9]+){1,3}$/.test(options.publishedVersion)) ||
      (options.translationCommit && (!options.translationPath || !/^[0-9a-f]{40}$/i.test(options.translationCommit)))) throw new Error('Invalid arguments');
  return options;
}
let directlyExecuted = false;
if (process.argv[1]) {
  try {
    directlyExecuted = realpathSync.native(process.argv[1]) === realpathSync.native(fileURLToPath(import.meta.url));
  } catch { /* An importer's entry may be absent or unresolvable. */ }
}
if (directlyExecuted) {
  let options;
  try { options = parse(process.argv.slice(2)); } catch { console.error('Invalid arguments'); process.exitCode = 2; }
  if (options) { try { process.exitCode = await prove(options); } catch { console.error('Invalid output directory'); process.exitCode = 2; } }
}
