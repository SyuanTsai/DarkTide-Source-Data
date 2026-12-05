import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildAiInput, buildProvenance, outsideRepository } from './lib/fixture.mjs';
import { stringifyCanonical } from '../lib/canonical-json.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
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
  await writeFile(join(out, 'ai-input.json'), inputBytes, { flag: 'wx' });
  await writeFile(join(out, 'input-provenance.json'), provenanceBytes, { flag: 'wx' });
} catch (error) {
  console.error(error.message);
  process.exitCode = 2;
}
