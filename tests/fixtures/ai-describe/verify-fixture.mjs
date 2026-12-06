// Shared from tests/pipeline/verify.test.mjs fixture; retain evidence instead of cleanup.
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { CATEGORIES, checkDataFile } from '../../../pipeline/lib/data-files.mjs';
import { stringifyCanonical } from '../../../pipeline/lib/canonical-json.mjs';
import { runVerify } from '../../../pipeline/lib/verify/index.mjs';
const meta = { gameVersion: '1.2.0', sourceCommit: 'a'.repeat(40), textBatch: 'batch-new' };
const old = { gameVersion: '1.1.0', sourceCommit: 'b'.repeat(40), textBatch: 'batch-old' };
const json = async (path, value) => writeFile(path, stringifyCanonical(value));
const strip = ({ explanation, errata, ...item }) => item;
const fakeExec = () => { throw new Error('測試禁止執行外部指令'); };
export async function verifyFixture({ textBatch = meta.textBatch } = {}) {
  const currentMeta = { ...meta, textBatch };
  const root = await mkdtemp(join(tmpdir(), 'verify-test-'));
  const dirs = Object.fromEntries(['candidate', 'extract', 'previous', 'out'].map((k) => [k, join(root, k)]));
  for (const dir of Object.values(dirs)) await mkdir(dir);
  const data = {}, previous = {}, extracts = {};
  for (const c of CATEGORIES) {
    const sample = JSON.parse(await readFile(new URL(`../../../pipeline/schema/examples/0.0.0-example/${c}.json`, import.meta.url), 'utf8'));
    data[c] = { ...sample, ...currentMeta, items: Array.from({ length: 3 }, (_, n) => {
      const item = structuredClone(sample.items[0]);
      item.id = `darktide:${{ skills: 'skill', weapons: 'weapon', blessings: 'blessing', terms: 'term' }[c]}:test_${n}`;
      item.key = `test_${n}`;
      item.name = { origin: 'official', en: `Example ${n}`, zh: `範例${n}` };
      item.source.commit = currentMeta.sourceCommit;
      item.source.text.batch = currentMeta.textBatch;
      item.official = { en: null, zh: null };
      item.errata = [];
      item.values.params = { bonus: { value: 0.25 }, dynamic: { value: null, unknown: 'DYNAMIC_VALUE' } };
      if (c === 'blessings') item.values.tiers = [{ tier: 1, params: { power: { value: 0.25 } } }];
      item.explanation = { effect: '效果提升25%。', conditions: '', calculation: '', notes: '', extra: '' };
      return item;
    }) };
    previous[c] = structuredClone(data[c]);
    Object.assign(previous[c], old);
    for (const item of previous[c].items) {
      item.source.commit = old.sourceCommit;
      item.source.text.batch = old.textBatch;
      item.explanation.notes = '上一版說明';
    }
    assert.equal(checkDataFile(c, stringifyCanonical(data[c])).valid, true, c);
    assert.equal(checkDataFile(c, stringifyCanonical(previous[c])).valid, true, c);
    extracts[c] = { category: c, status: 'ok', reason: null, items: structuredClone(data[c].items.map(strip)) };
  }
  const versionInfo = join(root, 'version.json'), translation = join(root, 'Translation.md');
  await json(versionInfo, { ...currentMeta, sourceGameVersion: currentMeta.gameVersion, textGameVersion: currentMeta.gameVersion });
  await writeFile(translation, '# 譯名\n');
  const options = { root, candidateDir: dirs.candidate, extractDir: dirs.extract, previousDir: dirs.previous,
    versionInfo, translation, outDir: dirs.out, issues: 'dry-run', modsCommit: 'c'.repeat(40), exec: fakeExec };
  const save = async () => {
    for (const c of CATEGORIES) {
      await json(join(dirs.candidate, `${c}.json`), data[c]);
      await json(join(dirs.extract, `${c}.json`), extracts[c]);
      await json(join(dirs.previous, `${c}.json`), previous[c]);
    }
  };
  await save();
  return { root, dirs, data, previous, extracts, options, save, run: async (extra = {}) => { await save(); return runVerify({ ...options, ...extra }); } };
}
