#!/usr/bin/env node
/**
 * Command-line access for conversations that do not open the Web panel.
 *
 *   node tools/cli.mjs status
 *   node tools/cli.mjs check        # exit 2 when an update is available
 *   node tools/cli.mjs fetch [--force]
 *   node tools/cli.mjs adopt --from "D:\path\to\reference-data-latest.tar.xz"
 *   node tools/cli.mjs audit [--baseline]
 *   node tools/cli.mjs snapshot
 *   node tools/cli.mjs diff [--from 3646012] [--to 3670638]
 *   node tools/cli.mjs reports
 *
 * Every command reads and writes the state the panel and the `eve_sde` tool
 * use; there is no second copy of anything.
 */
import path from 'node:path';

import { resolveConfig, SdeGuard } from '../lib/service.mjs';

const argv = process.argv.slice(2);
const command = argv[0] ?? 'status';

function flag(name) {
  const index = argv.indexOf(`--${name}`);
  return index >= 0 ? argv[index + 1] : undefined;
}
function has(name) {
  return argv.includes(`--${name}`);
}
function say(...lines) {
  for (const line of lines) if (line != null) console.log(line);
}

const JSON_OUT = has('json');

const cfg = resolveConfig({
  sdeDir: flag('sde') ?? undefined,
  stateDir: flag('state') ?? undefined,
});
const guard = new SdeGuard(cfg, {});
await guard.init();

const VERDICT = {
  'up-to-date': '已是最新',
  'update-available': '需要更新',
  'waiting-for-mirror': '等待镜像重建（官方已发布，镜像包内仍是旧 build）',
  missing: '本地快照缺失',
  unchecked: '尚未检查',
};

// Agents can call this CLI on their own when the local snapshot is stale; the
// hint tells them which command is safe right now.
const NEXT_STEP = {
  'up-to-date': '下一步：无需更新。',
  'update-available': '下一步：本地快照过时，运行 `node tools/cli.mjs fetch` 下载更新（agent 可按需直接调用，无需等人工点面板）。',
  'waiting-for-mirror': '下一步：官方已发布、镜像尚未重建，稍后再 `node tools/cli.mjs check`；此时不要 fetch。',
  missing: '下一步：本地没有快照，运行 `node tools/cli.mjs fetch` 获取。',
  unchecked: '下一步：运行 `node tools/cli.mjs check` 获取最新判定。',
  unknown: '下一步：稍后再 `node tools/cli.mjs check`。',
};

switch (command) {
  case 'status': {
    if (has('refresh')) await guard.checkUpdate();
    const status = await guard.status();
    if (JSON_OUT) {
      console.log(JSON.stringify(status, null, 2));
      break;
    }
    const meta = status.local.meta ?? {};
    const upstream = status.upstream;
    say(
      `SDE 快照目录：${status.local.sdeDir}`,
      `压缩包：${status.local.archiveExists ? status.local.archivePath : '缺失'}`,
      `本地 build：${meta.sde_build ?? '?'}（${meta.sde_release ?? '?'}）`,
      `本地 etag：${meta.etag ?? '?'}`,
      upstream?.file
        ? `镜像 etag：${upstream.file.etag}（${upstream.file.lastModified}）`
        : '镜像：尚未检查',
      upstream?.mirror?.build != null
        ? `镜像包内 build：${upstream.mirror.build}（${upstream.mirror.release ?? '?'}）`
        : '镜像包内 build：未读到',
      upstream?.official?.build != null
        ? `官方 build：${upstream.official.build}（${upstream.official.releaseDate ?? '?'}）`
        : '官方 build：未读到',
      upstream?.checkedAt
        ? `（以上为缓存读数：${upstream.checkedAt}，${upstream.ageSeconds ?? '?'} 秒前；用 status --refresh 刷新）`
        : null,
      `状态：${VERDICT[status.verdict] ?? status.verdict}`,
      ...(status.verdictNotes ?? []).map((note) => `  · ${note}`),
      NEXT_STEP[status.verdict] ?? null,
      `基线：${status.baseline ? `build ${status.baseline.build}（${status.baseline.savedAt}）` : '未建立'}`,
      status.delta
        ? status.delta.same
          ? `自上次更新：当前 build ${status.delta.currentBuild} 就是基线，暂无变动`
          : `自上次更新：${status.delta.baselineBuild} → ${status.delta.currentBuild}`
        : null,
      `types 快照：${status.snapshots.current ? `build ${status.snapshots.current.build}，${status.snapshots.current.records} 条` : '当前 build 没有'}`,
      `报告：${status.reports.total} 份`,
    );
    for (const project of status.projects ?? []) {
      const external = project.external;
      if (external?.differs) {
        say(`  ! ${project.name} 自带快照 build ${external.build} ≠ 插件 build ${status.delta?.currentBuild ?? '?'}（以插件 sde/ 为准）`);
      }
    }
    break;
  }

  case 'check': {
    const check = await guard.checkUpdate();
    const status = await guard.status();
    if (JSON_OUT) {
      console.log(JSON.stringify({ check, status }, null, 2));
      break;
    }
    say(
      `本地 build：${status.local.meta?.sde_build ?? '?'}（etag ${status.local.meta?.etag ?? '?'}）`,
      `镜像 etag：${check.upstream.file?.etag ?? '?'}（${check.upstream.file?.lastModified ?? '?'}）`,
      `镜像包内 build：${check.upstream.mirror?.build ?? '未读到'}`,
      `官方 build：${check.upstream.official?.build ?? '?'}（${check.upstream.official?.releaseDate ?? '?'}）`,
      `状态：${VERDICT[status.verdict] ?? status.verdict}`,
      ...(status.verdictNotes ?? []).map((note) => `  · ${note}`),
      NEXT_STEP[status.verdict] ?? null,
    );
    for (const error of check.upstream.errors ?? []) say(`  ! ${error}`);
    process.exitCode = status.verdict === 'update-available' ? 2 : 0;
    break;
  }

  case 'fetch': {
    try {
      const result = await guard.fetchSnapshot({ force: has('force') });
      if (!result.changed) say(result.reason ?? '未下载');
      else {
        say(
          `已下载快照：build ${result.meta.sde_build ?? '?'}（${result.meta.sde_release ?? '?'}）`,
          `大小 ${(result.meta.size / 1048576).toFixed(1)} MB，etag ${result.meta.etag}`,
          `文件 ${result.file}`,
          result.previousBuild != null ? `上一版 build ${result.previousBuild}` : null,
          result.expectedBuild != null ? `目标 build ${result.expectedBuild}（已核对包内 build）` : null,
        );
      }
    } catch (err) {
      say(`下载未完成：${err.message}`);
      process.exitCode = 1;
    }
    break;
  }

  case 'adopt': {
    const from = flag('from');
    if (!from) {
      say('用法：node tools/cli.mjs adopt --from "<reference-data-latest.tar.xz 路径>"');
      process.exitCode = 2;
      break;
    }
    const result = await guard.adoptArchive({ path: from });
    say(
      `已复制快照：build ${result.meta.sde_build ?? '?'}（${result.meta.sde_release ?? '?'}）`,
      `文件 ${result.file}`,
      result.previousBuild != null ? `上一版 build ${result.previousBuild}` : null,
    );
    break;
  }

  case 'audit': {
    const report = await guard.auditNow({ saveAsBaseline: has('baseline') });
    say(
      `报告 ${report.id}`,
      `build ${report.build.version}，错误 ${report.summary.errors}，警告 ${report.summary.warnings}，记录 ${report.summary.records}`,
    );
    for (const rule of report.rules.slice(0, 12)) {
      say(`  [${rule.level}] ${rule.title} × ${rule.count}`);
    }
    if (report.ruleChanges) {
      const fresh = report.ruleChanges.new ?? [];
      const gone = report.ruleChanges.resolved ?? [];
      say(
        `本次新增（基线为 0）：${fresh.length ? fresh.map((rule) => `${rule.id}×${rule.after}`).join(' ') : '无'}`,
        `基线有、本次没有：${gone.length ? gone.map((rule) => rule.id).join(' ') : '无'}`,
      );
    }
    if (report.baselineSaved) say('已把当前 build 设为基线');
    if (report.baseline?.build != null) {
      const added = Object.entries(report.baseline.added ?? {}).filter(([, count]) => count > 0);
      const removed = Object.entries(report.baseline.removed ?? {}).filter(([, count]) => count > 0);
      say(
        `与基线 ${report.baseline.build} 差异：新增 ${added.map(([key, count]) => `${key}+${count}`).join(' ') || '无'}`,
        `              移除 ${removed.map(([key, count]) => `${key}-${count}`).join(' ') || '无'}`,
      );
    }
    break;
  }

  case 'snapshot': {
    const result = await guard.buildTypesSnapshot();
    const artifacts = result.snapshot.artifacts ?? {};
    say(
      `types 快照 build ${result.snapshot.build}：${result.snapshot.records} 条（published ${result.snapshot.published}，带市场分类 ${result.snapshot.publishedWithMarketGroup}）`,
      artifacts.marketGroups ? `市场分类树：${artifacts.marketGroups.count} 组 / ${artifacts.marketGroups.roots} 个根` : null,
      artifacts.catalog ? `catalog：${artifacts.catalog.records} 条` : null,
      `文件 ${path.join(cfg.stateDir, result.snapshot.file)}`,
    );
    break;
  }

  case 'diff': {
    const result = await guard.diffTypeSnapshots({ from: flag('from'), to: flag('to') });
    const counts = result.report.diff.counts;
    say(
      `types 差异 ${result.from.build} → ${result.to.build}`,
      `新增 ${counts.added}，移除 ${counts.removed}，字段变化 ${counts.changed}（${counts.before} → ${counts.after}）`,
    );
    for (const [field, bucket] of Object.entries(result.report.diff.changed ?? {})) {
      say(`  ${field}：${bucket.count}`);
    }
    break;
  }

  case 'delta': {
    const result = await guard.buildDelta({ from: flag('from'), to: flag('to') });
    const { manifest } = result;
    if (JSON_OUT) {
      console.log(JSON.stringify(manifest, null, 2));
      break;
    }
    const summary = manifest.summary;
    say(
      `增量 ${manifest.from.build} → ${manifest.to.build}`,
      `变化的表：${summary.tables} 张${summary.unverifiedTables ? `（另有 ${summary.unverifiedTables} 张无哈希、条数相同，未能确认）` : ''}`,
      ...manifest.tables
        .filter((table) => table.changed === true)
        .map((table) => `  ${table.name}（${table.reason}，${table.before ?? '?'} → ${table.after ?? '?'}）`),
      `types：新增 ${summary.typesAdded}，移除 ${summary.typesRemoved}，改动 ${summary.typesChanged}`,
      ...summary.fields.map((field) => `  ${field}：${manifest.types.changed[field].length} 条`),
      `清单 ${result.file}`,
    );
    break;
  }

  case 'reports': {
    const { reports } = await guard.listReports();
    if (!reports.length) say('还没有报告');
    for (const entry of reports) {
      const summary = entry.summary ?? {};
      say(`${entry.id}  ${entry.kind}  ${entry.createdAt}` + (summary.errors != null ? `  错误 ${summary.errors} 警告 ${summary.warnings}` : ''));
    }
    break;
  }

  case 'clean': {
    const result = await guard.cleanCache();
    say(`已清理解包缓存：${result.removedEntries} 个目录，${(result.removedBytes / 1048576).toFixed(1)} MB`);
    break;
  }

  default:
    say(
      '用法：node tools/cli.mjs <status|check|fetch|adopt|audit|snapshot|diff|delta|reports|clean> [--sde 目录] [--state 目录]',
      '  check          有更新时退出码 2',
      '  fetch          下载上游快照到插件 sde/（--force 忽略 etag）',
      '  adopt --from   把别处的压缩包复制进插件 sde/',
      '  audit          校对并比对基线（--baseline 同时设基线）',
      '  diff           两个 types 快照的字段级差异',
      '  delta          两个 build 之间「变了什么」的清单 + 变更行的完整记录',
    );
    process.exitCode = 2;
}

process.exit(process.exitCode ?? 0);
