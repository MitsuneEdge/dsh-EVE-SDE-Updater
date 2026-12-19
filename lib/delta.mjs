/**
 * What actually changed between two SDE builds.
 *
 * The audit reports already record a sha256 per archive member, and the types
 * snapshots keep one compact line per type. Together they answer "what is new"
 * far more cheaply than diffing 257 MB of JSON, which is what every generator
 * in the consuming projects does today: rebuild (`rebuild_all.py`) reparses the
 * whole `types.json` for each step and rewrites every artifact, even when a
 * build only renames two thousand rows.
 *
 * The manifest this module writes is the input of an incremental update:
 *
 *   {
 *     from: { build, release }, to: { build, release },
 *     tables: [ { name, changed, reason, before, after } ],
 *     changedTables: ['types.json', 'blueprints.json', ...],
 *     types: { added: [full new records], removed: [ids],
 *              changed: { name_zh: [ids], name: [ids], ... } },
 *     summary: { tables, typesAdded, typesRemoved, typesChanged, fields }
 *   }
 *
 * `types.json` never carries a sha256 (it is too large), so a record-count
 * difference alone would miss it; the snapshot diff is authoritative there.
 */
import { existsSync } from 'node:fs';
import { createWriteStream } from 'node:fs';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { scanObjectFile } from './jsonScan.mjs';

export const SNAPSHOT_FIELDS = [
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

async function readJsonl(file, onRecord) {
  const text = await readFile(file, 'utf8');
  let start = 0;
  for (let i = 0; i <= text.length; i += 1) {
    if (i !== text.length && text[i] !== '\n') continue;
    if (i > start) {
      const line = text.slice(start, i);
      if (line.trim()) onRecord(JSON.parse(line));
    }
    start = i + 1;
  }
}

export function snapshotPath(stateDir, build) {
  return path.join(stateDir, 'snapshots', `types-${build}.jsonl`);
}

export function deltaId(from, to) {
  return `delta-${from}-${to}`;
}

export function deltaPath(stateDir, from, to) {
  return path.join(stateDir, 'deltas', `${deltaId(from, to)}.json`);
}

/** Full SDE rows for the changed ids, one JSON object per line. */
export function rowsPath(stateDir, from, to) {
  return path.join(stateDir, 'deltas', `${deltaId(from, to)}.rows.jsonl`);
}

/**
 * Collect the full SDE record of every changed type.
 *
 * The compact snapshots only keep twelve fields; a generator rewriting a row
 * needs the whole record (packaged_volume, description, dogma, …). Streaming
 * them out of the unpacked `types.json` costs one pass, and saves every
 * consumer from parsing 257 MB themselves.
 */
export async function collectTypeRows({ typesFile, ids, target, cap = 50000 }) {
  const wanted = new Set(ids.map(String));
  if (wanted.size === 0) {
    await writeFile(target, '', 'utf8');
    return { rows: 0, bytes: 0, skipped: 0 };
  }
  if (wanted.size > cap) {
    // A rebuild-sized change is not an incremental update; say so instead of
    // writing a manifest nobody should apply.
    return { rows: 0, bytes: 0, skipped: wanted.size, tooMany: true };
  }
  const out = createWriteStream(target, { encoding: 'utf8' });
  let rows = 0;
  let bytes = 0;
  try {
    await scanObjectFile(typesFile, (key, value) => {
      if (!wanted.has(String(key))) return;
      const line = `${JSON.stringify({ type_id: Number(key), ...value })}\n`;
      out.write(line);
      rows += 1;
      bytes += Buffer.byteLength(line);
      wanted.delete(String(key));
    });
  } finally {
    await new Promise((resolve, reject) => {
      out.on('error', reject);
      out.end(resolve);
    });
  }
  return { rows, bytes, skipped: wanted.size };
}

/** Newest audit report for a build, or null when that build was never audited. */
export async function latestAudit(reportsDir, build) {
  let names = [];
  try {
    names = await readdir(reportsDir);
  } catch {
    return null;
  }
  const candidates = names
    .filter((name) => name.startsWith(`audit-${build}-`) && name.endsWith('.json'))
    .sort()
    .reverse();
  for (const name of candidates) {
    try {
      return JSON.parse(await readFile(path.join(reportsDir, name), 'utf8'));
    } catch {
      /* try the next one */
    }
  }
  return null;
}

function memberMap(report) {
  const out = new Map();
  for (const member of report?.members ?? []) out.set(member.name, member);
  return out;
}

/**
 * Compare the archive member lists of two builds.
 *
 * A member changed when its sha256 differs. When either side lacks a hash
 * (large members skipped by the auditor) fall back to the record count, and
 * flag that the comparison is coarse so callers can treat it accordingly.
 */
export function diffMembers(fromReport, toReport) {
  const before = memberMap(fromReport);
  const after = memberMap(toReport);
  const names = [...new Set([...before.keys(), ...after.keys()])].sort();
  const tables = [];
  for (const name of names) {
    const a = before.get(name);
    const b = after.get(name);
    if (!a || !b) {
      tables.push({ name, changed: true, reason: a ? 'removed' : 'added', before: a?.records ?? null, after: b?.records ?? null });
      continue;
    }
    if (a.sha256 && b.sha256) {
      if (a.sha256 !== b.sha256) {
        tables.push({ name, changed: true, reason: 'sha256', before: a.records ?? null, after: b.records ?? null });
      }
      continue;
    }
    if (a.records !== b.records) {
      tables.push({ name, changed: true, reason: 'records', before: a.records ?? null, after: b.records ?? null });
    } else {
      // No hash on either side and the same record count: the member may still
      // have changed in place. Report it as unverified instead of "unchanged".
      tables.push({ name, changed: null, reason: 'no-hash', before: a.records ?? null, after: b.records ?? null });
    }
  }
  return tables;
}

/** Field-level diff of two types snapshots, ids only (no samples, no cap). */
export async function diffTypesSnapshotsFull(fromFile, toFile) {
  const from = new Map();
  await readJsonl(fromFile, (record) => from.set(String(record.type_id), record));
  const added = [];
  const changed = {};
  const seen = new Set();
  let common = 0;
  await readJsonl(toFile, (record) => {
    const id = String(record.type_id);
    seen.add(id);
    const old = from.get(id);
    if (!old) {
      added.push(record);
      return;
    }
    common += 1;
    for (const field of SNAPSHOT_FIELDS) {
      // A field the older snapshot never stored (schema growth) is not a change.
      if (!(field in old)) continue;
      if (old[field] === record[field]) continue;
      (changed[field] ??= []).push(Number(id));
    }
  });
  const removed = [...from.keys()].filter((id) => !seen.has(id)).map(Number);
  const changedCount = new Set(Object.values(changed).flat()).size;
  return { added, removed, changed, before: from.size, after: seen.size, common, changedCount };
}

/**
 * Build (and, unless `write` is false, store) the delta manifest between two
 * builds. Throws when either types snapshot is missing: without them there is
 * no way to tell what changed inside `types.json`.
 */
export async function computeDelta({ stateDir, reportsDir, from, to, write = true, typesFile = null, includeRows = true }) {
  const fromFile = snapshotPath(stateDir, from);
  const toFile = snapshotPath(stateDir, to);
  if (!existsSync(fromFile)) throw new Error(`缺少 build ${from} 的 types 快照：${fromFile}`);
  if (!existsSync(toFile)) throw new Error(`缺少 build ${to} 的 types 快照：${toFile}`);

  const types = await diffTypesSnapshotsFull(fromFile, toFile);
  const [fromAudit, toAudit] = await Promise.all([
    latestAudit(reportsDir, from),
    latestAudit(reportsDir, to),
  ]);
  const tables = diffMembers(fromAudit, toAudit);
  if (types.added.length || types.removed.length || types.changedCount) {
    const existing = tables.find((table) => table.name === 'types.json');
    if (existing) {
      existing.changed = true;
      existing.reason = 'types-diff';
      existing.before = types.before;
      existing.after = types.after;
    } else {
      tables.push({ name: 'types.json', changed: true, reason: 'types-diff', before: types.before, after: types.after });
    }
  }

  const manifest = {
    schemaVersion: 1,
    kind: 'sde-delta',
    id: deltaId(from, to),
    from: { build: Number(from), release: fromAudit?.build?.release ?? null },
    to: { build: Number(to), release: toAudit?.build?.release ?? null },
    generatedAt: new Date().toISOString(),
    tables,
    changedTables: tables.filter((table) => table.changed === true).map((table) => table.name),
    unverifiedTables: tables.filter((table) => table.changed === null).map((table) => table.name),
    types: {
      added: types.added,
      removed: types.removed,
      changed: types.changed,
    },
    rows: null,
    summary: {
      tables: tables.filter((table) => table.changed === true).length,
      unverifiedTables: tables.filter((table) => table.changed === null).length,
      typesAdded: types.added.length,
      typesRemoved: types.removed.length,
      typesChanged: types.changedCount,
      fields: Object.keys(types.changed).sort(),
      before: types.before,
      after: types.after,
    },
  };

  const file = deltaPath(stateDir, from, to);
  if (write) await mkdir(path.dirname(file), { recursive: true });

  if (write && includeRows && typesFile) {
    const touched = [...new Set([
      ...types.added.map((record) => record.type_id),
      ...Object.values(types.changed).flat(),
    ])];
    const rowsFile = rowsPath(stateDir, from, to);
    const collected = await collectTypeRows({ typesFile, ids: touched, target: rowsFile });
    manifest.rows = {
      file: path.relative(stateDir, rowsFile).replace(/\\/g, '/'),
      ids: collected.rows,
      bytes: collected.bytes,
      tooMany: collected.tooMany === true ? collected.skipped : 0,
    };
    manifest.summary.rows = collected.rows;
  }

  if (write) {
    await writeFile(file, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  }
  return { manifest, file };
}
