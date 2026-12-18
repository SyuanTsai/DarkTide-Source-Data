/**
 * Lint official Chinese description templates against the English template and param units.
 * Errors are wording faults that render wrong values (SYP-803); notices need a human look only.
 */
const TOKEN = /\{([A-Za-z_][A-Za-z0-9_]*):?%s\}/g;
const ZH_UNIT = /^\s*(秒|公尺|米|次|層)/;
const EN_SECONDS = /^\s*(?:s|seconds?|secs?)\b/i;
const EN_METERS = /^\s*(?:m|meters?|metres?)\b/i;

export function templateTokens(text) {
  return [...(text ?? '').matchAll(TOKEN)].map((m) => ({ name: m[1], start: m.index, end: m.index + m[0].length }));
}

function countNames(tokens) {
  const counts = new Map();
  for (const t of tokens) counts.set(t.name, (counts.get(t.name) ?? 0) + 1);
  return counts;
}

function paramUnit(item, name) {
  const key = name.toLowerCase();
  const own = item.values?.params?.[key];
  if (own) return own.unit ?? null;
  for (const tier of item.values?.tiers ?? []) if (tier.params?.[key]) return tier.params[key].unit ?? null;
  return null;
}

const around = (text, t, before = 4, after = 4) => text.slice(Math.max(0, t.start - before), t.end + after);

/** Return findings for one item; an empty list means the zh template agrees with en and the param units. */
export function lintOfficialTemplate(item) {
  const findings = [];
  const en = item.official?.en, zh = item.official?.zh;
  if (typeof en !== 'string' || typeof zh !== 'string' || en === zh) return findings;
  const add = (severity, type, token, context) => findings.push({ severity, type, token, context });
  const enTokens = templateTokens(en), zhTokens = templateTokens(zh);
  const enCounts = countNames(enTokens), zhCounts = countNames(zhTokens);
  for (const [name, n] of enCounts) if ((zhCounts.get(name) ?? 0) < n) add('error', 'TOKEN_MISSING', name, `en ${n} / zh ${zhCounts.get(name) ?? 0}`);
  for (const [name, n] of zhCounts) if ((enCounts.get(name) ?? 0) < n) add('error', 'TOKEN_EXTRA', name, `en ${enCounts.get(name) ?? 0} / zh ${n}`);

  const enSeconds = new Set(), enMeters = new Set();
  for (const t of enTokens) {
    const after = en.slice(t.end, t.end + 12);
    if (EN_SECONDS.test(after)) enSeconds.add(t.name);
    if (EN_METERS.test(after)) enMeters.add(t.name);
  }
  for (const t of zhTokens) {
    const unit = ZH_UNIT.exec(zh.slice(t.end))?.[1];
    if (!unit) continue;
    if (paramUnit(item, t.name) === 'percent') add('error', 'PERCENT_WITH_UNIT', t.name, around(zh, t));
    else if (unit === '秒' && enCounts.has(t.name) && !enSeconds.has(t.name)) add('notice', 'ZH_SECONDS_NOT_IN_EN', t.name, around(zh, t));
  }
  for (const [names, re, type] of [[enSeconds, /^\s*(?:秒|分鐘)/, 'SECONDS_MISSING'], [enMeters, /^\s*(?:公尺|米)/, 'METERS_MISSING']]) {
    for (const name of names) {
      const hits = zhTokens.filter((t) => t.name === name);
      if (hits.length && hits.every((t) => !re.test(zh.slice(t.end)))) add('error', type, name, hits.map((t) => around(zh, t)).join(' | '));
    }
  }
  // A value written directly before a name in en ("{stacks} {talent_name} stacks") must not be
  // split by a verb in zh ("{stacks} 達到 {talent_name} 層"), which reads as the wrong subject.
  for (let i = 0; i + 1 < enTokens.length; i++) {
    const [a, b] = [enTokens[i], enTokens[i + 1]];
    if (!/^\s*$/.test(en.slice(a.end, b.start))) continue;
    for (const za of zhTokens.filter((t) => t.name === a.name)) {
      const zb = zhTokens.find((t) => t.start >= za.end && t.name === b.name);
      if (!zb) continue;
      const between = zh.slice(za.end, zb.start);
      if (between.trim() && between.trim().length <= 4 && !/[，。、\n]/.test(between))
        add('error', 'SPLIT_ADJACENT_TOKENS', `${a.name}+${b.name}`, zh.slice(za.start, zb.end));
    }
  }
  return findings;
}

/** Lint every item of a published data file. */
export function lintOfficialTemplates(dataFile) {
  return dataFile.items.flatMap((item) => lintOfficialTemplate(item).map((f) => ({ id: item.id, en: item.official.en, zh: item.official.zh, ...f })));
}
