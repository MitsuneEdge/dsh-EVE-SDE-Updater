/**
 * On-disk state: the unpack cache, the last upstream reading, baselines and
 * audits, and audits imported from another conversation.
 *
 * Everything lives under `stateDir` so the plugin package stays read-only at
 * runtime and the user can delete the whole directory safely.
 */
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

async function exists(target) {
  try {
    await stat(target);
    return true;
  } catch {
    return false;
  }
}

export class Store {
  constructor(cfg) {
    this.cfg = cfg;
    this.dir = cfg.stateDir;
    this.reportsDir = path.join(this.dir, 'reports');
    this.indexFile = path.join(this.reportsDir, 'index.json');
  }

  async init() {
    await mkdir(this.reportsDir, { recursive: true });
  }

  file(name) {
    return path.join(this.dir, name);
  }

  async readJson(name, fallback = null) {
    const target = this.file(name);
    try {
      return JSON.parse(await readFile(target, 'utf8'));
    } catch {
      return fallback;
    }
  }

  async writeJson(name, value) {
    const target = this.file(name);
    await mkdir(path.dirname(target), { recursive: true });
    const tmp = `${target}.${process.pid}.tmp`;
    await writeFile(tmp, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
    await rename(tmp, target);
  }

  async removeJson(name) {
    await rm(this.file(name), { force: true });
  }

  /* ---------------------------------------------------------------- reports */

  /**
   * The index is a cache of the report files, never the source of truth: a
   * hand-edited or damaged index is rebuilt from `reports/*.json` instead of
   * hiding reports that are still on disk.
   */
  async listReports() {
    const stored = await this.readJson(path.join('reports', 'index.json'), null);
    const index = Array.isArray(stored) ? stored : null;
    let files = [];
    try {
      files = await readdir(this.reportsDir);
    } catch {
      files = [];
    }
    const ids = files.filter((name) => name.endsWith('.json') && name !== 'index.json').map((name) => name.slice(0, -5));
    const known = new Set((index ?? []).map((entry) => entry.id));
    const missing = ids.filter((id) => !known.has(id));
    const stale = (index ?? []).filter((entry) => !ids.includes(entry.id));
    if (index === null || missing.length > 0 || stale.length > 0) {
      const rebuilt = [];
      for (const id of ids) {
        const report = await this.readJson(path.join('reports', `${id}.json`), null);
        if (!report) continue;
        rebuilt.push({
          id: report.id ?? id,
          kind: report.kind ?? null,
          title: report.title ?? null,
          source: report.source ?? null,
          createdAt: report.createdAt ?? null,
          build: report.build ?? null,
          summary: report.summary ?? null,
        });
      }
      rebuilt.sort((a, b) => String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')));
      await this.writeJson(path.join('reports', 'index.json'), rebuilt);
      return rebuilt;
    }
    return index;
  }

  async readReport(id) {
    if (!/^[A-Za-z0-9._-]+$/.test(id)) throw new Error(`invalid report id: ${id}`);
    return await this.readJson(path.join('reports', `${id}.json`), null);
  }

  async saveReport(report) {
    await this.writeJson(path.join('reports', `${report.id}.json`), report);
    const index = await this.listReports();
    const entry = {
      id: report.id,
      kind: report.kind,
      title: report.title ?? null,
      source: report.source ?? null,
      createdAt: report.createdAt,
      build: report.build ?? null,
      summary: report.summary ?? null,
    };
    const next = [entry, ...index.filter((item) => item.id !== report.id)];
    const keep = Math.max(1, this.cfg.reportsKeep);
    const kept = next.slice(0, keep);
    const dropped = next.slice(keep);
    for (const item of dropped) await rm(path.join(this.reportsDir, `${item.id}.json`), { force: true });
    await this.writeJson(path.join('reports', 'index.json'), kept);
    return entry;
  }

  async reportCount() {
    try {
      return (await readdir(this.reportsDir)).filter((name) => name.endsWith('.json') && name !== 'index.json').length;
    } catch {
      return 0;
    }
  }

  /* ------------------------------------------------------------- baselines */

  async readBaseline() {
    return await this.readJson('baseline.json', null);
  }

  async writeBaseline(baseline) {
    const previous = await this.readBaseline();
    if (previous) await this.writeJson('baseline.prev.json', previous);
    await this.writeJson('baseline.json', baseline);
  }

  /* --------------------------------------------------------------- upstream */

  async readUpstreamCheck() {
    return await this.readJson('upstream.json', null);
  }

  async writeUpstreamCheck(value) {
    await this.writeJson('upstream.json', value);
  }

  /* ------------------------------------------------------------------ cache */

  async ensureDir(target) {
    await mkdir(target, { recursive: true });
    return target;
  }

  async dirExists(target) {
    return await exists(target);
  }

  async directorySize(target) {
    let total = 0;
    let names;
    try {
      names = await readdir(target, { withFileTypes: true });
    } catch {
      return 0;
    }
    for (const entry of names) {
      const child = path.join(target, entry.name);
      if (entry.isDirectory()) total += await this.directorySize(child);
      else {
        try {
          total += (await stat(child)).size;
        } catch {
          /* raced with a clean */
        }
      }
    }
    return total;
  }
}
