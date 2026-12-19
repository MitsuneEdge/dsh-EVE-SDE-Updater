/**
 * Unit checks for the three-way verdict (local / mirror / official).
 * Run: node tools/check-logic-test.mjs
 */
import { evaluateSnapshot } from '../lib/upstream.mjs';

let failures = 0;
function check(name, actual, expected) {
  const ok = actual === expected;
  if (!ok) failures += 1;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}: ${actual}${ok ? '' : ` (expected ${expected})`}`);
}

const local = (build, etag) => ({
  archiveExists: true,
  meta: { sde_build: build, etag, sde_release: '2026-10-23T11:09:07Z' },
});

const upstream = ({ etag = 'aaa', lastModified = '2026-11-10T13:29:25Z', mirror = null, official = null }) => ({
  file: { etag, size: 100, lastModified },
  mirror,
  official,
});

// 1. same etag everywhere
check(
  'etag 一致 → up-to-date',
  evaluateSnapshot(local(3682781, 'aaa'), upstream({ mirror: { build: 3682781 } })).verdict,
  'up-to-date',
);

// 2. official published, mirror still the previous archive
check(
  '官方已发、镜像仍是旧 build → waiting-for-mirror',
  evaluateSnapshot(
    local(3670638, 'old'),
    upstream({ etag: 'old', lastModified: '2026-11-04T13:27:57Z', mirror: { build: 3670638 }, official: { build: 3682781, releaseDate: '2026-11-10T12:19:55Z' } }),
  ).verdict,
  'waiting-for-mirror',
);

// 3. mirror rebuilt and newer than local
check(
  '镜像已重建（比本地新）→ update-available',
  evaluateSnapshot(
    local(3646012, 'x'),
    upstream({ mirror: { build: 3682781 }, official: { build: 3682781, releaseDate: '2026-11-10T12:19:55Z' } }),
  ).verdict,
  'update-available',
);

// 4. no mirror probe, mirror file older than the official release
check(
  '读不到镜像 build，但镜像文件早于官方发布 → waiting-for-mirror',
  evaluateSnapshot(
    local(3670638, 'x'),
    upstream({ lastModified: '2026-11-04T13:27:57Z', mirror: null, official: { build: 3682781, releaseDate: '2026-11-10T12:19:55Z' } }),
  ).verdict,
  'waiting-for-mirror',
);

// 5. no mirror probe, mirror file newer than the release
check(
  '读不到镜像 build，镜像文件晚于官方发布 → update-available',
  evaluateSnapshot(
    local(3670638, 'x'),
    upstream({ lastModified: '2026-11-10T13:29:25Z', mirror: null, official: { build: 3682781, releaseDate: '2026-11-10T12:19:55Z' } }),
  ).verdict,
  'update-available',
);

// 6. mirror rebuilt but still the same build as local
check(
  '镜像与本地同 build（etag 变了）→ up-to-date',
  evaluateSnapshot(
    local(3682781, 'x'),
    upstream({ mirror: { build: 3682781 }, official: { build: 3682781, releaseDate: '2026-11-10T12:19:55Z' } }),
  ).verdict,
  'up-to-date',
);

// 7. local missing
check('本地缺失 → missing', evaluateSnapshot({ archiveExists: false }, upstream({})).verdict, 'missing');

// 8. upstream unavailable
check('上游不可用 → unknown', evaluateSnapshot(local(3682781, 'x'), { file: null }).verdict, 'unknown');

console.log(failures === 0 ? '\nall checks passed' : `\n${failures} check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
