import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cp, mkdir, writeFile, symlink, lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { ownedFixture } from './owned-fixture.mjs';
const [parent, record, external, mode] = process.argv.slice(2);
function writePhase(phase) {
  return new Promise((resolve, reject) => {
    process.stderr.write(`fixture-phase: ${phase}\n`, error => error ? reject(error) : resolve());
  });
}
// Scenario: Given a unique owned root, When setup or the child test completes/fails.
// Purpose: Then exercise the same teardown hook used by data-heavy CLI fixtures.
test('InterT10_L1 controlled fixture child', async t => {
  const dir = await ownedFixture(t, { parent, setup: async dir => {
    const stat = await lstat(dir, { bigint: true });
    await writeFile(record, JSON.stringify({ dir, dev: String(stat.dev), ino: String(stat.ino) }));
    await writeFile(join(dir, 'data-copy'), 'owned');
    if (mode === 'success') {
      await mkdir(join(dir, 'repository'));
      for (const name of ['pipeline', 'data'])
        await cp(join(process.cwd(), name), join(dir, 'repository', name), { recursive: true });
    }
    await symlink(external, join(dir, 'external-link'), 'junction');
    if (mode === 'setup') {
      await writePhase('setup');
      throw Error('expected setup failure');
    }
  } });
  if (mode === 'assertion') {
    await writePhase('assertion');
    assert.equal(1, 2, 'expected assertion failure');
  }
  if (!dir) throw Error('missing fixture');
});
