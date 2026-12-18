// Publish schema 1.3.0 single-entity categories for one game version.
// Reads <work-dir>/extract/<category>.json and <cloud-dir>/<version>/entities/<category>.json
// (an id -> explanation map), checks every number in the text against the item's values,
// and writes data/<version>/<category>.json. Nothing is written if any category fails.
// Usage: node pipeline/write-entities.mjs --version <x.y.z> [--work-dir dir] [--cloud-dir dir] [--data-dir dir]
import path from 'node:path';
import { readFileSync, existsSync } from 'node:fs';
import { parseArgs, REPO_ROOT, workDir as resolveWorkDir } from './lib/inputs.mjs';
import { writeCanonicalFile } from './lib/canonical-json.mjs';
import { ENTITY_CATEGORIES, composeEntityFile } from './lib/entities.mjs';

try {
  const a = parseArgs(process.argv.slice(2), { version: 'value', 'work-dir': 'value', 'cloud-dir': 'value', 'data-dir': 'value' });
  if (!a.version) throw new Error('缺少 --version');
  const wd = resolveWorkDir({ override: a['work-dir'], gameVersion: a.version });
  const cloud = path.resolve(a['cloud-dir'] || process.env.DARKTIDE_PIPELINE_CLOUD_DIR || path.join(REPO_ROOT, 'cloud'));
  const dataDir = path.resolve(a['data-dir'] || path.join(REPO_ROOT, 'data'), a.version);
  const read = f => { if (!existsSync(f)) throw new Error(`找不到檔案：${f}`); return JSON.parse(readFileSync(f, 'utf8')); };
  const files = [], errors = [];
  for (const category of Object.keys(ENTITY_CATEGORIES)) {
    const extract = read(path.join(wd, 'extract', `${category}.json`));
    if (extract.gameVersion !== a.version) throw new Error(`${category} extract 版本不符：${extract.gameVersion}`);
    const result = composeEntityFile(extract, read(path.join(cloud, a.version, 'entities', `${category}.json`)));
    errors.push(...result.errors.map(e => ({ category, ...e })));
    files.push([category, result.file]);
  }
  if (errors.length) {
    for (const e of errors.slice(0, 50)) console.error(`${e.category}${e.path}: ${e.message}`);
    throw new Error(`實體說明檢查失敗：${errors.length} 項`);
  }
  for (const [category, file] of files) {
    await writeCanonicalFile(path.join(dataDir, `${category}.json`), file);
    console.log(`${category}：${file.items.length} 項`);
  }
} catch (e) { console.error(e.message); process.exitCode = 1; }
