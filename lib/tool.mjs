/**
 * The `eve_sde` agent tool. It exposes exactly the same operations as the
 * panel, because both call the SdeGuard methods.
 */

const ACTIONS = [
  'status',
  'check',
  'fetch',
  'adopt',
  'audit',
  'baseline',
  'snapshot',
  'types-diff',
  'reports',
  'report',
  'import',
  'clean',
];

function clip(text, limit = 12000) {
  const value = String(text);
  return value.length <= limit ? value : `${value.slice(0, limit)}\n…（已截断，共 ${value.length} 字符，完整内容见 GUI 面板或报告文件）`;
}

function formatVerdict(verdict) {
  switch (verdict) {
    case 'up-to-date':
      return '已是最新';
    case 'update-available':
      return '需要更新';
    case 'waiting-for-mirror':
      return '等待镜像重建（官方已发布，EVE Ref 包内仍是旧 build）';
    case 'missing':
      return '本地快照缺失';
    case 'unchecked':
      return '尚未检查';
    default:
      return '未知';
  }
}

/**
 * What an agent should do next, given the verdict. The plugin only touches its
 * own snapshot; updating it is an ordinary, on-demand call any conversation
 * can make (no panel click, no schedule).
 */
function nextStep(verdict) {
  switch (verdict) {
    case 'update-available':
      return '下一步：本地快照过时，可调用 action=fetch 下载更新（agent 可按需直接调用，无需等人工点面板）。';
    case 'waiting-for-mirror':
      return '下一步：官方已发布、EVE Ref 镜像尚未重建；稍后再 action=check，此时不要 fetch。';
    case 'up-to-date':
      return '已是最新，无需更新。';
    case 'missing':
      return '下一步：本地没有快照，可调用 action=fetch 获取。';
    case 'unchecked':
    case 'unknown':
      return '下一步：先 action=check 获取最新判定（或稍后重试）。';
    default:
      return null;
  }
}

function summarizeCheck(value) {
  const evaluation = value?.evaluation ?? {};
  const upstream = value?.upstream ?? {};
  const local = value?.local ?? {};
  const lines = [];
  lines.push(`本地 build：${local.build ?? '?'}（${local.release ?? '?'}）`);
  if (upstream.file) lines.push(`镜像 etag：${upstream.file.etag ?? '?'}（${upstream.file.lastModified ?? '?'}）`);
  if (upstream.mirror?.build != null) {
    lines.push(`镜像包内 build：${upstream.mirror.build}（${upstream.mirror.release ?? '?'}）`);
  }
  lines.push(`CCP 官方 build：${upstream.official?.build ?? '?'}（${upstream.official?.releaseDate ?? '?'}）`);
  const verdict = evaluation.verdict ?? 'unknown';
  lines.push(`状态：${formatVerdict(verdict)}（${verdict}）`);
  for (const note of evaluation.notes ?? []) lines.push(`  · ${note}`);
  const step = nextStep(verdict);
  if (step) lines.push(step);
  for (const error of upstream.errors ?? []) lines.push(`  ! ${error}`);
  return lines.join('\n');
}

function summarizeStatus(status) {
  const lines = [];
  const local = status.local ?? {};
  const meta = local.meta ?? {};
  lines.push(`SDE 快照：${local.archiveExists ? local.archivePath : '缺失'}`);
  lines.push(`本地 build：${meta.sde_build ?? '?'}（${meta.sde_release ?? '?'}）`);
  lines.push(`本地 etag：${meta.etag ?? '?'}`);
  const stored = status.upstream ?? null;
  const upstream = stored?.upstream ?? stored;
  if (upstream?.file) {
    lines.push(`上游 etag：${upstream.file.etag ?? '?'}（${upstream.file.lastModified ?? '?'}）`);
    if (upstream.mirror?.build != null) {
      lines.push(`镜像包内 build：${upstream.mirror.build}（${upstream.mirror.release ?? '?'}）`);
    }
    lines.push(`CCP 官方 build：${upstream.official?.build ?? '?'}（${upstream.official?.releaseDate ?? '?'}）`);
    if (stored?.checkedAt) {
      const age = Math.max(0, Math.round((Date.now() - new Date(stored.checkedAt).getTime()) / 1000));
      lines.push(`（以上是缓存读数：${stored.checkedAt}，${age} 秒前；要刷新用 action=check）`);
    }
  } else {
    lines.push('上游：尚未检查（运行 action=check）');
  }
  lines.push(`状态：${formatVerdict(status.verdict)}`);
  for (const note of status.verdictNotes ?? []) lines.push(`  · ${note}`);
  const step = nextStep(status.verdict);
  if (step) lines.push(step);
  if (status.audit?.job) {
    lines.push(`校对任务：${status.audit.job.status} ${status.audit.job.phase ?? ''} ${status.audit.job.error ?? ''}`.trim());
  }
  if (status.audit?.lastReport) {
    const report = status.audit.lastReport;
    lines.push(`最近报告：${report.id}（错误 ${report.summary?.errors ?? 0}，警告 ${report.summary?.warnings ?? 0}）`);
  }
  lines.push(`基线：${status.baseline ? `build ${status.baseline.build}（${status.baseline.savedAt}）` : '未建立'}`);
  const delta = status.delta;
  if (delta) {
    if (!delta.hasBaseline) lines.push('自上次更新：还没有基线，先运行一次 action=baseline');
    else if (delta.same) lines.push(`自上次更新：当前 build ${delta.currentBuild} 就是基线，暂无变动`);
    else {
      const bits = [];
      for (const [key, count] of Object.entries(delta.tables?.added ?? {})) bits.push(`${key}+${count}`);
      for (const [key, count] of Object.entries(delta.tables?.removed ?? {})) bits.push(`${key}-${count}`);
      lines.push(
        `自上次更新：${delta.baselineBuild} → ${delta.currentBuild}；表 ${bits.length ? bits.join(' ') : '尚未校对'}`,
      );
      if (delta.types) {
        lines.push(
          `  物品：新增 ${delta.types.added}，移除 ${delta.types.removed}，字段变化 ${delta.types.changed}`,
        );
      } else {
        lines.push('  物品：还没有 types 差异（action=snapshot 后 action=types-diff）');
      }
    }
  }
  const snapshot = status.snapshots?.current ?? null;
  if (snapshot) {
    lines.push(
      `types 快照：build ${snapshot.build}，${snapshot.records} 条（published ${snapshot.published}，` +
        `带市场分类 ${snapshot.publishedWithMarketGroup}），${(snapshot.bytes / 1048576).toFixed(1)} MB`,
    );
  } else {
    lines.push(`types 快照：当前 build 没有（共 ${status.snapshots?.total ?? 0} 份）；运行 action=snapshot 生成`);
  }
  lines.push(`报告数：${status.reports?.total ?? 0}`);
  for (const project of status.projects ?? []) {
    const flagged = (project.artifacts ?? []).filter((item) => item.stale || !item.exists);
    const external = project.external;
    lines.push(
      `项目 ${project.name}：${project.rootExists ? '存在' : '路径不存在'}，` +
        `产物 ${project.artifacts?.length ?? 0} 个，过期 ${project.staleCount ?? 0}，缺失 ${project.missingCount ?? 0}` +
        (flagged.length ? `（${flagged.map((item) => item.path).join(', ')}）` : '') +
        (external?.differs
          ? `；项目自带快照 build ${external.build} ≠ 插件 build ${status.delta?.currentBuild ?? '?'}（以插件 sde/ 为准）`
          : ''),
    );
  }
  return lines.join('\n');
}

function summarizeSnapshot(value) {
  const snapshot = value?.snapshot ?? value;
  if (!snapshot?.records) return JSON.stringify(value, null, 2);
  const artifacts = snapshot.artifacts ?? {};
  return [
    `types 快照：build ${snapshot.build}（${snapshot.generatedAt}）`,
    `记录 ${snapshot.records} 条，published ${snapshot.published} 条，其中带市场分类 ${snapshot.publishedWithMarketGroup} 条`,
    `大小 ${(snapshot.bytes / 1048576).toFixed(1)} MB，sha256 ${String(snapshot.sha256).slice(0, 16)}…`,
    `文件 ${snapshot.file}`,
    artifacts.marketGroups
      ? `市场分类树 ${artifacts.marketGroups.count} 组 / ${artifacts.marketGroups.roots} 个根（${artifacts.marketGroups.file}）`
      : null,
    artifacts.catalog
      ? `catalog ${artifacts.catalog.records} 条（${artifacts.catalog.file}）`
      : null,
    `字段 ${(snapshot.fields ?? []).join(' / ')}`,
  ]
    .filter(Boolean)
    .join('\n');
}

function summarizeTypesDiff(value) {
  const report = value?.report ?? value;
  const diff = report?.diff;
  if (!diff?.counts) return JSON.stringify(value, null, 2);
  const lines = [];
  lines.push(`types 差异：build ${report.build?.from} → ${report.build?.to}`);
  lines.push(
    `新增 ${diff.counts.added}，移除 ${diff.counts.removed}，字段变化 ${diff.counts.changed}（${diff.counts.before} → ${diff.counts.after}）`,
  );
  for (const [field, bucket] of Object.entries(diff.changed ?? {})) {
    lines.push(`  ${field}：${bucket.count} 条`);
    for (const sample of (bucket.samples ?? []).slice(0, 3)) {
      lines.push(`    #${sample.type_id} ${sample.name}: ${JSON.stringify(sample.from)} → ${JSON.stringify(sample.to)}`);
    }
  }
  const show = (label, records) => {
    if (!records?.length) return;
    lines.push(`${label}：`);
    for (const record of records.slice(0, 8)) {
      lines.push(`    #${record.type_id} ${record.name}（${record.published ? 'published' : 'unpublished'}）`);
    }
  };
  show('新增物品', diff.added);
  show('移除物品', diff.removed);
  return lines.join('\n');
}

function summarizeReport(report) {
  if (report?.kind === 'types-diff') return summarizeTypesDiff(report);
  const lines = [];
  lines.push(`报告：${report.id}（${report.kind === 'external' ? '外部导入' : '本地校对'}，${report.createdAt}）`);
  if (report.build?.version) lines.push(`build ${report.build.version}（${report.build.release ?? '?'}）`);
  if (report.summary) {
    lines.push(
      `错误 ${report.summary.errors}，警告 ${report.summary.warnings}，提示 ${report.summary.infos}，记录 ${report.summary.records} 条`,
    );
  }
  const baseline = report.baseline;
  if (baseline?.added) {
    const added = Object.entries(baseline.added).filter(([, count]) => count > 0);
    const removed = Object.entries(baseline.removed ?? {}).filter(([, count]) => count > 0);
    if (added.length || removed.length) {
      lines.push(`与基线差异：新增 ${added.map(([key, count]) => `${key}+${count}`).join(' ') || '无'}`);
      lines.push(`            移除 ${removed.map(([key, count]) => `${key}-${count}`).join(' ') || '无'}`);
    }
  }
  const rules = report.rules ?? [];
  const errors = rules.filter((rule) => rule.level === 'error').slice(0, 12);
  const warnings = rules.filter((rule) => rule.level === 'warn').slice(0, 8);
  for (const rule of [...errors, ...warnings]) {
    lines.push(`[${rule.level}] ${rule.title} × ${rule.count}`);
    for (const sample of (rule.samples ?? []).slice(0, 3)) {
      lines.push(`    ${typeof sample === 'string' ? sample : JSON.stringify(sample)}`);
    }
  }
  return lines.join('\n');
}

export function createTool(guard) {
  return {
    name: 'eve_sde',
    description:
      'Check and proofread the local CCP SDE (EVE Ref reference-data) snapshot used by the EVE Online projects. ' +
      'Agents may use this plugin\'s SDE update capability on demand: when check/status reports the local snapshot is out of date (update-available), call action=fetch yourself — no need to wait for a human to click the panel, and this is not a scheduled or background task. ' +
      'waiting-for-mirror means CCP has published a new build but EVE Ref has not rebuilt its archive yet: re-check later and do not fetch. ' +
      'The plugin only updates its own snapshot and state; it never touches workspace data or scripts. ' +
      'Actions: status (snapshot, last upstream reading, baselines, types snapshots, project artifacts), check (compare local build/etag with EVE Ref and the official CCP build), ' +
      'fetch (download the upstream archive into the plugin-owned sde/ directory, verified by size and ETag; it becomes the only snapshot every later read uses), ' +
      'adopt (copy a build fetched elsewhere into that sde/ directory), ' +
      'audit (stream every member, verify cross-table references and Chinese names, diff against the baseline; the heavy job runs in-process and returns when done), ' +
      'baseline (audit and store the current build as the baseline), snapshot (write the full types table of the current build as a durable JSONL snapshot: type_id/name/name_zh/group_id/published/market_group_id/icon_id), ' +
      'types-diff (field-level diff between two types snapshots, default the newest two: added / removed / changed names, groups, published flags, market groups, icons), ' +
      'reports (list stored reports), report (read one by id), import (store an audit produced in another conversation), clean (delete the unpack cache).',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ACTIONS, description: 'Operation to run.' },
        id: { type: 'string', description: 'Report id for action=report.' },
        title: { type: 'string', description: 'Title for action=import.' },
        source: { type: 'string', description: 'Where an imported audit came from, for action=import.' },
        text: { type: 'string', description: 'The pasted audit text, for action=import.' },
        from: { type: 'string', description: 'Older build for action=types-diff; defaults to the second newest snapshot.' },
        to: { type: 'string', description: 'Newer build for action=types-diff; defaults to the newest snapshot.' },
        path: { type: 'string', description: 'Source archive for action=adopt.' },
        expectBuild: { type: 'number', description: 'For action=adopt: refuse the copy unless the archive carries this build.' },
        force: { type: 'boolean', description: 'For action=fetch: download even when the ETag still matches or the mirror still holds the previous build.' },
      },
      required: ['action'],
      additionalProperties: false,
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (args, value) => {
        const action = String(args?.action ?? 'status');
        let text;
        if (action === 'status') text = value && value.verdict ? summarizeStatus(value) : JSON.stringify(value, null, 2);
        else if (action === 'check') text = summarizeCheck(value);
        else if (action === 'audit' || action === 'baseline') {
          text = value?.report ? summarizeReport(value.report) : JSON.stringify(value, null, 2);
        } else if (action === 'snapshot') text = summarizeSnapshot(value);
        else if (action === 'fetch' && value?.changed === false) {
          text = [
            `未下载：${value.reason ?? '已是最新'}`,
            `本地 build：${value.meta?.sde_build ?? '?'}（${value.meta?.sde_release ?? '?'}）`,
          ].join('\n');
        } else if (action === 'fetch' || action === 'adopt') {
          text = value?.meta
            ? [
                `${action === 'fetch' ? '已下载' : '已复制'}快照：build ${value.meta.sde_build ?? '?'}（${value.meta.sde_release ?? '?'}）`,
                `大小 ${(value.meta.size / 1048576).toFixed(1)} MB，etag ${value.meta.etag}`,
                `文件 ${value.file}`,
                value.previousBuild != null ? `上一版 build ${value.previousBuild}` : null,
                '下一步：action=audit 与基线比对（会自动补 types 快照与差异）',
              ]
                .filter(Boolean)
                .join('\n')
            : JSON.stringify(value, null, 2);
        } else if (action === 'types-diff') text = summarizeTypesDiff(value);
        else if (action === 'report') text = value?.kind ? summarizeReport(value) : JSON.stringify(value, null, 2);
        else text = JSON.stringify(value, null, 2);
        return [{ type: 'text', text: clip(text) }];
      },
    },
    timeoutMs: 900000,
    execute: async (args) => {
      const action = String(args?.action ?? 'status');
      switch (action) {
        case 'status':
          return await guard.status();
        case 'check':
          return await guard.checkUpdate();
        case 'fetch':
          return await guard.fetchSnapshot({ force: args?.force === true });
        case 'adopt':
          return await guard.adoptArchive({ path: args?.path, expectBuild: args?.expectBuild ?? null });
        case 'audit':
          return { job: guard.startAudit({ saveAsBaseline: false }) };
        case 'baseline':
          return { report: await guard.auditNow({ saveAsBaseline: true }) };
        case 'snapshot':
          return await guard.buildTypesSnapshot();
        case 'types-diff':
          return await guard.diffTypeSnapshots({ from: args?.from, to: args?.to });
        case 'reports':
          return await guard.listReports();
        case 'report':
          return await guard.readReport(args?.id);
        case 'import':
          return await guard.importReport({ title: args?.title, source: args?.source, text: args?.text });
        case 'clean':
          return await guard.cleanCache();
        default:
          throw new Error(`unknown action: ${action}`);
      }
    },
  };
}
