import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdir, readFile, readdir, symlink, writeFile } from 'node:fs/promises';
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
// Scenario: Given a competing file appearing after output validation, when the CLI attempts its first write.
// Purpose: exclusive creation must fail visibly, preserve the new sentinel, and leave no second artifact.
test('InterT40_I4 build-input exclusive creation preserves a racing output file', async () => {
  const { dir, repo } = await fixture(), out = join(dir, 'race');
  const r = launch(process.execPath, ['--import', pathToFileURL(join(root, 'tests/fixtures/ai-describe/input-race.mjs')).href,
    'pipeline/ai-describe/build-input.mjs', '--id', id, '--out', out],
    { cwd: repo, encoding: 'utf8', windowsHide: true, env: { ...cleanTestEnv(), TEST_RACE_OUT: out } });
  assert.equal(r.status, 2, r.stderr); assert.match(r.stderr, /EEXIST/);
  assert.equal(await readFile(join(out, 'ai-input.json'), 'utf8'), 'racing sentinel');
  assert.deepEqual(await readdir(out), ['ai-input.json']);
});
