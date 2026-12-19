// Per-event value sources. The event set itself comes from live_events.lua;
// this table only says where each selected event's numbers live in Lua.
// Block specs are sha256-pinned (see events-lua.mjs): a changed block becomes
// unknown with a problem, never a stale number.
const S = 'scripts/settings';
const MP = `${S}/mutator/templates/mutator_modify_pacing_templates.lua`;
const MT = `${S}/mutator/templates/mutator_extra_trickle_templates.lua`;
const LE = `${S}/mutator/templates/mutator_live_event_templates.lua`;
const LD = `${S}/mutator/templates/live_event_mutator_templates`;
const BF = `${S}/buff/live_event_buff_templates`;
const STATS = 'scripts/managers/stats/stat_definitions.lua';
const AUTO = 'scripts/managers/pacing/auto_event/templates';
const GAMEPLAY = 'scripts/managers/mutator/mutators/mutator_gameplay';
const GRUDGE_CONFIGS = `${S}/boss/grudge_marks/grudge_marks_configs.lua`;
const GRUDGE_SETTINGS = `${S}/boss/grudge_marks/grudge_marks_settings.lua`;
const BRACKETS = `${S}/damage/damage_bracket_settings.lua`;
const GRENADE_REGEN = `${BF}/live_event_abhuman_explosions_buff_templates.lua`;
const PARASITE = { block: `${S}/buff/mutator_buff_templates.lua`, anchor: 'local function _parasite_head_proc_func(',
  sha: '19c74dae9a1cbef2c213f4e4feb5734900c5f0c55aeb3a5db69a74dfcf2173c7', re: /current_health_percent <= ([\d.]+)/ };

const drops = (file, mutator, breed) => ({ lua: file, path: [mutator, 'random_spawn_buff_templates', 'breed_chances', breed] });
const grenadeRegen = {
  grenade_regen_proc_chance: { lua: GRENADE_REGEN, path: ['live_event_abhuman_explosions_grenade_regen_on_elite_kill', 'proc_events', 'on_minion_death'], unit: 'ratio' },
  grenade_charges_restored: { block: GRENADE_REGEN, anchor: 'templates.live_event_abhuman_explosions_grenade_regen_on_elite_kill = {',
    sha: 'e297f19ec7dc7a9a7a1591378cba5d5d4d7c8c4ebeb95d6c04a68d835bacd443', re: /restore_ability_charge\("grenade_ability", (\d+)\)/, unit: 'count' },
};
const barrenDrops = (file, prefix) => ({
  stimm_drop_chance: { ...drops(file, `${prefix}_melee_elite_drops`, 'renegade_berzerker'), unit: 'ratio' },
  deployable_drop_chance: { ...drops(file, `${prefix}_monstrosity_drops`, 'chaos_spawn'), unit: 'ratio' },
  grenade_drop_chance: { ...drops(file, `${prefix}_grenadier_drops`, 'renegade_grenadier'), unit: 'ratio' },
  ammo_drop_chance: { ...drops(file, `${prefix}_ranged_elite_drops`, 'renegade_gunner'), unit: 'ratio' },
});
const autoEvent = name => ({
  refill_below_alive_enemies: { lua: `${AUTO}/${name}.lua`, path: [name, 'minimum_amount_of_enemies_required'], unit: 'count' },
  forced_spawn_min_wait: { lua: `${AUTO}/${name}.lua`, path: [name, 'minimum_time_before_forced_spawn'], unit: 'seconds' },
});
const grudge = {
  grudge_marks_by_difficulty: { lua: GRUDGE_CONFIGS, path: ['live_event_saints_grudge', 'num_grudge_marks_by_difficulty'], unit: 'count' },
  max_aoe_grudge_marks: { block: GRUDGE_SETTINGS, anchor: 'settings.rules = {', sha: '5be973266bd5023e489619f82db6ebffff7520c909e9f2efceaf7870078b7518',
    re: /max_num_aoe_buffs_applied = (\d+)/, unit: 'count' },
  max_grudge_marks: { block: GRUDGE_SETTINGS, anchor: 'settings.rules = {', sha: '5be973266bd5023e489619f82db6ebffff7520c909e9f2efceaf7870078b7518',
    re: /max_grudge_marks_applied = (\d+)/, unit: 'count' },
  boss_damage_bracket_thresholds: { lua: BRACKETS, path: ['brackets_by_keyword', 'saints_grudge_boss_damage_brackets', '*', 'threshold'], unit: 'ratio' },
  boss_damage_bracket_multipliers: { lua: BRACKETS, path: ['brackets_by_keyword', 'saints_grudge_boss_damage_brackets', '*', 'multiplier'], unit: 'multiplier' },
};

export const EVENT_FIELDS = {
  abhuman: {
    extra_wave_min_players_alive: { lua: MT, path: ['mutator_live_abhuman_trickle', 'trickle_horde_templates', 1, 'min_players_alive'], unit: 'count' },
    extra_wave_paused_during_terror_events: { lua: MT, path: ['mutator_live_abhuman_trickle', 'trickle_horde_templates', 1, 'not_during_terror_events'] },
    monster_breeds: { lua: MP, path: ['mutator_live_abhuman_monster', 'modify_pacing', 'monster_breed_name'] },
  },
  abhuman_explosions: {
    bulwark_grenade_drop_chance: { ...drops(`${LD}/mutator_live_event_abhuman_explosions_templates.lua`, 'mutator_drop_ogryn_grenade_on_death', 'chaos_ogryn_bulwark'), unit: 'ratio' },
    ...grenadeRegen,
  },
  barrel_grounds: {
    shocktrooper_grenade_drop_chance: { ...drops(LE, 'mutator_drop_shocktrooper_grenade_on_death', 'renegade_shocktrooper'), unit: 'ratio' },
  },
  barren: barrenDrops(`${LD}/mutator_live_event_barren_templates.lua`, 'mutator_live_event_barren'),
  barren_elites: {
    ...barrenDrops(`${LD}/mutator_live_event_barren_elites_templates.lua`, 'mutator_live_event_barren_elites'),
    roamer_count_range: { lua: `${LD}/mutator_live_event_elite_army_templates.lua`, path: ['mutator_live_elite_army_less_roamers', 'init_modify_pacing', 'override_num_roamer_range'], unit: 'count' },
  },
  broker_stimms: {
    horde_trigger_stimm_counts: { lua: `${LD}/mutator_live_event_broker_stimms_templates.lua`,
      path: ['mutator_live_event_broker_stimms_stat_trigger', 'team_stats', 'live_event_stimms_used_team', 'triggers', '*', 'template', 'trigger_amount'], unit: 'count' },
    syringe_duration_bonus: { lua: `${BF}/live_event_broker_stimms_buff_templates.lua`, path: ['live_event_broker_stimms_perma_buff', 'stat_buffs', 'syringe_duration'], unit: 'seconds' },
  },
  communication_hack: {
    min_hacks_completed: { block: STATS, anchor: 'stat_definitions.side_communication_hack_device_end_of_round = {',
      sha: '0f0e6f1d470401797a8546b0e299f0a51e10dc4173db6209f09af2adae7e66c6', re: /minigame_complete_count >= (\d+)/, unit: 'count' },
  },
  elite_army: {
    roamer_count_range: { lua: `${LD}/mutator_live_event_elite_army_templates.lua`, path: ['mutator_live_elite_army_less_roamers', 'init_modify_pacing', 'override_num_roamer_range'], unit: 'count' },
    encampment_count_override: { lua: MP, path: ['mutator_no_encampments', 'init_modify_pacing', 'num_encampments_override'], unit: 'count' },
  },
  endless_hordes: autoEvent('live_event_endless_hordes_auto_event_template'),
  endless_hordes_grudge: {
    ...autoEvent('live_event_endless_hordes_grudge_auto_event_template'),
    grudge_marks_by_difficulty: grudge.grudge_marks_by_difficulty,
    max_aoe_grudge_marks: grudge.max_aoe_grudge_marks,
    boss_damage_bracket_thresholds: grudge.boss_damage_bracket_thresholds,
    boss_damage_bracket_multipliers: grudge.boss_damage_bracket_multipliers,
  },
  get_em_in_shape: {
    sub_level_threshold: { block: STATS, anchor: 'stat_definitions.mission_won_with_sub_30_player = {',
      sha: '5282b564da57347769752f62b53195c3e0c8a2ce3e20e940a9fdd8c295c41163', re: /current_level < (\d+)/, unit: 'level' },
  },
  leftover: {
    faction_a_coherency_radius_bonus: { lua: `${BF}/live_event_leftover_buff_templates.lua`, path: ['live_event_leftover_buff_faction_a', 'stat_buffs', 'coherency_radius_modifier'], unit: 'ratio' },
    faction_a_attack_speed_bonus: { lua: `${BF}/live_event_leftover_buff_templates.lua`, path: ['live_event_leftover_buff_faction_a', 'stat_buffs', 'attack_speed'], unit: 'ratio' },
    faction_a_movement_speed_bonus: { lua: `${BF}/live_event_leftover_buff_templates.lua`, path: ['live_event_leftover_buff_faction_a', 'stat_buffs', 'movement_speed'], unit: 'ratio' },
    faction_b_damage_bonus: { lua: `${BF}/live_event_leftover_buff_templates.lua`, path: ['live_event_leftover_buff_faction_b', 'stat_buffs', 'damage'], unit: 'ratio' },
    faction_b_burning_damage_bonus: { lua: `${BF}/live_event_leftover_buff_templates.lua`, path: ['live_event_leftover_buff_faction_b', 'stat_buffs', 'burning_damage'], unit: 'ratio' },
    faction_b_burning_duration_bonus: { lua: `${BF}/live_event_leftover_buff_templates.lua`, path: ['live_event_leftover_buff_faction_b', 'stat_buffs', 'burning_duration'], unit: 'ratio' },
  },
  nurgle_explosion: {
    parasite_health_threshold: { ...PARASITE, unit: 'ratio' },
    extra_monster_chance: { lua: MP, path: ['mutator_live_event_extra_beast', 'init_modify_pacing', 'specials_monster_spawn_config', 'chance_to_spawn_monster'], unit: 'ratio' },
    extra_monster_max: { lua: MP, path: ['mutator_live_event_extra_beast', 'init_modify_pacing', 'specials_monster_spawn_config', 'max_monsters'], unit: 'count' },
  },
  nurgle_explosion_2026: {
    parasite_health_threshold: { ...PARASITE, unit: 'ratio' },
    ammo_reserve_bonus: { lua: `${BF}/live_event_nurgle_explosion_2026_buff_templates.lua`, path: ['live_event_nurgle_explosion_2026_player_buff', 'stat_buffs', 'ammo_reserve_capacity'], unit: 'ratio' },
    extra_grenade_charges: { lua: `${BF}/live_event_nurgle_explosion_2026_buff_templates.lua`, path: ['live_event_nurgle_explosion_2026_player_buff', 'stat_buffs', 'extra_max_amount_of_grenades'], unit: 'count' },
    explosion_radius_bonus: { lua: `${BF}/live_event_nurgle_explosion_2026_buff_templates.lua`, path: ['live_event_nurgle_explosion_2026_player_buff', 'stat_buffs', 'explosion_radius_modifier'], unit: 'ratio' },
    ...grenadeRegen,
  },
  play_expeditions: {
    extraction_loot_multiplier_by_players: { lua: `${S}/expeditions/settings_templates/base_expedition_template.lua`, path: ['player_extraction_bonus_multiplier'], unit: 'multiplier' },
    loot_round_to_multiple: { block: 'scripts/managers/game_mode/game_modes/game_mode_expedition.lua', anchor: 'GameModeExpedition.event_expedition_validate_game_mode_completion = function',
      sha: 'a078e675f9b6f412c6c0cd4f2de79b20151bbca9290244656bc53cb6c97eacde', re: /local round_to_multiple_of = (\d+)/, unit: 'count' },
  },
  play_spillway: {
    void_shield_chance: { block: `${LD}/mutator_live_story_spillway_templates.lua`, anchor: 'for breed, breed_data in pairs(Breeds) do',
      sha: 'dea837719c20fa94db37f0dfb5e422c7f069d9230788b6fcbe8a9e163c35bf4d', re: /_all_breeds_buff_chances\[breed\] = ([\d.]+)/, unit: 'ratio' },
    void_shield_pool: { local: `${BF}/live_story_spillway_buff_templates.lua`, name: 'SHIELD_POOL', unit: 'points' },
    void_shield_damage_reduction: { local: `${BF}/live_story_spillway_buff_templates.lua`, name: 'DAMAGE_REDUCTION', unit: 'ratio' },
    ammo_drop_chance: { local: `${LD}/mutator_live_story_spillway_templates.lua`, name: '_small_clip_drop_chances', unit: 'ratio' },
    stimm_drop_chance: { local: `${LD}/mutator_live_story_spillway_templates.lua`, name: '_stimm_drop_breed_chances', unit: 'ratio' },
  },
  rotten_armor: {
    armor_health_thresholds: { lua: `${S}/havoc/havoc_mutator_local_settings.lua`, path: ['mutator_havoc_rotten_armor', 'buff_settings', 'damage_thresholds'], unit: 'ratio' },
    armor_damage_taken_multipliers: { block: `${S}/buff/havoc_modifier_buff_templates.lua`, anchor: '_add_tiered_stat_buff_templates("havoc_rotten_armor_dr_%02d", {',
      sha: '130e02a9e3ec285eacc188ee409b663c5bbda99fb81b59105fc5b99ca970ff57', re: /ranged_damage_taken_multiplier = \{([^}]*)\}/, list: true, unit: 'multiplier',
      pins: [{ file: `${S}/buff/havoc_modifier_buff_templates.lua`, anchor: 'local function _add_tiered_stat_buff_templates(', sha: '532216c5cbf4ece44bc4867169f83bd03f59dc8c1b5ca608bd32cb563f22fcd0' }] },
  },
  saints: {
    shrine_points: { lua: `${LD}/mutator_live_event_saints_templates.lua`, path: ['mutator_live_event_saints_shrine_gameplay', 'gameplay_template', 'settings', 'shrine_points'], unit: 'points' },
    // distance_squared(...) <= 25 → radius sqrt(25); body pinned.
    ritualist_clear_radius: { block: `${GAMEPLAY}/mutator_gameplay_live_event_saints_simplified.lua`, anchor: 'MutatorGameplayLiveEventSaintsSimplified.update = function',
      sha: '7d5ba96cb5507d3d6e5dab8711e7118f954c3256a458ae5c8d0df4bd99fadb24', re: /distance_squared\(pos, unboxed_level_translation\) <= ([\d.]+)/, transform: Math.sqrt, unit: 'meters' },
  },
  saints_grudge: {
    shrine_points: { lua: `${LD}/mutator_live_event_saints_grudge_templates.lua`, path: ['mutator_live_event_saints_grudge_shrine_gameplay', 'gameplay_template', 'settings', 'shrine_points'], unit: 'points' },
    boss_health_modifier: { local: `${GAMEPLAY}/mutator_gameplay_live_event_saints_grudge.lua`, name: 'OPTIONAL_HEALTH_MODIFIER', unit: 'multiplier' },
    grudge_marks_by_difficulty: grudge.grudge_marks_by_difficulty,
    max_grudge_marks: grudge.max_grudge_marks,
    max_aoe_grudge_marks: grudge.max_aoe_grudge_marks,
    boss_damage_bracket_thresholds: grudge.boss_damage_bracket_thresholds,
    boss_damage_bracket_multipliers: grudge.boss_damage_bracket_multipliers,
    shrine_buff_max_stacks: { block: `${BF}/live_event_saints_grudge_buff_templates.lua`, anchor: 'templates.live_event_saints_grudge_shrine_buff = {',
      sha: '507e18b8ad8e6c9eaea00c00463570b2acfff896b4d28befb5db1af0252c3e81', re: /\bmax_stacks = (\d+)/, unit: 'count' },
    shrine_buff_attack_speed: { local: `${BF}/live_event_saints_grudge_buff_templates.lua`, name: 'SHRINE_BUFF_ATTACK_SPEED', unit: 'ratio' },
    shrine_buff_movement_speed: { local: `${BF}/live_event_saints_grudge_buff_templates.lua`, name: 'SHRINE_BUFF_MOVEMENT_SPEED', unit: 'ratio' },
    shrine_buff_stamina_regen: { local: `${BF}/live_event_saints_grudge_buff_templates.lua`, name: 'SHRINE_BUFF_STAMINA_REGEN', unit: 'ratio' },
  },
  skulls: {
    totems_per_mission: { block: `${LD}/mutator_live_event_skulls_guns_templates.lua`, anchor: 'local _nurgle_totem_mutator_base = {',
      sha: '6c4528a4523407dff7cc01836fa9e4cf3f0e0b63fa3e3ba972f0bf4d832f855f', re: /^\tnum_to_spawn = (\d+)/m, unit: 'count' },
    totems_per_section: { block: `${LD}/mutator_live_event_skulls_guns_templates.lua`, anchor: 'local _nurgle_totem_mutator_base = {',
      sha: '6c4528a4523407dff7cc01836fa9e4cf3f0e0b63fa3e3ba972f0bf4d832f855f', re: /^\tmax_spawned_per_section = (\d+)/m, unit: 'count' },
    skull_pickup_progress: { block: `${S}/pickup/pickups/reward/skulls_01_pickup.lua`, anchor: 'on_pickup_func = function',
      sha: '2adf438e7d9b86d36df709cc6a47a0881e68d8108e0b6006858f0970f5bd0f65', re: /material_size_lookup\.small, (\d+)\)/, unit: 'count' },
  },
  skulls_guns: {
    totems_per_mission: { block: `${LD}/mutator_live_event_skulls_guns_templates.lua`, anchor: 'mutator_nurgle_totem_more = table.add_missing({',
      sha: '0e1449a46a0145a7495926ae63f6e8b0506c9c1bbfde9a119e1eb8529af4f26e', re: /num_to_spawn = (\d+)/, unit: 'count' },
    totems_per_section: { block: `${LD}/mutator_live_event_skulls_guns_templates.lua`, anchor: 'mutator_nurgle_totem_more = table.add_missing({',
      sha: '0e1449a46a0145a7495926ae63f6e8b0506c9c1bbfde9a119e1eb8529af4f26e', re: /max_spawned_per_section = (\d+)/, unit: 'count' },
    coherency_damage_per_ally: { lua: `${BF}/live_event_skulls_guns_buff_templates.lua`, path: ['live_event_skull_guns_coherency_buff', 'conditional_stat_buffs', 'damage'], unit: 'ratio' },
    coherency_buff_max_stacks: { lua: `${BF}/live_event_skulls_guns_buff_templates.lua`, path: ['live_event_skull_guns_coherency_buff', 'max_stacks'], unit: 'count' },
    coherency_toughness_reduction_per_ally: { block: `${BF}/live_event_skulls_guns_buff_templates.lua`, anchor: '[stat_buffs.toughness_damage_taken_multiplier] = function',
      sha: '748a7ac078d336b7c5ad3cb38a0e4f34c49d5df23989dc30351d91cd04ceb05c', re: /\) \* ([\d.]+)/, unit: 'ratio' },
  },
  stolen_rations: {
    small_ration_value: { block: `${S}/pickup/pickups/reward/stolen_rations_01_pickup_small.lua`, anchor: 'on_pickup_func = function',
      sha: '6333bae37b4f82b6dd754459df26fb0d49ec86d50965e7c7d915ff9f31c156ba', re: /"hook_stolen_rations_destroyed", caused_by_player, (\d+)\)/, unit: 'points' },
    medium_ration_value: { block: `${S}/pickup/pickups/reward/stolen_rations_01_pickup_medium.lua`, anchor: 'on_pickup_func = function',
      sha: '392fa0a94fec0f63ebb60f3c2d380c82309b5e6983070b5ae2e7e49025f6ba94', re: /"hook_stolen_rations_destroyed", caused_by_player, (\d+)\)/, unit: 'points' },
    destroy_ammo_reserve_bonus: { lua: `${BF}/live_event_stolen_rations_buff_templates.lua`, path: ['live_event_stolen_rations_destroy_ranged', 'stat_buffs', 'ammo_reserve_capacity'], unit: 'ratio' },
    recover_attack_speed_bonus: { lua: `${BF}/live_event_stolen_rations_buff_templates.lua`, path: ['live_event_stolen_rations_recover_syringe', 'stat_buffs', 'attack_speed'], unit: 'ratio' },
    recover_reload_speed_bonus: { lua: `${BF}/live_event_stolen_rations_buff_templates.lua`, path: ['live_event_stolen_rations_recover_syringe', 'stat_buffs', 'reload_speed'], unit: 'ratio' },
    recover_dodge_distance_bonus: { lua: `${BF}/live_event_stolen_rations_buff_templates.lua`, path: ['live_event_stolen_rations_recover_syringe', 'stat_buffs', 'dodge_distance_modifier'], unit: 'ratio' },
    recover_stamina_bonus: { lua: `${BF}/live_event_stolen_rations_buff_templates.lua`, path: ['live_event_stolen_rations_recover_syringe', 'stat_buffs', 'stamina_modifier'], unit: 'points' },
  },
  survival: {
    waves_per_point: { block: STATS, anchor: 'stat_definitions.game_mode_survival_waves_score = {',
      sha: '23bb5737de60b00806091b9e20494213007b0637923d96bee8bf804b27252940', re: /math\.floor\(\(waves_completed \+ 1e-06\) \/ (\d+)\)/, unit: 'count' },
    // score = floor(waves / N): each full group of N waves is worth one point (body pinned).
    points_per_wave_group: { block: STATS, anchor: 'stat_definitions.game_mode_survival_waves_score = {',
      sha: '23bb5737de60b00806091b9e20494213007b0637923d96bee8bf804b27252940', re: /math\.floor\(\(waves_completed \+ 1e-06\) \/ (\d+)\)/, transform: () => 1, unit: 'points' },
  },
  torment: {
    witch_spawns_per_mission: { lua: `${LD}/mutator_live_event_torment_templates.lua`, path: ['mutator_live_event_torment_witch_spawner', 'num_to_spawn'], unit: 'count' },
    witch_spawns_per_section: { lua: `${LD}/mutator_live_event_torment_templates.lua`, path: ['mutator_live_event_torment_witch_spawner', 'max_spawned_per_section'], unit: 'count' },
    witch_trigger_distance: { lua: `${LD}/mutator_live_event_torment_templates.lua`, path: ['mutator_live_event_torment_witch_spawner', 'proximity_trigger_distance'], unit: 'meters' },
    // PROBABILITY_ARRAY is consumed with table.remove(…, 1) per qualifying kill; both blocks pinned.
    boss_spawn_chances: { block: `${GAMEPLAY}/mutator_gameplay_live_event_torment.lua`, anchor: 'local PROBABILITY_ARRAY = {',
      sha: '55b4953642d25f1419209344ad9f853e07add047d72be0cf8c43ebff86754c1d', re: /^\t([\d.]+),$/m, all: true, unit: 'ratio',
      pins: [{ file: `${GAMEPLAY}/mutator_gameplay_live_event_torment.lua`, anchor: 'MutatorGameplayLiveEventTorment._on_daemonhost_killed_event = function', sha: '19415db8b5226a762676541768672fe9fa8f323a01ea0868ea874d87061bc25d' }] },
    boss_spawn_delay: { local: `${GAMEPLAY}/mutator_gameplay_live_event_torment.lua`, name: 'TORMENT_SPAWN_DELAY', unit: 'seconds' },
  },
};
