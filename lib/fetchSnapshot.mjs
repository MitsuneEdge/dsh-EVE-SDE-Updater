/**
 * Acquiring the reference-data archive itself.
 *
 * The plugin owns its snapshot: the archive and `meta.json` live under the
 * plugin's own `sde/` directory, and every later read (audit, snapshot, diff)
 * starts there. Two ways in:
 *   - `downloadSnapshot` pulls `reference-data-latest.tar.xz` from EVE Ref and
 *     verifies the ETag (the file's MD5, which EVE Ref publishes) plus the
 *     declared size before replacing the current snapshot;
 *   - `adoptArchive` copies a build someone else fetched.
 *
 * Both stage into `<archive>.part` and only replace the live snapshot once the
 * archive's own `meta.json` has been read, so a failed download, a corrupted
 * file, or a missing `tar` leaves the previous snapshot untouched.
 */
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { copyFile, mkdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { finished } from 'node:stream/promises';

import { runTar } from './archive.mjs';

const USER_AGENT = 'dsh-eve-sde-updater/0.1 (local SDE snapshot)';

function isoNow() {
  return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
}

async function hashFile(file, algo) {
  const hash = createHash(algo);
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

/** The version the archive itself declares, read from its members. */
export async function readArchiveMeta(tarBinary, archivePath) {
  const { stdout } = await runTar(tarBinary, ['-xOJf', archivePath, 'meta.json'], { timeoutMs: 300000 });
  let parsed;
  try {
    parsed = JSON.parse(stdout);
  } catch (err) {
    throw new Error(`快照里的 meta.json 不是合法 JSON（${err.message}）`);
  }
  const build = parsed?.sde?.version ?? null;
  if (build == null) throw new Error('快照里的 meta.json 没有 sde.version');
  return {
    build,
    release: parsed?.sde?.timestamp ?? null,
    buildTime: parsed?.build_time ?? null,
  };
}

/** Write `<sdeDir>/meta.json`, the snapshot's identity for every later check. */
async function writeSnapshotMeta(sdeDir, { source, archiveName, size, etag, lastModified, sha256, archiveMeta }) {
  const meta = {
    source,
    archive: archiveName,
    etag,
    last_modified: lastModified ?? null,
    size,
    sha256,
    fetched_at: isoNow(),
    sde_build: archiveMeta.build,
    sde_release: archiveMeta.release,
    build_time: archiveMeta.buildTime,
  };
  const target = path.join(sdeDir, 'meta.json');
  const tmp = `${target}.part`;
  await writeFile(tmp, `${JSON.stringify(meta, null, 2)}\n`, 'utf8');
  await rename(tmp, target);
  return meta;
}

/** Identify the staged archive, then swap it in with a matching meta.json. */
async function commitSnapshot({ tarBinary, sdeDir, part, target, source, etag, lastModified, sha256, expectBuild = null }) {
  const info = await stat(part);
  const archiveMeta = await readArchiveMeta(tarBinary, part);
  if (expectBuild != null && Number(archiveMeta.build) !== Number(expectBuild)) {
    throw new Error(
      `包内 build ${archiveMeta.build} 与期望 ${expectBuild} 不一致，旧快照保持不变`,
    );
  }
  await rename(part, target);
  const meta = await writeSnapshotMeta(sdeDir, {
    source,
    archiveName: path.basename(target),
    size: info.size,
    etag,
    lastModified,
    sha256,
    archiveMeta,
  });
  return { meta, file: target, size: info.size };
}

/** Download the archive into `sdeDir`, verifying size and ETag (MD5). */
export async function downloadSnapshot({
  url,
  sdeDir,
  archiveName,
  expected = null,
  expectBuild = null,
  tarBinary = 'tar',
  onProgress = () => {},
  timeoutMs = 900000,
}) {
  await mkdir(sdeDir, { recursive: true });
  const target = path.join(sdeDir, archiveName);
  const part = `${target}.part`;

  const response = await fetch(url, {
    headers: { 'user-agent': USER_AGENT, accept: '*/*' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw new Error(`${url} 返回 HTTP ${response.status}`);

  const declared = Number(response.headers.get('content-length') ?? 0);
  const md5 = createHash('md5');
  const sha256 = createHash('sha256');
  let received = 0;
  const file = createWriteStream(part);

  try {
    for await (const chunk of response.body) {
      received += chunk.length;
      md5.update(chunk);
      sha256.update(chunk);
      if (!file.write(chunk)) await new Promise((resolve) => file.once('drain', resolve));
      onProgress(received, declared || expected?.size || 0);
    }
    file.end();
    await finished(file);

    if (declared > 0 && received !== declared) throw new Error(`下载不完整：${received} / ${declared} 字节`);
    const etag = md5.digest('hex');
    if (expected?.etag && expected.etag !== etag) {
      throw new Error(`下载文件 MD5 与 EVE Ref 的 etag 不一致（${etag} ≠ ${expected.etag}）`);
    }
    if (expected?.size && received !== expected.size) {
      throw new Error(`下载文件大小与 EVE Ref 不符（${received} ≠ ${expected.size}）`);
    }
    const digest = sha256.digest('hex');
    return await commitSnapshot({
      tarBinary,
      sdeDir,
      part,
      target,
      source: url,
      etag,
      lastModified: expected?.lastModified ?? null,
      sha256: digest,
      expectBuild,
    });
  } catch (err) {
    file.destroy();
    await rm(part, { force: true });
    throw err;
  }
}

/** Copy an archive someone else fetched into this plugin's `sde/` directory. */
export async function adoptArchive({ sourcePath, sdeDir, archiveName, tarBinary = 'tar', onProgress = () => {}, expectBuild = null }) {
  await mkdir(sdeDir, { recursive: true });
  const target = path.join(sdeDir, archiveName);
  const part = `${target}.part`;
  const info = await stat(sourcePath);
  if (!info.isFile()) throw new Error(`不是文件：${sourcePath}`);
  onProgress(0, info.size);
  try {
    await copyFile(sourcePath, part);
    onProgress(info.size, info.size);
    const sha256 = await hashFile(part, 'sha256');
    const etag = await hashFile(part, 'md5');
    return await commitSnapshot({
      tarBinary,
      sdeDir,
      part,
      target,
      source: `adopted:${sourcePath}`,
      etag,
      lastModified: new Date(info.mtimeMs).toISOString().replace(/\.\d{3}Z$/, 'Z'),
      sha256,
      expectBuild,
    });
  } catch (err) {
    await rm(part, { force: true });
    throw err;
  }
}
