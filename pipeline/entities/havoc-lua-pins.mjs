// Pinned top-level Lua fragments for the havoc/mode entity extractors.
// A fragment runs from a start line to the next column-0 `end`. Its token
// signature must equal the audited one before any value is derived from it in
// JS; a changed body yields unknown values and a problem, never a guess.
import { createHash } from 'node:crypto';
import { tokenizeLua } from '../lib/lua-static-reader.mjs';

/** Audited token signatures (1.14.3, commit 185d23f0). */
export const PINS = Object.freeze({
  tieredStatBuffs: {
    file: 'scripts/settings/buff/havoc_modifier_buff_templates.lua',
    start: 'local function _add_tiered_stat_buff_templates(',
    sha256: '33549a77011161295042678710e2ddafed5d6dcbdd8835dc1506084b920d7cef',
  },
  modifierCarryForward: {
    file: 'scripts/settings/havoc/havoc_modifier_config.lua',
    start: 'for _, modifer_table in ipairs(havoc_modifier_config) do',
    sha256: 'a3ed73457ad595ed25e40b4647e7b41546652d0257337a58b853788b0666ec0e',
  },
  generateHavocData: {
    file: 'scripts/utilities/havoc.lua',
    start: 'Havoc.generate_havoc_data = function (havoc_rank, seed)',
    sha256: '52ff240d4d72c89f70d2244cb151364eab8d541ede3827e4f6151c94885b3df5',
  },
  getDifficulty: {
    file: 'scripts/managers/difficulty/difficulty_manager.lua',
    start: 'DifficultyManager.get_difficulty = function (self)',
    sha256: '8947aac60e9ebcbe63be6f91f9db686d60c4fefaf8b0b1059ef2339281de1512',
  },
});

/** Token signature of a Lua fragment (whitespace/comments ignored). */
export function luaSignature(raw) {
  return createHash('sha256').update(JSON.stringify(tokenizeLua(raw).map(t => [t.type, t.value]))).digest('hex');
}

/** Read a pinned fragment: {ok, raw, text (space-joined tokens), line, signature}. */
export function readPinned(reader, name, pins = PINS) {
  const pin = pins[name];
  if (!pin || !reader.exists(pin.file)) return { ok: false, line: null, reason: 'NOT_FOUND' };
  const lines = reader.read(pin.file).split('\n').map(l => l.replace(/\r$/, ''));
  const startIndex = lines.findIndex(l => l.startsWith(pin.start));
  if (startIndex < 0) return { ok: false, line: null, reason: 'NOT_FOUND' };
  const endIndex = lines.findIndex((l, i) => i > startIndex && l === 'end');
  if (endIndex < 0) return { ok: false, line: startIndex + 1, reason: 'NOT_FOUND' };
  const raw = lines.slice(startIndex, endIndex + 1).join('\n');
  const signature = luaSignature(raw);
  const text = tokenizeLua(raw).map(t => t.type === 'string' ? JSON.stringify(t.value) : String(t.value)).join(' ');
  return { ok: signature === pin.sha256, raw, text, line: startIndex + 1, signature, file: pin.file,
    reason: signature === pin.sha256 ? null : 'FUNCTION_GENERATED' };
}

/** Lua string.format for the only patterns the audited helper is called with. */
export function formatTier(format, tier) {
  if (typeof format !== 'string' || !Number.isInteger(tier)) return null;
  const specs = format.match(/%[^%]*[a-z%]/g) ?? [];
  if (specs.length !== 1) return null;
  if (specs[0] === '%d') return format.replace('%d', String(tier));
  if (specs[0] === '%02d') return format.replace('%02d', String(tier).padStart(2, '0'));
  return null;
}
