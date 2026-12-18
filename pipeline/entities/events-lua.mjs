// Shared static-read helpers for the events and encounters extractors.
// Three source forms are read:
//  - literal table paths through the skill resolver;
//  - top-level `local NAME = <number|{numbers}>` constants in class files the
//    resolver cannot taint-check (read textually, rejected if written later);
//  - literals inside Lua functions, read from a whole block pinned by sha256.
//    A changed block yields unknown + a problem instead of a guessed value.
import { createHash } from 'node:crypto';
import { known, unknownValue } from '../lib/entities.mjs';
import { literalValue, literalArray } from './difficulties.mjs';

const NUM = '-?(?:\\d+\\.?\\d*|\\.\\d+)(?:e[-+]?\\d+)?';
const NUM_RE = new RegExp(`^${NUM}$`);
const ITEM_RE = new RegExp(`^\\s*(${NUM}|true|false),?$`);
const lua = v => v === 'true' ? true : v === 'false' ? false : Number(v);
const escape = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const text = (reader, file) => reader.read(file).replace(/\r\n/g, '\n');

export const sha256 = s => createHash('sha256').update(s).digest('hex');

/** Source block starting at the line containing anchor and ending at the first
 * later line with the same indentation that starts with `end` or `}`. */
export function sourceBlock(reader, file, anchor) {
  if (!reader.exists(file)) return null;
  const lines = text(reader, file).split('\n');
  const start = lines.findIndex(l => l.includes(anchor));
  if (start < 0) return null;
  const indent = lines[start].match(/^\s*/)[0];
  for (let i = start + 1; i < lines.length; i++) {
    const l = lines[i];
    if (l.startsWith(indent) && /^(end|\})/.test(l.slice(indent.length)))
      return { text: lines.slice(start, i + 1).join('\n'), line: start + 1 };
  }
  return null;
}

/** Top-level `local NAME = number` or `local NAME = { n, n, ... }`. */
export function topLocal(reader, file, name) {
  if (!reader.exists(file)) return { reason: 'NOT_FOUND' };
  const lines = text(reader, file).split('\n'), head = `local ${name} = `;
  const decls = lines.map((l, i) => l.startsWith(head) ? i : -1).filter(i => i >= 0);
  if (decls.length !== 1) return { reason: decls.length ? 'DYNAMIC_VALUE' : 'NOT_FOUND' };
  const at = decls[0], rhs = lines[at].slice(head.length).trim(), n = escape(name);
  // Any later write or mutating table call makes the constant non-static.
  const write = new RegExp(`(^|[^\\w.])${n}\\s*(\\[[^\\]]*\\]|\\.\\w+)?\\s*=[^=]|table\\.\\w+\\(\\s*${n}\\b`);
  if (lines.some((l, i) => i !== at && write.test(l))) return { reason: 'DYNAMIC_VALUE' };
  if (NUM_RE.test(rhs)) return { type: 'literal', value: Number(rhs), line: at + 1 };
  if (rhs !== '{') return { reason: 'DYNAMIC_VALUE' };
  const values = [];
  for (let i = at + 1; i < lines.length; i++) {
    if (lines[i] === '}') return values.length ? { type: 'table', values, line: at + 1 } : { reason: 'DYNAMIC_VALUE' };
    const m = lines[i].match(ITEM_RE);
    if (!m) return { reason: 'DYNAMIC_VALUE' };
    values.push(lua(m[1]));
  }
  return { reason: 'DYNAMIC_VALUE' };
}

/** Numbers captured by re inside a sha-pinned block. Returns [] when absent. */
export function pinnedNumbers(reader, { file, anchor, sha, re, all = false, list = false }) {
  const block = sourceBlock(reader, file, anchor);
  if (!block) return { reason: 'NOT_FOUND' };
  if (sha256(block.text) !== sha) return { reason: 'DYNAMIC_VALUE', changed: true };
  const flags = re.flags.includes('g') ? re.flags : re.flags + 'g';
  const matches = [...block.text.matchAll(new RegExp(re.source, flags))];
  if (!matches.length) return { reason: 'NOT_FOUND' };
  const lineAt = idx => block.line + block.text.slice(0, idx).split('\n').length - 1;
  let values;
  if (list) values = (matches[0][1].match(new RegExp(NUM, 'g')) ?? []).map(Number);
  else values = (all ? matches : matches.slice(0, 1)).map(m => Number(m[1]));
  if (!values.length || values.some(v => !Number.isFinite(v))) return { reason: 'NOT_FOUND' };
  return { type: 'values', values, line: lineAt(matches[0].index) };
}

const REASONS = new Set(['DYNAMIC_VALUE', 'RUNTIME_REFERENCE', 'FUNCTION_GENERATED', 'NOT_FOUND', 'CONDITIONAL_EXPRESSION']);
/** Like literalValue, but names why a non-literal is unknown (call, reference). */
function scalarValue(r, node, files, unit) {
  if (node === MISSING) return unknownValue('NOT_FOUND');
  const v = r.resolve(node);
  if (v?.type === 'literal') return literalValue(r, node, files, unit);
  if (!v) return unknownValue('NOT_FOUND');
  if (v.callee) return unknownValue('FUNCTION_GENERATED');
  if (v.type === 'unknown' && v.name) return unknownValue('RUNTIME_REFERENCE');
  return unknownValue(REASONS.has(v.reason) ? v.reason : 'DYNAMIC_VALUE');
}
const MISSING = Symbol('missing');
/** One path step; a key absent from a fully static table is NOT_FOUND. */
function step(r, node, key) {
  if (node === MISSING) return MISSING;
  const t = r.resolve(node);
  if (t?.type === 'table' && r.field(t, key) === undefined) return MISSING;
  return r.get(node, key);
}

/** Walk a resolver path; '*' maps the rest of the path over table entries. */
function walk(r, node, path, files, unit) {
  const star = path.indexOf('*');
  for (const k of star < 0 ? path : path.slice(0, star)) node = step(r, node, k);
  if (star < 0) return node !== MISSING && r.resolve(node)?.type === 'table' ? literalArray(r, node, files, unit) : scalarValue(r, node, files, unit);
  const t = node === MISSING ? null : r.resolve(node);
  if (t?.type !== 'table' || !t.entries.length) return unknownValue('NOT_FOUND');
  const out = [], local = [];
  for (const e of t.entries) {
    let child = e.value;
    for (const k of path.slice(star + 1)) child = step(r, child, k);
    const v = scalarValue(r, child, local, unit);
    if (v.value === null) return v;
    out.push(v.value);
  }
  files.push(...local);
  return known(out, unit);
}

/**
 * Read one field spec:
 *  { lua: file, path: [...] }                 resolver literal / array / '*' map
 *  { local: file, name }                      top-level local constant
 *  { block: file, anchor, sha, re, all?, list?, pins?, transform? }
 *     pinned literal(s); pins are extra helper blocks [{file, anchor, sha}] whose
 *     body defines how the value is used; transform maps the read values.
 */
export function readField(r, reader, spec, files, problems, where) {
  const { unit } = spec;
  if (spec.lua) return reader.exists(spec.lua) ? walk(r, r.returned(spec.lua), spec.path, files, unit) : unknownValue('NOT_FOUND');
  if (spec.local) {
    const v = topLocal(reader, spec.local, spec.name);
    if (!v.type) return unknownValue(v.reason);
    files.push({ path: spec.local, line: v.line });
    return known(v.type === 'table' ? v.values : v.value, unit);
  }
  if (spec.block) {
    for (const pin of [{ file: spec.block, anchor: spec.anchor, sha: spec.sha }, ...(spec.pins ?? [])]) {
      const b = sourceBlock(reader, pin.file, pin.anchor);
      if (!b) return unknownValue('NOT_FOUND');
      if (sha256(b.text) !== pin.sha) {
        problems.push({ code: 'PINNED_BLOCK_CHANGED', message: `${where}: ${pin.file} ${pin.anchor} 內容已變更，改為 unknown` });
        return unknownValue('FUNCTION_GENERATED');
      }
    }
    const v = pinnedNumbers(reader, { file: spec.block, anchor: spec.anchor, sha: spec.sha, re: spec.re, all: spec.all, list: spec.list });
    if (!v.type) return unknownValue(v.reason);
    files.push({ path: spec.block, line: v.line });
    let values = v.values;
    if (spec.transform) values = values.map(spec.transform);
    return known(spec.all || spec.list ? values : values[0], unit);
  }
  throw new Error(`未知欄位來源：${where}`);
}
