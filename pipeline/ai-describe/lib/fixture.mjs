import { mkdir, readFile, writeFile, realpath } from 'node:fs/promises';
import path, { dirname, join, resolve, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { CATEGORIES, checkDataFile } from '../../lib/data-files.mjs';
import { dataFile } from '../../lib/candidate.mjs';
import { stringifyCanonical } from '../../lib/canonical-json.mjs';
import { inputHashFor } from '../../lib/diff-core.mjs';
import { itemFileName } from '../../lib/cloud-dir.mjs';
import { parseGlossary, matchGlossary, resolveGlossary } from '../../lib/glossary.mjs';
import { loadSchemas } from '../../lib/json-schema.mjs';
import { emptyState } from '../../lib/state.mjs';

const schemas = loadSchemas(fileURLToPath(new URL('../../schema/', import.meta.url)));
const pick = (value, keys) => Object.fromEntries(keys.filter(key => Object.hasOwn(value, key)).map(key => [key, value[key]]));
export const inside = (root, target, paths = path) => { const rel = paths.relative(root, target); return !paths.isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${paths.sep}`); };

// Resolve existing ancestors too, so a junction cannot redirect temporary writes into the repository.
async function physicalPath(path) {
  try { return await realpath(resolve(path)); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    const current = resolve(path), parent = dirname(current);
    if (parent === current) throw error;
    return join(await physicalPath(parent), basename(path));
  }
}
export async function outsideRepository(root, outDir) {
  if (inside(await realpath(root), await physicalPath(outDir)))
    throw new Error('Output must be in a temporary directory outside the repository');
}

// version pins a published version other than current; its header fields stand in for current.json.
export async function loadPublished(root, version) {
  const bytes = await readFile(join(root, 'data/current.json'));
  const current = { bytes, value: JSON.parse(bytes) };
  if (version !== undefined) {
    if (!Array.isArray(current.value.versions) || !current.value.versions.includes(version)) throw new Error(`Unpublished version: ${version}`);
    current.value = { ...current.value, gameVersion: version, path: `data/${version}` };
  }
  const categories = {};
  const directory = resolve(root, current.value.path);
  if (!inside(resolve(root, 'data'), directory)) throw new Error('Published path must be inside data');
  for (const category of CATEGORIES) {
    const bytes = await readFile(join(directory, `${category}.json`));
    categories[category] = { bytes, value: JSON.parse(bytes) };
  }
  if (version !== undefined) {
    const header = categories[CATEGORIES[0]].value;
    current.value = { ...current.value, schemaVersion: header.schemaVersion, sourceCommit: header.sourceCommit, textBatch: header.textBatch };
  }
  return { current, categories };
}
function findItem(published, id) {
  for (const [category, file] of Object.entries(published.categories)) {
    const item = file.value.items.find(item => item.id === id);
    if (item) return { category, item, file };
  }
  throw new Error(`Unknown published item: ${id}`);
}

export async function buildAiInput({ root, id, translationPath, translationCommit , version }) {
  const published = await loadPublished(root, version);
  const { category, item: previousItem, file } = findItem(published, id);
  const current = published.current.value;
  const item = pick(previousItem, ['id', 'key', 'name', 'official', 'values', 'source']);
  const previous = { gameVersion: current.gameVersion,
    ...pick(previousItem, ['name', 'official', 'values', 'explanation', 'errata', 'citations']) };
  const task = ['skills', 'blessings'].includes(category)
    ? previousItem.explanation.effectOrigin === 'official'
      ? { lockedEffect: previousItem.explanation.effect } : { effectTask: 'translate-official-en' }
    : undefined;
  let glossary = { source: null, matches: [] };
  if (translationPath) {
    const source = translationCommit
      ? { repo: 'Warhammer-40-000-DARKTIDE-Mods', commit: translationCommit, path: 'Referneces/Translation.md' }
      : resolveGlossary({ override: translationPath })?.source;
    if (!source) throw new Error('Translation file is unavailable');
    glossary = { source, matches: matchGlossary(parseGlossary(await readFile(translationPath, 'utf8')),
      [item.name.en, item.official.en, previous.name.en, previous.official.en]) };
  }
  const input = { schemaVersion: '1.0.0', dataSchemaVersion: file.value.schemaVersion, id, category,
    change: 'changed', ...pick(current, ['gameVersion', 'sourceCommit', 'textBatch']),
    inputHash: inputHashFor(category, 'changed', item, previousItem, task),
    item, previous, glossary, outputFile: `ai/output/${itemFileName(id)}`, ...task };
  const { errors } = schemas.validate('ai-input.schema.json', input);
  if (errors.length) throw new Error(`Invalid ai-input: ${JSON.stringify(errors)}`);
  return input;
}

export async function buildProvenance({ root, id , version }) {
  const published = await loadPublished(root, version);
  const { category } = findItem(published, id);
  return { inputSource: `published-data@${published.current.value.gameVersion}`, simulatedPrevious: true,
    id, category, publishedPath: `${published.current.value.path}/${category}.json`,
    ...pick(published.current.value, ['gameVersion', 'sourceCommit', 'textBatch']),
    simulatedPreviousGameVersion: '1.13.3',
    limitation: 'Simulated previous, not historical; published data lacks effectFormats and text.json. Verify cannot independently lock the official effect.' };
}

export async function makeSimulatedPrevious({ root, outDir , version }) {
  await outsideRepository(root, outDir);
  const published = await loadPublished(root, version);
  const previousDir = join(outDir, 'simulated-previous');
  await mkdir(previousDir, { recursive: true });
  for (const category of CATEGORIES) {
    const bytes = published.categories[category].bytes;
    // Locate the header's value before items, preserving all other bytes, including whitespace.
    const text = bytes.toString('utf8');
    const match = /"gameVersion"\s*:\s*"[^"]*"/.exec(text);
    if (!match || match.index > text.indexOf('"items"')) throw new Error('Missing leading gameVersion header');
    const start = Buffer.byteLength(text.slice(0, match.index));
    const end = start + Buffer.byteLength(match[0]);
    const header = match[0].replace(/"[^\"]*"$/, '"1.13.3"');
    await writeFile(join(previousDir, `${category}.json`), Buffer.concat([bytes.subarray(0, start), Buffer.from(header), bytes.subarray(end)]));
  }
  await writeFile(join(previousDir, 'SIMULATED-PREVIOUS.txt'),
    'Simulated previous, not historical. Only gameVersion headers are changed to 1.13.3.\nTemporary verification only; never send to data, write or deploy.\n');
  return previousDir;
}

export async function makeCandidateAndExtract({ root, outDir, replaceItem , version }) {
  await outsideRepository(root, outDir);
  const published = await loadPublished(root, version);
  if (replaceItem) findItem(published, replaceItem.id);
  const current = published.current.value;
  const dirs = { candidateDir: join(outDir, 'candidate'), extractDir: join(outDir, 'extract'),
    versionInfo: join(outDir, 'version-info.json'), state: join(outDir, 'state.json'),
    report: join(outDir, 'verify-report.json'), outDir: join(outDir, 'verify/out') };
  for (const dir of [dirs.candidateDir, dirs.extractDir]) await mkdir(dir, { recursive: true });
  for (const category of CATEGORIES) {
    const { bytes, value } = published.categories[category];
    const candidate = replaceItem && value.items.some(item => item.id === replaceItem.id)
      ? stringifyCanonical({ ...value, items: value.items.map(item => item.id === replaceItem.id ? replaceItem : item) }) : bytes;
    await writeFile(join(dirs.candidateDir, `${category}.json`), candidate);
    const items = value.items.map(({ explanation, errata, citations, ...item }) => item);
    const extract = { category, schemaVersion: value.schemaVersion, status: 'ok', items,
      problems: [], excluded: [], reason: null, scriptVersion: '1.0.0',
      ...pick(current, ['gameVersion', 'sourceCommit', 'textBatch']) };
    // The same data-shape check used by diff, with its empty explanation envelope.
    const checked = dataFile(category, current, items.map(item => ({ ...item,
      explanation: { effect: '-', conditions: '', calculation: '', notes: '', extra: '' }, errata: [] })), extract.schemaVersion);
    const { errors } = checkDataFile(category, stringifyCanonical(checked));
    if (errors.length) throw new Error(`Invalid extract ${category}: ${JSON.stringify(errors)}`);
    await writeFile(join(dirs.extractDir, `${category}.json`), stringifyCanonical(extract));
  }
  await writeFile(dirs.versionInfo, stringifyCanonical({ sourceGameVersion: current.gameVersion,
    textGameVersion: current.gameVersion, sourceCommit: current.sourceCommit, textBatch: current.textBatch }));
  await writeFile(dirs.state, stringifyCanonical(emptyState()));
  return dirs;
}

export async function runVerifyExplicit({ root, dirs, translationPath }) {
  if (!translationPath) throw new Error('Explicit translationPath is required');
  for (const key of ['candidateDir', 'extractDir', 'versionInfo', 'previousDir', 'state', 'report', 'outDir']) {
    if (!dirs[key]) throw new Error(`Missing explicit path: ${key}`);
    await outsideRepository(root, dirs[key]);
  }
  const args = [join(root, 'pipeline/verify.mjs'), '--root', root, '--issues', 'off'];
  for (const [flag, key] of Object.entries({ 'candidate-dir': 'candidateDir', 'extract-dir': 'extractDir',
    'version-info': 'versionInfo', 'previous-dir': 'previousDir', state: 'state', report: 'report', 'out-dir': 'outDir' }))
    args.push(`--${flag}`, resolve(dirs[key]));
  args.push('--translation', resolve(translationPath));
  const exitCode = await new Promise((resolveExit, reject) => {
    const child = spawn(process.execPath, args, { cwd: root, stdio: 'ignore', windowsHide: true });
    child.on('error', reject);
    child.on('close', code => resolveExit(code ?? 1));
  });
  const report = JSON.parse(await readFile(dirs.report, 'utf8'));
  return { exitCode, report, outDir: dirs.outDir };
}

export function failureSet(report) {
  const items = report.items.filter(item => item.failures?.length)
    .map(item => ({ id: item.id, codes: [...new Set(item.failures.map(failure => failure.code))].sort() }))
    .sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const ids = items.map(item => item.id);
  return { items, ids, sha256: createHash('sha256').update(ids.length ? `${ids.join('\n')}\n` : '').digest('hex') };
}
