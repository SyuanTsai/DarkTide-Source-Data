import { lstat, mkdir, open, readdir, unlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildAiInput, buildProvenance, outsideRepository } from './lib/fixture.mjs';
import { stringifyCanonical } from '../lib/canonical-json.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));

async function writeOutputs(outputs) {
  const acquired = [];
  try {
    // Reserve both names before writing either document. An EEXIST path is never ours.
    for (const [path, bytes] of outputs) {
      const handle = await open(path, 'wx');
      const entry = { path, bytes, handle, closed: false };
      acquired.push(entry);
      entry.identity = await handle.stat({ bigint: true });
    }
    for (const entry of acquired) await entry.handle.writeFile(entry.bytes);
    for (const entry of acquired) {
      await entry.handle.close();
      entry.closed = true;
    }
  } catch (error) {
    // Close all handles before unlinking on Windows, including after a failed close.
    for (const entry of acquired) {
      if (entry.closed) continue;
      try { await entry.handle.close(); }
      catch (closeError) { console.error(`Close failed for ${entry.path}: ${closeError.message}`); }
    }
    for (const { path, identity } of acquired) {
      try {
        const current = await lstat(path, { bigint: true });
        if (!identity?.isFile() || !current.isFile() ||
            typeof identity.dev !== 'bigint' || typeof current.dev !== 'bigint' ||
            typeof identity.ino !== 'bigint' || typeof current.ino !== 'bigint' || identity.ino === 0n || current.ino === 0n ||
            identity.dev !== current.dev || identity.ino !== current.ino) {
          throw new Error('ownership cannot be confirmed; file preserved');
        }
        await unlink(path);
      } catch (cleanupError) {
        if (cleanupError.code !== 'ENOENT') console.error(`Cleanup failed for ${path}: ${cleanupError.message}`);
      }
    }
    throw error;
  }
}

try {
  const options = {};
  const names = { '--id': 'id', '--out': 'out', '--translation': 'translationPath', '--translation-commit': 'translationCommit' };
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i += 2) {
    const name = names[args[i]];
    if (!name || options[name] || !args[i + 1] || args[i + 1].startsWith('--')) throw new Error(`Invalid argument: ${args[i]}`);
    options[name] = args[i + 1];
  }
  if (!options.id || !options.out) throw new Error('Required: --id <published id> --out <directory>');
  if (options.translationCommit && !options.translationPath) throw new Error('--translation-commit requires --translation');
  const input = await buildAiInput({ root, ...options });
  const provenance = await buildProvenance({ root, id: options.id });
  const out = resolve(options.out);
  await outsideRepository(root, out);
  try { if ((await readdir(out)).length) throw new Error('Output directory must be new or empty'); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  const inputBytes = stringifyCanonical(input), provenanceBytes = stringifyCanonical(provenance);
  await mkdir(out, { recursive: true });
  await writeOutputs([[join(out, 'ai-input.json'), inputBytes], [join(out, 'input-provenance.json'), provenanceBytes]]);
} catch (error) {
  console.error(error.message);
  process.exitCode = 2;
}
