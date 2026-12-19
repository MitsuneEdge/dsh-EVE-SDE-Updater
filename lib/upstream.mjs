/**
 * Upstream lookups:
 *  - EVE Ref's `reference-data/index.json` gives each published archive's etag
 *    (the archive's MD5) and size, which is the same criterion `sde_updater.py`
 *    uses to decide "already current".
 *  - CCP's `static-data/tranquility/latest.jsonl` gives the official build
 *    number, so the panel can tell whether the mirror is ahead, level, or
 *    lagging.
 *  - EVE Ref publishes no per-build metadata file and only ever keeps
 *    `reference-data-latest.tar.xz`, so the build *inside* the mirror archive is
 *    read from the archive head: its first member is `meta.json`, which makes a
 *    2 MB range request enough to know what a download would actually fetch.
 */
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { runTar } from './archive.mjs';

const USER_AGENT = 'dsh-eve-sde-updater/0.1 (local SDE snapshot check)';
const TIMEOUT_MS = 25000;
const HEAD_BYTES = 2 * 1024 * 1024;

async function getText(url) {
  const response = await fetch(url, {
    headers: { 'user-agent': USER_AGENT, accept: '*/*' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`${url} returned HTTP ${response.status}`);
  return await response.text();
}

async function getJson(url) {
  return JSON.parse(await getText(url));
}

function isoOrRaw(value) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/**
 * Read the build the mirror archive actually carries, without downloading it.
 * `tar` exits non-zero on the truncated stream but still writes the first
 * member, so a non-zero status with parseable output is the normal case.
 */
export async function probeMirrorBuild({ url, tarBinary = 'tar', bytes = HEAD_BYTES }) {
  const response = await fetch(url, {
    headers: { 'user-agent': USER_AGENT, accept: '*/*', range: `bytes=0-${bytes - 1}` },
    signal: AbortSignal.timeout(60000),
  });
  if (response.status !== 206) {
    try {
      await response.body?.cancel();
    } catch {
      /* the body is unused either way */
    }
    throw new Error(`镜像不支持范围请求（HTTP ${response.status}），无法只读包内 build`);
  }
  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.length === 0) throw new Error('镜像返回空字节');

  const file = path.join(os.tmpdir(), `eve-sde-head-${randomUUID()}.tar.xz`);
  await writeFile(file, buffer);
  try {
    const { stdout } = await runTar(tarBinary, ['-xOJf', file, 'meta.json'], {
      timeoutMs: 120000,
      allowFailure: true,
    });
    const text = String(stdout);
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start < 0 || end <= start) throw new Error('镜像头部没有读出 meta.json');
    const parsed = JSON.parse(text.slice(start, end + 1));
    const build = parsed?.sde?.version ?? null;
    if (build == null) throw new Error('镜像 meta.json 没有 sde.version');
    return {
      build,
      release: parsed?.sde?.timestamp ?? null,
      buildTime: parsed?.build_time ?? null,
      source: 'archive-head',
      probedBytes: buffer.length,
    };
  } finally {
    const { rm } = await import('node:fs/promises');
    await rm(file, { force: true });
  }
}

export async function fetchUpstream(cfg, { localMeta = null, probeMirror = true } = {}) {
  const checkedAt = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  const result = { checkedAt, indexUrl: cfg.upstream.indexUrl, file: null, official: null, mirror: null, errors: [] };

  const [index, official] = await Promise.allSettled([
    getJson(cfg.upstream.indexUrl),
    getText(cfg.upstream.officialUrl),
  ]);

  if (index.status === 'fulfilled') {
    const files = Array.isArray(index.value?.files) ? index.value.files : [];
    const match = files.find((entry) => entry?.name === cfg.archiveName) ?? null;
    if (!match) {
      result.errors.push(`${cfg.upstream.indexUrl} lists no ${cfg.archiveName}`);
    } else {
      result.file = {
        name: match.name,
        etag: match.etag ?? null,
        size: typeof match.size === 'number' ? match.size : null,
        lastModified: isoOrRaw(match.last_modified ?? match.lastModified),
      };
    }
  } else {
    result.errors.push(`index.json: ${index.reason?.message ?? index.reason}`);
  }

  if (official.status === 'fulfilled') {
    const lines = String(official.value)
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    let payload = null;
    for (let i = lines.length - 1; i >= 0 && payload === null; i--) {
      try {
        const parsed = JSON.parse(lines[i]);
        payload = Array.isArray(parsed) ? parsed[0] ?? null : parsed;
      } catch {
        /* keep walking up the file */
      }
    }
    if (payload) {
      result.official = {
        build: payload.buildNumber ?? payload.build ?? null,
        releaseDate: payload.releaseDate ?? payload.release_date ?? null,
      };
    } else {
      result.errors.push('latest.jsonl held no JSON line');
    }
  } else {
    result.errors.push(`latest.jsonl: ${official.reason?.message ?? official.reason}`);
  }

  // When the mirror's etag is the one we already hold, the local snapshot *is*
  // the mirror — no probe needed at all.
  const etagMatchesLocal = Boolean(localMeta?.etag && result.file?.etag && localMeta.etag === result.file.etag);
  if (etagMatchesLocal) {
    result.mirror = {
      build: localMeta.sde_build ?? null,
      release: localMeta.sde_release ?? null,
      buildTime: localMeta.build_time ?? null,
      source: 'local-etag-match',
    };
  } else if (probeMirror && result.file) {
    try {
      result.mirror = await probeMirrorBuild({ url: cfg.upstream.archiveUrl, tarBinary: cfg.tarBinary });
    } catch (err) {
      result.errors.push(`镜像探测失败：${err.message}`);
    }
  }

  return result;
}

/**
 * Compare a local snapshot, the mirror archive and the official build.
 *
 * The three are genuinely different states: CCP can publish a build while EVE
 * Ref still serves the previous archive, and then a download returns the old
 * build without any error. `waiting-for-mirror` names that window.
 */
export function evaluateSnapshot(local, upstream) {
  const notes = [];
  if (!local?.archiveExists) {
    return { verdict: 'missing', notes: ['本地快照不存在'] };
  }
  if (!upstream?.file) {
    return { verdict: 'unknown', notes: ['上游 index.json 不可用'] };
  }

  const localBuild = local.meta?.sde_build ?? null;
  const localEtag = local.meta?.etag ?? null;
  const mirror = upstream.mirror ?? null;
  const mirrorBuild = mirror?.build ?? null;
  const officialBuild = upstream.official?.build ?? null;
  const etagSame = Boolean(localEtag && upstream.file.etag && localEtag === upstream.file.etag);

  const mirrorRelease = mirror?.release ? new Date(mirror.release).getTime() : null;
  const officialRelease = upstream.official?.releaseDate ? new Date(upstream.official.releaseDate).getTime() : null;
  const mirrorFileTime = upstream.file.lastModified ? new Date(upstream.file.lastModified).getTime() : null;

  // Does the mirror archive carry the official build? Prefer the build number we
  // actually read out of the archive; otherwise fall back to "the archive was
  // rebuilt after CCP published".
  let mirrorHasOfficial = null;
  if (mirrorBuild != null && officialBuild != null) {
    mirrorHasOfficial = Number(mirrorBuild) >= Number(officialBuild);
  } else if (Number.isFinite(mirrorFileTime) && Number.isFinite(officialRelease)) {
    mirrorHasOfficial = mirrorFileTime >= officialRelease;
  }
  const localIsOfficial = officialBuild != null && localBuild != null && String(localBuild) === String(officialBuild);

  if (mirrorBuild != null) {
    notes.push(`镜像包内 build ${mirrorBuild}${mirror?.release ? `（${mirror.release}）` : ''}`);
  } else {
    notes.push(`镜像包内 build 未读到（重建于 ${upstream.file.lastModified ?? '?'}）`);
  }
  if (officialBuild != null) notes.push(`CCP 官方 build ${officialBuild}（${upstream.official.releaseDate ?? '?'}）`);

  let verdict;
  if (localIsOfficial && (mirrorBuild == null || String(mirrorBuild) === String(localBuild))) {
    verdict = 'up-to-date';
    notes.push(`本地已是官方 build ${officialBuild}`);
  } else if (mirrorHasOfficial === false) {
    verdict = 'waiting-for-mirror';
    notes.push(
      mirrorBuild != null
        ? `镜像仍是 build ${mirrorBuild}，比官方 ${officialBuild} 旧：现在下载只会拿到旧包，等镜像重建`
        : `镜像文件（${upstream.file.lastModified}）早于官方发布（${upstream.official?.releaseDate}），读不到包内 build，暂按未就绪处理`,
    );
  } else if (mirrorBuild != null && localBuild != null && String(mirrorBuild) === String(localBuild)) {
    if (officialBuild != null && Number(localBuild) < Number(officialBuild)) {
      verdict = 'waiting-for-mirror';
      notes.push(`镜像与本地同为 build ${localBuild}，仍落后官方 ${officialBuild}`);
    } else {
      verdict = 'up-to-date';
      notes.push(`镜像与本地同为 build ${localBuild}（etag 变了但内容版本没变）`);
    }
  } else if (officialBuild != null && localBuild != null && Number(localBuild) >= Number(officialBuild)) {
    verdict = 'up-to-date';
    notes.push(`本地 build ${localBuild} 不低于官方 ${officialBuild}`);
  } else {
    verdict = 'update-available';
    notes.push(
      mirrorBuild != null && localBuild != null
        ? `镜像 build ${mirrorBuild} 比本地 ${localBuild} 新，可以下载`
        : '镜像已重建，可以下载',
    );
  }

  let buildGap = null;
  if (typeof localBuild === 'number' && typeof officialBuild === 'number') {
    buildGap = officialBuild - localBuild;
    if (buildGap > 0) notes.push(`本地比官方落后 ${buildGap}`);
  }

  return {
    verdict,
    buildGap,
    localBuild,
    mirrorBuild,
    officialBuild,
    mirrorRelease: mirror?.release ?? null,
    mirrorRebuiltAfterRelease: mirrorHasOfficial,
    notes,
  };
}
