import * as filesystem from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildAiInput, buildProvenance, outsideRepository } from './lib/fixture.mjs';
import { stringifyCanonical } from '../lib/canonical-json.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));

async function requireAbsent(fs, path) {
  try { await fs.lstat(path); }
  catch (error) { if (error.code === 'ENOENT') return; throw error; }
  throw new Error('Output path already exists');
}

// The parent and its ancestors must remain stable under trusted collaborators.
// Ordinary rename is not a no-replace primitive, even with the final absence check.
export async function publishOutputs(repository, destination, outputs, {
  fs = filesystem, platform = process.platform, geteuid = process.geteuid,
} = {}) {
  const requested = resolve(destination);
  await outsideRepository(repository, requested);
  const parent = await fs.realpath(dirname(requested));
  const out = join(parent, basename(requested));
  await outsideRepository(repository, out);
  const metadata = await fs.stat(parent);
  if (!metadata.isDirectory()) throw new Error('Output parent must be a directory');
  if (platform !== 'win32') {
    const uid = typeof geteuid === 'function' ? geteuid() : undefined;
    if (!Number.isSafeInteger(uid) || uid < 0 || !Number.isSafeInteger(metadata.uid) ||
        metadata.uid !== uid || !Number.isSafeInteger(metadata.mode) || (metadata.mode & 0o022) !== 0)
      throw new Error('Output parent must belong to the effective user and not be group/other writable');
  }
  await requireAbsent(fs, out);
  const staging = await fs.mkdtemp(join(parent, '.build-input-'));
  try {
    for (const [name, bytes] of outputs) {
      const handle = await fs.open(join(staging, name), 'wx');
      try { await handle.writeFile(bytes); }
      catch (error) {
        // Preserve the original write error if closing also fails.
        try { await handle.close(); } catch { /* Staging is retained for inspection. */ }
        throw error;
      }
      await handle.close();
    }
    // Early refusal only: trusted collaborators must use distinct destinations.
    await requireAbsent(fs, out);
    await fs.rename(staging, out);
  } catch (error) {
    throw new Error(`${error.message}; temporary output preserved at ${staging}`, { cause: error });
  }
}

async function main() {
  try {
    const options = {};
    const names = { '--id': 'id', '--out': 'out', '--translation': 'translationPath', '--translation-commit': 'translationCommit', '--published-version': 'version' };
    const args = process.argv.slice(2);
    for (let i = 0; i < args.length; i += 2) {
      const name = Object.hasOwn(names, args[i]) ? names[args[i]] : undefined;
      if (!name || options[name] || !args[i + 1] || args[i + 1].startsWith('--')) throw new Error(`Invalid argument: ${args[i]}`);
      options[name] = args[i + 1];
    }
    if (!options.id || !options.out) throw new Error('Required: --id <published id> --out <directory>');
    if (options.version && !/^[0-9]+(\.[0-9]+){1,3}$/.test(options.version)) throw new Error('Invalid argument: --published-version');
    if (options.translationCommit && !options.translationPath) throw new Error('--translation-commit requires --translation');
    const input = await buildAiInput({ root, ...options });
    const provenance = await buildProvenance({ root, id: options.id, version: options.version });
    await publishOutputs(root, options.out, [
      ['ai-input.json', stringifyCanonical(input)], ['input-provenance.json', stringifyCanonical(provenance)],
    ]);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}

let directlyExecuted = false;
if (process.argv[1]) {
  try {
    directlyExecuted = realpathSync.native(process.argv[1]) === realpathSync.native(fileURLToPath(import.meta.url));
  } catch { /* An importer's entry may be absent or unresolvable. */ }
}
if (directlyExecuted) await main();
