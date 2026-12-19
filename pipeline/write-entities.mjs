// Publish schema 1.3.0 single-entity categories for one game version.
// Reads <work-dir>/extract/<category>.json and <cloud-dir>/<version>/entities/<category>.json
// (an id -> explanation map), checks every number in the text against the item's values,
// and writes data/<version>/<category>.json. Nothing is written if any category fails.
// Usage: node pipeline/write-entities.mjs --version <x.y.z> [--work-dir dir] [--cloud-dir dir] [--data-dir dir]
import path from 'node:path';
import { readFileSync, existsSync } from 'node:fs';
import { parseArgs, REPO_ROOT, workDir as resolveWorkDir } from './lib/inputs.mjs';
import { writeCanonicalFile } from './lib/canonical-json.mjs';
import { ENTITY_CATEGORIES, ENTITY_SCHEMA_VERSION, composeEntityFile } from './lib/entities.mjs';
import { CATEGORIES } from './lib/data-files.mjs';
import { checkSchemaMigration } from './lib/schema-migration.mjs';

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
    // Optional text errata: <cloud>/<version>/entities/errata/<category>.json (id -> errata[]).
    const errataFile = path.join(cloud, a.version, 'entities', 'errata', `${category}.json`);
    const result = composeEntityFile(extract, read(path.join(cloud, a.version, 'entities', `${category}.json`)), existsSync(errataFile) ? read(errataFile) : {});
    errors.push(...result.errors.map(e => ({ category, ...e })));
    files.push([category, result.file]);
  }
  if (errors.length) {
    for (const e of errors.slice(0, 50)) console.error(`${e.category}${e.path}: ${e.message}`);
    throw new Error(`實體說明檢查失敗：${errors.length} 項`);
  }
  // 1.3.0 keeps the four category shapes, so a 1.2.0 version is lifted by its header only.
  const lifted = [];
  for (const category of CATEGORIES) {
    const file = read(path.join(dataDir, `${category}.json`));
    if (file.gameVersion !== a.version) throw new Error(`${category} 版本不符：${file.gameVersion}`);
    checkSchemaMigration(file.schemaVersion, ENTITY_SCHEMA_VERSION);
    for (const key of ['sourceCommit', 'textBatch']) if (file[key] !== files[0][1][key]) throw new Error(`${category} 與實體擷取的 ${key} 不一致`);
    lifted.push([category, { ...file, schemaVersion: ENTITY_SCHEMA_VERSION }]);
  }
  for (const [category, file] of [...lifted, ...files]) {
    await writeCanonicalFile(path.join(dataDir, `${category}.json`), file);
    console.log(`${category}：${file.items.length} 項`);
  }
  const currentFile = path.join(path.dirname(dataDir), 'current.json');
  if (existsSync(currentFile)) {
    const current = read(currentFile);
    if (current.gameVersion === a.version && current.schemaVersion !== ENTITY_SCHEMA_VERSION) {
      await writeCanonicalFile(currentFile, { ...current, schemaVersion: ENTITY_SCHEMA_VERSION });
      console.log(`current.json：schemaVersion ${ENTITY_SCHEMA_VERSION}`);
    }
  }
} catch (e) { console.error(e.message); process.exitCode = 1; }
