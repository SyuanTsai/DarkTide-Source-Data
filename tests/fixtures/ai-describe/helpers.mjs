import { spawnSync } from 'node:child_process';
import { mkdtemp, writeFile, readFile, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { cleanTestEnv } from '../../pipeline/test-env.mjs';
import { buildAiInput } from '../../../pipeline/ai-describe/lib/fixture.mjs';
export const root = resolve('.');
export const id = 'darktide:blessing:weapon_trait_bespoke_arc_rifle_p1_power_bonus_on_continuous_fire';
export const temp = () => mkdtemp(join(tmpdir(), 'ai-proof-'));
export const json = async path => JSON.parse(await readFile(path, 'utf8'));
export const absent = async path => { try { await access(path); return false; } catch (e) { if(e.code === 'ENOENT') return true; throw e; } };
export function response(input) {
  const { effectOrigin, ...explanation } = input.previous.explanation;
  return { items: [{ unitId: input.id, explanation: { ...explanation, conditions: explanation.conditions + '依本次資料說明。' },
    errata: input.previous.errata, ...(input.previous.citations === undefined ? {} : { citations: input.previous.citations }) }] };
}
export async function describe(input, answer, { skillDir = process.env.SYP365_SKILL_DIR, out = null } = {}) {
  const dir = await temp(); out ??= join(dir, 'out');
  await writeFile(join(dir, 'input.json'), JSON.stringify(input));
  await writeFile(join(dir, 'response.json'), JSON.stringify(answer));
  const env = { ...cleanTestEnv(), APPDATA: process.env.APPDATA, LOCALAPPDATA: process.env.LOCALAPPDATA, PYTHONDONTWRITEBYTECODE: '1', PYTHONPATH: join(skillDir, 'packages/claude-runner') };
  const run = spawnSync('python', ['-B', 'pipeline/ai-describe/describe.py', '--input', join(dir, 'input.json'), '--out', out,
    '--transport', 'fake', '--fake-response', join(dir, 'response.json')], { cwd: root, env, encoding: 'utf8', windowsHide: true });
  return { ...run, out, dir };
}
export async function publishedInput() { return buildAiInput({ root, id }); }

export async function describeSdk(input, answer) {
  const dir = await temp(), out = join(dir, 'out'), capture = join(dir, 'schema-capture.json');
  await writeFile(join(dir, 'input.json'), JSON.stringify(input));
  await writeFile(join(dir, 'response.json'), JSON.stringify(answer));
  const env = { ...cleanTestEnv(), APPDATA: process.env.APPDATA, LOCALAPPDATA: process.env.LOCALAPPDATA,
    PYTHONDONTWRITEBYTECODE: '1', PYTHONPATH: join(process.env.SYP365_SKILL_DIR, 'packages/claude-runner'),
    GITHUB_ACTIONS: 'true', ANTHROPIC_API_KEY: 'offline-test-key' };
  const run = spawnSync('python', ['-B', 'tests/fixtures/ai-describe/sdk-offline.py',
    join(dir, 'input.json'), out, join(dir, 'response.json'), capture],
    { cwd: root, env, encoding: 'utf8', windowsHide: true });
  // Preserve Python's dependency/configuration error for the test assertion.
  return { ...run, out, dir, capture: await absent(capture) ? null : await json(capture) };
}
