// Offline producer: counts are synthetic boundary inputs, never paid API calls.
import { mkdirSync, writeFileSync, readFileSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';
const args = process.argv.slice(2), get = key => args[args.indexOf(key) + 1];
const mode = process.env.TEST_USAGE_MODE, out = get('--out');
mkdirSync(out, { recursive: true });
if (mode.startsWith('late-error')) await new Promise(done => setTimeout(done, 100));
if (mode === 'signal-missing') process.kill(process.pid, 'SIGTERM');
else {
  const invalid = { string: '1', bool: true, two: 2, negative: -1, fraction: 0.5, null: null };
  let usage = { inputTokens: 0, outputTokens: 0, simulatedRequests: 0, apiCalls: 1 };
  if (mode.includes('zero')) usage.apiCalls = 0;
  if (mode === 'missing-key') delete usage.apiCalls;
  if (Object.hasOwn(invalid, mode)) usage.apiCalls = invalid[mode];
  // Keep numeric tokens as text: Number/JSON.stringify would erase these regressions.
  const raw = {
    'raw-near-above': '"apiCalls":1.0000000000000001',
    'raw-near-below': '"apiCalls":0.99999999999999999',
    'raw-underflow': '"apiCalls":1e-400',
    'raw-negative-underflow': '"apiCalls":-1e-400',
    'raw-zero': '"apiCalls":0',
    'raw-negative-zero': '"apiCalls":-0.000e999999999999999999999',
    'raw-one': '"apiCalls":1',
    'raw-decimal-one': '"apiCalls":1.0000',
    'raw-exponent-one': '"apiCalls":10.00e-1',
    'raw-balanced-one': '"apiCalls":0.00100e+3',
    'raw-huge-exponent': '"apiCalls":1e999999999999999999999',
    'raw-nested': '"apiCalls":1,"nested":{"apiCalls":1e-400}',
    'raw-string': '"apiCalls":1,"text":"\\\"apiCalls\\\":1e-400"',
    'raw-escaped-key': '"api\\u0043alls":1.0',
    'raw-duplicate-valid': '"apiCalls":1e-400,"api\\u0043alls":1',
    'raw-duplicate-invalid': '"apiCalls":1,"api\\u0043alls":1e-400',
    'raw-duplicate-string': '"apiCalls":1,"apiCalls":"1"',
    'raw-other-fields': '"apiCalls":1,"inputTokens":1.0000000000000001,"outputTokens":"unchanged"',
  };
  if (!mode.includes('missing')) {
    if (mode === 'unreadable') mkdirSync(join(out, 'describe-summary.json'));
    else writeFileSync(join(out, 'describe-summary.json'), Object.hasOwn(raw, mode)
      ? '{"inputTokens":0,"outputTokens":0,"simulatedRequests":0,' + raw[mode] + '}'
      : mode === 'empty' ? '' : mode === 'bad-json' ? '{' : JSON.stringify(usage));
    appendFileSync(process.env.TEST_USAGE_EVENTS, 'summary\n');
  } else if (mode === 'missing-key') writeFileSync(join(out, 'describe-summary.json'), JSON.stringify(usage));
  if (mode.includes('success')) {
    const input = JSON.parse(readFileSync(get('--input'), 'utf8'));
    const { effectOrigin, ...explanation } = input.previous.explanation;
    explanation.conditions += '依本次資料說明。';
    writeFileSync(join(out, 'ai-output.json'), JSON.stringify({ schemaVersion: '1.0.0', id: input.id, inputHash: input.inputHash,
      explanation, errata: input.previous.errata, ...(input.previous.citations === undefined ? {} : { citations: input.previous.citations }) }));
  }
  process.exitCode = mode.includes('success') ? 0 : 1;
}
