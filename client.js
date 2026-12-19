/**
 * dsh-EVE-SDE-Updater — Client half.
 *
 * Registers two seats:
 *   - `sidebar.panellist` id `eve-sde`, order 15: the left-sidebar quick entry
 *     directly below 自动化任务 (the shipped `schedules` panel at order 10).
 *   - `main` key `eve-sde`: the panel the sidebar entry selects.
 *
 * The panel reads and drives the Host through `/eve-sde/api` (see lib/http.mjs).
 * All visible text goes through the Client locale service's active locale.
 */
window.__ModuleLoader__.load({
  id: 'dsh-eve-sde-updater',
  factory(require) {
    const React = require('react');
    const h = React.createElement;

    const API = '/eve-sde/api';
    const NS = 'eve-sde';

    const DICT = {
      zh: {
        nav: 'SDE 校对',
        title: 'EVE SDE 更新校对',
        subtitle: '对照 EVE Ref 与 CCP 官方 build 检查本地 SDE 快照，校验压缩包成员、表间引用与中文名。agent 可按需调用本插件的 SDE 更新功能。',
        refresh: '刷新',
        check: '检查更新',
        audit: '运行校对',
        baseline: '校对并设基线',
        clean: '清理缓存',
        save: '保存导入',
        loading: '正在读取状态…',
        localBuild: '本地 build',
        upstreamEtag: '上游 etag',
        officialBuild: 'CCP 官方 build',
        verdict: '状态',
        verdictUpToDate: '已是最新',
        verdictUpdate: '需要更新',
        verdictWaiting: '等待镜像重建',
        verdictMissing: '快照缺失',
        verdictUnchecked: '尚未检查',
        verdictUnknown: '未知',
        secSnapshot: '快照与来源',
        secAudit: '校对',
        secProjects: '项目产物',
        secReports: '报告',
        secImport: '导入外部校对结果',
        archive: '压缩包',
        archiveSize: '大小',
        release: '发布',
        fetchedAt: '下载时间',
        sha256: 'SHA-256',
        indexUrl: '镜像索引',
        officialUrl: '官方来源',
        notes: '备注',
        cache: '解包缓存',
        members: '成员',
        auditIdle: '尚未运行校对',
        auditRunning: '校对进行中',
        auditLast: '最近一次校对',
        errors: '错误',
        warnings: '警告',
        infos: '提示',
        records: '记录',
        duration: '耗时',
        baselineLine: '基线',
        baselineNone: '未建立',
        added: '新增',
        removed: '移除',
        noRules: '没有发现问题。',
        project: '项目',
        externalSdeWarning: '项目自带快照与插件不一致（以插件 sde/ 为准）',
        artifacts: '产物',
        stale: '过期',
        missing: '缺失',
        ok: '正常',
        reportsEmpty: '还没有报告。',
        reportAudit: '本地校对',
        reportExternal: '外部导入',
        open: '查看',
        back: '返回列表',
        importTitle: '标题',
        importSource: '来源',
        importText: '内容',
        importPlaceholder: '粘贴另一个对话的 SDE 校验结果（文本或 JSON 均可）…',
        importHint: '存进报告列表，供后续对照与复盘。',
        noticeChecked: '已重新检查上游',
        noticeAudit: '校对已开始，完成后这里会自动刷新',
        noticeImport: '导入已保存',
        noticeClean: '解包缓存已清理',
        busy: '处理中…',
        levelError: '错误',
        levelWarn: '警告',
        levelInfo: '提示',
        countTable: '成员清单',
        file: '文件',
        recordsCol: '记录数',
        samples: '样例',
        secTypes: '类型快照',
        typesIntro: '把完整 types 表落盘成一份可对比的快照；派生市场目录回答不了“这周多了什么”。',
        typesBuild: '快照 build',
        typesRecords: '记录数',
        typesPublished: 'published',
        typesWithMarket: '带市场分类',
        typesSize: '文件大小',
        typesGenerated: '生成时间',
        typesMissing: '当前 build 还没有快照',
        buildSnapshot: '生成类型快照',
        diffLatest: '对比最近两版',
        marketGroups: '市场分类树',
        catalog: 'catalog',
        typesDiff: '类型差异',
        changed: '字段变化',
        fieldName: '名称',
        fieldNameZh: '中文名',
        fieldGroup: '分组',
        fieldPublished: '发布状态',
        fieldMarketGroup: '市场分类',
        fieldIcon: '图标',
        noticeSnapshot: '类型快照已生成',
        noticeTypesDiff: '类型差异已生成并存入报告',
        needTwoSnapshots: '至少需要两个 build 的快照',
        deltaTitle: '自上次 SDE 更新以来的变动',
        deltaNoBaseline: '还没有基线：先运行一次「校对并设基线」，之后每次更新都能自动比对。',
        deltaSame: '当前 build 就是基线，暂无变动。EVE Ref 出新 build 后，运行校对会自动与基线比对。',
        deltaTables: '各表',
        deltaItems: '物品',
        deltaNotAudited: '还没在校对里比对过：运行「运行校对」。',
        noChanges: '无变化',
        deltaNoTypesDiff: '还没有物品级差异：生成类型快照后「对比最近两版」。',
        currentBuild: '当前 build',
        checkNow: '立即检查更新',
        fetch: '下载新快照',
        noticeFetched: '快照已下载，可运行校对查看变动',
        sdeDir: '快照目录',
        extractDir: '展开目录',
        mirrorBuild: '镜像包内',
        cached: '缓存',
        lastCheck: '上次检查',
        reportsTotal: '共',
        buildLine: 'build',
        reportDetail: '报告详情',
        verdictNotesTitle: '判断依据',
      },
      en: {
        nav: 'SDE audit',
        title: 'EVE SDE updater',
        subtitle:
          'Checks the local SDE snapshot against EVE Ref and the official CCP build, then proofreads archive members, cross-table references and Chinese names. Agents can use the SDE update on demand.',
        refresh: 'Refresh',
        check: 'Check for updates',
        audit: 'Run audit',
        baseline: 'Audit + set baseline',
        clean: 'Clear cache',
        save: 'Save import',
        loading: 'Loading status…',
        localBuild: 'Local build',
        upstreamEtag: 'Upstream etag',
        officialBuild: 'CCP official build',
        verdict: 'Status',
        verdictUpToDate: 'Up to date',
        verdictUpdate: 'Update available',
        verdictWaiting: 'Waiting for the mirror',
        verdictMissing: 'Snapshot missing',
        verdictUnchecked: 'Not checked yet',
        verdictUnknown: 'Unknown',
        secSnapshot: 'Snapshot and sources',
        secAudit: 'Audit',
        secProjects: 'Project artifacts',
        secReports: 'Reports',
        secImport: 'Import an external audit',
        archive: 'Archive',
        archiveSize: 'Size',
        release: 'Release',
        fetchedAt: 'Fetched at',
        sha256: 'SHA-256',
        indexUrl: 'Mirror index',
        officialUrl: 'Official source',
        notes: 'Notes',
        cache: 'Unpack cache',
        members: 'members',
        auditIdle: 'No audit has run yet',
        auditRunning: 'Audit running',
        auditLast: 'Last audit',
        errors: 'Errors',
        warnings: 'Warnings',
        infos: 'Infos',
        records: 'Records',
        duration: 'Duration',
        baselineLine: 'Baseline',
        baselineNone: 'not set',
        added: 'added',
        removed: 'removed',
        noRules: 'Nothing to report.',
        project: 'Project',
        externalSdeWarning: 'A project keeps its own snapshot with a different build (plugin sde/ wins)',
        artifacts: 'Artifacts',
        stale: 'stale',
        missing: 'missing',
        ok: 'ok',
        reportsEmpty: 'No reports yet.',
        reportAudit: 'Local audit',
        reportExternal: 'External import',
        open: 'Open',
        back: 'Back to list',
        importTitle: 'Title',
        importSource: 'Source',
        importText: 'Content',
        importPlaceholder: 'Paste the SDE verification result from another conversation (text or JSON)…',
        importHint: 'Stored in the report list for later comparison.',
        noticeChecked: 'Upstream re-checked',
        noticeAudit: 'Audit started; this panel refreshes when it finishes',
        noticeImport: 'Import saved',
        noticeClean: 'Unpack cache cleared',
        busy: 'Working…',
        levelError: 'errors',
        levelWarn: 'warnings',
        levelInfo: 'infos',
        countTable: 'Members',
        file: 'File',
        recordsCol: 'Records',
        samples: 'Samples',
        secTypes: 'Types snapshots',
        typesIntro:
          'Keeps the whole types table on disk as a comparable snapshot; a derived market catalog cannot answer "what changed this week".',
        typesBuild: 'Snapshot build',
        typesRecords: 'Records',
        typesPublished: 'Published',
        typesWithMarket: 'With market group',
        typesSize: 'File size',
        typesGenerated: 'Generated',
        typesMissing: 'no snapshot for the current build',
        buildSnapshot: 'Build types snapshot',
        diffLatest: 'Diff newest two',
        marketGroups: 'Market groups',
        catalog: 'Catalog',
        typesDiff: 'Types diff',
        changed: 'Field changes',
        fieldName: 'name',
        fieldNameZh: 'zh name',
        fieldGroup: 'group',
        fieldPublished: 'published',
        fieldMarketGroup: 'market group',
        fieldIcon: 'icon',
        noticeSnapshot: 'Types snapshot written',
        noticeTypesDiff: 'Types diff written to reports',
        needTwoSnapshots: 'Two snapshot builds are required',
        deltaTitle: 'Changes since the last SDE update',
        deltaNoBaseline: 'No baseline yet: run "Audit + set baseline" once and every later update is compared automatically.',
        deltaSame: 'The current build is the baseline; nothing changed yet. Once EVE Ref publishes a new build, the audit compares it for you.',
        deltaTables: 'Tables',
        deltaItems: 'Items',
        deltaNotAudited: 'Not compared yet: run "Run audit".',
        noChanges: 'no changes',
        deltaNoTypesDiff: 'No item-level delta yet: build a types snapshot, then "Diff newest two".',
        currentBuild: 'current build',
        checkNow: 'Check for updates now',
        fetch: 'Download snapshot',
        noticeFetched: 'Snapshot downloaded; run an audit to see the change',
        sdeDir: 'Snapshot directory',
        extractDir: 'Unpacked',
        mirrorBuild: 'mirror',
        cached: 'cached',
        lastCheck: 'Last check',
        reportsTotal: 'total',
        buildLine: 'build',
        reportDetail: 'Report detail',
        verdictNotesTitle: 'Reasoning',
      },
    };

    function activeLocale(appCtx) {
      try {
        const snapshot = appCtx?.locale?.getLocale?.();
        if (snapshot?.active) return snapshot.active;
      } catch {
        /* fall through */
      }
      const browser = typeof navigator !== 'undefined' ? navigator.language : 'zh';
      return String(browser).toLowerCase().startsWith('zh') ? 'zh' : 'en';
    }

    function translate(appCtx, key) {
      const dict = DICT[activeLocale(appCtx)] ?? DICT.en;
      return dict[key] ?? DICT.en[key] ?? key;
    }

    function useTranslation(appCtx) {
      const [, setTick] = React.useState(0);
      React.useEffect(() => {
        const locale = appCtx?.locale;
        if (!locale?.subscribe) return undefined;
        return locale.subscribe(() => setTick((tick) => tick + 1));
      }, [appCtx]);
      return React.useCallback((key) => translate(appCtx, key), [appCtx]);
    }

    function baseUrl() {
      if (typeof location === 'undefined') return '';
      return /^https?:$/.test(location.protocol) ? location.origin : '';
    }

    function deadline(ms) {
      try {
        return typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(ms) : undefined;
      } catch {
        return undefined;
      }
    }

    async function request(action, payload, query, timeoutMs = 120000) {
      const headers = { 'x-eve-sde-client': '1' };
      let url = baseUrl() + API;
      let init;
      if (payload === undefined) {
        const params = new URLSearchParams({ action });
        for (const [key, value] of Object.entries(query ?? {})) {
          if (value != null) params.set(key, String(value));
        }
        url += `?${params.toString()}`;
        init = { headers, signal: deadline(timeoutMs) };
      } else {
        headers['content-type'] = 'application/json';
        init = {
          method: 'POST',
          headers,
          body: JSON.stringify({ action, ...payload }),
          signal: deadline(timeoutMs),
        };
      }
      const response = await fetch(url, init);
      let body = null;
      try {
        body = await response.json();
      } catch {
        body = null;
      }
      if (!response.ok || !body || body.ok !== true) {
        throw new Error(body?.error ?? `HTTP ${response.status}`);
      }
      return body.value;
    }

    /* ------------------------------------------------------------- helpers */

    function formatBytes(bytes) {
      if (typeof bytes !== 'number' || !Number.isFinite(bytes)) return '—';
      if (bytes < 1024) return `${bytes} B`;
      const units = ['KB', 'MB', 'GB'];
      let value = bytes / 1024;
      let index = 0;
      while (value >= 1024 && index < units.length - 1) {
        value /= 1024;
        index += 1;
      }
      return `${value.toFixed(value >= 100 ? 0 : 1)} ${units[index]}`;
    }

    function formatTime(value) {
      if (!value) return '—';
      const date = new Date(value);
      if (Number.isNaN(date.getTime())) return String(value);
      const pad = (n) => String(n).padStart(2, '0');
      return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(
        date.getMinutes(),
      )}:${pad(date.getSeconds())}`;
    }

    const FIELD_LABELS = {
      name: 'fieldName',
      name_zh: 'fieldNameZh',
      group_id: 'fieldGroup',
      published: 'fieldPublished',
      market_group_id: 'fieldMarketGroup',
      icon_id: 'fieldIcon',
    };

    function jsonText(value) {
      return typeof value === 'string' ? value : JSON.stringify(value);
    }

    function renderTypesDiffBlock(diff, t) {
      if (!diff?.counts) return null;
      const changed = Object.entries(diff.changed ?? {});
      const list = (label, records, total) =>
        records?.length
          ? h(
              'details',
              { className: 'eveSde-details' },
              h('summary', null, `${label} ${total}`),
              h(
                'pre',
                { className: 'eveSde-pre' },
                records
                  .slice(0, 150)
                  .map((record) => `#${record.type_id} ${record.name}${record.published ? '' : ' (unpublished)'}`)
                  .join('\n'),
              ),
            )
          : null;
      return h(
        'div',
        { className: 'eveSde-diffBlock' },
        h(
          'div',
          { className: 'eveSde-chips' },
          h(Badge, { tone: 'ok', text: `${t('added')} ${diff.counts.added}` }),
          h(Badge, { tone: 'err', text: `${t('removed')} ${diff.counts.removed}` }),
          h(Badge, { tone: 'warn', text: `${t('changed')} ${diff.counts.changed}` }),
          h(Badge, { tone: 'idle', text: `${diff.counts.before} → ${diff.counts.after}` }),
        ),
        changed.length
          ? h(
              'table',
              { className: 'eveSde-table' },
              h(
                'thead',
                null,
                h('tr', null, h('th', null, t('changed')), h('th', null, t('recordsCol')), h('th', null, t('samples'))),
              ),
              h(
                'tbody',
                null,
                changed.map(([field, bucket]) =>
                  h(
                    'tr',
                    { key: field },
                    h('td', null, t(FIELD_LABELS[field] ?? 'changed')),
                    h('td', null, String(bucket.count)),
                    h(
                      'td',
                      null,
                      (bucket.samples ?? [])
                        .slice(0, 2)
                        .map((sample) => `#${sample.type_id} ${sample.name}: ${jsonText(sample.from)} → ${jsonText(sample.to)}`)
                        .join('；') || '—',
                    ),
                  ),
                ),
              ),
            )
          : h('div', { className: 'eveSde-hint' }, t('noRules')),
        list(t('added'), diff.added, diff.counts.added),
        list(t('removed'), diff.removed, diff.counts.removed),
      );
    }

    const TABLE_LABELS = {
      zh: {
        types: '物品',
        blueprints: '蓝图',
        groups: '分组',
        categories: '分类',
        market_groups: '市场分类',
        skills: '技能',
        regions: '星域',
        constellations: '星座',
        solar_systems: '星系',
        stargates: '星门',
        npc_stations: 'NPC 空间站',
        schematics: '行星工业',
        npc_corporations: 'NPC 军团',
        mutaplasmids: '突变质体',
        dogma_attributes: '属性',
      },
      en: {
        types: 'types',
        blueprints: 'blueprints',
        groups: 'groups',
        categories: 'categories',
        market_groups: 'market groups',
        skills: 'skills',
        regions: 'regions',
        constellations: 'constellations',
        solar_systems: 'solar systems',
        stargates: 'stargates',
        npc_stations: 'NPC stations',
        schematics: 'schematics',
        npc_corporations: 'NPC corporations',
        mutaplasmids: 'mutaplasmids',
        dogma_attributes: 'dogma attributes',
      },
    };

    function tableLabel(appCtx, key) {
      const table = TABLE_LABELS[activeLocale(appCtx)] ?? TABLE_LABELS.en;
      return table[key] ?? key;
    }

    /** The "what changed since the last update" card. */
    function renderDelta(delta, appCtx, t) {
      const children = [];
      children.push(
        h(
          'div',
          { className: 'eveSde-chips' },
          h(Badge, { tone: 'idle', text: `${t('baselineLine')} ${delta.baselineBuild ?? '—'}` }),
          delta.baselineSavedAt ? h('span', { className: 'eveSde-hint' }, formatTime(delta.baselineSavedAt)) : null,
          h('span', { className: 'eveSde-hint' }, '→'),
          h(Badge, { tone: delta.same ? 'ok' : 'warn', text: `${t('currentBuild')} ${delta.currentBuild ?? '—'}` }),
        ),
      );

      if (!delta.hasBaseline) {
        children.push(h('div', { className: 'eveSde-hint' }, t('deltaNoBaseline')));
      } else if (delta.same) {
        children.push(h('div', { className: 'eveSde-hint' }, t('deltaSame')));
      } else {
        const bits = [];
        for (const [key, count] of Object.entries(delta.tables?.added ?? {})) {
          bits.push({ key: `${key}-a`, text: `${tableLabel(appCtx, key)} +${count}` });
        }
        for (const [key, count] of Object.entries(delta.tables?.removed ?? {})) {
          bits.push({ key: `${key}-r`, text: `${tableLabel(appCtx, key)} −${count}` });
        }
        children.push(
          h(
            'div',
            { className: 'eveSde-deltaRow' },
            h('span', { className: 'eveSde-k' }, t('deltaTables')),
            bits.length
              ? h(
                  'div',
                  { className: 'eveSde-chips' },
                  bits.map((bit) => h(Badge, { key: bit.key, tone: 'warn', text: bit.text })),
                )
              : h('span', { className: 'eveSde-hint' }, delta.tables ? t('noChanges') : t('deltaNotAudited')),
          ),
        );
        children.push(
          h(
            'div',
            { className: 'eveSde-deltaRow' },
            h('span', { className: 'eveSde-k' }, t('deltaItems')),
            delta.types
              ? h(
                  'div',
                  { className: 'eveSde-chips' },
                  h(Badge, { key: 'a', tone: 'ok', text: `${t('added')} ${delta.types.added}` }),
                  h(Badge, { key: 'r', tone: 'err', text: `${t('removed')} ${delta.types.removed}` }),
                  h(Badge, { key: 'c', tone: 'warn', text: `${t('changed')} ${delta.types.changed}` }),
                )
              : h('span', { className: 'eveSde-hint' }, t('deltaNoTypesDiff')),
          ),
        );
      }

      return h('div', { className: 'eveSde-delta' }, children);
    }

    function verdictTone(verdict) {
      if (verdict === 'up-to-date') return 'ok';
      if (verdict === 'update-available') return 'warn';
      if (verdict === 'waiting-for-mirror') return 'warn';
      if (verdict === 'missing') return 'err';
      return 'idle';
    }

    /**
     * `status.upstream` carries the flattened reading; a Host generation that
     * still stores the whole check nests the reading one level deeper. Accept
     * both so a panel loaded across a plugin reload keeps working.
     */
    function upstreamView(status) {
      const raw = status?.upstream;
      if (!raw) return null;
      const inner = raw.upstream ?? raw;
      return {
        checkedAt: raw.checkedAt ?? inner.checkedAt ?? null,
        file: inner.file ?? null,
        official: inner.official ?? null,
        errors: inner.errors ?? [],
      };
    }

    function levelTone(level) {
      return level === 'error' ? 'err' : level === 'warn' ? 'warn' : 'idle';
    }

    /* ------------------------------------------------------------ elements */

    function Badge(props) {
      return h('span', { className: `eveSde-badge eveSde-badge--${props.tone ?? 'idle'}` }, props.text);
    }

    function KeyValue(props) {
      return h(
        'div',
        { className: 'eveSde-kv' },
        h('span', { className: 'eveSde-k' }, props.label),
        h('span', { className: `eveSde-v2 ${props.mono ? 'eveSde-mono' : ''}` }, props.children ?? '—'),
      );
    }

    function Section(props) {
      return h(
        'section',
        { className: 'eveSde-card eveSde-section' },
        h('div', { className: 'eveSde-sectionHead' }, h('h2', { className: 'eveSde-secTitle' }, props.title), props.actions),
        props.children,
      );
    }

    function NavIcon(props) {
      const size = props.size ?? 16;
      return h(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 24 24',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.6,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': 'true',
          style: { display: 'block' },
        },
        h('circle', { cx: 11, cy: 11, r: 6.4 }),
        h('path', { d: 'M11 6.6v2.4M11 13v2.4M6.6 11h2.4M13 11h2.4' }),
        h('path', { d: 'M15.8 15.8 20 20' }),
      );
    }

    /* --------------------------------------------------------------- panel */

    function Panel(props) {
      const appCtx = props.appCtx;
      const t = useTranslation(appCtx);

      const [status, setStatus] = React.useState(null);
      const [error, setError] = React.useState(null);
      const [notice, setNotice] = React.useState(null);
      const [busy, setBusy] = React.useState(null);
      const [report, setReport] = React.useState(null);
      const [typesDiff, setTypesDiff] = React.useState(null);
      const [form, setForm] = React.useState({ title: '', source: '', text: '' });

      const refresh = React.useCallback(async () => {
        try {
          const value = await request('status');
          setStatus(value);
          setError(null);
        } catch (err) {
          setError(String(err?.message ?? err));
        }
      }, []);

      React.useEffect(() => {
        refresh();
      }, [refresh]);

      const running = status?.audit?.job?.status === 'running';
      React.useEffect(() => {
        if (!running) return undefined;
        const timer = setInterval(() => {
          refresh();
        }, 2500);
        return () => clearInterval(timer);
      }, [running, refresh]);

      React.useEffect(() => {
        if (!notice) return undefined;
        const timer = setTimeout(() => setNotice(null), 5000);
        return () => clearTimeout(timer);
      }, [notice]);

      async function run(name, operation, message) {
        setBusy(name);
        setError(null);
        try {
          await operation();
          if (message) setNotice(message);
          await refresh();
        } catch (err) {
          setError(String(err?.message ?? err));
        } finally {
          setBusy(null);
        }
      }

      const local = status?.local ?? null;
      const meta = local?.meta ?? null;
      const upstream = upstreamView(status);
      const job = status?.audit?.job ?? null;
      const last = status?.audit?.lastReport ?? null;
      const verdict = status?.verdict ?? 'unchecked';

      const verdictLabel = {
        'up-to-date': t('verdictUpToDate'),
        'update-available': t('verdictUpdate'),
        'waiting-for-mirror': t('verdictWaiting'),
        missing: t('verdictMissing'),
        unchecked: t('verdictUnchecked'),
      }[verdict] ?? t('verdictUnknown');

      const buttons = h(
        'div',
        { className: 'eveSde-actions eveSde-actions--start' },
        h(
          'button',
          {
            className: 'eveSde-btn eveSde-btn--primary',
            disabled: Boolean(busy),
            onClick: () => run('check', () => request('check', {}), t('noticeChecked')),
          },
          busy === 'check' ? t('busy') : t('checkNow'),
        ),
        h(
          'button',
          {
            className: 'eveSde-btn',
            disabled: Boolean(busy),
            onClick: () =>
              run('fetch', () => request('fetch', {}, undefined, 600000), t('noticeFetched')),
          },
          busy === 'fetch' ? t('busy') : t('fetch'),
        ),
        h(
          'button',
          {
            className: 'eveSde-btn',
            disabled: Boolean(busy) || running,
            onClick: () => run('audit', () => request('audit', {}), t('noticeAudit')),
          },
          t('audit'),
        ),
        h(
          'button',
          {
            className: 'eveSde-btn',
            disabled: Boolean(busy) || running,
            onClick: () => run('baseline', () => request('baseline', {}), t('noticeAudit')),
          },
          t('baseline'),
        ),
        h(
          'button',
          {
            className: 'eveSde-btn',
            disabled: Boolean(busy),
            onClick: () => run('clean', () => request('clean', {}), t('noticeClean')),
          },
          t('clean'),
        ),
        h(
          'button',
          { className: 'eveSde-btn', disabled: Boolean(busy), onClick: () => run('refresh', refresh) },
          t('refresh'),
        ),
      );

      const header = h(
        'header',
        { className: 'eveSde-head' },
        h(
          'div',
          null,
          h('h1', { className: 'eveSde-title' }, t('title')),
          h('p', { className: 'eveSde-sub' }, t('subtitle')),
          h(
            'p',
            { className: 'eveSde-sub eveSde-mono' },
            `${local?.archivePath ?? status?.local?.sdeDir ?? ''}`,
          ),
        ),
      );

      const hero = h(
        'div',
        { className: 'eveSde-card eveSde-hero' },
        h(
          'div',
          { className: 'eveSde-heroTop' },
          h(Badge, { tone: verdictTone(verdict), text: verdictLabel }),
          h('span', { className: 'eveSde-heroFact' }, `${t('localBuild')} ${meta?.sde_build ?? '—'}`),
          h('span', { className: 'eveSde-hint' }, meta?.sde_release ? formatTime(meta.sde_release) : '—'),
          h('span', { className: 'eveSde-heroFact' }, `${t('officialBuild')} ${upstream?.official?.build ?? '—'}`),
          h('span', { className: 'eveSde-heroFact' }, `${t('mirrorBuild')} ${upstream?.mirror?.build ?? '—'}`),
          upstream?.file?.lastModified
            ? h('span', { className: 'eveSde-hint' }, formatTime(upstream.file.lastModified))
            : null,
          upstream?.file?.etag
            ? h('span', { className: 'eveSde-heroFact eveSde-mono' }, `etag ${String(upstream.file.etag).slice(0, 12)}`)
            : null,
        ),
        buttons,
        h(
          'div',
          { className: 'eveSde-hint' },
          `${t('lastCheck')}：${upstream?.checkedAt ? formatTime(upstream.checkedAt) : '—'}` +
            (upstream?.cached
              ? `（${t('cached')}，${
                  (upstream.ageSeconds ?? 0) < 90
                    ? `${upstream.ageSeconds ?? 0} 秒前`
                    : `${Math.round((upstream.ageSeconds ?? 0) / 60)} 分钟前`
                }）`
              : ''),
          (status?.verdictNotes ?? []).length ? ` · ${status.verdictNotes.join(' · ')}` : '',
        ),
      );

      const delta = status?.delta ?? null;
      const deltaSection = delta ? h(Section, { title: t('deltaTitle') }, renderDelta(delta, appCtx, t)) : null;

      const snapshotSection = h(
        Section,
        { title: t('secSnapshot') },
        h(
          'div',
          { className: 'eveSde-kvGrid' },
          h(KeyValue, { label: t('archive'), mono: true }, local?.archiveName ?? '—'),
          h(KeyValue, { label: t('sdeDir'), mono: true }, local?.sdeDir ?? '—'),
          h(KeyValue, { label: t('extractDir'), mono: true }, status?.extraction?.dir ?? '—'),
          h(KeyValue, { label: t('archiveSize') }, formatBytes(local?.size ?? meta?.size)),
          h(KeyValue, { label: t('release') }, meta?.sde_release ? formatTime(meta.sde_release) : '—'),
          h(KeyValue, { label: t('fetchedAt') }, meta?.fetched_at ? formatTime(meta.fetched_at) : '—'),
          h(KeyValue, { label: 'etag', mono: true }, meta?.etag ?? '—'),
          h(KeyValue, { label: t('sha256'), mono: true }, String(meta?.sha256 ?? '—').slice(0, 24)),
          h(KeyValue, { label: t('members') }, local?.memberCount ?? status?.plugin?.requiredMembers ?? '—'),
          h(KeyValue, { label: t('cache') }, formatBytes(status?.cache?.totalBytes)),
        ),
        (status?.verdictNotes ?? []).length
          ? h(
              'div',
              { className: 'eveSde-notes' },
              h('div', { className: 'eveSde-k' }, t('verdictNotesTitle')),
              h(
                'ul',
                null,
                status.verdictNotes.map((note, index) => h('li', { key: index }, note)),
              ),
            )
          : null,
      );

      const auditSection = h(
        Section,
        { title: t('secAudit') },
        job
          ? h(
              'div',
              { className: `eveSde-job eveSde-job--${job.status}` },
              h(
                'div',
                { className: 'eveSde-jobHead' },
                running ? h('span', { className: 'eveSde-spinner' }) : null,
                h('span', null, running ? t('auditRunning') : job.status === 'done' ? t('auditLast') : job.status),
                job.phase ? h('span', { className: 'eveSde-hint' }, job.phase) : null,
              ),
              job.error ? h('div', { className: 'eveSde-errText' }, job.error) : null,
              job.warning ? h('div', { className: 'eveSde-hint' }, job.warning) : null,
              job.summary
                ? h(
                    'div',
                    { className: 'eveSde-chips' },
                    h(Badge, { tone: 'err', text: `${t('errors')} ${job.summary.errors}` }),
                    h(Badge, { tone: 'warn', text: `${t('warnings')} ${job.summary.warnings}` }),
                    h(Badge, { tone: 'idle', text: `${t('records')} ${job.summary.records}` }),
                  )
                : null,
            )
          : h('div', { className: 'eveSde-hint' }, t('auditIdle')),
        last
          ? h(
              'div',
              { className: 'eveSde-lastReport' },
              h(
                'div',
                { className: 'eveSde-reportRow' },
                h('span', { className: 'eveSde-mono' }, last.id),
                h(Badge, { tone: 'err', text: `${t('errors')} ${last.summary?.errors ?? 0}` }),
                h(Badge, { tone: 'warn', text: `${t('warnings')} ${last.summary?.warnings ?? 0}` }),
                h(
                  'button',
                  {
                    className: 'eveSde-btn eveSde-btn--ghost',
                    onClick: () =>
                      run(
                        'open',
                        async () => {
                          const value = await request('report', undefined, { id: last.id });
                          setReport(value);
                        },
                        null,
                      ),
                  },
                  t('open'),
                ),
              ),
              h(
                'div',
                { className: 'eveSde-kvGrid' },
                h(KeyValue, { label: t('baselineLine') }, status?.baseline ? `build ${status.baseline.build}` : t('baselineNone')),
                h(KeyValue, { label: t('duration') }, `${Math.round((last.durationMs ?? 0) / 100) / 10}s`),
              ),
            )
          : null,
      );

      const reportSection = report ? renderReportDetail(report, t, () => setReport(null), run) : null;

      const snapshotCurrent = status?.snapshots?.current ?? null;
      const snapshotEntries = status?.snapshots?.entries ?? [];
      const typesSection = h(
        Section,
        { title: `${t('secTypes')}（${status?.snapshots?.total ?? 0}）` },
        h('div', { className: 'eveSde-hint' }, t('typesIntro')),
        h(
          'div',
          { className: 'eveSde-kvGrid' },
          h(KeyValue, { label: t('typesBuild') }, snapshotCurrent?.build ?? '—'),
          h(KeyValue, { label: t('typesRecords') }, snapshotCurrent?.records ?? '—'),
          h(KeyValue, { label: t('typesPublished') }, snapshotCurrent?.published ?? '—'),
          h(KeyValue, { label: t('typesWithMarket') }, snapshotCurrent?.publishedWithMarketGroup ?? '—'),
          h(KeyValue, { label: t('typesSize') }, snapshotCurrent ? formatBytes(snapshotCurrent.bytes) : '—'),
          h(
            KeyValue,
            { label: t('typesGenerated') },
            snapshotCurrent ? formatTime(snapshotCurrent.generatedAt) : t('typesMissing'),
          ),
        ),
        snapshotCurrent?.artifacts
          ? h(
              'div',
              { className: 'eveSde-chips' },
              h(Badge, {
                tone: 'idle',
                text: `${t('marketGroups')} ${snapshotCurrent.artifacts.marketGroups?.count ?? '—'}（${snapshotCurrent.artifacts.marketGroups?.roots ?? '—'} 根）`,
              }),
              h(Badge, {
                tone: 'idle',
                text: `${t('catalog')} ${snapshotCurrent.artifacts.catalog?.records ?? '—'}`,
              }),
            )
          : null,
        h(
          'div',
          { className: 'eveSde-actions eveSde-actions--start' },
          h(
            'button',
            {
              className: 'eveSde-btn',
              disabled: Boolean(busy),
              onClick: () =>
                run(
                  'snapshot',
                  async () => {
                    await request('snapshot', {});
                  },
                  t('noticeSnapshot'),
                ),
            },
            t('buildSnapshot'),
          ),
          h(
            'button',
            {
              className: 'eveSde-btn',
              disabled: Boolean(busy) || (status?.snapshots?.total ?? 0) < 2,
              title: (status?.snapshots?.total ?? 0) < 2 ? t('needTwoSnapshots') : undefined,
              onClick: () =>
                run(
                  'typesDiff',
                  async () => {
                    const value = await request('types-diff', {});
                    setTypesDiff(value);
                  },
                  t('noticeTypesDiff'),
                ),
            },
            t('diffLatest'),
          ),
        ),
        snapshotEntries.length
          ? h(
              'div',
              { className: 'eveSde-chips' },
              snapshotEntries.map((entry) =>
                h(Badge, {
                  key: entry.build,
                  tone: String(entry.build) === String(snapshotCurrent?.build) ? 'ok' : 'idle',
                  text: `build ${entry.build} · ${entry.records}`,
                }),
              ),
            )
          : null,
        typesDiff ? renderTypesDiffBlock(typesDiff.diff, t) : null,
      );

      const projectsSection = h(
        Section,
        { title: t('secProjects') },
        (status?.projects ?? []).length === 0
          ? h('div', { className: 'eveSde-hint' }, '—')
          : h(
              'table',
              { className: 'eveSde-table' },
              h('thead', null, h('tr', null, h('th', null, t('project')), h('th', null, t('artifacts')), h('th', null, t('stale')), h('th', null, t('missing')))),
              h(
                'tbody',
                null,
                (status?.projects ?? []).map((project) =>
                  h(
                    'tr',
                    { key: project.id },
                    h(
                      'td',
                      null,
                      h('div', null, project.name),
                      h('div', { className: 'eveSde-mono eveSde-hint' }, project.root),
                    ),
                    h('td', null, String(project.artifacts?.length ?? 0)),
                    h(
                      'td',
                      null,
                      project.staleCount > 0
                        ? h(Badge, { tone: 'warn', text: String(project.staleCount) })
                        : h(Badge, { tone: 'ok', text: t('ok') }),
                    ),
                    h(
                      'td',
                      null,
                      project.missingCount > 0
                        ? h(Badge, { tone: 'err', text: String(project.missingCount) })
                        : h(Badge, { tone: 'ok', text: t('ok') }),
                    ),
                  ),
                ),
              ),
            ),
        (status?.projects ?? []).some((project) => project.external?.differs)
          ? h(
              'div',
              { className: 'eveSde-hint' },
              `${t('externalSdeWarning')}：` +
                (status?.projects ?? [])
                  .filter((project) => project.external?.differs)
                  .map((project) => `${project.name} build ${project.external.build}`)
                  .join('；'),
            )
          : null,
      );

      const reportsSection = h(
        Section,
        { title: `${t('secReports')}（${status?.reports?.total ?? 0}）` },
        (status?.reports?.recent ?? []).length === 0
          ? h('div', { className: 'eveSde-hint' }, t('reportsEmpty'))
          : h(
              'div',
              { className: 'eveSde-list' },
              (status?.reports?.recent ?? []).map((entry) =>
                h(
                  'div',
                  { className: 'eveSde-listRow', key: entry.id },
                  h(
                    'div',
                    { className: 'eveSde-listMain' },
                    h(
                      'div',
                      null,
                      h('span', { className: 'eveSde-listTitle' }, entry.title ?? entry.id),
                      h(Badge, {
                        tone: entry.kind === 'external' ? 'idle' : 'ok',
                        text: entry.kind === 'external' ? t('reportExternal') : t('reportAudit'),
                      }),
                    ),
                    h(
                      'div',
                      { className: 'eveSde-hint eveSde-mono' },
                      `${entry.id} · ${formatTime(entry.createdAt)}${entry.build ? ` · build ${entry.build}` : ''}`,
                    ),
                  ),
                  h(
                    'div',
                    { className: 'eveSde-listSide' },
                    entry.summary?.errors != null
                      ? h(Badge, { tone: 'err', text: `${t('errors')} ${entry.summary.errors}` })
                      : null,
                    entry.summary?.warnings != null
                      ? h(Badge, { tone: 'warn', text: `${t('warnings')} ${entry.summary.warnings}` })
                      : null,
                    h(
                      'button',
                      {
                        className: 'eveSde-btn eveSde-btn--ghost',
                        onClick: () =>
                          run(
                            'open',
                            async () => {
                              const value = await request('report', undefined, { id: entry.id });
                              setReport(value);
                            },
                            null,
                          ),
                      },
                      t('open'),
                    ),
                  ),
                ),
              ),
            ),
      );

      const importSection = h(
        Section,
        { title: t('secImport') },
        h(
          'div',
          { className: 'eveSde-form' },
          h(
            'div',
            { className: 'eveSde-formRow' },
            h(
              'label',
              { className: 'eveSde-field' },
              h('span', { className: 'eveSde-k' }, t('importTitle')),
              h('input', {
                className: 'eveSde-input',
                value: form.title,
                placeholder: 'SDE 3646012 校对结果',
                onChange: (event) => setForm({ ...form, title: event.target.value }),
              }),
            ),
            h(
              'label',
              { className: 'eveSde-field' },
              h('span', { className: 'eveSde-k' }, t('importSource')),
              h('input', {
                className: 'eveSde-input',
                value: form.source,
                placeholder: '其它对话',
                onChange: (event) => setForm({ ...form, source: event.target.value }),
              }),
            ),
          ),
          h(
            'label',
            { className: 'eveSde-field' },
            h('span', { className: 'eveSde-k' }, t('importText')),
            h('textarea', {
              className: 'eveSde-textarea',
              rows: 6,
              value: form.text,
              placeholder: t('importPlaceholder'),
              onChange: (event) => setForm({ ...form, text: event.target.value }),
            }),
          ),
          h(
            'div',
            { className: 'eveSde-formFoot' },
            h('span', { className: 'eveSde-hint' }, t('importHint')),
            h(
              'button',
              {
                className: 'eveSde-btn eveSde-btn--primary',
                disabled: Boolean(busy) || form.text.trim().length === 0,
                onClick: () =>
                  run(
                    'import',
                    async () => {
                      await request('import', { title: form.title, source: form.source, text: form.text });
                      setForm({ title: '', source: '', text: '' });
                    },
                    t('noticeImport'),
                  ),
              },
              t('save'),
            ),
          ),
        ),
      );

      return h(
        'div',
        { className: 'eveSde-root' },
        h('style', { key: 'styles' }, CSS),
        h(
          'div',
          { className: 'eveSde-scroll' },
          h(
            'div',
            { className: 'eveSde-inner' },
            header,
            error ? h('div', { className: 'eveSde-error' }, error) : null,
            notice ? h('div', { className: 'eveSde-notice' }, notice) : null,
            status ? hero : h('div', { className: 'eveSde-hint' }, t('loading')),
            status ? deltaSection : null,
            status ? snapshotSection : null,
            report ? reportSection : null,
            status ? auditSection : null,
            status ? typesSection : null,
            status ? projectsSection : null,
            status ? reportsSection : null,
            status ? importSection : null,
          ),
        ),
      );
    }

    function renderReportDetail(report, t, onBack, run) {
      const rules = report.rules ?? [];
      return h(
        Section,
        { title: `${t('reportDetail')} · ${report.id}` },
        h(
          'div',
          { className: 'eveSde-reportHead' },
          h(
            'div',
            null,
            h('div', { className: 'eveSde-listTitle' }, report.title ?? report.id),
            h(
              'div',
              { className: 'eveSde-hint eveSde-mono' },
              `${formatTime(report.createdAt)}${report.build?.version ? ` · build ${report.build.version}` : ''}`,
            ),
          ),
          h('button', { className: 'eveSde-btn eveSde-btn--ghost', onClick: onBack }, t('back')),
        ),
        report.kind === 'types-diff'
          ? renderTypesDiffBlock(report.diff, t)
          : report.kind === 'external'
          ? h(
              'div',
              null,
              report.source ? h('div', { className: 'eveSde-k' }, `${t('importSource')}: ${report.source}`) : null,
              h('pre', { className: 'eveSde-pre' }, report.text ?? ''),
            )
          : h(
              'div',
              null,
              h(
                'div',
                { className: 'eveSde-chips' },
                h(Badge, { tone: 'err', text: `${t('errors')} ${report.summary?.errors ?? 0}` }),
                h(Badge, { tone: 'warn', text: `${t('warnings')} ${report.summary?.warnings ?? 0}` }),
                h(Badge, { tone: 'idle', text: `${t('infos')} ${report.summary?.infos ?? 0}` }),
                h(Badge, { tone: 'idle', text: `${t('records')} ${report.summary?.records ?? 0}` }),
              ),
              report.baseline?.added
                ? h(
                    'div',
                    { className: 'eveSde-hint' },
                    `${t('added')}: ${Object.entries(report.baseline.added)
                      .filter(([, count]) => count > 0)
                      .map(([key, count]) => `${key} +${count}`)
                      .join('  ') || '—'}`,
                  )
                : null,
              rules.length === 0
                ? h('div', { className: 'eveSde-hint' }, t('noRules'))
                : h(
                    'div',
                    { className: 'eveSde-rules' },
                    rules.map((rule) =>
                      h(
                        'div',
                        { className: 'eveSde-rule', key: rule.id },
                        h('span', { className: `eveSde-dot eveSde-dot--${levelTone(rule.level)}` }),
                        h('span', { className: 'eveSde-ruleTitle' }, rule.title),
                        h(Badge, { tone: levelTone(rule.level), text: String(rule.count) }),
                        (rule.samples ?? []).length
                          ? h(
                              'details',
                              { className: 'eveSde-details' },
                              h('summary', null, t('samples')),
                              h(
                                'pre',
                                { className: 'eveSde-pre' },
                                rule.samples
                                  .map((sample) => (typeof sample === 'string' ? sample : JSON.stringify(sample)))
                                  .join('\n'),
                              ),
                            )
                          : null,
                      ),
                    ),
                  ),
              h(
                'details',
                { className: 'eveSde-details' },
                h('summary', null, t('countTable')),
                h(
                  'table',
                  { className: 'eveSde-table' },
                  h('thead', null, h('tr', null, h('th', null, t('file')), h('th', null, t('recordsCol')), h('th', null, t('archiveSize')))),
                  h(
                    'tbody',
                    null,
                    (report.members ?? []).map((member) =>
                      h(
                        'tr',
                        { key: member.name },
                        h('td', { className: 'eveSde-mono' }, member.name),
                        h('td', null, String(member.records)),
                        h('td', null, formatBytes(member.size)),
                      ),
                    ),
                  ),
                ),
              ),
            ),
      );
    }

    const CSS = `
.eveSde-root { height:100%; min-height:0; display:flex; flex-direction:column; overflow:hidden; color: var(--dsw-alias-label-primary); font-size:13px; line-height:1.6; }
.eveSde-scroll { flex:1 1 auto; min-height:0; overflow-y:auto; scrollbar-gutter:stable; }
.eveSde-inner { width:100%; max-width:960px; margin:0 auto; box-sizing:border-box; padding:28px clamp(24px,4vw,48px) 56px; display:flex; flex-direction:column; gap:20px; }
.eveSde-head { display:flex; align-items:flex-start; justify-content:space-between; gap:20px; flex-wrap:wrap; }
.eveSde-title { margin:0; font-size:20px; font-weight:500; line-height:28px; letter-spacing:.2px; }
.eveSde-sub { margin:6px 0 0; font-size:12px; line-height:1.6; color: var(--dsw-alias-label-secondary); word-break: break-all; }
.eveSde-actions { display:flex; gap:8px; flex-wrap:wrap; justify-content:flex-end; }
.eveSde-btn { height:30px; padding:0 12px; border-radius:8px; border:1px solid var(--dsw-alias-border-l2); background: transparent; color: var(--dsw-alias-label-primary); font-size:13px; line-height:20px; font-family: inherit; cursor:pointer; transition: background .12s ease, border-color .12s ease; }
.eveSde-btn:hover:not(:disabled) { background: var(--dsw-alias-bg-layer-2); border-color: var(--dsw-alias-brand-primary); }
.eveSde-btn:disabled { opacity:.5; cursor:default; }
.eveSde-btn--primary { color: var(--dsw-alias-brand-primary); border-color: var(--dsw-alias-brand-primary); }
.eveSde-btn--ghost { height:24px; padding:0 9px; font-size:11px; border-color: var(--dsw-alias-border-l1); }
.eveSde-card { background: var(--dsw-alias-bg-layer-1); border:1px solid var(--dsw-alias-border-l1); border-radius:10px; }
.eveSde-hero { padding:14px 16px; display:flex; flex-direction:column; gap:12px; }
.eveSde-heroTop { display:flex; align-items:center; gap:10px; flex-wrap:wrap; }
.eveSde-heroFact { font-size:13px; font-weight:500; font-variant-numeric: tabular-nums; }
.eveSde-delta { display:flex; flex-direction:column; gap:8px; }
.eveSde-deltaRow { display:flex; align-items:flex-start; gap:10px; flex-wrap:wrap; }
.eveSde-deltaRow .eveSde-k { min-width:36px; padding-top:3px; }
.eveSde-k { font-size:11px; color: var(--dsw-alias-label-secondary); letter-spacing:.2px; }
.eveSde-hint { font-size:11px; color: var(--dsw-alias-label-secondary); line-height:1.5; }
.eveSde-mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size:11px; }
.eveSde-section { padding:14px 16px 16px; display:flex; flex-direction:column; gap:12px; }
.eveSde-sectionHead { display:flex; align-items:center; justify-content:space-between; gap:12px; }
.eveSde-secTitle { margin:0; font-size:13px; font-weight:600; }
.eveSde-kvGrid { display:grid; grid-template-columns: repeat(auto-fit, minmax(230px, 1fr)); gap:8px 20px; }
.eveSde-kv { display:flex; flex-direction:column; gap:2px; min-width:0; }
.eveSde-v2 { font-size:12px; overflow-wrap:anywhere; }
.eveSde-notes { border-top:1px dashed var(--dsw-alias-border-l1); padding-top:10px; }
.eveSde-notes ul { margin:6px 0 0; padding-left:16px; font-size:11px; color: var(--dsw-alias-label-secondary); line-height:1.7; }
.eveSde-badge { display:inline-flex; align-items:center; height:20px; padding:0 8px; border-radius:999px; font-size:11px; border:1px solid currentColor; white-space:nowrap; }
.eveSde-badge--ok { color: var(--dsw-alias-state-success-primary); }
.eveSde-badge--warn { color: var(--dsw-alias-state-warn-primary); }
.eveSde-badge--err { color: var(--dsw-alias-state-error-primary); }
.eveSde-badge--idle { color: var(--dsw-alias-state-idle-primary); }
.eveSde-chips { display:flex; gap:8px; flex-wrap:wrap; align-items:center; }
.eveSde-job { display:flex; flex-direction:column; gap:8px; padding:10px 12px; border-radius:8px; border:1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-2); }
.eveSde-jobHead { display:flex; align-items:center; gap:8px; font-size:12px; }
.eveSde-spinner { width:12px; height:12px; border-radius:50%; border:2px solid var(--dsw-alias-border-l2); border-top-color: var(--dsw-alias-brand-primary); animation: eveSdeSpin .8s linear infinite; }
@keyframes eveSdeSpin { to { transform: rotate(360deg); } }
.eveSde-error { padding:10px 12px; border-radius:8px; border:1px solid var(--dsw-alias-state-error-primary); color: var(--dsw-alias-state-error-primary); font-size:12px; }
.eveSde-errText { font-size:11px; color: var(--dsw-alias-state-error-primary); }
.eveSde-notice { padding:8px 12px; border-radius:8px; border:1px solid var(--dsw-alias-state-success-primary); color: var(--dsw-alias-state-success-primary); font-size:12px; }
.eveSde-lastReport { display:flex; flex-direction:column; gap:8px; }
.eveSde-reportRow { display:flex; align-items:center; gap:10px; flex-wrap:wrap; }
.eveSde-table { width:100%; border-collapse: collapse; font-size:12px; }
.eveSde-table th { text-align:left; font-weight:500; color: var(--dsw-alias-label-secondary); padding:6px 8px; border-bottom:1px solid var(--dsw-alias-border-l1); font-size:11px; }
.eveSde-table td { padding:6px 8px; border-bottom:1px solid var(--dsw-alias-border-l1); vertical-align:top; }
.eveSde-table tr:last-child td { border-bottom:none; }
.eveSde-list { display:flex; flex-direction:column; }
.eveSde-listRow { display:flex; align-items:flex-start; justify-content:space-between; gap:12px; padding:9px 0; border-bottom:1px solid var(--dsw-alias-border-l1); }
.eveSde-listRow:last-child { border-bottom:none; }
.eveSde-listMain { display:flex; flex-direction:column; gap:4px; min-width:0; }
.eveSde-listTitle { font-size:12px; font-weight:500; margin-right:8px; }
.eveSde-listSide { display:flex; align-items:center; gap:8px; flex-wrap:wrap; justify-content:flex-end; }
.eveSde-rules { display:flex; flex-direction:column; gap:6px; }
.eveSde-rule { display:flex; align-items:center; gap:9px; font-size:12px; padding:6px 0; border-bottom:1px solid var(--dsw-alias-border-l1); flex-wrap:wrap; }
.eveSde-rule:last-child { border-bottom:none; }
.eveSde-ruleTitle { flex:1 1 220px; min-width:0; }
.eveSde-dot { width:7px; height:7px; border-radius:50%; flex:none; }
.eveSde-dot--err { background: var(--dsw-alias-state-error-primary); }
.eveSde-dot--warn { background: var(--dsw-alias-state-warn-primary); }
.eveSde-dot--idle { background: var(--dsw-alias-state-idle-primary); }
.eveSde-details { flex:1 0 100%; }
.eveSde-details summary { cursor:pointer; font-size:11px; color: var(--dsw-alias-label-secondary); }
.eveSde-pre { margin:8px 0 0; padding:10px 12px; border-radius:8px; background: var(--dsw-alias-bg-layer-2); border:1px solid var(--dsw-alias-border-l1); font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size:11px; line-height:1.6; white-space:pre-wrap; word-break:break-word; max-height:320px; overflow:auto; }
.eveSde-reportHead { display:flex; align-items:flex-start; justify-content:space-between; gap:12px; }
.eveSde-actions--start { justify-content: flex-start; }
.eveSde-diffBlock { display:flex; flex-direction:column; gap:10px; }
.eveSde-form { display:flex; flex-direction:column; gap:10px; }
.eveSde-formRow { display:flex; gap:10px; flex-wrap:wrap; }
.eveSde-field { display:flex; flex-direction:column; gap:5px; flex:1 1 220px; min-width:0; }
.eveSde-input, .eveSde-textarea { width:100%; box-sizing:border-box; padding:7px 10px; border-radius:7px; border:1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); font-size:12px; font-family: inherit; }
.eveSde-textarea { resize:vertical; line-height:1.6; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
.eveSde-input:focus, .eveSde-textarea:focus { outline:none; border-color: var(--dsw-alias-brand-primary); }
.eveSde-formFoot { display:flex; align-items:center; justify-content:space-between; gap:12px; }
`;

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        try {
          ctx.effect(() => ctx.locale.register(NS, 'en', DICT.en));
          ctx.effect(() => ctx.locale.register(NS, 'zh', DICT.zh));
        } catch {
          /* a language pack may already own this namespace; texts still render locally */
        }

        const label = () => translate(ctx, 'nav');

        ctx.slots.inject('sidebar.panellist', () =>
          ctx.slots.register(
            { name: 'sidebar.panellist', id: 'eve-sde', order: 15, locale: NS, label },
            NavIcon,
          ),
        );

        ctx.slots.inject('main', () =>
          ctx.slots.register({ name: 'main', key: 'eve-sde', locale: NS }, (props) =>
            h(Panel, { ...props, appCtx: ctx }),
          ),
        );
      },
    };
  },
});
