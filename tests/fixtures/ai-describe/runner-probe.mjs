// Test-only process boundary probe. Never launch Python or contact a provider.
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { writeFileSync, readFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { EventEmitter } from 'node:events';
const original = childProcess.spawn;
childProcess.spawn = (command, args, options) => {
  if (command !== 'python') return original(command, args, options);
  writeFileSync(process.env.TEST_RUNNER_SENTINEL, 'runner attempted');
  if (process.env.TEST_RUNNER_MODE !== 'unchanged') throw new Error('Runner must not start');
  const input = JSON.parse(readFileSync(args[args.indexOf('--input') + 1], 'utf8'));
  const out = args[args.indexOf('--out') + 1]; mkdirSync(out);
  const { effectOrigin, ...explanation } = input.previous.explanation;
  writeFileSync(join(out, 'ai-output.json'), JSON.stringify({ schemaVersion: '1.0.0', id: input.id,
    inputHash: input.inputHash, explanation, errata: input.previous.errata,
    ...(input.previous.citations === undefined ? {} : { citations: input.previous.citations }) }));
  writeFileSync(join(out, 'describe-summary.json'), JSON.stringify({ inputTokens: 0, outputTokens: 0, apiCalls: 0, simulatedRequests: 1 }));
  const child = new EventEmitter(); queueMicrotask(() => { child.emit('spawn'); child.emit('close', 0); }); return child;
};
syncBuiltinESMExports();
