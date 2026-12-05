// Replace only the Python boundary with a real, local Node child. No provider is loaded.
import cp from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
const original = cp.spawn;
cp.spawn = (command, args, options) => {
  if (command !== 'python') return original(command, args, options);
  const mode = process.env.TEST_USAGE_MODE;
  const record = event => appendFileSync(process.env.TEST_USAGE_EVENTS, event + '\n');
  record('attempt');
  if (mode === 'sync-refusal') throw new TypeError('controlled synchronous refusal before child creation');
  if (mode === 'spawn-failure') {
    const env = { ...options.env };
    for (const key of Object.keys(env)) if (key.toUpperCase() === 'PATH') env[key] = '';
    const child = original('python', [], { ...options, env });
    child.on('error', () => record('not-created'));
    return child;
  }
  let executable = process.execPath, childArgs = [fileURLToPath(new URL('./usage-runner.mjs', import.meta.url)), ...args.slice(2)];
  const env = { ...options.env, TEST_USAGE_MODE: mode, TEST_USAGE_EVENTS: process.env.TEST_USAGE_EVENTS };
  if (mode === 'python-close') {
    const inputPath = args[args.indexOf('--input') + 1], out = args[args.indexOf('--out') + 1];
    const input = JSON.parse(readFileSync(inputPath, 'utf8'));
    const { effectOrigin, ...explanation } = input.previous.explanation;
    explanation.conditions += '依本次資料說明。';
    const answerPath = join(out, '../close-answer.json');
    writeFileSync(answerPath, JSON.stringify({ items: [{ unitId: input.id, explanation, errata: input.previous.errata,
      ...(input.previous.citations === undefined ? {} : { citations: input.previous.citations }) }] }));
    executable = 'python'; childArgs = ['-B', 'tests/fixtures/ai-describe/close-offline.py', inputPath, out, answerPath,
      process.env.TEST_USAGE_EVENTS + '.closed', 'close-failure'];
    env.GITHUB_ACTIONS = 'true'; env.ANTHROPIC_API_KEY = 'offline-test-key';
  }
  const child = original(executable, childArgs, { ...options, env });
  child.on('spawn', () => {
    record('spawn');
    if (mode.startsWith('late-error')) setImmediate(() => { record('error'); child.emit('error', new Error('controlled post-spawn handling error')); });
  });
  child.on('close', () => record('close'));
  return child;
};
syncBuiltinESMExports();
