import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { lintOfficialTemplate, lintOfficialTemplates } from '../../pipeline/lib/official-template-lint.mjs';

const item = (en, zh, params = {}) => ({ id: 'darktide:skill:test:x', official: { en, zh }, values: { params } });
const types = (x) => lintOfficialTemplate(x).map((f) => `${f.severity}:${f.type}:${f.token}`);

// Scenario: each SYP-803 fault shape is written into a synthetic template.
// Purpose: every unit, token and word-order fault is reported as an error.
test('UnitT10_中文模板單位與語序錯誤皆被檢出', () => {
  assert.deepEqual(types(item('restores {cooldown:%s} Ability Cooldown.', '可恢復{cooldown:%s}秒技能冷卻時間。', { cooldown: { unit: 'percent', value: 20 } })), ['error:PERCENT_WITH_UNIT:cooldown']);
  assert.deepEqual(types(item('for the next {d:%s}s your attacks', '接下來{d:%s}期間你的攻擊', { d: { value: 15 } })), ['error:SECONDS_MISSING:d']);
  assert.deepEqual(types(item('for {t:%s} s on kill', '持續{t:%s}', { t: { value: 5 } })), ['error:SECONDS_MISSING:t']);
  assert.deepEqual(types(item('Enemies within {r:%s}m', '{r:%s}內的敵人', { r: { value: 12 } })), ['error:METERS_MISSING:r']);
  assert.deepEqual(types(item('Stacking {stacks:%s} times.', '疊加{damage:%s}次。', { damage: { unit: 'percent', value: 6 }, stacks: { value: 5 } })),
    ['error:TOKEN_MISSING:stacks', 'error:TOKEN_EXTRA:damage', 'error:PERCENT_WITH_UNIT:damage']);
  assert.deepEqual(types(item('{rending:%s} Rending while at {stacks:%s} {talent_name:%s} stacks or above.', '在 {stacks:%s} 達到 {talent_name:%s} 層或以上時，獲得 {rending:%s} 撕裂效果。', { rending: { unit: 'percent', value: 15 }, stacks: { value: 3 } })),
    ['error:SPLIT_ADJACENT_TOKENS:stacks+talent_name']);
});

// Scenario: valid templates, including tiered params and adjacent tokens without inserted words.
// Purpose: correct wording stays silent; a zh-only seconds unit is a notice, not an error.
test('UnitT20_正確模板不誤報且中文補秒只列提示', () => {
  const tiered = { id: 'darktide:blessing:x', official: { en: 'for {time:%s} seconds', zh: '持續{time:%s}秒' }, values: { tiers: [{ tier: 1, params: { time: { value: 3 } } }] } };
  assert.deepEqual(types(tiered), []);
  assert.deepEqual(types(item('Gain {power:%s} {capacitance_keyword:%s}. {crit:%s} for {d:%s}s.', '獲得{power:%s}{capacitance_keyword:%s}。{crit:%s}，持續{d:%s}秒。', { crit: { unit: 'percent', value: 5 }, d: { value: 4 } })), []);
  assert.deepEqual(types(item('{max:%s} Max Cooldown restored.', '最多可以縮短{max:%s}秒。', { max: { value: 5 } })), ['notice:ZH_SECONDS_NOT_IN_EN:max']);
  assert.deepEqual(types(item('same', 'same')), []);
  assert.deepEqual(types(item('x', null)), []);
});

// Scenario: scan the published skills file named by data/current.json.
// Purpose: SYP-803 acceptance keeps zero unit or word-order errors across all skills.
test('UnitT30_已發布技能模板零錯誤', () => {
  const current = JSON.parse(readFileSync('data/current.json', 'utf8'));
  const data = JSON.parse(readFileSync(join(current.path, 'skills.json'), 'utf8'));
  const findings = lintOfficialTemplates(data);
  assert.deepEqual(findings.filter((f) => f.severity === 'error'), []);
  const byKey = new Map(data.items.map((x) => [x.key, x]));
  assert.equal(byKey.get('zealot_fotf_refund_cooldown').explanation.effect, '使用有信者之怒後5秒內擊殺精英或專家敵人，可恢復+20%技能冷卻時間。每次使用最多觸發一次。');
  assert.match(byKey.get('cryptic_discharge').explanation.effect, /接下來15秒內你的攻擊/);
  assert.equal(byKey.get('cryptic_redline_rending').explanation.effect, '極限電容達到3層或以上時，獲得+15%撕裂效果。');
});

// Scenario: Targeted Brutality states the elite refund without a unit in both en and zh (SYP-803, Fable decision 6.1).
// Purpose: the published zh template and effect read "秒" for the elite value, and the scanner lists it as a notice only.
test('UnitT40_針鋒相對精英返還補秒且只列提示', () => {
  const current = JSON.parse(readFileSync('data/current.json', 'utf8'));
  const data = JSON.parse(readFileSync(join(current.path, 'skills.json'), 'utf8'));
  const item = data.items.find((x) => x.key === 'adamant_charge_cooldown_reduction');
  assert.equal(item.official.zh, '每次擊中敵人時，技能冷卻時間縮短{cooldown:%s}秒。每次擊中精英敵人、專家敵人或巨獸時，則技能冷卻時間改為縮短{cooldown_elite:%s}秒。冷卻時間最多可以縮短{max_cooldown:%s}秒。');
  assert.equal(item.explanation.effect, '每次擊中敵人時，技能冷卻時間縮短0.5秒。每次擊中精英敵人、專家敵人或巨獸時，則技能冷卻時間改為縮短1秒。冷卻時間最多可以縮短5秒。');
  assert.deepEqual(types(item), ['notice:ZH_SECONDS_NOT_IN_EN:cooldown_elite', 'notice:ZH_SECONDS_NOT_IN_EN:max_cooldown']);
});
