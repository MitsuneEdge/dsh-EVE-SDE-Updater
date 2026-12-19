/**
 * The proofreading pass over one unpacked reference-data snapshot.
 *
 * Everything here is read-only and streaming: no member is loaded whole, so a
 * 290 MB moons.json costs no more than a 30 KB table. The result is a report
 * object the panel and the agent tool both render, plus the id sets a baseline
 * keeps for the next build's delta.
 */
import { createHash } from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { scanObjectFile } from './jsonScan.mjs';

/** Members this plugin refuses to call a snapshot complete without. */
export const REQUIRED_MEMBERS = [
  'meta.json',
  'categories.json',
  'groups.json',
  'market_groups.json',
  'types.json',
  'blueprints.json',
  'skills.json',
  'regions.json',
  'constellations.json',
  'solar_systems.json',
  'stargates.json',
  'npc_stations.json',
  'station_operations.json',
  'station_services.json',
  'schematics.json',
  'dogma_attributes.json',
  'dogma_effects.json',
  'agent_types.json',
  'npc_corporation_divisions.json',
  'npc_corporations.json',
  'units.json',
  'icons.json',
];

/** Members whose per-value checks only run with `deepChecks`. */
const HEAVY_MEMBERS = new Set(['moons.json', 'planets.json', 'asteroid_belts.json', 'npc_characters.json']);

const HASH_MAX_BYTES = 20 * 1024 * 1024;

const LEVEL_ORDER = { error: 0, warn: 1, info: 2 };

function isMissingName(value) {
  return !value || typeof value !== 'object' || typeof value.zh !== 'string' || value.zh.trim() === '';
}

function zhName(name) {
  return name && typeof name === 'object' ? name.zh ?? '' : '';
}

function enName(name) {
  return name && typeof name === 'object' ? name.en ?? '' : '';
}

function cmpId(a, b) {
  const na = Number(a);
  const nb = Number(b);
  if (Number.isFinite(na) && Number.isFinite(nb)) return na - nb;
  return String(a).localeCompare(String(b));
}

async function hashFile(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

export async function auditSde({ dir, cfg, onPhase = () => {}, archive = null, localMeta = null }) {
  const startedAt = Date.now();
  const findings = new Map();
  const counts = {};
  const members = [];
  const ids = {};

  function hit(id, level, title, sample) {
    let rule = findings.get(id);
    if (!rule) {
      rule = { id, level, title, count: 0, samples: [] };
      findings.set(id, rule);
    }
    rule.count += 1;
    if (sample != null && rule.samples.length < 20) rule.samples.push(sample);
  }

  async function scan(member, handler, { parse = true } = {}) {
    const file = path.join(dir, member);
    if (!existsSync(file)) {
      if (REQUIRED_MEMBERS.includes(member)) hit('member-missing', 'error', '缺少成员文件', member);
      else hit('member-missing-optional', 'warn', '缺少可选成员文件', member);
      counts[member] = 0;
      return 0;
    }
    const info = await stat(file);
    const entry = { name: member, size: info.size, records: 0, sha256: null };
    if (info.size <= HASH_MAX_BYTES) {
      try {
        entry.sha256 = await hashFile(file);
      } catch {
        /* hashing is a nicety, not a gate */
      }
    }
    members.push(entry);

    const dups = new Set();
    let n = 0;
    try {
      n = await scanObjectFile(
        file,
        (key, value) => {
          if (dups.has(key)) hit('duplicate-id', 'error', '同一张表内 id 重复', `${member}#${key}`);
          else dups.add(key);
          handler(key, value);
        },
        { parse },
      );
    } catch (err) {
      hit('member-invalid', 'error', '成员文件无法解析', `${member}: ${err.message}`);
      counts[member] = -1;
      entry.records = -1;
      return -1;
    }
    counts[member] = n;
    entry.records = n;
    return n;
  }

  /* ------------------------------------------------------------------ meta */

  let meta = null;
  if (existsSync(path.join(dir, 'meta.json'))) {
    try {
      meta = JSON.parse(await readFile(path.join(dir, 'meta.json'), 'utf8'));
    } catch (err) {
      hit('member-invalid', 'error', '成员文件无法解析', `meta.json: ${err.message}`);
    }
  } else {
    hit('member-missing', 'error', '缺少成员文件', 'meta.json');
  }
  const build = meta?.sde?.version ?? localMeta?.sde_build ?? null;
  const release = meta?.sde?.timestamp ?? localMeta?.sde_release ?? null;
  const buildTime = meta?.build_time ?? localMeta?.build_time ?? null;

  /* ---------------------------------------------------------- market groups */

  const marketGroupIds = new Set();
  const marketGroupParentRefs = [];
  onPhase('market_groups.json');
  await scan('market_groups.json', (key, value) => {
    marketGroupIds.add(key);
    const declared = value?.market_group_id;
    if (declared != null && String(declared) !== key) {
      hit('id-mismatch', 'error', '表内 id 与键不一致', `market_groups.json#${key} -> ${declared}`);
    }
    const parent = value?.parent_group_id;
    if (parent != null) marketGroupParentRefs.push([key, parent]);
    if (isMissingName(value?.name)) {
      hit('market-group-missing-zh', 'info', '市场分类缺少中文名', { id: key, en: enName(value?.name) });
    }
  });
  for (const [child, parent] of marketGroupParentRefs) {
    if (!marketGroupIds.has(String(parent))) {
      hit('market-group-parent-missing', 'error', '市场分类的父分类不存在', { child, parent });
    }
  }

  /* ----------------------------------------------------------------- types */

  const typeIds = new Set();
  const typeGroupRefs = [];
  const publishedNames = new Map();
  let publishedTypes = 0;
  let marketlessPublished = 0;

  onPhase('types.json');
  await scan('types.json', (key, value) => {
    typeIds.add(key);
    const groupId = value?.group_id;
    if (groupId == null) hit('type-no-group', 'error', '物品缺少分组', key);
    else typeGroupRefs.push([key, groupId]);

    const marketGroupId = value?.market_group_id;
    if (marketGroupId != null && !marketGroupIds.has(String(marketGroupId))) {
      hit('type-market-group-missing', 'error', '物品的市场分类不存在', { type: key, marketGroup: marketGroupId });
    }
    if (value?.published) {
      publishedTypes += 1;
      const name = value?.name;
      if (isMissingName(name)) {
        hit('type-missing-zh', 'warn', '已发布物品缺少中文名', { id: key, en: enName(name) });
      }
      if (marketGroupId == null) marketlessPublished += 1;
      const en = enName(name);
      if (en) {
        const first = publishedNames.get(en);
        if (first === undefined) publishedNames.set(en, key);
        else hit('type-name-duplicate', 'info', '已发布物品英文名重复', { name: en, ids: [first, key] });
      }
    }
  });
  publishedNames.clear();

  /* ---------------------------------------------------------------- groups */

  const groupIds = new Set();
  const groupCategoryRefs = [];
  onPhase('groups.json');
  await scan('groups.json', (key, value) => {
    groupIds.add(key);
    const categoryId = value?.category_id;
    if (categoryId == null) hit('group-no-category', 'error', '分组缺少分类', key);
    else groupCategoryRefs.push([key, categoryId]);

    for (const typeId of value?.type_ids ?? []) {
      if (!typeIds.has(String(typeId))) {
        hit('group-type-missing', 'error', '分组引用的物品不存在', { group: key, type: typeId });
      }
    }
    if (isMissingName(value?.name)) {
      hit('group-missing-zh', 'info', '分组缺少中文名', { id: key, en: enName(value?.name) });
    }
  });

  /* ------------------------------------------------------------ categories */

  const categoryIds = new Set();
  onPhase('categories.json');
  await scan('categories.json', (key, value) => {
    categoryIds.add(key);
    const declared = value?.category_id;
    if (declared != null && String(declared) !== key) {
      hit('id-mismatch', 'error', '表内 id 与键不一致', `categories.json#${key} -> ${declared}`);
    }
    for (const groupId of value?.group_ids ?? []) {
      if (!groupIds.has(String(groupId))) {
        hit('category-group-missing', 'error', '分类引用的分组不存在', { category: key, group: groupId });
      }
    }
    if (value?.published && isMissingName(value?.name)) {
      hit('category-missing-zh', 'info', '分类缺少中文名', { id: key, en: enName(value?.name) });
    }
  });

  for (const [typeId, groupId] of typeGroupRefs) {
    if (!groupIds.has(String(groupId))) {
      hit('type-group-missing', 'error', '物品的分组不存在', { type: typeId, group: groupId });
    }
  }
  for (const [groupId, categoryId] of groupCategoryRefs) {
    if (!categoryIds.has(String(categoryId))) {
      hit('group-category-missing', 'error', '分组的分类不存在', { group: groupId, category: categoryId });
    }
  }

  /* ------------------------------------------------------------ blueprints */

  const blueprintIds = new Set();
  let blueprintActivityCount = 0;
  onPhase('blueprints.json');
  await scan('blueprints.json', (key, value) => {
    blueprintIds.add(key);
    if (!typeIds.has(key)) hit('blueprint-not-a-type', 'error', '蓝图 id 不在 types 中', key);
    const activities = value?.activities;
    if (!activities || typeof activities !== 'object' || Object.keys(activities).length === 0) {
      hit('blueprint-empty', 'warn', '蓝图没有任何活动', { id: key, en: enName(value?.name) });
      return;
    }
    for (const [activity, spec] of Object.entries(activities)) {
      blueprintActivityCount += 1;
      const materials = spec?.materials ?? {};
      const products = spec?.products ?? {};
      const producesSomething = activity === 'manufacturing' || activity === 'reaction' || activity === 'invention';
      if (producesSomething && Object.keys(materials).length === 0 && Object.keys(products).length === 0) {
        hit('blueprint-empty-activity', 'warn', '蓝图的生产类活动既无材料也无产物', { id: key, activity });
      }
      for (const material of Object.values(materials)) {
        const typeId = material?.type_id;
        if (typeId == null) hit('blueprint-material-no-type', 'error', '蓝图材料缺少 type_id', { blueprint: key, activity });
        else if (!typeIds.has(String(typeId))) {
          hit('blueprint-material-missing', 'error', '蓝图材料的物品不存在', { blueprint: key, activity, type: typeId });
        }
      }
      for (const product of Object.values(products)) {
        const typeId = product?.type_id;
        if (typeId == null) hit('blueprint-product-no-type', 'error', '蓝图产物缺少 type_id', { blueprint: key, activity });
        else if (!typeIds.has(String(typeId))) {
          hit('blueprint-product-missing', 'error', '蓝图产物的物品不存在', { blueprint: key, activity, type: typeId });
        }
      }
    }
  });

  /* ---------------------------------------------------------------- skills */

  const skillIds = new Set();
  const skillRefs = [];
  onPhase('skills.json');
  await scan('skills.json', (key, value) => {
    skillIds.add(key);
    if (!typeIds.has(key)) hit('skill-not-a-type', 'error', '技能 id 不在 types 中', key);
    for (const required of Object.keys(value?.required_skills ?? {})) skillRefs.push([key, required]);
  });
  for (const [skill, required] of skillRefs) {
    if (!typeIds.has(String(required))) {
      hit('skill-requirement-missing', 'error', '技能的前置技能不存在', { skill, required });
    }
  }

  /* ------------------------------------------------------------ space map */

  const regionIds = new Set();
  onPhase('regions.json');
  await scan('regions.json', (key, value) => {
    regionIds.add(key);
    const declared = value?.region_id;
    if (declared != null && String(declared) !== key) {
      hit('id-mismatch', 'error', '表内 id 与键不一致', `regions.json#${key} -> ${declared}`);
    }
  });

  const systemIds = new Set();
  const systemConstellationRefs = [];
  onPhase('solar_systems.json');
  await scan('solar_systems.json', (key, value) => {
    systemIds.add(key);
    const constellationId = value?.constellation_id;
    if (constellationId == null) hit('system-no-constellation', 'error', '星系缺少星座', key);
    else systemConstellationRefs.push([key, constellationId]);
  });

  const constellationIds = new Set();
  const constellationSystemRefs = [];
  onPhase('constellations.json');
  await scan('constellations.json', (key, value) => {
    constellationIds.add(key);
    const regionId = value?.region_id;
    if (regionId == null) hit('constellation-no-region', 'error', '星座缺少星域', key);
    else if (!regionIds.has(String(regionId))) {
      hit('constellation-region-missing', 'error', '星座的星域不存在', { constellation: key, region: regionId });
    }
    for (const systemId of value?.solar_system_ids ?? []) constellationSystemRefs.push([key, systemId]);
  });

  const systemConstellation = new Map();
  for (const [system, constellation] of systemConstellationRefs) {
    systemConstellation.set(system, constellation);
    if (!constellationIds.has(String(constellation))) {
      hit('system-constellation-missing', 'error', '星系的星座不存在', { system, constellation });
    }
  }
  for (const [constellation, system] of constellationSystemRefs) {
    if (!systemIds.has(String(system))) {
      hit('constellation-system-missing', 'error', '星座引用的星系不存在', { constellation, system });
      continue;
    }
    const owner = systemConstellation.get(String(system));
    if (owner !== undefined && String(owner) !== String(constellation)) {
      hit('system-constellation-mismatch', 'warn', '星系与星座的双向引用不一致', {
        system,
        constellation,
        systemConstellation: owner,
      });
    }
  }

  /* ------------------------------------------------------------- stargates */

  const stargateIds = new Set();
  const stargateRefs = [];
  onPhase('stargates.json');
  await scan('stargates.json', (key, value) => {
    stargateIds.add(key);
    const systemId = value?.solar_system_id;
    if (systemId == null) hit('stargate-no-system', 'error', '星门缺少星系', key);
    else if (!systemIds.has(String(systemId))) {
      hit('stargate-system-missing', 'error', '星门所在星系不存在', { stargate: key, system: systemId });
    }
    const destination = value?.destination;
    if (!destination) {
      hit('stargate-no-destination', 'error', '星门缺少目的地', key);
      return;
    }
    if (!systemIds.has(String(destination.solar_system_id))) {
      hit('stargate-destination-missing', 'error', '星门目的地星系不存在', {
        stargate: key,
        system: destination.solar_system_id,
      });
    }
    stargateRefs.push([key, destination.stargate_id]);
  });
  for (const [stargate, destination] of stargateRefs) {
    if (destination != null && !stargateIds.has(String(destination))) {
      hit('stargate-link-missing', 'error', '星门对向星门不存在', { stargate, destination });
    }
  }

  /* -------------------------------------------------------------- stations */

  const operationIds = new Set();
  onPhase('station_operations.json');
  await scan('station_operations.json', (key, value) => {
    operationIds.add(key);
    const declared = value?.operation_id;
    if (declared != null && String(declared) !== key) {
      hit('id-mismatch', 'error', '表内 id 与键不一致', `station_operations.json#${key} -> ${declared}`);
    }
  });

  onPhase('station_services.json');
  await scan('station_services.json', () => {}, { parse: false });

  const corporationIds = new Set();
  onPhase('npc_corporations.json');
  await scan('npc_corporations.json', (key, value) => {
    corporationIds.add(key);
    const corporationId = value?.corporation_id;
    if (corporationId != null && String(corporationId) !== key) {
      hit('id-mismatch', 'error', '表内 id 与键不一致', `npc_corporations.json#${key} -> ${corporationId}`);
    }
  });

  const stationIds = new Set();
  onPhase('npc_stations.json');
  await scan('npc_stations.json', (key, value) => {
    stationIds.add(key);
    const systemId = value?.solar_system_id;
    if (systemId != null && !systemIds.has(String(systemId))) {
      hit('station-system-missing', 'error', 'NPC 空间站所在星系不存在', { station: key, system: systemId });
    }
    const operationId = value?.operation_id;
    if (operationId != null && !operationIds.has(String(operationId))) {
      hit('station-operation-missing', 'warn', 'NPC 空间站的经营类型不存在', { station: key, operation: operationId });
    }
    const ownerId = value?.owner_id;
    if (ownerId != null && corporationIds.size > 0 && !corporationIds.has(String(ownerId))) {
      hit('station-owner-missing', 'warn', 'NPC 空间站的所有者军团不存在', { station: key, owner: ownerId });
    }
  });

  /* ------------------------------------------------------- industry tables */

  const schematicIds = new Set();
  onPhase('schematics.json');
  await scan('schematics.json', (key, value) => {
    schematicIds.add(key);
    for (const material of Object.values(value?.materials ?? {})) {
      const typeId = material?.type_id;
      if (typeId != null && !typeIds.has(String(typeId))) {
        hit('schematic-material-missing', 'error', '行星工业材料不存在', { schematic: key, type: typeId });
      }
    }
  });

  const mutaplasmidIds = new Set();
  onPhase('mutaplasmids.json');
  await scan('mutaplasmids.json', (key, value) => {
    mutaplasmidIds.add(key);
    if (!typeIds.has(key)) hit('mutaplasmid-not-a-type', 'error', '突变质体 id 不在 types 中', key);
    for (const mapping of Object.values(value?.type_mappings ?? {})) {
      const result = mapping?.resulting_type_id;
      if (result != null && !typeIds.has(String(result))) {
        hit('mutaplasmid-result-missing', 'error', '突变质体产物不存在', { mutaplasmid: key, type: result });
      }
      for (const applicable of mapping?.applicable_type_ids ?? []) {
        if (!typeIds.has(String(applicable))) {
          hit('mutaplasmid-applicable-missing', 'warn', '突变质体适用物品不存在', { mutaplasmid: key, type: applicable });
        }
      }
    }
  });

  /* --------------------------------------------------------- dogma / units */

  const dogmaAttributeIds = new Set();
  onPhase('dogma_attributes.json');
  await scan('dogma_attributes.json', (key, value) => {
    dogmaAttributeIds.add(key);
    const declared = value?.attribute_id;
    if (declared != null && String(declared) !== key) {
      hit('id-mismatch', 'error', '表内 id 与键不一致', `dogma_attributes.json#${key} -> ${declared}`);
    }
  });

  for (const member of [
    'dogma_effects.json',
    'agent_types.json',
    'npc_corporation_divisions.json',
    'units.json',
    'icons.json',
    'meta_groups.json',
    'type_materials.json',
    'type_bonus.json',
    'masteries.json',
    'type_dogma.json',
  ]) {
    onPhase(member);
    await scan(member, () => {}, { parse: false });
  }

  /* ------------------------------------------------------- celestial bodies */

  for (const member of ['npc_characters.json', 'moons.json', 'planets.json', 'asteroid_belts.json', 'stars.json']) {
    const deep = cfg.deepChecks || !HEAVY_MEMBERS.has(member);
    onPhase(member);
    await scan(
      member,
      (key, value) => {
        if (!value) return;
        const systemId = value.solar_system_id;
        if (systemId != null && !systemIds.has(String(systemId))) {
          hit('celestial-system-missing', 'warn', '天体所在星系不存在', { member, body: key, system: systemId });
        }
      },
      { parse: deep },
    );
  }

  /* ----------------------------------------------------------- id snapshot */

  const toSorted = (set) => [...set].sort(cmpId);
  ids.categories = toSorted(categoryIds);
  ids.groups = toSorted(groupIds);
  ids.market_groups = toSorted(marketGroupIds);
  ids.types = toSorted(typeIds);
  ids.blueprints = toSorted(blueprintIds);
  ids.skills = toSorted(skillIds);
  ids.regions = toSorted(regionIds);
  ids.constellations = toSorted(constellationIds);
  ids.solar_systems = toSorted(systemIds);
  ids.stargates = toSorted(stargateIds);
  ids.npc_stations = toSorted(stationIds);
  ids.schematics = toSorted(schematicIds);
  ids.npc_corporations = toSorted(corporationIds);
  ids.mutaplasmids = toSorted(mutaplasmidIds);
  ids.dogma_attributes = toSorted(dogmaAttributeIds);

  /* --------------------------------------------------------------- report */

  const rules = [...findings.values()].sort(
    (a, b) => (LEVEL_ORDER[a.level] ?? 9) - (LEVEL_ORDER[b.level] ?? 9) || b.count - a.count,
  );
  const summary = {
    errors: rules.filter((rule) => rule.level === 'error').reduce((sum, rule) => sum + rule.count, 0),
    warnings: rules.filter((rule) => rule.level === 'warn').reduce((sum, rule) => sum + rule.count, 0),
    infos: rules.filter((rule) => rule.level === 'info').reduce((sum, rule) => sum + rule.count, 0),
    records: Object.values(counts).reduce((sum, value) => sum + Math.max(0, value), 0),
    members: members.length,
  };

  const report = {
    schemaVersion: 1,
    kind: 'audit',
    id: null,
    title: null,
    source: 'self',
    createdAt: new Date().toISOString(),
    durationMs: Date.now() - startedAt,
    build: { version: build, release, buildTime },
    archive: archive ?? null,
    counts,
    members,
    rules,
    summary,
    extras: { publishedTypes, marketlessPublished, blueprintActivities: blueprintActivityCount },
    baseline: null,
  };

  report.id = `audit-${build ?? 'unknown'}-${report.createdAt.replace(/[-:]/g, '').replace(/\..*$/, 'Z')}`;
  report.title = `SDE build ${build ?? '?'} 校对`;

  return { report, ids };
}

/** Diff two id snapshots into added/removed counts and samples per collection. */
export function diffIds(previous, current, { sampleLimit = 50 } = {}) {
  const added = {};
  const removed = {};
  const addedIds = {};
  const removedIds = {};
  const keys = new Set([...Object.keys(previous ?? {}), ...Object.keys(current ?? {})]);
  for (const key of keys) {
    const before = new Set(previous?.[key] ?? []);
    const after = new Set(current?.[key] ?? []);
    const add = [...after].filter((id) => !before.has(id)).sort(cmpId);
    const remove = [...before].filter((id) => !after.has(id)).sort(cmpId);
    added[key] = add.length;
    removed[key] = remove.length;
    if (add.length) addedIds[key] = add.slice(0, sampleLimit);
    if (remove.length) removedIds[key] = remove.slice(0, sampleLimit);
  }
  return { added, removed, addedIds, removedIds };
}
