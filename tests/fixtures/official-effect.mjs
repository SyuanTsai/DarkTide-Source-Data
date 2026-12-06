// Original official-effect UnitT60 input; shared without rewriting extract values or formats.
export function officialPercentageFixture() {
  const item = { id: 'darktide:skill:test', official: { zh: '傷害{power:%s}', en: 'English' },
    values: { params: { power: { value: 15 } } }, source: { commit: 'a'.repeat(40), text: { batch: '1' } }, key: 'test' };
  const formats = { params: { power: { type: 'percentage', numDecimals: null, prefix: '', suffix: '', valueSpace: 'display', manipulation: null } } };
  const extract = { status: 'ok', schemaVersion: '1.1.0', items: [item], effectFormats: { [item.id]: formats } };
  return { item, formats, extract };
}
