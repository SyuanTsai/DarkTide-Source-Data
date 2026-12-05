import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import { join, toNamespacedPath } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync as launch } from 'node:child_process';
import { spawnSync, cleanTestEnv } from './test-env.mjs';
import { root, id, temp, json, absent } from '../fixtures/ai-describe/helpers.mjs';

async function fixture() {
  const dir = await temp(), repo = join(dir, 'repository');
  await fs.mkdir(repo);
  for (const name of ['pipeline', 'data']) await fs.cp(join(root, name), join(repo, name), { recursive: true });
  return { dir, repo };
}
function run(repo, out) {
  return spawnSync(process.execPath, ['pipeline/ai-describe/build-input.mjs', '--id', id, '--out', out],
    { cwd: repo, encoding: 'utf8', windowsHide: true });
}
async function publish(...args) {
  const { publishOutputs } = await import('../../pipeline/ai-describe/build-input.mjs');
  return publishOutputs(...args);
}
const documents = [['ai-input.json', 'input bytes'], ['input-provenance.json', 'provenance bytes']];
async function entrances(dir, repo) {
  const script = join(repo, 'pipeline/ai-describe/build-input.mjs');
  if (process.platform === 'win32') return [script, toNamespacedPath(script)];
  const link = join(dir, 'entry.mjs');
  await fs.symlink(script, link);
  return [script, link];
}
function invoke(repo, script, args) {
  return spawnSync(process.execPath, [script, ...args], { cwd: repo, encoding: 'utf8', windowsHide: true });
}
// Scenario: Given logical and physical repository paths, When invoking the CLI.
// Purpose: Then reject before any writes through a repository junction.
test('InterT10_I1 build-input rejects repository and junction paths without writes', async () => {
  const { dir, repo } = await fixture(), link = join(dir, 'link');
  await fs.symlink(repo, link, 'junction');
  for (const out of [join(repo, 'rejected'), join(link, 'redirected')]) {
    const r = run(repo, out);
    assert.equal(r.status, 2, r.stderr); assert.ok(await absent(out));
    assert.match(r.stderr, /outside the repository/);
  }
});
// Scenario: Given existing directories, a file and a dangling junction, When invoking the CLI.
// Purpose: Then refuse all existing objects, preserving their metadata and bytes without staging.
test('InterT20_I2 build-input preserves every existing target including an empty directory', async () => {
  const { dir, repo } = await fixture();
  for (const kind of ['empty', 'nonempty', 'file', 'link']) {
    const out = join(dir, kind), sentinel = Buffer.from('old\r\nbytes\0');
    if (kind === 'file') await fs.writeFile(out, sentinel);
    else if (kind === 'link') await fs.symlink(join(dir, 'missing'), out, 'junction');
    else { await fs.mkdir(out); if (kind === 'nonempty') await fs.writeFile(join(out, 'marker'), sentinel); }
    const before = await fs.lstat(out, { bigint: true }), entries = await fs.readdir(dir);
    const r = run(repo, out);
    assert.equal(r.status, 2, r.stderr);
    assert.equal((await fs.lstat(out, { bigint: true })).ino, before.ino);
    assert.deepEqual(await fs.readdir(dir), entries);
    if (kind === 'file') assert.deepEqual(await fs.readFile(out), sentinel);
    if (kind === 'nonempty') assert.deepEqual(await fs.readFile(join(out, 'marker')), sentinel);
    if (kind === 'empty') assert.deepEqual(await fs.readdir(out), []);
    if (kind === 'link') assert.ok((await fs.lstat(out)).isSymbolicLink());
  }
});
// Scenario: Given an absent parent, When invoking the CLI.
// Purpose: Then fail closed without creating parent directories.
test('InterT25_I3 build-input requires an existing parent', async () => {
  const { dir, repo } = await fixture(), parent = join(dir, 'missing');
  const r = run(repo, join(parent, 'out'));
  assert.equal(r.status, 2, r.stderr); assert.ok(await absent(parent));
});
// Scenario: Given a trusted existing physical parent, When publishing a new destination.
// Purpose: Then publish both canonical documents and preserve the established inputHash.
test('InterT30_I4 build-input publishes two documents with stable inputHash', async () => {
  const { dir, repo } = await fixture(), out = join(dir, 'new');
  const r = run(repo, out); assert.equal(r.status, 0, r.stderr);
  assert.deepEqual((await fs.readdir(out)).sort(), ['ai-input.json', 'input-provenance.json']);
  assert.equal((await json(join(out, 'ai-input.json'))).inputHash, '5463138fd01b9f144003354c6c8a10769155b2a0ed6e00e24653f30662cb321e');
  assert.equal((await json(join(out, 'input-provenance.json'))).inputSource, 'published-data@1.13.4');
  assert.deepEqual((await fs.readdir(dir)).sort(), ['new', 'repository']);
});
// Scenario: Given an external junction to a trusted external parent, When publishing.
// Purpose: Then resolve the physical parent and publish there successfully.
test('InterT35_I5 build-input resolves an external physical parent', async () => {
  const { dir, repo } = await fixture(), parent = join(dir, 'parent'), link = join(dir, 'link');
  await fs.mkdir(parent); await fs.symlink(parent, link, 'junction');
  const r = run(repo, join(link, 'out')); assert.equal(r.status, 0, r.stderr);
  assert.deepEqual((await fs.readdir(join(parent, 'out'))).sort(), documents.map(([name]) => name));
});
// Scenario: Given readonly Unix metadata substitutes on this Windows host, When checking ownership.
// Purpose: Then enforce effective UID, directory identity and group/other write restrictions before staging.
test('UnitT10_U1 Unix parent metadata fails closed before staging', async () => {
  const dir = await temp();
  const cases = [
    { uid: 7, mode: 0o700, expected: true },
    { uid: 8, mode: 0o700 }, { uid: 7, mode: 0o720 }, { uid: 7, mode: 0o702 },
    { uid: 7, mode: 0o1777 }, { uid: undefined, mode: 0o700 }, { uid: 7, mode: undefined },
    { uid: 7, mode: 0o700, directory: false }, { uid: 7, mode: 0o700, euid: undefined },
    { uid: 7, mode: 0o700, throws: true },
  ];
  for (const c of cases) {
    let staged = 0;
    const options = { platform: 'linux', geteuid: Object.hasOwn(c, 'euid') ? c.euid : () => 7,
      fs: { ...fs, stat: async () => { if(c.throws) throw new Error('metadata unavailable'); return { uid: c.uid, mode: c.mode, isDirectory: () => c.directory !== false }; },
        mkdtemp: async () => { staged++; throw new Error('stage reached'); } } };
    await assert.rejects(publish(root, join(dir, 'out'), documents, options), c.expected ? /stage reached/ : /parent|metadata/i);
    assert.equal(staged, c.expected ? 1 : 0);
  }
});
// Scenario: Given a parent whose metadata or target existence cannot be checked, When publishing.
// Purpose: Then refuse before creating staging, while Windows does not interpret POSIX permissions as ACLs.
test('UnitT20_U2 Windows and existence checks fail closed without POSIX ACL assumptions', async () => {
  const dir = await temp(); let staged = 0;
  for (const operation of ['stat', 'lstat']) {
    await assert.rejects(publish(root, join(dir, 'out'), documents, { platform: 'win32', fs: { ...fs,
      [operation]: async () => { throw new Error('metadata denied'); },
      mkdtemp: async () => { staged++; } } }), /metadata denied/);
  }
  assert.equal(staged, 0);
  await assert.rejects(publish(root, join(dir, 'out'), documents, { platform: 'win32', fs: { ...fs,
    stat: async () => ({ uid: undefined, mode: 0o777, isDirectory: () => true }),
    mkdtemp: async () => { throw new Error('stage reached'); } } }), /stage reached/);
});
for (const [number, failure] of [['30', 'write'], ['40', 'close'], ['50', 'rename'], ['60', 'visible-target']]) {
  // Scenario: Given isolated file-operation substitutes, When a normal operation fails or a target is visible at publication.
  // Purpose: Then preserve staging and the original error, close handles, and never remove, move or write a target.
  test(`UnitT${number}_U3 ${failure} failure preserves staging without target cleanup`, async () => {
    const dir = await fs.realpath(await temp()), out = join(dir, 'out'), staging = join(dir, 'staging');
    const calls = []; let checks = 0;
    const fake = { ...fs,
      mkdtemp: async prefix => { calls.push(['mkdtemp', prefix]); return staging; },
      lstat: async path => { calls.push(['lstat', path]); if (failure === 'visible-target' && ++checks === 2) return {}; throw Object.assign(new Error('absent'), { code: 'ENOENT' }); },
      open: async (path, flag) => { calls.push(['open', path, flag]); return {
        writeFile: async bytes => { calls.push(['write', path, bytes]); if(failure === 'write') throw new Error('ordinary write failure'); },
        close: async () => { calls.push(['close', path]); if(failure === 'close') throw new Error('ordinary close failure'); } }; },
      rename: async (...args) => { calls.push(['rename', ...args]); throw new Error('ordinary rename failure'); },
      unlink: async path => calls.push(['unlink', path]), rm: async path => calls.push(['rm', path]),
      rmdir: async path => calls.push(['rmdir', path]),
    };
    await assert.rejects(publish(root, out, documents, { fs: fake, platform: 'win32' }), error => {
      assert.match(error.message, failure === 'visible-target' ? /already exists/ : new RegExp(`ordinary ${failure} failure`));
      assert.ok(error.message.includes(staging)); return true;
    });
    assert.equal(calls.filter(([op]) => ['unlink', 'rm', 'rmdir'].includes(op)).length, 0);
    assert.ok(calls.filter(([op]) => op === 'open').every(([,path,flag]) => path.startsWith(staging) && flag === 'wx'));
    assert.ok(calls.some(([op]) => op === 'close'));
    assert.equal(calls.filter(([op]) => op === 'rename').length, failure === 'rename' ? 1 : 0);
    if (failure === 'rename') assert.deepEqual(calls.at(-1), ['rename', staging, out]);
  });
}
for (const [number, failure] of [['40', 'write'], ['50', 'close'], ['60', 'rename']]) {
  // Scenario: Given ordinary operation failures injected only into this invocation's staging, When invoking the CLI.
  // Purpose: Then return exit 2, retain the real staging directory and preserve the original error without target residue.
  test(`InterT${number}_F1 CLI ${failure} failure retains staging and diagnostic`, async () => {
    const { dir, repo } = await fixture(), out = join(dir, 'out');
    const r = launch(process.execPath, ['--import', pathToFileURL(join(root, 'tests/fixtures/ai-describe/input-failure.mjs')).href,
      'pipeline/ai-describe/build-input.mjs', '--id', id, '--out', out],
      { cwd: repo, encoding: 'utf8', windowsHide: true, env: { ...cleanTestEnv(), TEST_OUTPUT_FAILURE: failure } });
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stderr, new RegExp(`ordinary ${failure} failure`));
    assert.ok(await absent(out));
    const entries = await fs.readdir(dir), staged = entries.filter(name => name.startsWith('.build-input-'));
    assert.equal(staged.length, 1); assert.equal(entries.length, 2);
    assert.ok(r.stderr.includes(join(await fs.realpath(dir), staged[0])));
    assert.ok((await fs.readdir(join(dir, staged[0]))).includes('ai-input.json'));
  });
}
// Scenario: Given normal and physically equivalent entry paths, When directly launching each CLI.
// Purpose: Then both publish exactly the same two documents with successful, silent exits.
test('InterT70_E1 equivalent direct entries publish identical documents', async () => {
  const { dir, repo } = await fixture(), paths = await entrances(dir, repo), outputs = [];
  assert.notEqual(paths[0], paths[1]);
  for (const [index, script] of paths.entries()) {
    const out = join(dir, `out-${index}`), r = invoke(repo, script, ['--id', id, '--out', out]);
    assert.equal(r.status, 0, r.stderr); assert.equal(r.stdout, ''); assert.equal(r.stderr, '');
    assert.deepEqual((await fs.readdir(out)).sort(), documents.map(([name]) => name));
    outputs.push(await Promise.all(documents.map(([name]) => fs.readFile(join(out, name)))));
  }
  assert.deepEqual(outputs[1], outputs[0]);
  assert.deepEqual((await fs.readdir(dir)).sort(), [...(process.platform === 'win32' ? [] : ['entry.mjs']), 'out-0', 'out-1', 'repository']);
});
// Scenario: Given an existing target or missing required arguments, When launching both equivalent entries.
// Purpose: Then return the same exit 2 diagnostic without changing target or surrounding entries.
test('InterT75_E2 equivalent direct entries preserve error diagnostics and existing content', async () => {
  const { dir, repo } = await fixture(), paths = await entrances(dir, repo), out = join(dir, 'existing');
  await fs.mkdir(out); await fs.writeFile(join(out, 'marker'), 'unchanged bytes');
  const before = await fs.readdir(dir), metadata = await fs.lstat(out, { bigint: true });
  for (const args of [[], ['--id', id, '--out', out]]) {
    const results = paths.map(script => invoke(repo, script, args));
    for (const r of results) {
      assert.equal(r.status, 2, r.stderr); assert.equal(r.stdout, '');
      assert.match(r.stderr, args.length ? /Output path already exists/ : /Required: --id/);
    }
    assert.equal(results[1].stderr, results[0].stderr);
  }
  assert.deepEqual(await fs.readdir(dir), before);
  assert.equal((await fs.lstat(out, { bigint: true })).ino, metadata.ino);
  assert.deepEqual(await fs.readdir(out), ['marker']);
  assert.equal(await fs.readFile(join(out, 'marker'), 'utf8'), 'unchanged bytes');
});
// Scenario: Given a separate importer or absent/unresolvable argv with valid CLI options, When importing the module.
// Purpose: Then expose publishOutputs without running the CLI, emitting diagnostics or creating output/staging.
test('InterT80_E3 imports expose publishOutputs without CLI side effects', async () => {
  const { dir, repo } = await fixture(), out = join(dir, 'out'), importer = join(repo, 'importer.mjs');
  const url = pathToFileURL(join(repo, 'pipeline/ai-describe/build-input.mjs')).href;
  for (const argv of ['original', 'missing', 'unresolvable']) {
    await fs.writeFile(importer, `${argv === 'missing' ? 'delete process.argv[1];' : argv === 'unresolvable' ? "process.argv[1] = 'missing-entry.mjs';" : ''}
const module = await import(${JSON.stringify(url)});
if (typeof module.publishOutputs !== 'function') throw new Error('missing export');
`);
    const before = await fs.readdir(dir), r = invoke(repo, importer, ['--id', id, '--out', out]);
    assert.equal(r.status, 0, r.stderr); assert.equal(r.stdout, ''); assert.equal(r.stderr, '');
    assert.ok(await absent(out)); assert.deepEqual(await fs.readdir(dir), before);
  }
});
// Scenario: Given isolated ordinary existing Windows targets, When native rename is requested.
// Purpose: Then measure directory refusal and preserve existing destination objects on this host; no race is constructed.
test('InterT90_W1 Windows native directory rename refuses existing targets', { skip: process.platform !== 'win32' }, async () => {
  const dir = await temp();
  for (const kind of ['empty', 'nonempty']) {
    const source = join(dir, `source-${kind}`), target = join(dir, kind);
    await fs.mkdir(source); await fs.writeFile(join(source, 'new'), 'new bytes');
    if (kind === 'file') await fs.writeFile(target, 'old bytes');
    else { await fs.mkdir(target); if(kind === 'nonempty') await fs.writeFile(join(target, 'old'), 'old bytes'); }
    const before = await fs.lstat(target, { bigint: true });
    await assert.rejects(fs.rename(source, target));
    assert.equal((await fs.lstat(target, { bigint: true })).ino, before.ino);
    assert.equal(await fs.readFile(join(source, 'new'), 'utf8'), 'new bytes');
    if(kind === 'file') assert.equal(await fs.readFile(target, 'utf8'), 'old bytes');
    else assert.deepEqual(await fs.readdir(target), kind === 'empty' ? [] : ['old']);
  }
});
