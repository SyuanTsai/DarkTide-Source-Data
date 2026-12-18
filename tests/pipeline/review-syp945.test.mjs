import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createSkillResolver} from '../../pipeline/lib/skill-lua.mjs';
import {createSharedBindingGuard} from '../../pipeline/lib/lua-effects.mjs';
import {staticBuffModules} from '../../pipeline/lib/blessing-buff-index.mjs';
import {parseLuaStatic,getTableField} from '../../pipeline/lib/lua-static-reader.mjs';
const reader=s=>({exists:p=>p in s,read:p=>s[p],list:()=>[]});
const shared='local S = {}\nS.fire = { ailment = "burning", priority = 10 }\nreturn S';
const dirty=call=>`local Shared = require("shared")\nlocal templates = {}\nlocal scratch = { n = 1 }\ntemplates.x = { effects = Shared.fire, own = { duration = 4 } }\n${call}\nreturn templates`;
const files=call=>({'shared.lua':shared,'dirty.lua':dirty(call),'consumer.lua':'local D = require("dirty")\nlocal S = require("shared")\nreturn { d = D, s = S }'});
const field=(r,n,...keys)=>{for(const k of keys)n=r.get(n,k);return n;};

// Scenario: a module becomes dynamic only because of an unknown local call that
// cannot reach an imported table. Purpose: its own data is revoked, but the
// imported module's shared AST (used by every other consumer) is not.
test('UnitT10_unknown local call does not revoke unreachable imported tables',()=>{
 const r=createSkillResolver(reader(files('factory(scratch)')));
 const c=r.returned('consumer.lua');
 assert.equal(field(r,c,'s','fire','ailment').value,'burning');
 assert.equal(field(r,c,'d','x','effects','ailment').value,'burning');
 assert.equal(field(r,c,'d','x','own','duration').reason,'DYNAMIC_VALUE');
 const m=staticBuffModules(reader(files('factory(scratch)')));
 const b=m.load('consumer.lua');
 assert.equal(m.get(m.get(m.get(b,'s'),'fire'),'ailment').value,'burning');
 assert.equal(m.get(m.get(m.get(m.get(b,'d'),'x'),'own'),'duration').reason,'DYNAMIC_VALUE');
});

// Scenario: the unknown call receives a table that reaches the imported value.
// Purpose: the conservative escape rule still revokes it everywhere.
test('UnitT15_unknown call reaching an imported table still revokes it',()=>{
 const r=createSkillResolver(reader(files('factory(templates.x)')));
 const c=r.returned('consumer.lua');
 assert.equal(field(r,c,'s','fire','ailment').reason,'DYNAMIC_VALUE');
 const m=staticBuffModules(reader(files('factory(templates.x)')));
 const b=m.load('consumer.lua');
 assert.equal(m.get(m.get(m.get(b,'s'),'fire'),'ailment').reason,'DYNAMIC_VALUE');
});

const helper=body=>({
 'settings.lua':'return { radius = 5 }',
 'utils.lua':`local U = {}\nU.with = function (template, settings, hooks)\n${body}\n\treturn template\nend\nreturn U`,
 'templates.lua':'local Settings = require("settings")\nlocal U = require("utils")\nlocal t = {}\nt.a = U.with({ max_stacks = 1 }, Settings, { on = function () Settings.radius = 9 end })\nreturn t',
});

// Scenario: a resolved helper writes only closures into its first (fresh
// literal) argument, like GrudgeMarksUtils.with_ground_aura in 1.14.3.
// Purpose: its other arguments and callbacks are not treated as escaping to an
// unknown function, so the imported settings module stays untainted.
test('UnitT20_resolved helper writes are its actual effects, not argument escape',()=>{
 const files=helper('\ttemplate.start_func = function () return settings.radius end');
 const g=createSharedBindingGuard(reader(files));g.load('templates.lua');g.analysis('templates.lua');
 assert.equal(g.moduleTainted('settings.lua'),false);
 const r=createSkillResolver(reader(files));r.returned('templates.lua');
 assert.equal(r.get(r.returned('settings.lua'),'radius').value,5);
});

// Scenario: the resolved helper itself writes the imported settings at call time.
// Purpose: the actual write recorded by the invocation still taints the owner.
test('UnitT25_resolved helper writing an imported argument still taints it',()=>{
 const files=helper('\tsettings.radius = 9');
 const g=createSharedBindingGuard(reader(files));g.load('templates.lua');g.analysis('templates.lua');
 assert.equal(g.moduleTainted('settings.lua'),true);
 const r=createSkillResolver(reader(files));r.returned('templates.lua');
 assert.equal(r.get(r.returned('settings.lua'),'radius').reason,'DYNAMIC_VALUE');
});

// Scenario: 1.14.3 special_rules_settings switches to table.enum_from_array({...}),
// which table.lua defines as the array form of table.enum. Purpose: enum keys
// stay static in the skill, buff-index and eager readers.
test('UnitT30_table.enum_from_array resolves like table.enum',()=>{
 const files={'rules.lua':'local s = {}\ns.rules = table.enum_from_array({\n\t"quick_flash_grenade",\n\t"broker_missile_launcher",\n})\nreturn s'};
 const r=createSkillResolver(reader(files));
 assert.equal(r.get(r.get(r.returned('rules.lua'),'rules'),'broker_missile_launcher').value,'broker_missile_launcher');
 const m=staticBuffModules(reader(files));
 assert.equal(m.get(m.get(m.load('rules.lua'),'rules'),'quick_flash_grenade').value,'quick_flash_grenade');
 const eager=parseLuaStatic(files['rules.lua'],{allowUnsupported:true,staticArithmetic:true});
 assert.equal(getTableField(getTableField(eager.returned,'rules'),'quick_flash_grenade').value,'quick_flash_grenade');
});

// Scenario: 1.14.3 crossbow profiles call math.cos at top level next to shared
// ArmorSettings keys. Purpose: pure trig built-ins do not make the module
// dynamic, so imported enum keys in sibling modules stay static.
test('UnitT35_pure math trig calls do not dirty a module',()=>{
 const g=createSharedBindingGuard(reader({'x.lua':'local t = { margin = math.cos(1.571), root = math.sqrt(4) }\nreturn t'}));
 assert.equal(Number.isFinite(g.analysis('x.lua').dirtyFrom),false);
 const dirty=createSharedBindingGuard(reader({'x.lua':'local t = { margin = mystery(1.571) }\nreturn t'}));
 assert.equal(Number.isFinite(dirty.analysis('x.lua').dirtyFrom),true);
});
