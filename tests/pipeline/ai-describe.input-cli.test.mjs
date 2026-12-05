import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cp, lstat, mkdir, readFile, readdir, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync, cleanTestEnv } from './test-env.mjs';
import { spawnSync as launch } from 'node:child_process';
import { root, id, temp, json, absent } from '../fixtures/ai-describe/helpers.mjs';

async function fixture() {
  const dir = await temp(), repo = join(dir, 'repository');
  await mkdir(repo);
  for (const name of ['pipeline', 'data']) await cp(join(root, name), join(repo, name), { recursive: true });
  return { dir, repo };
}
function run(repo, out) {
  return spawnSync(process.execPath, ['pipeline/ai-describe/build-input.mjs', '--id', id, '--out', out],
    { cwd: repo, encoding: 'utf8', windowsHide: true });
}
// Scenario: Given an isolated repository and an external junction into it, when invoking the real CLI.
// Purpose: reject logical and physical repository paths before creating any output, without touching published data.
test('InterT10_I1 build-input rejects repository and junction paths without writes', async () => {
  const { dir, repo } = await fixture(), link = join(dir, 'link');
  await symlink(repo, link, 'junction');
  for (const out of [join(repo, 'rejected'), join(link, 'redirected')]) {
    const r = run(repo, out);
    assert.equal(r.status, 2, r.stderr); assert.ok(await absent(out));
    assert.match(r.stderr, /outside the repository/);
  }
});
// Scenario: Given a nonempty external directory, when the real CLI would replace existing input.
// Purpose: preserve sentinel bytes and refuse before writing a second artifact.
test('InterT20_I2 build-input refuses nonempty output and preserves old bytes', async () => {
  const { dir, repo } = await fixture();
  for (const name of ['ai-input.json', 'marker.bin']) {
    const out = join(dir, name); await mkdir(out);
    const sentinel = Buffer.from('old\r\nbytes\0'); await writeFile(join(out, name), sentinel);
    const r = run(repo, out);
    assert.equal(r.status, 2, r.stderr);
    assert.deepEqual(await readFile(join(out, name)), sentinel);
    assert.deepEqual(await readdir(out), [name]);
  }
});
// Scenario: Given a new or empty external output directory, when building the primary published input.
// Purpose: retain both documents and the established inputHash on the successful CLI path.
test('InterT30_I3 build-input accepts external new and empty directories with stable inputHash', async () => {
  const { dir, repo } = await fixture(), empty = join(dir, 'empty'); await mkdir(empty);
  for (const out of [join(dir, 'new'), empty]) {
    const r = run(repo, out); assert.equal(r.status, 0, r.stderr);
    assert.deepEqual((await readdir(out)).sort(), ['ai-input.json', 'input-provenance.json']);
    assert.equal((await json(join(out, 'ai-input.json'))).inputHash, '5463138fd01b9f144003354c6c8a10769155b2a0ed6e00e24653f30662cb321e');
    assert.equal((await json(join(out, 'input-provenance.json'))).inputSource, 'published-data@1.13.4');
  }
});
function injected(repo, out, overrides) {
  return launch(process.execPath, ['--import', pathToFileURL(join(root, 'tests/fixtures/ai-describe/input-race.mjs')).href,
    'pipeline/ai-describe/build-input.mjs', '--id', id, '--out', out],
    { cwd: repo, encoding: 'utf8', windowsHide: true, env: { ...cleanTestEnv(), TEST_RACE_OUT: out, ...overrides } });
}
for (const [number, name] of [['40', 'ai-input.json'], ['45', 'input-provenance.json']]) {
  // Scenario: Given an empty external directory, when another writer exclusively creates either target after validation.
  // Purpose: return exit 2, preserve competing bytes, and roll back only this invocation's acquired paths.
  test(`InterT${number}_I4 Given racing ${name} When acquiring outputs Then preserve competitor without residue`, async () => {
    const { dir, repo } = await fixture(), out = join(dir, 'race');
    const r = injected(repo, out, { TEST_RACE_NAME: name });
    assert.equal(r.status, 2, r.stderr); assert.match(r.stderr, /EEXIST/);
    assert.equal(await readFile(join(out, name), 'utf8'), 'racing sentinel');
    assert.deepEqual(await readdir(out), [name]);
  });
}
// Scenario: Given two acquired outputs, when the second write fails and another file has appeared.
// Purpose: remove both owned files, preserve unrelated bytes, and keep the original exit and error.
test('InterT50_I5 Given two acquired outputs When writing fails Then remove owned files only', async () => {
  const { dir, repo } = await fixture(), out = join(dir, 'failure');
  const r = injected(repo, out, { TEST_FAILURE: 'write' });
  assert.equal(r.status, 2, r.stderr); assert.match(r.stderr, /injected write failure/);
  assert.deepEqual(await readdir(out), ['unrelated.bin']);
  assert.equal(await readFile(join(out, 'unrelated.bin'), 'utf8'), 'other process');
});
for (const [number, mode] of [['60', 'replace'], ['65', 'link'], ['70', 'unknown']]) {
  // Scenario: Given a write failure, when an acquired path is replaced, linked, or cannot be identified.
  // Purpose: fail conservatively with a cleanup diagnostic; never unlink a path whose ownership is uncertain.
  test(`InterT${number}_I6 Given ${mode} ownership When writing fails Then preserve uncertain file and report`, async () => {
    const { dir, repo } = await fixture(), out = join(dir, 'failure');
    const r = injected(repo, out, { TEST_FAILURE: mode });
    assert.equal(r.status, 2, r.stderr); assert.match(r.stderr, /injected write failure/);
    assert.match(r.stderr, /Cleanup.*ai-input.json.*ownership/i);
    assert.deepEqual((await readdir(out)).sort(), ['ai-input.json', 'unrelated.bin']);
    assert.equal(await readFile(join(out, 'unrelated.bin'), 'utf8'), 'other process');
    if (mode === 'replace') assert.equal(await readFile(join(out, 'ai-input.json'), 'utf8'), 'replacement sentinel');
    if (mode === 'link') {
      assert.ok((await lstat(join(out, 'ai-input.json'))).isSymbolicLink());
      assert.equal(await readFile(join(dir, 'external', 'external.bin'), 'utf8'), 'external sentinel');
    }
  });
}
// Scenario: Given successful writes, when closing a handle reports a failure.
// Purpose: keep exit 2 and close/recover both known owned paths even at the final operation boundary.
test('InterT80_I7 Given written outputs When closing fails Then recover both owned files', async () => {
  const { dir, repo } = await fixture(), out = join(dir, 'failure');
  const r = injected(repo, out, { TEST_FAILURE: 'close' });
  assert.equal(r.status, 2, r.stderr); assert.match(r.stderr, /injected close failure/);
  assert.deepEqual(await readdir(out), []);
});
