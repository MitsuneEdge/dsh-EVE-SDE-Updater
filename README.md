# dsh-EVE-SDE-Updater

DeepSeek Harness（DSH）插件：检查、下载并校对 EVE Online 的 **CCP SDE** 快照
（EVE Ref 的 `reference-data` 镜像），并在本地维护唯一一份快照供各个对话和工作区读取。

## 给 agent 的说明

任何工作区的 agent 都可以**按需使用本插件的 SDE 更新功能**：先 `check` / `status`，
看到 `update-available` 就直接调用 `eve_sde` 的 `action=fetch`（或 `node tools/cli.mjs fetch`）
更新插件持有的快照，无需等人工点面板；这不是定时任务，也不是后台自动任务。
`waiting-for-mirror` 表示 CCP 已发布官方 build 但 EVE Ref 镜像尚未重建，稍后再 `check`，此时不要 `fetch`。
插件只更新自己的 `sde/` 与 `state/`，不改任何工作区的数据与脚本。

## 功能

- **三方判定**：本地快照 build / 镜像包内 build / CCP 官方 build 分开表达，
  不会把「官方已发布但镜像还没重建」误判为可以下载。
- **快照获取**：`fetch` 下载上游压缩包，按 etag / 字节数校验，并核对包内 build；
  `adopt` 可把别处已经下好的压缩包复制进来。
- **校对**：流式扫描压缩包内全部成员，检查成员是否齐全、能否解析、id 是否重复、
  表间交叉引用、已发布物品 / 分组 / 分类的中文名，并与基线做 id 级差异。
- **类型快照与差异**：为每个 build 落盘 types 快照、市场分类树与 catalog，
  两个 build 之间可做字段级差异（名称、中文名、分组、分类、发布状态、市场分类、图标、体积等）。
- **变更清单（delta）**：CLI 可为两个 build 生成「哪些表 / 哪些记录变了」的清单，
  以及变更类型的完整 SDE 记录。
- **项目产物新鲜度**（可选配置）：列出各项目依赖 SDE 的产物，标出比 SDE 快照更旧或缺失的。
- **多种入口**：Web 面板、`eve_sde` agent 工具、HTTP JSON 路由、命令行。

## 安装

需要 DSH 桌面版（web profile）。以本地 bundle 安装本插件目录：

- 在 DSH 的插件管理（`plugin_manager` 的 `install_bundle`）中安装本目录；或
- 把本目录加入 profile 的 `dsh.profile.bundles`。

重载后在左侧边栏会出现入口 **SDE 校对**（位于「自动化任务」下方）。

## 配置

插件行在 `cordis.patch.yml` 中的配置全部可选，默认值如下：

| 字段 | 默认 | 说明 |
|---|---|---|
| `sdeDir` | `<插件目录>/sde` | 快照目录：`reference-data-latest.tar.xz` + `meta.json` |
| `stateDir` | `<插件目录>/state` | 状态、报告、基线、缓存 |
| `archiveName` | `reference-data-latest.tar.xz` | 上游压缩包文件名 |
| `apiPath` | `/eve-sde/api` | 面板与 HTTP 路由使用的前缀 |
| `tarBinary` | `tar` | 解包用的 tar（需支持 `.tar.xz`） |
| `keepExtracted` | `true` | 保留展开缓存；`false` 表示每次校对后删除 |
| `deepChecks` | `false` | `true` 时额外解析 moons / planets / asteroid_belts / npc_characters |
| `reportsKeep` | `20` | 报告保留条数 |
| `upstream.indexUrl` / `officialUrl` / `archiveUrl` | EVE Ref 与 CCP 官方地址 | 上游数据源 |

`projects` 为可选项，用于在面板里显示项目产物的新鲜度：

```yaml
projects:
  - id: example-project
    name: Example project
    root: 'C:\path\to\project'
    externalSde: reference/sde   # 项目自己的旧快照路径；没有就写 null
    artifacts:
      - data/example.json.gz
      - dist/features/index.json
```

## 使用

### `eve_sde` 工具

| action | 作用 |
|---|---|
| `status` | 快照、上次上游检查（缓存读数）、基线、类型快照、项目产物 |
| `check` | 实时比对本地 / 镜像 / 官方 build，给出 `verdict` 与下一步提示 |
| `fetch` | 下载上游压缩包到 `sde/` 并校验（`force` 可忽略 etag） |
| `adopt` | 把别处下好的压缩包复制进 `sde/`（`path`、`expectBuild`） |
| `audit` | 运行校对，生成报告 |
| `baseline` | 校对并把当前 build 设为基线 |
| `snapshot` | 为当前 build 生成 types / 市场分类 / catalog 快照 |
| `types-diff` | 两个 types 快照的字段级差异（`from` / `to`，默认最新两版） |
| `reports` / `report` | 列出 / 读取报告 |
| `import` | 存一份外部校对结果（`title` / `source` / `text`） |
| `clean` | 清理展开缓存 |

`check` / `status` 的输出末尾会带「下一步」提示：

- `update-available` → 可调用 `fetch` 更新；
- `waiting-for-mirror` → 等镜像重建后再 `check`，此时不要 `fetch`；
- `up-to-date` → 无需更新。

### 命令行

```bash
node tools/cli.mjs status
node tools/cli.mjs check          # 有更新时退出码 2
node tools/cli.mjs fetch
node tools/cli.mjs adopt --from "<path>/reference-data-latest.tar.xz"
node tools/cli.mjs audit          # --baseline 同时设基线
node tools/cli.mjs snapshot
node tools/cli.mjs diff
node tools/cli.mjs delta
node tools/cli.mjs reports
```

加 `--json` 输出 JSON；`--sde <目录>` / `--state <目录>` 可临时指向别处。

### HTTP API

`GET /eve-sde/api?action=status` 读取状态；`POST /eve-sde/api` 执行操作，请求体为
`{"action":"check"}` 形式的 JSON。请求必须带 `x-eve-sde-client: 1` 请求头。

```powershell
Invoke-RestMethod 'http://127.0.0.1:<port>/eve-sde/api?action=status' -Headers @{ 'x-eve-sde-client' = '1' }
Invoke-RestMethod 'http://127.0.0.1:<port>/eve-sde/api' -Method Post -ContentType 'application/json' `
  -Headers @{ 'x-eve-sde-client' = '1' } -Body '{"action":"check"}'
```

### 面板

左侧 **SDE 校对** 面板提供：检查更新、下载新快照、运行校对、校对并设基线、清理缓存，
以及快照与来源、自上次更新以来的变动、类型快照 / 差异、项目产物、报告与导入外部校对结果。

## 数据与目录

- `sde/reference-data-latest.tar.xz` + `sde/meta.json`：本地唯一的 SDE 快照。
- `state/cache/sde/`：唯一一份展开的 SDE（固定路径，换 build 时整目录替换）。
- `state/snapshots/`：`types-<build>.jsonl`、`market-groups-<build>.json`、`catalog-<build>.jsonl` 及其索引。
- `state/reports/`：校对报告、类型差异报告与导入结果。
- `state/deltas/`：CLI `delta` 生成的变更清单与变更行记录。
- `state/upstream.json`、`state/baseline.json`：最近一次上游检查与当前基线。

## 三方判定

| verdict | 含义 |
|---|---|
| `up-to-date` | 本地已是官方 build（且镜像包内 build 一致） |
| `update-available` | 镜像已包含更新的 build，可以下载 |
| `waiting-for-mirror` | CCP 已发布新 build，但 EVE Ref 镜像仍是旧包；等镜像重建 |
| `missing` | 本地没有快照 |
| `unchecked` / `unknown` | 尚未检查 / 上游不可用 |

`status` 的上游读数来自缓存（`upstream.cached = true`、`checkedAt`、`ageSeconds`），
需要实时结果时调用 `check`（或 `status --refresh`）。

## 已知边界

- 解包依赖系统 `tar`（Windows 10+ 自带的 bsdtar 支持 `.tar.xz`）。
- 校对在 DSH Host 进程内完成；扫描是流式的，单表再大也只占一个值的体积。
- 报告里的样例每类最多 20 条，完整清单在报告 JSON 里。
- 运行需要 Node.js 18 及以上（使用全局 `fetch`）。
