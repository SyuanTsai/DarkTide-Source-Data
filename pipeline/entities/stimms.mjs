// Stimms: syringe pocketable weapon templates. Each pocketable file names its buff template (local buff_name); the
// buff template, the pickup description, the broker syringe ability and the
// broker stimm talent DSL supply the values. Unresolved values stay unknown.
import { callName, createSkillResolver, manipulate } from '../lib/skill-lua.mjs';
import { entityId, entityName, known, unknownValue } from '../lib/entities.mjs';
import { literalValue, uniqueFiles } from './difficulties.mjs';
import { statKey, unitOf } from './perks-stat-buffs.mjs';

export const scriptVersion = '1.0.0';
export const POCKETABLES = 'scripts/settings/equipment/weapon_templates/pocketables/';
export const PICKUPS = 'scripts/settings/pickup/pickups/pocketable/';
export const BUFF_FILES = ['scripts/settings/buff/syringe_buff_templates.lua', 'scripts/settings/buff/archetype_buff_templates/broker_buff_templates.lua'];
export const ABILITIES = 'scripts/settings/ability/player_abilities/abilities/';
export const BROKER_TALENTS = 'scripts/settings/talent/talent_settings_broker.lua';
const GENERATOR = 'syringe_pocketable_weapon_template_generator';
const STIMM = /^syringe_[a-z0-9_]+_pocketable$/;
const tidy = v => Number(v.toFixed(10));
/** literalValue, but any unresolved (revoked, conditional) node is DYNAMIC_VALUE. */
function read(r, node, files, unit) {
  if (!node) return unknownValue('NOT_FOUND');
  return r.resolve(node)?.type === 'unknown' ? unknownValue('DYNAMIC_VALUE') : literalValue(r, node, files, unit);
}
/** Field node only when the table literally has the key (not table.dynamic). */
function own(r, t, key) {
  return t?.type === 'table' && t.entries.some(e => r.scalar(e.resolvedKey ?? e.key) === key) ? r.field(t, key) : undefined;
}

/**
 * Selection: pocketable weapon template files named syringe_*_pocketable.lua
 * that build their template with the syringe generator. (The weapon_templates
 * group list is not used: that module is load-time dynamic and its names are
 * revoked by the static reader.)
 */
export function selectStimms(r, reader, problems = []) {
  const out = [];
  for (const file of reader.list(POCKETABLES).sort()) {
    const name = file.slice(POCKETABLES.length).replace(/\.lua$/, '');
    if (!file.endsWith('.lua') || !STIMM.test(name)) continue;
    const source = reader.read(file).replace(/\r\n/g, '\n');
    const bound = new RegExp(`^local ${GENERATOR} = require\\("scripts/settings/equipment/weapon_templates/weapon_template_generators/${GENERATOR}"\\)$`, 'm').test(source);
    const call = new RegExp(`^local weapon_template = ${GENERATOR}\\(`, 'm').exec(source);
    const returned = /^return weapon_template\s*$/m.test(source);
    const gen = bound && call && returned ? { line: source.slice(0, call.index).split('\n').length } : null;
    const chunk = r.load(file);
    if (!gen) { problems.push({ code: 'NOT_SYRINGE_TEMPLATE', key: name, message: `${file} 未使用 ${GENERATOR}` }); continue; }
    out.push({ key: name, file, chunk, gen });
  }
  return out;
}

function localLiteral(r, chunk, name, files, unit) {
  const node = chunk.env?.get(name);
  return node ? literalValue(r, node, files, unit) : unknownValue('NOT_FOUND');
}

function buffFields(r, template, fields, files) {
  const t = r.resolve(template);
  if (t?.type !== 'table') { fields.duration = unknownValue(t?.type === 'unknown' ? 'DYNAMIC_VALUE' : 'NOT_FOUND'); return; }
  files.push({ path: t.file, line: t.line });
  fields.duration = read(r, own(r, t, 'duration'), files, 'seconds');
  if (own(r, t, 'unique_buff_id')) fields.unique_buff_id = read(r, own(r, t, 'unique_buff_id'), files);
  if (own(r, t, 'effect')) fields.ability_resource_restore_per_second = read(r, own(r, t, 'effect'), files, 'points');
  const heal = r.resolve(own(r, t, 'heal_settings'));
  for (const [k, v] of heal?.type === 'table' ? r.entries(heal) : []) {
    const value = r.resolve(v);
    if (value?.type === 'literal' && typeof value.value === 'number')
      fields[k.startsWith('heal_') ? k : `heal_${k}`] = read(r, v, files, k === 'heal_duration' ? 'seconds' : k === 'number_of_health_segments' ? 'count' : 'ratio');
  }
  const stats = r.resolve(own(r, t, 'stat_buffs'));
  if (own(r, t, 'stat_buffs') && stats?.type !== 'table') fields.stat_buffs = unknownValue('DYNAMIC_VALUE');
  for (const e of stats?.type === 'table' ? stats.entries : []) {
    const k = statKey(r, e.resolvedKey ?? e.key);
    if (k) fields[k] = read(r, e.value, files, unitOf(k));
  }
}

function findBuffTemplate(r, buffName) {
  for (const file of BUFF_FILES) {
    const node = r.field(r.returned(file), buffName);
    if (node) return { node, file };
  }
  return null;
}

function abilityFields(r, reader, key, fields, files) {
  const item = `content/items/pocketable/${key}`;
  for (const file of reader.list(ABILITIES).filter(p => p.endsWith('_abilities.lua'))) {
    for (const [, ability] of r.entries(r.returned(file))) {
      if (r.scalar(r.get(ability, 'inventory_item_name')) !== item) continue;
      const a = r.resolve(ability);
      files.push({ path: a.file, line: a.line });
      fields.ability_max_charges = read(r, own(r, a, 'max_charges'), files, 'count');
      fields.ability_resource_regen_per_second = read(r, own(r, a, 'resource_regen_per_second'), files, 'points');
      const cost = r.get(a, 'resource_cost_per_charge');
      fields.ability_cost_per_charge_min = read(r, own(r, r.resolve(cost), 'min'), files, 'points');
      fields.ability_cost_per_charge_max = read(r, own(r, r.resolve(cost), 'max'), files, 'points');
      return true;
    }
  }
  return false;
}

/** Broker stimm talent DSL: _generate_stimm_talent(name, ...).stat(...).buff(...).keyword(...). */
function brokerTalentFields(r, fields, files) {
  if (!r.load(BROKER_TALENTS).calls) return;
  const settings = r.returned(BROKER_TALENTS);
  const field = r.get(r.get(r.get(settings, 'broker'), 'combat_ability'), 'stimm_field');
  if (field?.type === 'table') {
    fields.stimm_field_interval = literalValue(r, r.field(field, 'interval'), files, 'seconds');
    fields.stimm_field_corruption_heal_amount = literalValue(r, r.field(field, 'corruption_heal_amount'), files);
  }
  for (const outer of r.load(BROKER_TALENTS).calls) {
    const methods = []; let root = outer;
    while (root?.type === 'call' && root.callee?.type === 'index' && root.callee.base?.type === 'call') {
      methods.unshift({ name: r.scalar(root.callee.key), args: root.args }); root = root.callee.base;
    }
    if (root?.type !== 'call' || callName(root.callee) !== '_generate_stimm_talent') continue;
    const talent = r.scalar(root.args[0]);
    if (typeof talent !== 'string') continue;
    files.push({ path: BROKER_TALENTS, line: root.line });
    for (const { name, args } of methods) {
      if (name === 'stat') for (let i = 0; i + 1 < args.length; i += 2) {
        const stat = r.scalar(args[i]), cfg = args[i + 1];
        if (typeof stat !== 'string') continue;
        const value = r.get(cfg, 'value');
        fields[`${talent}_${stat}`] = literalValue(r, value, files, unitOf(stat));
        const fn = r.get(cfg, 'value_manipulation');
        if (fn && typeof r.scalar(value) === 'number') {
          const shown = manipulate(fn, r.scalar(value));
          fields[`${talent}_${stat}_display`] = Number.isFinite(shown) ? known(tidy(shown), 'percent') : unknownValue('FUNCTION_GENERATED');
        }
      } else if (name === 'buff') {
        const params = r.resolve(args[1]);
        const seen = new Set();
        for (const [k, v] of params?.type === 'table' ? r.entries(params) : []) { seen.add(k); fields[`${talent}_${k}`] = literalValue(r, v, files, unitOf(k)); }
        for (let i = 3; i + 1 < args.length; i += 2) {
          const k = r.scalar(args[i]);
          if (typeof k !== 'string' || seen.has(k)) continue;
          fields[`${talent}_${k}`] = literalValue(r, r.get(args[i + 1], 'value'), files, unitOf(k));
        }
      } else if (name === 'keyword') for (let i = 0; i + 4 < args.length; i += 5) {
        const k = r.scalar(args[i + 2]);
        if (typeof k === 'string') fields[`${talent}_${k}`] = literalValue(r, args[i + 3], files);
      }
    }
  }
}

export async function build({ reader, text, envelope }) {
  const r = createSkillResolver(reader), problems = [], items = [];
  for (const { key, file, chunk, gen } of selectStimms(r, reader, problems)) {
    const files = [], fields = {};
    files.push({ path: file, line: gen.line });
    fields.consume_on_use = localLiteral(r, chunk, 'consume_on_use', files);
    fields.givable = localLiteral(r, chunk, 'givable', files);
    fields.consume_ability_usage_cost = localLiteral(r, chunk, 'consume_ability_usage_cost', files);
    fields.pause_ability_resource_regen = localLiteral(r, chunk, 'pause_ability_resource_regen', files);
    const buffName = r.scalar(chunk.env?.get('buff_name'));
    const found = typeof buffName === 'string' ? findBuffTemplate(r, buffName) : null;
    if (!found) { fields.duration = unknownValue('NOT_FOUND'); problems.push({ code: 'BUFF_NOT_FOUND', key, message: `${key} 找不到 buff ${buffName}` }); }
    else {
      buffFields(r, found.node, fields, files);
      if (Object.values(fields).some(v => v.unknown === 'DYNAMIC_VALUE')) problems.push({ code: 'BUFF_DYNAMIC', key, message: `${found.file} ${buffName} 於載入時被改寫，無法靜態讀取` });
    }
    const broker = abilityFields(r, reader, key, fields, files);
    if (broker) brokerTalentFields(r, fields, files);
    const pickup = `${PICKUPS}${key}_pickup.lua`;
    let locKey = null;
    if (reader.exists(pickup)) {
      const desc = r.field(r.returned(pickup), 'description');
      locKey = r.scalar(desc) ?? null;
      if (desc?.line) files.push({ path: pickup, line: desc.line });
    }
    items.push({ id: entityId('stimms', key), key, name: entityName(text, locKey, key),
      source: { commit: envelope.sourceCommit, files: uniqueFiles(files) }, values: { fields } });
  }
  return { items, problems };
}
