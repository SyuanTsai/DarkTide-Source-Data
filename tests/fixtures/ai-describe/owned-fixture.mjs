import * as filesystem from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';

// Dedicated to input-cli tests; existing evidence and product staging live elsewhere.
export async function ownedFixture(t, { parent = tmpdir(), setup = async () => {} } = {}) {
  parent = await filesystem.realpath(parent);
  const dir = resolve(await filesystem.mkdtemp(join(parent, 'ai-proof-')));
  const proof = { parent, dir };
  // Register before identity capture/setup so later failures still run the check.
  t.after(() => removeOwnedFixture(proof));
  const original = await filesystem.lstat(dir, { bigint: true });
  if (original.isDirectory() && !original.isSymbolicLink()) {
    proof.dev = original.dev; proof.ino = original.ino;
  }
  await setup(dir);
  return dir;
}

export async function removeOwnedFixture(proof, { fs = filesystem, report = message => console.error(message) } = {}) {
  try {
    const { parent, dir, dev, ino } = proof;
    const child = relative(parent, dir);
    if (!isAbsolute(parent) || !isAbsolute(dir) || resolve(dir) !== dir || !child ||
        child === '..' || child.startsWith(`..${process.platform === 'win32' ? '\\' : '/'}`) || isAbsolute(child) ||
        dirname(dir) !== parent || typeof dev !== 'bigint' || typeof ino !== 'bigint' || ino <= 0n ||
        await fs.realpath(parent) !== parent || await fs.realpath(dir) !== dir)
      throw Error('missing identity or physical parent boundary');
    const current = await fs.lstat(dir, { bigint: true });
    if (!current.isDirectory() || current.isSymbolicLink() || current.dev !== dev || current.ino !== ino)
      throw Error('directory identity changed');
    // Only this mkdtemp root; rm removes child links, without traversing their targets.
    // Stable controlled ancestors are required; this is not an atomic external-race guarantee.
    await fs.rm(dir, { recursive: true });
    return true;
  } catch (error) {
    report(`Fixture preserved at ${proof?.dir}: ${error.message}`);
    return false;
  }
}
