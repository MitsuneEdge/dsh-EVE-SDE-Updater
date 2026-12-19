/**
 * The Host side of the plugin: snapshot inspection, upstream checks, the
 * proofreading job, baselines, and reports. Both callers — the `eve_sde` agent
 * tool and the `/eve-sde/api` route behind the Web panel — go through these
 * methods, so the two paths cannot drift.
 */
import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { extractArchive } from './archive.mjs';
import { auditSde, diffIds, REQUIRED_MEMBERS } from './audit.mjs';
import { computeDelta, deltaId } from './delta.mjs';
import { adoptArchive as adoptSnapshotArchive, downloadSnapshot } from './fetchSnapshot.mjs';
import { writeBuildArtifacts, diffTypesSnapshots, typesDiffReportId } from './typesSnapshot.mjs';
import { evaluateSnapshot, fetchUpstream } from './upstream.mjs';
import { Store } from './store.mjs';

export const packageDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// No built-in project list: which artifacts to track is per-install
// configuration (the `projects` option), supplied by the profile patch.
const DEFAULT_PROJECTS = [];

function normalizeProjects(value) {
  if (!Array.isArray(value) || value.length === 0) return DEFAULT_PROJECTS;
  const out = [];
  for (const entry of value) {
    if (!entry || typeof entry !== 'object' || typeof entry.root !== 'string') continue;
    out.push({
      id: String(entry.id ?? out.length),
      name: String(entry.name ?? entry.id ?? entry.root),
      root: entry.root,
      // Where the project keeps its own copy, if it has one. Reported as a
      // divergence instead of being silently ignored.
      externalSde: entry.externalSde === null ? null : String(entry.externalSde ?? 'reference/sde'),
      artifacts: Array.isArray(entry.artifacts) ? entry.artifacts.map(String) : [],
    });
  }
  return out.length ? out : DEFAULT_PROJECTS;
}

export function resolveConfig(raw) {
  const input = raw && typeof raw === 'object' ? raw : {};
  const upstream = input.upstream && typeof input.upstream === 'object' ? input.upstream : {};
  const stateDir = input.stateDir ? path.resolve(String(input.stateDir)) : path.join(packageDir, 'state');
  return {
    sdeDir: input.sdeDir ? path.resolve(String(input.sdeDir)) : path.join(packageDir, 'sde'),
    archiveName: String(input.archiveName ?? 'reference-data-latest.tar.xz'),
    stateDir,
    cacheDir: input.cacheDir ? path.resolve(String(input.cacheDir)) : path.join(stateDir, 'cache'),
    apiPath: String(input.apiPath ?? '/eve-sde/api'),
    tarBinary: String(input.tarBinary ?? 'tar'),
    keepExtracted: input.keepExtracted !== false,
    deepChecks: input.deepChecks === true,
    reportsKeep: Number.isInteger(input.reportsKeep) ? Math.max(1, input.reportsKeep) : 20,
    upstream: {
      indexUrl: String(upstream.indexUrl ?? 'https://data.everef.net/reference-data/index.json'),
      officialUrl: String(
        upstream.officialUrl ?? 'https://developers.eveonline.com/static-data/tranquility/latest.jsonl',
      ),
      archiveUrl: String(upstream.archiveUrl ?? 'https://data.everef.net/reference-data/reference-data-latest.tar.xz'),
    },
    projects: normalizeProjects(input.projects),
  };
}

function stamp() {
  return new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
}

function iso(value) {
  if (!value) return null;
  try {
    return new Date(value).toISOString();
  } catch {
    return null;
  }
}

export class SdeGuard {
  constructor(cfg, runtime = {}) {
    this.cfg = cfg;
    this.store = new Store(cfg);
    this.runtime = runtime;
    this.job = null;
    this.jobPromise = null;
    this.lastCheck = null;
    this.download = null;
    this.logger = typeof runtime.logger === 'function' ? runtime.logger('eve-sde') : undefined;
    this.disposed = false;
  }

  async init() {
    await this.store.init();
    return this;
  }

  dispose() {
    this.disposed = true;
  }

  /* ------------------------------------------------------------- snapshot */

  async localMeta() {
    try {
      // A snapshot meta edited by another tool may carry a UTF-8 BOM.
      const text = await readFile(path.join(this.cfg.sdeDir, 'meta.json'), 'utf8');
      return JSON.parse(text.replace(/^\uFEFF/, ''));
    } catch {
      return null;
    }
  }

  cacheKey(meta, info) {
    if (meta?.sha256) return String(meta.sha256).slice(0, 16);
    if (meta?.etag) return String(meta.etag).slice(0, 16);
    if (info.exists) return `${info.size}-${Math.round(info.mtimeMs)}`;
    return 'missing';
  }

  /** The one unpacked SDE tree this plugin keeps, at a stable path. */
  extractedDir() {
    return path.join(this.cfg.cacheDir, 'sde');
  }

  /** One unpacked SDE only: drop every other directory under the cache root. */
  async pruneCache(keepDir) {
    let entries = [];
    try {
      entries = await readdir(this.cfg.cacheDir, { withFileTypes: true });
    } catch {
      return;
    }
    const keep = path.resolve(keepDir);
    for (const entry of entries) {
      const target = path.join(this.cfg.cacheDir, entry.name);
      if (path.resolve(target) === keep) continue;
      if (entry.isDirectory()) {
        await rm(target, { recursive: true, force: true });
        this.logger?.info?.(`removed stale unpacked SDE: ${entry.name}`);
      }
    }
  }

  async localSnapshot() {
    const archivePath = path.join(this.cfg.sdeDir, this.cfg.archiveName);
    let info = { exists: false, size: null, mtimeMs: null };
    try {
      const fileStat = await stat(archivePath);
      info = { exists: true, size: fileStat.size, mtimeMs: fileStat.mtimeMs, mtime: fileStat.mtime.toISOString() };
    } catch {
      /* missing archive is a reported state, not an error */
    }
    const meta = await this.localMeta();
    const key = this.cacheKey(meta, info);
    const dir = this.extractedDir();
    const markerPath = path.join(dir, '.complete');
    let cache = null;
    let cacheCurrent = false;
    if (info.exists && existsSync(markerPath)) {
      try {
        cache = JSON.parse(await readFile(markerPath, 'utf8'));
        cacheCurrent = cache?.key === key;
      } catch {
        cache = null;
      }
    }
    return {
      sdeDir: this.cfg.sdeDir,
      archiveName: this.cfg.archiveName,
      archivePath,
      archiveExists: info.exists,
      size: info.size ?? null,
      mtime: info.mtime ?? null,
      mtimeMs: info.mtimeMs ?? null,
      meta,
      cacheKey: key,
      cache,
      cacheCurrent,
      extractedDir: dir,
      memberCount: cache?.members?.length ?? null,
    };
  }

  async ensureExtracted({ onPhase = () => {} } = {}) {
    const local = await this.localSnapshot();
    if (!local.archiveExists) {
      throw new Error(`SDE 快照不存在：${local.archivePath}`);
    }
    const dir = this.extractedDir();
    const markerPath = path.join(dir, '.complete');
    if (local.cacheCurrent) {
      await this.pruneCache(dir);
      return { dir, key: local.cacheKey, cached: true, ...local.cache };
    }

    // Replace rather than add: a second unpacked tree would double ~700 MB and
    // leave two answers to "which SDE is on disk".
    await rm(dir, { recursive: true, force: true });
    await mkdir(dir, { recursive: true });
    onPhase(`解包 SDE 压缩包（${local.size ? (local.size / 1048576).toFixed(0) : '?'} MB）`);
    await extractArchive(this.cfg.tarBinary, local.archivePath, dir);
    const members = (await readdir(dir)).filter((name) => !name.startsWith('.')).sort();
    const marker = {
      key: local.cacheKey,
      build: local.meta?.sde_build ?? null,
      release: local.meta?.sde_release ?? null,
      archiveSize: local.size,
      archiveSha256: local.meta?.sha256 ?? null,
      extractedAt: new Date().toISOString(),
      members,
    };
    await writeFile(markerPath, `${JSON.stringify(marker, null, 2)}\n`, 'utf8');
    await this.pruneCache(dir);
    return { dir, key: local.cacheKey, cached: false, ...marker };
  }

  /* -------------------------------------------------------------- upstream */

  async checkUpdate({ persist = true } = {}) {
    const local = await this.localSnapshot();
    const upstream = await fetchUpstream(this.cfg, { localMeta: local.meta });
    const evaluation = evaluateSnapshot(local, upstream);
    const result = {
      checkedAt: upstream.checkedAt,
      upstream,
      evaluation,
      local: {
        build: local.meta?.sde_build ?? null,
        release: local.meta?.sde_release ?? null,
        etag: local.meta?.etag ?? null,
        sha256: local.meta?.sha256 ?? null,
        size: local.size ?? local.meta?.size ?? null,
        archiveExists: local.archiveExists,
      },
    };
    this.lastCheck = result;
    if (persist) await this.store.writeUpstreamCheck(result);
    return result;
  }

  /* --------------------------------------------------------------- acquire */

  /** Download the current upstream archive into this plugin's own `sde/`. */
  async fetchSnapshot({ force = false } = {}) {
    const local = await this.localSnapshot();
    const check = await this.checkUpdate();
    const expected = check.upstream?.file ?? null;
    const mirror = check.upstream?.mirror ?? null;
    const officialBuild = check.upstream?.official?.build ?? null;
    const localBuild = local.meta?.sde_build ?? null;

    // The mirror can still serve the previous archive while CCP already
    // published a newer build. Downloading then would silently replace the
    // snapshot with an older build, so refuse instead of "succeeding".
    if (!force && mirror?.build != null && officialBuild != null && mirror.build < officialBuild) {
      throw Object.assign(
        new Error(
          `镜像尚未重建：官方 build ${officialBuild}，镜像包内仍是 ${mirror.build}。` +
            `现在下载只会拿到旧包，旧快照保持不变；等镜像重建后再试（确需强制下载用 force）。`,
        ),
        { status: 409, code: 'waiting-for-mirror' },
      );
    }
    if (!force && expected?.etag && local.meta?.etag === expected.etag) {
      return { changed: false, meta: local.meta, reason: 'etag 未变，本地已是最新，未下载' };
    }
    if (!force && mirror?.build != null && String(mirror.build) === String(localBuild)) {
      return {
        changed: false,
        meta: local.meta,
        reason: `镜像与本地同为 build ${localBuild}，无需下载`,
      };
    }

    // The target is the official build when known, otherwise whatever the
    // mirror says it carries.
    const expectBuild = force ? null : officialBuild ?? mirror?.build ?? null;

    this.download = { received: 0, total: expected?.size ?? 0 };
    try {
      const result = await downloadSnapshot({
        url: this.cfg.upstream.archiveUrl,
        sdeDir: this.cfg.sdeDir,
        archiveName: this.cfg.archiveName,
        expected,
        expectBuild,
        tarBinary: this.cfg.tarBinary,
        onProgress: (received, total) => {
          this.download = { received, total };
        },
      });
      return {
        changed: true,
        previousBuild: localBuild,
        expectedBuild: expectBuild,
        ...result,
      };
    } finally {
      this.download = null;
    }
  }

  /** Copy a build fetched elsewhere into this plugin's own `sde/`. */
  async adoptArchive({ path: sourcePath, expectBuild = null } = {}) {
    if (!sourcePath) throw new Error('缺少来源路径（path）');
    if (!existsSync(sourcePath)) throw new Error(`来源文件不存在：${sourcePath}`);
    const local = await this.localSnapshot();
    const result = await adoptSnapshotArchive({
      sourcePath,
      sdeDir: this.cfg.sdeDir,
      archiveName: this.cfg.archiveName,
      tarBinary: this.cfg.tarBinary,
      expectBuild: expectBuild == null ? null : Number(expectBuild),
    });
    return { changed: true, previousBuild: local.meta?.sde_build ?? null, ...result };
  }

  /* ----------------------------------------------------------------- audit */

  get auditState() {
    if (!this.job) return null;
    const { id, status, phase, startedAt, finishedAt, error, warning, reportId, summary, saveAsBaseline } = this.job;
    return { id, status, phase, startedAt, finishedAt, error, warning, reportId, summary, saveAsBaseline };
  }

  startAudit({ saveAsBaseline = false } = {}) {
    if (this.job && this.job.status === 'running') return this.auditState;
    const job = {
      id: `audit-${Date.now()}`,
      status: 'running',
      phase: '准备',
      startedAt: new Date().toISOString(),
      finishedAt: null,
      error: null,
      reportId: null,
      summary: null,
      warning: null,
      saveAsBaseline,
    };
    this.job = job;
    const promise = this.runAudit(job);
    promise.catch(() => {
      /* surfaced through job.error and the awaiting caller */
    });
    this.jobPromise = promise;
    return this.auditState;
  }

  async runAudit(job) {
    try {
      const onPhase = (phase) => {
        if (this.disposed) throw new Error('plugin unloaded');
        job.phase = phase;
      };
      const local = await this.localSnapshot();
      const extraction = await this.ensureExtracted({ onPhase });

      const baseline = await this.store.readBaseline();
      onPhase('扫描成员文件');
      const { report, ids } = await auditSde({
        dir: extraction.dir,
        cfg: this.cfg,
        archive: {
          name: this.cfg.archiveName,
          path: local.archivePath,
          size: local.size,
          sha256: local.meta?.sha256 ?? null,
          etag: local.meta?.etag ?? null,
          fetchedAt: local.meta?.fetched_at ?? null,
        },
        localMeta: local.meta,
        onPhase,
      });

      if (baseline?.ids) {
        report.baseline = {
          build: baseline.build ?? null,
          savedAt: baseline.savedAt ?? null,
          ...diffIds(baseline.ids, ids),
        };
      } else {
        report.baseline = {
          build: null,
          savedAt: null,
          added: {},
          removed: {},
          addedIds: {},
          removedIds: {},
          note: '还没有基线：先运行一次“校对并保存为基线”，下次就能给出 id 级差异。',
        };
      }

      const rulesSnapshot = Object.fromEntries(report.rules.map((rule) => [rule.id, rule.count]));
      // Older baselines stored ids only; fall back to the audit report that
      // produced them so rule-level classification still works after an upgrade.
      let baselineRules = baseline?.rules ?? null;
      if (!baselineRules && baseline?.build != null) {
        const entry = (await this.store.listReports()).find(
          (item) => item.kind === 'audit' && String(item.build?.version) === String(baseline.build),
        );
        if (entry) {
          const previousReport = await this.store.readReport(entry.id);
          if (Array.isArray(previousReport?.rules)) {
            baselineRules = Object.fromEntries(previousReport.rules.map((rule) => [rule.id, rule.count]));
          }
        }
      }
      if (baselineRules) {
        const before = baselineRules;
        const changes = { new: [], grown: [], shrunk: [], resolved: [] };
        const current = new Set(report.rules.map((rule) => rule.id));
        for (const rule of report.rules) {
          const previous = before[rule.id] ?? 0;
          const entry = { id: rule.id, level: rule.level, title: rule.title, before: previous, after: rule.count };
          if (previous === 0) changes.new.push(entry);
          else if (rule.count > previous) changes.grown.push(entry);
          else if (rule.count < previous) changes.shrunk.push(entry);
        }
        for (const [id, count] of Object.entries(before)) {
          if (count > 0 && !current.has(id)) changes.resolved.push({ id, before: count, after: 0 });
        }
        report.ruleChanges = changes;
      }

      onPhase('保存报告');
      await this.store.saveReport(report);

      if (job.saveAsBaseline) {
        await this.store.writeBaseline({
          schemaVersion: 2,
          build: report.build.version,
          release: report.build.release,
          savedAt: report.createdAt,
          archive: report.archive,
          counts: report.counts,
          rules: rulesSnapshot,
          ids,
        });
        report.baselineSaved = true;
      }

      // Capture what the change summary needs, without turning a snapshot
      // problem into an audit failure: a durable types table for this build and
      // the item-level diff against the previous baseline build.
      try {
        const snapshots = await this.listTypeSnapshots();
        const hasCurrent = snapshots.some((entry) => String(entry.build) === String(report.build.version));
        const shouldCapture = !hasCurrent && (job.saveAsBaseline || report.baseline?.build != null);
        if (shouldCapture) {
          job.phase = '生成类型快照';
          await this.buildTypesSnapshot();
        }
        const fromBuild = report.baseline?.build;
        if (fromBuild != null && String(fromBuild) !== String(report.build.version)) {
          const already = (await this.store.listReports()).find(
            (entry) =>
              entry.kind === 'types-diff' &&
              String(entry.build?.from) === String(fromBuild) &&
              String(entry.build?.to) === String(report.build.version),
          );
          if (!already) {
            job.phase = '计算物品级差异';
            await this.diffTypeSnapshots({ from: fromBuild, to: report.build.version });
          }
        }
      } catch (err) {
        job.warning = `类型快照/差异跳过：${String(err?.message ?? err)}`;
        this.logger?.warn?.(job.warning);
      }

      job.status = 'done';
      job.phase = '完成';
      job.reportId = report.id;
      job.summary = report.summary;
      job.finishedAt = new Date().toISOString();

      if (!this.cfg.keepExtracted) {
        await rm(extraction.dir, { recursive: true, force: true });
      }
      this.logger?.info?.(`audit done: ${report.id} (${report.summary.errors} errors)`);
      return report;
    } catch (err) {
      job.status = 'failed';
      job.phase = '失败';
      job.error = String(err?.message ?? err);
      job.finishedAt = new Date().toISOString();
      this.logger?.warn?.(`audit failed: ${job.error}`);
      throw err;
    }
  }

  async auditNow(options = {}) {
    if (this.job?.status === 'running' && this.jobPromise) return await this.jobPromise;
    this.startAudit(options);
    return await this.jobPromise;
  }

  /* ------------------------------------------------------- types snapshots */

  async listTypeSnapshots() {
    const index = await this.store.readJson(path.join('snapshots', 'index.json'), []);
    return Array.isArray(index) ? index : [];
  }

  async recordTypeSnapshot(meta) {
    const index = await this.listTypeSnapshots();
    const next = [meta, ...index.filter((entry) => String(entry.build) !== String(meta.build))];
    await this.store.writeJson(path.join('snapshots', 'index.json'), next.slice(0, 12));
    return next.slice(0, 12);
  }

  /** Write the artifacts of the current build: types, market group tree, catalog. */
  async buildTypesSnapshot() {
    const local = await this.localSnapshot();
    if (!local.archiveExists) throw new Error(`SDE 快照不存在：${local.archivePath}`);
    const extraction = await this.ensureExtracted({ onPhase: () => {} });
    const build = local.meta?.sde_build ?? extraction.build ?? 'unknown';
    const { meta } = await writeBuildArtifacts({
      dir: extraction.dir,
      stateDir: this.cfg.stateDir,
      build,
      release: local.meta?.sde_release ?? extraction.release ?? null,
      buildTime: local.meta?.build_time ?? null,
    });
    const index = await this.recordTypeSnapshot(meta);
    return { snapshot: meta, snapshots: index };
  }

  /** Field-level diff between two snapshot builds (default: the newest two). */
  async diffTypeSnapshots({ from, to } = {}) {
    const bad = (message) => Object.assign(new Error(message), { status: 400 });
    const index = await this.listTypeSnapshots();
    if (index.length < 2) {
      throw bad('至少需要两个 build 的 types 快照才能对比：先为当前 build 生成快照，更新 SDE 后再生成一次。');
    }
    const sorted = [...index].sort((a, b) => Number(a.build) - Number(b.build));
    const pick = (value, fallback) =>
      value == null ? fallback : sorted.find((entry) => String(entry.build) === String(value));
    const fromEntry = pick(from, sorted[sorted.length - 2]);
    const toEntry = pick(to, sorted[sorted.length - 1]);
    if (!fromEntry) throw bad(`找不到 build ${from} 的 types 快照`);
    if (!toEntry) throw bad(`找不到 build ${to} 的 types 快照`);
    if (String(fromEntry.build) === String(toEntry.build)) {
      throw bad('两次对比选到了同一个 build');
    }
    const fromFile = path.join(this.cfg.stateDir, fromEntry.file);
    const toFile = path.join(this.cfg.stateDir, toEntry.file);
    if (!existsSync(fromFile)) throw new Error(`快照文件缺失：${fromFile}`);
    if (!existsSync(toFile)) throw new Error(`快照文件缺失：${toFile}`);

    const diff = await diffTypesSnapshots(fromFile, toFile);
    const report = {
      schemaVersion: 1,
      kind: 'types-diff',
      id: typesDiffReportId(fromEntry.build, toEntry.build),
      title: `types 差异 ${fromEntry.build} → ${toEntry.build}`,
      source: 'self',
      createdAt: new Date().toISOString(),
      build: { from: fromEntry.build, to: toEntry.build },
      summary: {
        added: diff.counts.added,
        removed: diff.counts.removed,
        changed: diff.counts.changed,
        before: diff.counts.before,
        after: diff.counts.after,
      },
      nonComparableFields: diff.nonComparableFields ?? [],
      diff,
    };
    await this.store.saveReport(report);
    return { report, from: fromEntry, to: toEntry };
  }

  /**
   * What changed between two builds, as a manifest a workspace can apply
   * incrementally: changed archive members plus the exact type ids that were
   * added, removed or rewritten. Defaults to the newest two snapshots.
   */
  async buildDelta({ from, to, write = true, includeRows = true, typesFile = null } = {}) {
    const bad = (message) => Object.assign(new Error(message), { status: 400 });
    const index = await this.listTypeSnapshots();
    if (index.length < 2) {
      throw bad('至少需要两个 build 的 types 快照才能算增量：先为当前 build 生成快照，更新 SDE 后再生成一次。');
    }
    const sorted = [...index].sort((a, b) => Number(a.build) - Number(b.build));
    const pick = (value, fallback) =>
      value == null ? fallback : sorted.find((entry) => String(entry.build) === String(value));
    const fromEntry = pick(from, sorted[sorted.length - 2]);
    const toEntry = pick(to, sorted[sorted.length - 1]);
    if (!fromEntry) throw bad(`找不到 build ${from} 的 types 快照`);
    if (!toEntry) throw bad(`找不到 build ${to} 的 types 快照`);
    if (String(fromEntry.build) === String(toEntry.build)) {
      throw bad('两次对比选到了同一个 build');
    }
    const result = await computeDelta({
      stateDir: this.cfg.stateDir,
      reportsDir: path.join(this.cfg.stateDir, 'reports'),
      from: fromEntry.build,
      to: toEntry.build,
      write,
      typesFile: typesFile ?? path.join(this.cfg.cacheDir, 'sde', 'types.json'),
      includeRows: includeRows !== false,
    });
    return { ...result, from: fromEntry, to: toEntry, id: deltaId(fromEntry.build, toEntry.build) };
  }

  /* ---------------------------------------------------------------- status */

  async projectStatus(local) {
    const meta = local.meta ?? {};
    // An artifact is stale when it predates the SDE build it should reflect, so
    // compare against the build's release time rather than the download time.
    const reference = iso(meta.sde_release) ?? iso(meta.build_time) ?? iso(meta.fetched_at) ?? local.mtime;
    const referenceMs = reference ? new Date(reference).getTime() : null;
    const localBuild = meta.sde_build ?? null;
    const projects = [];
    for (const project of this.cfg.projects) {
      const rootExists = existsSync(project.root);
      const artifacts = [];
      for (const relative of project.artifacts) {
        const target = path.join(project.root, relative);
        try {
          const info = await stat(target);
          const stale = referenceMs !== null && info.mtimeMs < referenceMs;
          artifacts.push({
            path: relative,
            exists: true,
            mtime: info.mtime.toISOString(),
            stale,
          });
        } catch {
          artifacts.push({ path: relative, exists: false, mtime: null, stale: false });
        }
      }

      // A project may still keep its own `reference/sde`. Surface it instead of
      // letting two snapshots drift silently.
      let external = null;
      if (project.externalSde) {
        const externalDir = path.join(project.root, project.externalSde);
        try {
          const externalMeta = JSON.parse(await readFile(path.join(externalDir, 'meta.json'), 'utf8'));
          external = {
            path: externalDir,
            exists: true,
            build: externalMeta.sde_build ?? null,
            release: externalMeta.sde_release ?? null,
            etag: externalMeta.etag ?? null,
            differs: localBuild != null && String(externalMeta.sde_build) !== String(localBuild),
          };
        } catch {
          external = { path: externalDir, exists: false, build: null, release: null, etag: null, differs: false };
        }
      }

      projects.push({
        id: project.id,
        name: project.name,
        root: project.root,
        rootExists,
        reference,
        artifacts,
        external,
        staleCount: artifacts.filter((item) => item.stale).length,
        missingCount: artifacts.filter((item) => !item.exists).length,
      });
    }
    return projects;
  }

  async cacheStatus() {
    const dirs = [];
    let names = [];
    try {
      names = await readdir(this.cfg.cacheDir, { withFileTypes: true });
    } catch {
      return { dir: this.cfg.cacheDir, entries: [], totalBytes: 0 };
    }
    for (const entry of names) {
      if (!entry.isDirectory()) continue;
      const target = path.join(this.cfg.cacheDir, entry.name);
      let marker = null;
      try {
        marker = JSON.parse(await readFile(path.join(target, '.complete'), 'utf8'));
      } catch {
        marker = null;
      }
      dirs.push({
        key: entry.name,
        build: marker?.build ?? null,
        extractedAt: marker?.extractedAt ?? null,
        members: marker?.members?.length ?? null,
        bytes: await this.store.directorySize(target),
      });
    }
    return { dir: this.cfg.cacheDir, entries: dirs, totalBytes: dirs.reduce((sum, item) => sum + item.bytes, 0) };
  }

  /**
   * "What changed since the last SDE update": the baseline build, the current
   * build, the table-level delta of the latest audit taken on the current
   * build, and the types-level delta when a types-diff spans baseline → current.
   */
  async computeDelta(local, baseline, reports) {
    const baselineBuild = baseline?.build ?? null;
    const currentBuild = local.meta?.sde_build ?? null;
    const same =
      baselineBuild != null && currentBuild != null && String(baselineBuild) === String(currentBuild);
    const auditEntry = reports.find((entry) => entry.kind === 'audit') ?? null;
    const typesEntry = reports.find((entry) => entry.kind === 'types-diff') ?? null;

    let tables = null;
    if (auditEntry) {
      const report = await this.store.readReport(auditEntry.id);
      const matchesCurrent =
        report?.build?.version != null && String(report.build.version) === String(currentBuild);
      if (report?.baseline?.added && matchesCurrent) {
        const nonzero = (map) => Object.fromEntries(Object.entries(map ?? {}).filter(([, count]) => count > 0));
        tables = {
          build: report.build.version,
          baselineBuild: report.baseline.build ?? null,
          added: nonzero(report.baseline.added),
          removed: nonzero(report.baseline.removed),
          addedIds: report.baseline.addedIds ?? {},
          removedIds: report.baseline.removedIds ?? {},
          reportId: report.id,
        };
      }
    }

    let types = null;
    if (typesEntry?.summary) {
      const from = typesEntry.build?.from ?? null;
      const to = typesEntry.build?.to ?? null;
      if (String(from) === String(baselineBuild) && String(to) === String(currentBuild)) {
        types = { from, to, ...typesEntry.summary, reportId: typesEntry.id };
      }
    }

    return {
      hasBaseline: baselineBuild != null,
      baselineBuild,
      baselineSavedAt: baseline?.savedAt ?? null,
      currentBuild,
      same,
      tables,
      types,
    };
  }

  async status() {
    const local = await this.localSnapshot();
    const stored = this.lastCheck ?? (await this.store.readUpstreamCheck());
    const reports = await this.store.listReports();
    const baseline = await this.store.readBaseline();
    const projects = await this.projectStatus(local);
    const cache = await this.cacheStatus();
    const snapshots = await this.listTypeSnapshots();
    const currentSnapshot =
      snapshots.find((entry) => String(entry.build) === String(local.meta?.sde_build)) ?? null;
    // `checkUpdate` stores the whole check (including its own nested upstream
    // reading); this flattens it so both callers read one stable shape.
    //
    // The cached upstream reading (etag / mirror build / official build) is
    // still the best we have, but the local snapshot may have changed since —
    // e.g. another conversation ran fetch. Re-evaluate against what is on disk
    // now instead of showing the verdict from the moment of the check.
    const upstreamReading = stored?.upstream ?? stored ?? null;
    const evaluation = stored ? evaluateSnapshot(local, upstreamReading) : null;
    const checkedAt = stored?.checkedAt ?? null;
    const ageSeconds = checkedAt ? Math.max(0, Math.round((Date.now() - new Date(checkedAt).getTime()) / 1000)) : null;
    const upstream = stored
      ? {
          checkedAt,
          // The reading is a cache: say so, and say how old it is.
          cached: true,
          ageSeconds,
          file: upstreamReading?.file ?? null,
          official: upstreamReading?.official ?? null,
          mirror: evaluation?.mirrorBuild != null
            ? {
                build: evaluation.mirrorBuild,
                release: evaluation.mirrorRelease ?? upstreamReading?.mirror?.release ?? null,
                source: upstreamReading?.mirror?.source ?? null,
              }
            : upstreamReading?.mirror ?? null,
          errors: upstreamReading?.errors ?? [],
          verdict: evaluation?.verdict ?? null,
          buildGap: evaluation?.buildGap ?? null,
          localBuild: evaluation?.localBuild ?? null,
          officialBuild: evaluation?.officialBuild ?? upstreamReading?.official?.build ?? null,
          mirrorBuild: evaluation?.mirrorBuild ?? null,
          notes: evaluation?.notes ?? [],
        }
      : null;
    return {
      plugin: {
        name: 'dsh-eve-sde-updater',
        version: '0.1.0',
        apiPath: this.cfg.apiPath,
        requiredMembers: REQUIRED_MEMBERS.length,
        keepExtracted: this.cfg.keepExtracted,
        deepChecks: this.cfg.deepChecks,
      },
      local,
      upstream,
      verdict: upstream?.verdict ?? (local.archiveExists ? 'unchecked' : 'missing'),
      verdictNotes: upstream?.notes ?? [],
      buildGap: upstream?.buildGap ?? null,
      audit: {
        job: this.auditState,
        lastReport: reports.find((entry) => entry.kind === 'audit') ?? null,
      },
      delta: await this.computeDelta(local, baseline, reports),
      baseline: baseline
        ? { build: baseline.build ?? null, savedAt: baseline.savedAt ?? null, counts: baseline.counts ?? null }
        : null,
      snapshots: {
        total: snapshots.length,
        current: currentSnapshot,
        entries: snapshots.slice(0, 6),
      },
      reports: { total: reports.length, recent: reports.slice(0, 8) },
      download: this.download,
      // Where workspaces read the unpacked tables from. Exactly one tree exists.
      extraction: {
        dir: local.extractedDir,
        build: local.cache?.build ?? null,
        members: local.cache?.members?.length ?? null,
        extractedAt: local.cache?.extractedAt ?? null,
        current: local.cacheCurrent,
      },
      projects,
      cache,
      stateDir: this.cfg.stateDir,
    };
  }

  /* ----------------------------------------------------------------- cache */

  async cleanCache() {
    const before = await this.cacheStatus();
    await rm(this.cfg.cacheDir, { recursive: true, force: true });
    return { removedBytes: before.totalBytes, removedEntries: before.entries.length };
  }

  /* --------------------------------------------------------------- reports */

  async listReports() {
    return { reports: await this.store.listReports() };
  }

  async readReport(id) {
    if (!id) throw new Error('缺少报告 id');
    const report = await this.store.readReport(String(id));
    if (!report) throw new Error(`找不到报告 ${id}`);
    return report;
  }

  async importReport({ title, source, text } = {}) {
    const body = typeof text === 'string' ? text.trim() : '';
    if (!body) throw new Error('导入内容为空');
    if (body.length > 400000) throw new Error('导入内容超过 400000 字符，请分段保存');
    const buildMatch = body.match(/(?:sde[_\s-]?build|build)\D{0,6}(\d{6,})/i);
    const report = {
      schemaVersion: 1,
      kind: 'external',
      id: `external-${stamp()}`,
      title: String(title || '外部校对结果'),
      source: String(source || '其它对话'),
      createdAt: new Date().toISOString(),
      build: buildMatch ? Number(buildMatch[1]) : null,
      text: body,
      summary: { chars: body.length, lines: body.split(/\r?\n/).length },
    };
    const entry = await this.store.saveReport(report);
    return { entry, id: report.id };
  }
}
