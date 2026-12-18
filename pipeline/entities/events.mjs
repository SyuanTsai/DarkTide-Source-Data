// Events: the live events registered by scripts/settings/live_event/live_events.lua
// (one `_add_live_event("<file>")` per event; the entity key is the file's `id`).
// Values come only from static Lua reads; unresolved values stay unknown.
import { createSkillResolver } from '../lib/skill-lua.mjs';
import { entityId, entityName, known, lineOf, unknownValue } from '../lib/entities.mjs';
import { literalValue, uniqueFiles } from './difficulties.mjs';
import { readField } from './events-lua.mjs';
import { EVENT_FIELDS } from './events-fields.mjs';

export const scriptVersion = '1.0.0';
export const LIVE_EVENTS = 'scripts/settings/live_event/live_events.lua';
const EVENT_DIR = 'scripts/settings/live_event/';
const LOADER = 'require("scripts/settings/live_event/" .. event_name)';

/** Registered event config files, in registration order. */
export function registeredEvents(reader) {
  if (!reader.exists(LIVE_EVENTS)) return { files: [], problem: { code: 'REGISTRY_MISSING', message: `找不到 ${LIVE_EVENTS}` } };
  const source = reader.read(LIVE_EVENTS);
  // The registry must still load each name from the live_event folder.
  if (!source.includes(LOADER)) return { files: [], problem: { code: 'REGISTRY_CHANGED', message: 'live_events.lua 不再以 _add_live_event 載入 live_event 檔案' } };
  const files = [...source.matchAll(/^_add_live_event\("([a-z0-9_]+)"\)\s*$/gm)].map(m => ({ name: m[1], file: `${EVENT_DIR}${m[1]}.lua` }));
  return { files };
}

export async function build({ reader, text, envelope }) {
  const r = createSkillResolver(reader), problems = [], items = [], seen = new Set();
  const { files: registered, problem } = registeredEvents(reader);
  if (problem) problems.push(problem);
  for (const { name, file } of registered) {
    if (!reader.exists(file)) { problems.push({ code: 'EVENT_FILE_MISSING', message: `${file} 不存在` }); continue; }
    const config = r.returned(file), key = r.scalar(r.get(config, 'id'));
    if (typeof key !== 'string') { problems.push({ code: 'ID_NOT_STATIC', message: `${file} 的 id 非靜態` }); continue; }
    if (seen.has(key)) { problems.push({ code: 'DUPLICATE_ID', message: `重複的 live event id ${key}` }); continue; }
    seen.add(key);
    const files = [], fields = {};
    // Progress stat: either `stat` or the stats of `objectives`.
    const stat = r.get(config, 'stat'), objectives = r.resolve(r.get(config, 'objectives'));
    if (r.resolve(stat)) fields.progress_stat = literalValue(r, stat, files);
    else if (objectives?.type === 'table') {
      const stats = objectives.entries.map(e => r.scalar(r.get(e.value, 'stat')));
      fields.progress_stat = stats.length && stats.every(s => typeof s === 'string') ? known(stats) : unknownValue('DYNAMIC_VALUE');
      if (objectives.line) files.push({ path: file, line: objectives.line });
    } else fields.progress_stat = unknownValue('NOT_FOUND');
    for (const [field, spec] of Object.entries(EVENT_FIELDS[key] ?? {}))
      fields[field] = readField(r, reader, spec, files, problems, `${key}.${field}`);
    const configNode = r.resolve(config);
    files.unshift({ path: file, line: configNode?.line ?? 1 });
    files.push({ path: LIVE_EVENTS, line: lineOf(reader, LIVE_EVENTS, `_add_live_event("${name}")`) });
    items.push({ id: entityId('events', key), key, name: entityName(text, r.scalar(r.get(config, 'name')), key),
      source: { commit: envelope.sourceCommit, files: uniqueFiles(files) }, values: { fields } });
  }
  for (const key of Object.keys(EVENT_FIELDS))
    if (!seen.has(key)) problems.push({ code: 'FIELDS_WITHOUT_EVENT', message: `欄位設定 ${key} 未對應任何已註冊 live event` });
  return { items, problems };
}
