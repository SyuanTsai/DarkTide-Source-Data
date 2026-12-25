import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { cleanTestEnv } from './test-env.mjs';

const workflow = () => readFileSync('.github/workflows/pipeline-tests.yml', 'utf8').replaceAll('\r\n', '\n');
const env = () => cleanTestEnv();
function command(cmd, args, options = {}) {
  const result = spawnSync(cmd, args, { encoding: 'utf8', env: env(), ...options });
  if (result.error) throw result.error;
  return result;
}
function git(dir, ...args) {
  const result = command('git', args, { cwd: dir });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'handoff-'));
  git(dir, 'init', '-q');
  git(dir, 'config', 'user.email', 'fixture@example.invalid');
  git(dir, 'config', 'user.name', 'Fixture');
  mkdirSync(join(dir, 'data'));
  writeFileSync(join(dir, 'data', 'item.json'), '{}');
  git(dir, 'add', '.'); git(dir, 'commit', '-qm', 'base');
  return dir;
}
function commit(dir, name) { git(dir, 'add', '-A'); git(dir, 'commit', '-qm', name); return git(dir, 'rev-parse', 'HEAD'); }
function block(id) {
  const match = workflow().match(new RegExp(`      - name: ${id}\\n[\\s\\S]*?        run: \\|\\n((?:          .*\\n)+)`));
  assert.ok(match, `missing run block: ${id}`);
  return match[1].replace(/^          /gm, '');
}
function runBlock(dir, script, overrides = {}) {
  const file = join(dir, 'actions-step.ps1');
  writeFileSync(file, `$ErrorActionPreference = 'stop'\n${script}\nif ((Test-Path -LiteralPath variable:\\LASTEXITCODE)) { exit $LASTEXITCODE }\n`);
  return command('pwsh', ['-NoProfile', '-NonInteractive', '-File', file], { cwd: dir, env: { ...env(), ...overrides } });
}
function detect(dir, before, after, prelude = '') {
  const output = join(dir, 'output.txt');
  const result = runBlock(dir, `${prelude}\n${block('Detect data changes')}`, { BEFORE: before, AFTER: after, GITHUB_OUTPUT: output });
  return { ...result, output: (() => { try { return readFileSync(output, 'utf8'); } catch { return ''; } })() };
}

// Scenario: The workflow retains its test and gates the handoff on a successful main push.
// Purpose: Block PR, failed test, non-main push and deleted branch notifications.
test('UnitT10_workflow gates notification and scopes token', () => {
  const text = workflow();
  assert.match(text, /pull_request:/); assert.match(text, /contents: read/);
  assert.match(text, /node --test tests\/pipeline\//);
  const testJob = text.match(/^  test:\n([\s\S]*?)(?=^  [\w-]+:)/m);
  assert.ok(testJob, 'missing test job');
  assert.match(testJob[1], /^      - name: Test Web deployment notification\n        run: node --test tests\/pipeline\/web-handoff\.test\.mjs$/m);
  assert.match(text, /needs: test/);
  assert.match(text, /github\.event_name == 'push'/);
  assert.match(text, /github\.ref == 'refs\/heads\/main'/);
  assert.match(text, /github\.event\.deleted == false/);
  assert.match(text, /fetch-depth: 0/);
  assert.match(text, /BEFORE: \$\{\{ github\.event\.before \}\}/);
  assert.match(text, /AFTER: \$\{\{ github\.event\.after \}\}/);
  assert.match(text, /if: steps\.changes\.outputs\.changed == 'true'/);
  assert.equal((text.match(/secrets\.GH_DARKTIDE_WEB_DEPLOY_DISPATCH_SOURCE_DATA_PAT/g) || []).length, 1);
  assert.match(text, /GH_TOKEN: \$\{\{ secrets\.GH_DARKTIDE_WEB_DEPLOY_DISPATCH_SOURCE_DATA_PAT \}\}/);
  assert.match(text, /persist-credentials: false/);
});

// Scenario: A push contains a data commit followed by a documentation-only commit.
// Purpose: Detect the whole range and dispatch precisely the final commit.
test('InterT20_multi-commit data change dispatches exact after SHA', () => {
  const dir = fixture();
  try {
    const before = git(dir, 'rev-parse', 'HEAD');
    writeFileSync(join(dir, 'data', 'item.json'), '{"updated":true}'); commit(dir, 'data');
    writeFileSync(join(dir, 'readme.md'), 'docs'); const after = commit(dir, 'docs');
    const detected = detect(dir, before, after);
    assert.equal(detected.status, 0, detected.stderr); assert.match(detected.output, /changed=true/);
    const script = `function gh { $global:captured = @($args); $global:LASTEXITCODE = 0 }\n${block('Notify Web')}\n$global:captured | ConvertTo-Json -Compress`;
    const dispatched = runBlock(dir, script, { AFTER: after });
    assert.equal(dispatched.status, 0, dispatched.stderr);
    assert.deepEqual(JSON.parse(dispatched.stdout.trim()), ['workflow', 'run', 'deploy.yml', '--repo', 'SyuanTsai/DarkTide-Web', '--ref', 'main', '--raw-field', `source_data_commit=${after}`, '--raw-field', 'source_data_handoff=true']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// Scenario: A main push changes docs only or removes a data file.
// Purpose: Skip docs and include data deletions in the handoff decision.
test('InterT30_docs are skipped and data deletion is detected', () => {
  const dir = fixture();
  try {
    const before = git(dir, 'rev-parse', 'HEAD');
    writeFileSync(join(dir, 'readme.md'), 'docs'); const docs = commit(dir, 'docs');
    const unchanged = detect(dir, before, docs); assert.equal(unchanged.status, 0, unchanged.stderr); assert.doesNotMatch(unchanged.output, /changed=true/);
    rmSync(join(dir, 'data', 'item.json')); const deleted = commit(dir, 'delete');
    const changed = detect(dir, docs, deleted); assert.equal(changed.status, 0, changed.stderr); assert.match(changed.output, /changed=true/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// Scenario: A push changes only a Markdown document inside data/.
// Purpose: Avoid triggering a deployment for documentation-only updates.
test('InterT35_data documentation alone does not dispatch', () => {
  const dir = fixture();
  try {
    const before = git(dir, 'rev-parse', 'HEAD');
    writeFileSync(join(dir, 'data', 'README.md'), 'documentation');
    const after = commit(dir, 'docs');
    const result = detect(dir, before, after);
    assert.equal(result.status, 0, result.stderr);
    assert.doesNotMatch(result.output, /changed=true/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// Scenario: An endpoint is empty, malformed, all zeroes or absent from the checkout.
// Purpose: Fail closed without calling the dispatch step.
test('InterT40_invalid or unavailable endpoints fail closed', () => {
  const dir = fixture();
  try {
    const head = git(dir, 'rev-parse', 'HEAD');
    for (const bad of ['', 'abc', head.slice(0, 12), '0'.repeat(40), 'a'.repeat(40), 'A'.repeat(40)]) {
      for (const [before, after] of [[bad, head], [head, bad]]) {
        const result = detect(dir, before, after);
        assert.notEqual(result.status, 0, `${before} ${after}`); assert.doesNotMatch(result.output, /changed=true/);
      }
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// Scenario: The Git comparison returns an error after both commits are verified.
// Purpose: A comparison failure must fail the Actions step and never request dispatch.
test('InterT45_diff error fails the Actions wrapper', () => {
  const dir = fixture();
  try {
    const head = git(dir, 'rev-parse', 'HEAD');
    const prelude = `$realGit = (Get-Command git -CommandType Application | Select-Object -First 1).Source\nfunction git { if ($args[0] -eq 'diff') { $global:LASTEXITCODE = 2; return }; & $realGit @args }`;
    const result = detect(dir, head, head, prelude);
    assert.notEqual(result.status, 0);
    assert.doesNotMatch(result.output, /changed=true/);
    assert.match(result.stderr, /Unable to compare push endpoints/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// Scenario: The GitHub CLI dispatch returns an error.
// Purpose: Fail the job instead of reporting successful notification.
test('InterT50_dispatch failure propagates', () => {
  const dir = fixture();
  try {
    const script = `function gh { $global:LASTEXITCODE = 17 }\n${block('Notify Web')}`;
    const result = runBlock(dir, script, { AFTER: git(dir, 'rev-parse', 'HEAD') });
    assert.notEqual(result.status, 0);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
