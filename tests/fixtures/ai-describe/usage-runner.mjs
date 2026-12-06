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
  const auxiliary = {
    'aux-count-zero': '"apiCalls":0',
    'aux-count-one': '"apiCalls":1',
    'aux-partial-timeout': '"apiCalls":1,"inputTokens":123,"code":"timeout"',
    'aux-zero': '"apiCalls":1,"inputTokens":0,"outputTokens":0,"simulatedRequests":0',
    'aux-invalid': '"apiCalls":1,"inputTokens":-1,"outputTokens":"5","simulatedRequests":1.5',
    'aux-near-integer': '"apiCalls":1,"inputTokens":1.0000000000000001,"outputTokens":1e-400,"simulatedRequests":9007199254740993',
    'aux-unsafe-exact': '"apiCalls":1,"inputTokens":9007199254740992,"outputTokens":1e999999999999999999999,"simulatedRequests":-1e-400',
    'aux-equivalent': '"apiCalls":1,"inputTokens":12300e-2,"outputTokens":-0.0e999999999999999999,"simulatedRequests":10.00e-1',
    'aux-effective-keys': '"apiCalls":1,"inputTokens":1e-400,"input\\u0054okens":12,"outputTokens":3,"outputTokens":"3","nested":{"inputTokens":99}',
    'aux-invalid-count': '"apiCalls":2,"inputTokens":12,"outputTokens":0,"simulatedRequests":7',
    'aux-no-count': '"inputTokens":12,"outputTokens":0',
    'aux-roundtrip': '"apiCalls":1,"inputTokens":1000000000000000128,"outputTokens":1e21,"simulatedRequests":1000000000000000100',
    'aux-success-absent': '"apiCalls":1',
    'aux-success-invalid': '"apiCalls":1,"inputTokens":-1,"outputTokens":0',
    'aux-success-near': '"apiCalls":1,"inputTokens":1.0000000000000001,"outputTokens":0',
    'aux-success-output-absent': '"apiCalls":1,"inputTokens":0',
    'aux-success-output-invalid': '"apiCalls":1,"inputTokens":0,"outputTokens":"0"',
    'aux-success-complete': '"apiCalls":1,"inputTokens":12,"outputTokens":3',
  };
  if (Object.hasOwn(auxiliary, mode)) {
    writeFileSync(join(out, 'describe-summary.json'), '{' + auxiliary[mode] + '}');
    appendFileSync(process.env.TEST_USAGE_EVENTS, 'summary\n');
  } else if (!mode.includes('missing')) {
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
