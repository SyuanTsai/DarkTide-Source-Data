// Schema 1.3.0 single-entity categories (SYP-945 batch 2).
// Each category is one data file per game version, read by Web as an optional
// category when the version's schemaVersion is 1.3.0. Items describe one game
// entity each; no combination scenarios or relationship graphs are modelled.
import path from 'node:path';
import { existsSync } from 'node:fs';
import { writeCanonicalFile, stringifyCanonical } from './canonical-json.mjs';
import { parseArgs, REPO_ROOT, resolveSourceCode, workDir as resolveWorkDir } from './inputs.mjs';
import { createSourceReader } from './source-reader.mjs';
import { loadTextIndex } from './official-text.mjs';
import { readState } from './state.mjs';

export const ENTITY_SCHEMA_VERSION = '1.3.0';
/** category (file name) -> id kind. Order is the publication order. */
export const ENTITY_CATEGORIES = Object.freeze({
  perks: 'perk', stimms: 'stimm', enemies: 'enemy', events: 'event',
  havocModifiers: 'havoc_modifier', maelstromModifiers: 'maelstrom_modifier',
  blightMarks: 'blight_mark', bossPools: 'boss_pool', difficulties: 'difficulty',
  encounters: 'encounter', modes: 'mode',
});
const ID = /^darktide:(perk|stimm|enemy|event|havoc_modifier|maelstrom_modifier|blight_mark|boss_pool|difficulty|encounter|mode):[a-z0-9_.-]+$/;
const KEY = /^[a-z0-9_.-]+$/;
const FIELD = /^[a-z][a-z0-9_]*$/;
const UNKNOWN_REASONS = new Set(['DYNAMIC_VALUE', 'RUNTIME_REFERENCE', 'FUNCTION_GENERATED', 'NOT_FOUND', 'CONDITIONAL_EXPRESSION']);
const UNITS = new Set(['ratio', 'percent', 'seconds', 'meters', 'count', 'points', 'multiplier', 'level']);

export function entityId(category, key) {
  const kind = ENTITY_CATEGORIES[category];
  const id = `darktide:${kind}:${key}`;
  if (!kind || !ID.test(id)) throw new Error(`無效實體 ID：${id}`);
  return id;
}
/** A statically resolved value. unit is optional and descriptive only. */
export const known = (value, unit) => unit ? { value, unit } : { value };
/** A value the static reader could not resolve; never guessed. */
export const unknownValue = (reason = 'DYNAMIC_VALUE') => ({ value: null, unknown: reason });

const scalar = v => ['number', 'string', 'boolean'].includes(typeof v) && (typeof v !== 'number' || Number.isFinite(v));
function checkValue(v, at, errors) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return errors.push({ path: at, message: 'value 必須是物件' });
  for (const k of Object.keys(v)) if (!['value', 'unit', 'unknown'].includes(k)) errors.push({ path: `${at}/${k}`, message: '多餘欄位' });
  if (v.value === null) {
    if (!UNKNOWN_REASONS.has(v.unknown)) errors.push({ path: `${at}/unknown`, message: 'null 值必須有已知的 unknown 原因' });
  } else {
    if (Object.hasOwn(v, 'unknown')) errors.push({ path: `${at}/unknown`, message: '已知值不得有 unknown' });
    const ok = scalar(v.value) || Array.isArray(v.value) && v.value.length > 0 && v.value.every(x => scalar(x) || x === null);
    if (!ok) errors.push({ path: `${at}/value`, message: 'value 必須是純量或純量陣列' });
  }
  if (Object.hasOwn(v, 'unit') && !UNITS.has(v.unit)) errors.push({ path: `${at}/unit`, message: `未知單位 ${v.unit}` });
}

/** Validate one item. withExplanation=true for published data, false for extract. */
export function validateEntityItem(category, item, { withExplanation = false, commit } = {}) {
  const errors = [], at = `/items/${item?.id ?? '?'}`;
  if (!item || typeof item !== 'object') return [{ path: at, message: 'item 必須是物件' }];
  const allowed = ['id', 'key', 'name', 'official', 'source', 'values', ...(withExplanation ? ['explanation', 'errata'] : [])];
  for (const k of Object.keys(item)) if (!allowed.includes(k)) errors.push({ path: `${at}/${k}`, message: '多餘欄位' });
  if (typeof item.key !== 'string' || !KEY.test(item.key)) errors.push({ path: `${at}/key`, message: 'key 格式錯誤' });
  else if (item.id !== `darktide:${ENTITY_CATEGORIES[category]}:${item.key}`) errors.push({ path: `${at}/id`, message: 'id 必須由類別與 key 組成' });
  const n = item.name;
  if (!n || typeof n.en !== 'string' || !n.en || !(n.zh === null || typeof n.zh === 'string' && n.zh) || !['official', 'internal'].includes(n.origin) || Object.keys(n).length !== 3)
    errors.push({ path: `${at}/name`, message: 'name 必須是 {en,zh|null,origin}' });
  // official: the game's own description text, when the entity has one.
  const o = item.official;
  if (Object.hasOwn(item, 'official') && (!o || typeof o !== 'object' || Object.keys(o).length !== 2 || !['en', 'zh'].every(k => o[k] === null || typeof o[k] === 'string' && o[k].length > 0) || (o.en === null && o.zh === null)))
    errors.push({ path: `${at}/official`, message: 'official 必須是 {en,zh}，至少一個語系有文字' });
  const s = item.source;
  if (!s || typeof s.commit !== 'string' || !/^[0-9a-f]{40}$/.test(s.commit) || (commit && s.commit !== commit)) errors.push({ path: `${at}/source/commit`, message: 'source.commit 錯誤' });
  if (!Array.isArray(s?.files) || !s.files.length || !s.files.every(f => f && typeof f.path === 'string' && /^scripts\//.test(f.path) && Number.isInteger(f.line) && f.line > 0 && Object.keys(f).length === 2))
    errors.push({ path: `${at}/source/files`, message: 'source.files 必須是 [{path,line}]' });
  if (s && Object.keys(s).some(k => !['commit', 'files'].includes(k))) errors.push({ path: `${at}/source`, message: '多餘欄位' });
  const fields = item.values?.fields;
  if (!item.values || Object.keys(item.values).length !== 1 || !fields || typeof fields !== 'object' || Array.isArray(fields)) errors.push({ path: `${at}/values`, message: 'values 必須是 {fields}' });
  else for (const [k, v] of Object.entries(fields)) {
    if (!FIELD.test(k)) errors.push({ path: `${at}/values/fields/${k}`, message: '欄位名稱格式錯誤' });
    checkValue(v, `${at}/values/fields/${k}`, errors);
  }
  if (withExplanation) {
    const e = item.explanation;
    const keys = ['effect', 'conditions', 'calculation', 'notes', 'extra'];
    if (!e || Object.keys(e).length !== keys.length || !keys.every(k => typeof e[k] === 'string') || !e.effect) errors.push({ path: `${at}/explanation`, message: 'explanation 必須有五節且 effect 非空' });
    if (!Array.isArray(item.errata)) errors.push({ path: `${at}/errata`, message: 'errata 必須是陣列' });
    else item.errata.forEach((entry, i) => errors.push(...checkEntityErratum(item, entry, `${at}/errata/${i}`)));
  }
  return errors;
}

/** Validate a whole entity data or extract file. */
export function validateEntityFile(category, file, { withExplanation = false } = {}) {
  const errors = [];
  if (!Object.hasOwn(ENTITY_CATEGORIES, category)) return [{ path: '', message: `未知實體類別 ${category}` }];
  if (file?.schemaVersion !== ENTITY_SCHEMA_VERSION || file.category !== category) errors.push({ path: '', message: '檔頭 schemaVersion／category 錯誤' });
  if (!/^[0-9a-f]{40}$/.test(file?.sourceCommit ?? '') || typeof file?.textBatch !== 'string' || !/^[0-9]+(\.[0-9]+){1,3}$/.test(file?.gameVersion ?? '')) errors.push({ path: '', message: '檔頭來源資訊錯誤' });
  if (!Array.isArray(file?.items) || !file.items.length) return [...errors, { path: '/items', message: 'items 不得為空' }];
  const ids = file.items.map(i => i?.id);
  if (ids.some((id, i) => i > 0 && !(ids[i - 1] < id))) errors.push({ path: '/items', message: 'items 必須依 id 遞增且不重複' });
  for (const item of file.items) errors.push(...validateEntityItem(category, item, { withExplanation, commit: file.sourceCommit }));
  return errors;
}

/**
 * Entities carry only text errata: a wording or mechanic correction of the official
 * description. The quote must appear verbatim in the official text, numbers in the
 * correction must be backed by the item's values, and sources must be the item's own files.
 */
export function checkEntityErratum(item, entry, at) {
  const errors = [], keys = ['kind', 'locale', 'official', 'corrected', 'sources'];
  if (!entry || typeof entry !== 'object' || Object.keys(entry).some(k => !keys.includes(k)) || entry.kind !== 'text' || !['en', 'zh'].includes(entry.locale))
    return [{ path: at, message: '實體勘誤必須是 {kind:"text",locale,official,corrected,sources}' }];
  const official = item.official?.[entry.locale];
  if (typeof entry.official !== 'string' || !entry.official.trim() || typeof official !== 'string' || !official.includes(entry.official))
    errors.push({ path: `${at}/official`, message: '勘誤原文必須逐字出自官方文字' });
  const corrected = typeof entry.corrected === 'string' ? entry.corrected.trim() : '';
  if (!corrected || corrected === entry.official?.trim() || /\{[^}]*\}|%[sd]|TODO|TBD|FIXME|<[^>]*>/i.test(corrected))
    errors.push({ path: `${at}/corrected`, message: '更正文字必須非空、不同於原文且無佔位文字' });
  else {
    const bad = unbackedNumbers(corrected, item.values?.fields ?? {});
    if (bad.length) errors.push({ path: `${at}/corrected`, message: `更正數字無法由 values 推導：${bad.join('、')}` });
  }
  const own = new Set((item.source?.files ?? []).map(f => f.path));
  if (!Array.isArray(entry.sources) || !entry.sources.length || !entry.sources.every(x => x && Object.keys(x).length === 2 && own.has(x.path) && Number.isInteger(x.line) && x.line > 0))
    errors.push({ path: `${at}/sources`, message: '勘誤來源必須是項目本身的原始碼檔案 [{path,line}]' });
  return errors;
}

/** Official description text for a loc key; undefined when it does not resolve. */
export function entityOfficial(text, locKey) {
  const v = locKey ? text.lookup(locKey) : null;
  if (!v || v.conflict || (!v.en && !v.zh)) return undefined;
  return { en: v.en || null, zh: v.zh || null };
}

/** Shared name policy: official text when the loc key resolves in both locales. */
export function entityName(text, locKey, key) {
  const v = locKey ? text.lookup(locKey) : null;
  if (v && !v.conflict && v.en) return { en: v.en, zh: v.zh ?? null, origin: 'official' };
  return { en: key, zh: null, origin: 'internal' };
}

/** Find the 1-based line of the first match of pattern in a source file. */
export function lineOf(reader, file, pattern) {
  const source = reader.read(file), index = typeof pattern === 'string' ? source.indexOf(pattern) : source.search(pattern);
  if (index < 0) throw new Error(`找不到來源位置：${file} ${pattern}`);
  return source.slice(0, index).split('\n').length;
}

/** Write a deterministic, validated entity extract. */
export async function writeEntityExtract({ workDir, category, envelope, items, problems = [] }) {
  const sorted = [...items].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const file = { schemaVersion: ENTITY_SCHEMA_VERSION, category, gameVersion: envelope.gameVersion, sourceCommit: envelope.sourceCommit,
    textBatch: envelope.textBatch, scriptVersion: envelope.scriptVersion, items: sorted,
    problems: [...problems].sort((a, b) => stringifyCanonical(a) < stringifyCanonical(b) ? -1 : 1) };
  const errors = validateEntityFile(category, file);
  if (errors.length) throw new Error(`${category} extract 驗證失敗：${JSON.stringify(errors.slice(0, 10))}`);
  await writeCanonicalFile(path.join(workDir, 'extract', `${category}.json`), file);
  const unknown = sorted.reduce((n, i) => n + Object.values(i.values.fields).filter(v => v.value === null).length, 0);
  console.log(`${category}：項目 ${sorted.length}、unknown ${unknown}、problems ${problems.length}`);
}

/** CLI shared by pipeline/extract-entities.mjs. */
export async function runEntityExtractCli(builders) {
  try {
    const a = parseArgs(process.argv.slice(2), { category: 'value', 'source-code-repo': 'value', commit: 'value', 'text-batch': 'value', 'work-dir': 'value', state: 'value', text: 'value' });
    const categories = a.category ? a.category.split(',') : Object.keys(builders);
    for (const c of categories) if (!builders[c]) throw new Error(`未知或未實作的實體類別：${c}`);
    const state = await readState(path.resolve(a.state || path.join(REPO_ROOT, 'pipeline/state.json')));
    if (!a.commit && !state.run) throw new Error('請先執行 check-version');
    const source = resolveSourceCode({ repo: a['source-code-repo'], ref: a.commit || state.run.sourceCommit });
    const gameVersion = a.commit ? source.gameVersion : state.run.gameVersion;
    const textBatch = a['text-batch'] || state.run?.textBatch;
    if (!textBatch) throw new Error('缺少 text-batch');
    const wd = resolveWorkDir({ override: a['work-dir'], gameVersion });
    const textFile = a.text || path.join(wd, 'extract/text.json');
    if (!existsSync(textFile)) throw new Error('找不到 text.json，請先執行 extract-text');
    const text = loadTextIndex(textFile);
    if (text.batch !== textBatch) throw new Error('文字批次不符');
    const reader = createSourceReader({ repo: source.repo, commit: source.commit });
    for (const category of categories) {
      const { build, scriptVersion } = builders[category];
      const envelope = { gameVersion, sourceCommit: source.commit, textBatch, scriptVersion };
      const { items, problems = [] } = await build({ reader, text, envelope });
      await writeEntityExtract({ workDir: wd, category, envelope, items, problems });
    }
  } catch (e) { console.error(e.message); process.exitCode = 1; }
}

// ---- Explanations (published data) ----
const EXPLANATION_KEYS = ['effect', 'conditions', 'calculation', 'notes', 'extra'];
const round = x => Math.round(x * 1e6) / 1e6;
/** Every number a reader could legitimately see for a value: raw, absolute, percent and complement forms. */
export function derivableNumbers(fields) {
  const out = new Set();
  const add = v => {
    if (typeof v === 'number') for (const x of [v, Math.abs(v), v * 100, Math.abs(v) * 100, (1 - v) * 100, (v - 1) * 100, Math.abs(1 - v) * 100]) out.add(round(x));
    else if (typeof v === 'string') for (const m of v.match(/\d+(?:\.\d+)?/g) ?? []) out.add(round(Number(m)));
    else if (Array.isArray(v)) v.forEach(add);
  };
  for (const f of Object.values(fields)) add(f.value);
  return out;
}
/** Arabic numerals in the text that no extracted value backs. Values are rounded like the text may be (to 0–2 decimals). */
export function unbackedNumbers(text, fields, allowed = derivableNumbers(fields)) {
  const ok = n => [...allowed].some(a => a === n || round(Number(a.toFixed(2))) === n || round(Number(a.toFixed(1))) === n || Math.round(a) === n);
  return (text.match(/\d+(?:\.\d+)?/g) ?? []).map(Number).filter(n => !ok(round(n)));
}
/** Check one explanation against its item's values. */
export function checkEntityExplanation(item, explanation) {
  const errors = [];
  if (!explanation || EXPLANATION_KEYS.some(k => typeof explanation[k] !== 'string') || Object.keys(explanation).length !== 5 || !explanation.effect.trim())
    return [{ path: `/items/${item.id}/explanation`, message: 'explanation 必須有五節且 effect 非空' }];
  const allowed = derivableNumbers(item.values.fields);
  for (const k of EXPLANATION_KEYS) {
    const bad = unbackedNumbers(explanation[k], item.values.fields, allowed);
    if (bad.length) errors.push({ path: `/items/${item.id}/explanation/${k}`, message: `說明數字無法由 values 推導：${bad.join('、')}` });
  }
  return errors;
}
/** Compose a published data file from an extract and an id->explanation map. */
export function composeEntityFile(extract, explanations, errata = {}) {
  const errors = [], items = [];
  for (const item of extract.items) {
    const e = explanations[item.id];
    if (!e) { errors.push({ path: `/items/${item.id}`, message: '缺少說明' }); continue; }
    errors.push(...checkEntityExplanation(item, e));
    items.push({ ...item, explanation: Object.fromEntries(EXPLANATION_KEYS.map(k => [k, e[k]])), errata: errata[item.id] ?? [] });
  }
  for (const id of Object.keys(errata)) if (!extract.items.some(i => i.id === id)) errors.push({ path: `/items/${id}`, message: '勘誤沒有對應的擷取項目' });
  for (const id of Object.keys(explanations)) if (!extract.items.some(i => i.id === id)) errors.push({ path: `/items/${id}`, message: '說明沒有對應的擷取項目' });
  const file = { schemaVersion: ENTITY_SCHEMA_VERSION, category: extract.category, gameVersion: extract.gameVersion, sourceCommit: extract.sourceCommit, textBatch: extract.textBatch, items };
  errors.push(...validateEntityFile(extract.category, file, { withExplanation: true }));
  return { file, errors };
}
