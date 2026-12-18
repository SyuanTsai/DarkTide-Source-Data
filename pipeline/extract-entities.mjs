// Extract schema 1.3.0 single-entity categories.
// Usage: node pipeline/extract-entities.mjs [--category perks,stimms] [same pinned-input options as other extractors]
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ENTITY_CATEGORIES, runEntityExtractCli } from './lib/entities.mjs';

const builders = {};
for (const category of Object.keys(ENTITY_CATEGORIES)) {
  const url = new URL(`./entities/${category}.mjs`, import.meta.url);
  if (existsSync(fileURLToPath(url))) builders[category] = await import(url.href);
}
await runEntityExtractCli(builders);
