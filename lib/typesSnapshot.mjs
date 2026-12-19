/**
 * Durable artifacts derived from one SDE build.
 *
 * Three files per build, written together so a consumer never mixes versions:
 *   - `types-<build>.jsonl`      the whole types table, one record per line
 *   - `market-groups-<build>.json` the market group tree (roots + children)
 *   - `catalog-<build>.jsonl`     catalog-ready rows: published types that have a
 *                                 market group or are produced by a manufacturing
 *                                 blueprint, with the market group path resolved
 *
 * The projects keep only a derived market catalog, so "what appeared or
 * vanished this patch" cannot be answered from disk without these.
 */
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { finished } from 'node:stream/promises';

import { scanObjectFile } from './jsonScan.mjs';

export const SNAPSHOT_FIELDS = [
  'type_id',
  'name',
  'name_en',
  'name_zh',
  'group_id',
  'category_id',
  'published',
  'market_group_id',
  'icon_id',
  'volume',
  'meta_group_id',
  'meta_level',
];

export const CATALOG_FIELDS = [...SNAPSHOT_FIELDS, 'market_path', 'blueprint_product'];

function stamp() {
  return new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
}

export function snapshotPaths(stateDir, build) {
  const dir = path.join(stateDir, 'snapshots');
  return {
    dir,
    types: path.join(dir, `types-${build}.jsonl`),
    marketGroups: path.join(dir, `market-groups-${build}.json`),
    catalog: path.join(dir, `catalog-${build}.jsonl`),
    metaFile: path.join(dir, `types-${build}.meta.json`),
  };
}

function pickType(key, value) {
  const name = value?.name ?? {};
  const en = typeof name.en === 'string' ? name.en : '';
  return {
    type_id: Number(key),
    name: en,
    name_en: en,
    name_zh: typeof name.zh === 'string' ? name.zh : '',
    group_id: value?.group_id ?? null,
    category_id: value?.category_id ?? null,
    published: value?.published === true,
    market_group_id: value?.market_group_id ?? null,
    icon_id: value?.icon_id ?? null,
    volume: value?.volume ?? null,
    meta_group_id: value?.meta_group_id ?? null,
    meta_level: value?.meta_level ?? null,
  };
}

async function readJsonObject(file) {
  return JSON.parse(await readFile(file, 'utf8'));
}

/** Market group tree: `roots` plus every group with its children resolved. */
async function writeMarketGroups(source, target) {
  const raw = await readJsonObject(source);
  const groups = {};
  const children = {};
  for (const [id, value] of Object.entries(raw)) {
    const name = value?.name ?? {};
    groups[id] = {
      id: Number(id),
      name_en: typeof name.en === 'string' ? name.en : '',
      name_zh: typeof name.zh === 'string' ? name.zh : '',
      parent_id: value?.parent_group_id ?? null,
      icon_id: value?.icon_id ?? null,
      children: [],
    };
    if (value?.parent_group_id != null) {
      const parent = String(value.parent_group_id);
      (children[parent] ??= []).push(Number(id));
    }
  }
  const roots = [];
  for (const [id, value] of Object.entries(raw)) {
    if (value?.parent_group_id == null) {
      roots.push(Number(id));
      continue;
    }
    const parent = String(value.parent_group_id);
    if (!groups[parent]) roots.push(Number(id)); // orphan: treat as a root, don't lose it
  }
  for (const [parent, list] of Object.entries(children)) {
    if (groups[parent]) groups[parent].children = list.sort((a, b) => a - b);
  }
  const tree = {
    schemaVersion: 1,
    kind: 'market-groups',
    count: Object.keys(groups).length,
    roots: roots.sort((a, b) => a - b),
    groups,
  };
  const tmp = `${target}.part`;
  await writeFile(tmp, `${JSON.stringify(tree)}\n`, 'utf8');
  await rename(tmp, target);
  return { count: tree.count, roots: tree.roots.length, tree };
}

/**
 * Type ids produced by a blueprint's manufacturing activity.
 *
 * The projects' `market_catalog` is `published ∧ (market group ∨ 生产库)`, and
 * their production library is the manufacturing output set — invention,
 * reaction and copying products are not in it. Counting every activity would
 * overstate the catalog by ~1k rows.
 */
async function readManufacturingProducts(source, onPhase = () => {}) {
  const products = new Set();
  onPhase('扫描蓝图产物');
  let blueprints = 0;
  await scanObjectFile(source, (_key, value) => {
    blueprints += 1;
    for (const [activity, spec] of Object.entries(value?.activities ?? {})) {
      if (activity !== 'manufacturing') continue;
      for (const product of Object.values(spec?.products ?? {})) {
        const typeId = product?.type_id;
        if (typeId != null) products.add(String(typeId));
      }
    }
  });
  return { products, blueprints };
}

async function writeTypesAndCatalog({ source, typesTarget, catalogTarget, productIds, marketPaths, onPhase }) {
  const typesPart = `${typesTarget}.part`;
  const catalogPart = `${catalogTarget}.part`;
  const typesOut = createWriteStream(typesPart, { encoding: 'utf8' });
  const catalogOut = createWriteStream(catalogPart, { encoding: 'utf8' });
  const hashes = { types: createHash('sha256'), catalog: createHash('sha256') };
  const counts = { types: 0, published: 0, publishedWithMarketGroup: 0, catalog: 0 };

  try {
    await scanObjectFile(source, (key, value) => {
      const record = pickType(key, value);
      const line = `${JSON.stringify(record)}\n`;
      hashes.types.update(line);
      typesOut.write(line);
      counts.types += 1;

      if (record.published) {
        counts.published += 1;
        if (record.market_group_id != null) counts.publishedWithMarketGroup += 1;
      }

      const blueprintProduct = productIds.has(String(record.type_id));
      if (record.published && (record.market_group_id != null || blueprintProduct)) {
        const catalogRecord = {
          ...record,
          market_path: record.market_group_id != null ? marketPaths.get(String(record.market_group_id)) ?? [] : [],
          blueprint_product: blueprintProduct,
        };
        const catalogLine = `${JSON.stringify(catalogRecord)}\n`;
        hashes.catalog.update(catalogLine);
        catalogOut.write(catalogLine);
        counts.catalog += 1;
      }
    });
    typesOut.end();
    catalogOut.end();
    await Promise.all([finished(typesOut), finished(catalogOut)]);
  } catch (err) {
    typesOut.destroy();
    catalogOut.destroy();
    await rm(typesPart, { force: true });
    await rm(catalogPart, { force: true });
    throw err;
  }

  if (counts.types === 0) {
    await rm(typesPart, { force: true });
    await rm(catalogPart, { force: true });
    throw new Error('types.json 没有记录，未生成快照');
  }
  await rename(typesPart, typesTarget);
  await rename(catalogPart, catalogTarget);
  const [typesInfo, catalogInfo] = await Promise.all([stat(typesTarget), stat(catalogTarget)]);
  return {
    counts,
    types: { file: typesTarget, bytes: typesInfo.size, sha256: hashes.types.digest('hex') },
    catalog: { file: catalogTarget, bytes: catalogInfo.size, sha256: hashes.catalog.digest('hex') },
  };
}

function marketPathsFromTree(tree) {
  const paths = new Map();
  const walk = (id, trail) => {
    const group = tree.groups[String(id)];
    if (!group) return;
    const next = [...trail, Number(id)];
    paths.set(String(id), next);
    for (const child of group.children ?? []) walk(child, next);
  };
  for (const root of tree.roots) walk(root, []);
  return paths;
}

/** Build all three artifacts for one build from an unpacked snapshot. */
export async function writeBuildArtifacts({ dir, stateDir, build, release, buildTime, onPhase = () => {} }) {
  const typesSource = path.join(dir, 'types.json');
  const groupsSource = path.join(dir, 'market_groups.json');
  const blueprintsSource = path.join(dir, 'blueprints.json');
  for (const [label, file] of [
    ['types.json', typesSource],
    ['market_groups.json', groupsSource],
    ['blueprints.json', blueprintsSource],
  ]) {
    if (!existsSync(file)) throw new Error(`${label} 不存在：${file}`);
  }

  const paths = snapshotPaths(stateDir, build);
  await mkdir(paths.dir, { recursive: true });

  onPhase('生成市场分类树');
  const marketGroupStats = await writeMarketGroups(groupsSource, paths.marketGroups);
  const marketPaths = marketPathsFromTree(marketGroupStats.tree);

  const { products, blueprints } = await readManufacturingProducts(blueprintsSource, onPhase);
  onPhase('生成 types 快照与 catalog');
  const written = await writeTypesAndCatalog({
    source: typesSource,
    typesTarget: paths.types,
    catalogTarget: paths.catalog,
    productIds: products,
    marketPaths,
    onPhase,
  });

  const meta = {
    schemaVersion: 2,
    kind: 'types-snapshot',
    build,
    release: release ?? null,
    buildTime: buildTime ?? null,
    generatedAt: new Date().toISOString(),
    file: path.relative(stateDir, written.types.file).replace(/\\/g, '/'),
    records: written.counts.types,
    published: written.counts.published,
    publishedWithMarketGroup: written.counts.publishedWithMarketGroup,
    bytes: written.types.bytes,
    sha256: written.types.sha256,
    fields: SNAPSHOT_FIELDS,
    catalogFields: CATALOG_FIELDS,
    artifacts: {
      types: { file: path.relative(stateDir, written.types.file).replace(/\\/g, '/'), records: written.counts.types, bytes: written.types.bytes, sha256: written.types.sha256 },
      marketGroups: {
        file: path.relative(stateDir, paths.marketGroups).replace(/\\/g, '/'),
        count: marketGroupStats.count,
        roots: marketGroupStats.roots,
        bytes: (await stat(paths.marketGroups)).size,
      },
      catalog: {
        file: path.relative(stateDir, written.catalog.file).replace(/\\/g, '/'),
        records: written.counts.catalog,
        bytes: written.catalog.bytes,
        sha256: written.catalog.sha256,
      },
    },
    blueprints,
  };
  const metaPart = `${paths.metaFile}.part`;
  await writeFile(metaPart, `${JSON.stringify(meta, null, 2)}\n`, 'utf8');
  await rename(metaPart, paths.metaFile);
  return { meta, paths };
}

/* ------------------------------------------------------------------ diffing */

async function readSnapshot(file) {
  const map = new Map();
  const reader = createInterface({ input: createReadStream(file, 'utf8'), crlfDelay: Infinity });
  for await (const line of reader) {
    const text = line.trim();
    if (!text) continue;
    const record = JSON.parse(text);
    map.set(record.type_id, record);
  }
  return map;
}

const DIFF_FIELDS = [
  'name',
  'name_zh',
  'group_id',
  'category_id',
  'published',
  'market_group_id',
  'icon_id',
  'volume',
  'meta_group_id',
  'meta_level',
];

/**
 * Field-level diff between two snapshots. `added` / `removed` keep capped
 * record lists; `changed` counts each field that moved and keeps samples.
 */
export async function diffTypesSnapshots(fromFile, toFile, { sampleLimit = 100, listLimit = 500 } = {}) {
  const before = await readSnapshot(fromFile);
  const after = await readSnapshot(toFile);

  const added = [];
  const removed = [];
  const changed = {};
  const nonComparable = new Set();
  let addedCount = 0;
  let removedCount = 0;
  let changedRecords = 0;

  for (const [typeId, record] of after) {
    const previous = before.get(typeId);
    if (!previous) {
      addedCount += 1;
      if (added.length < listLimit) added.push(record);
      continue;
    }
    let touched = false;
    for (const field of DIFF_FIELDS) {
      // A snapshot written before the field existed cannot say "unchanged", only
      // "unknown"; counting it as a change would mark every type as changed.
      if (!(field in previous)) {
        nonComparable.add(field);
        continue;
      }
      const from = previous[field];
      const to = record[field];
      if (from === to) continue;
      touched = true;
      const bucket = (changed[field] ??= { count: 0, samples: [] });
      bucket.count += 1;
      if (bucket.samples.length < sampleLimit) {
        bucket.samples.push({ type_id: typeId, name: record.name, from, to });
      }
    }
    if (touched) changedRecords += 1;
  }

  for (const [typeId, record] of before) {
    if (!after.has(typeId)) {
      removedCount += 1;
      if (removed.length < listLimit) removed.push(record);
    }
  }

  return {
    counts: {
      before: before.size,
      after: after.size,
      added: addedCount,
      removed: removedCount,
      changed: changedRecords,
    },
    nonComparableFields: [...nonComparable],
    added,
    removed,
    changed,
  };
}

export function typesDiffReportId(fromBuild, toBuild) {
  return `types-diff-${fromBuild}-${toBuild}-${stamp()}`;
}
