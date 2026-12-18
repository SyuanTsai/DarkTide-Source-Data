import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { stringifyCanonical } from '../../pipeline/lib/canonical-json.mjs';
import { ENTITY_CATEGORIES, ENTITY_SCHEMA_VERSION } from '../../pipeline/lib/entities.mjs';

/** One minimal published entity file whose header matches the given release header. */
export function minimalEntityFile(category, { gameVersion, sourceCommit, textBatch }) {
  const key = 'example';
  return {
    schemaVersion: ENTITY_SCHEMA_VERSION, category, gameVersion, sourceCommit, textBatch,
    items: [{
      id: `darktide:${ENTITY_CATEGORIES[category]}:${key}`, key,
      name: { en: 'Example', zh: null, origin: 'internal' },
      source: { commit: sourceCommit, files: [{ path: 'scripts/example.lua', line: 1 }] },
      values: { fields: {} },
      explanation: { effect: 'Example', conditions: '', calculation: '', notes: '', extra: '' },
      errata: [],
    }],
  };
}

/**
 * Stand-in for write-entities: a version directory published at the entity schema
 * must carry every single-entity category file. Headers are copied from skills.json,
 * so this only adds files when that directory is already at the entity schema.
 */
export function writeEntityFiles(dir) {
  const header = JSON.parse(readFileSync(join(dir, 'skills.json'), 'utf8'));
  if (header.schemaVersion !== ENTITY_SCHEMA_VERSION) return false;
  mkdirSync(dir, { recursive: true });
  for (const category of Object.keys(ENTITY_CATEGORIES))
    writeFileSync(join(dir, `${category}.json`), stringifyCanonical(minimalEntityFile(category, header)));
  return true;
}
