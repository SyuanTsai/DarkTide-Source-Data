// Usage: node scripts/scan-official-zh-templates.mjs [--json] [skills.json]
// Defaults to the skills file of data/current.json. Exits 1 when any error-level finding exists.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { lintOfficialTemplates } from '../pipeline/lib/official-template-lint.mjs';

const args = process.argv.slice(2), json = args.includes('--json');
const file = args.find((a) => a !== '--json') ?? join(JSON.parse(readFileSync('data/current.json', 'utf8')).path, 'skills.json');
const data = JSON.parse(readFileSync(file, 'utf8'));
const findings = lintOfficialTemplates(data);
if (json) console.log(JSON.stringify({ file, items: data.items.length, findings }, null, 2));
else {
  for (const f of findings) console.log(`${f.severity}\t${f.type}\t${f.id}\t${f.token}\t${f.context}`);
  console.log(`${file}: ${data.items.length} items, ${findings.filter((f) => f.severity === 'error').length} errors, ${findings.filter((f) => f.severity === 'notice').length} notices`);
}
process.exitCode = findings.some((f) => f.severity === 'error') ? 1 : 0;
