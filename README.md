# dsh-sqlboy

在 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 对话中直接执行模型回复里的 SQL 与阿里云 SLS 日志查询代码块，并在代码块下方以交互式网格展示结果。

## 核心特性

### 三数据源：数据库 + 阿里云 SLS + 阿里云 DMS

- **数据库（DBX MCP）**：接入 `dbx` MCP 服务器，支持 MySQL、MariaDB、PostgreSQL、StarRocks 等多引擎连接与数据库切换；支持一键在 DBX 桌面端打开查询或表。
- **阿里云 SLS（`aliyun sls` CLI）**：自动跨地域发现 Project 与 Logstore，支持 **SQL 分析**（含 `set session mode=scan;`）、**SPL 扫描**与**日志检索**，提供时间范围选择（`last_15m` / `last_1h` / `last_6h` / `last_24h` / `last_3d` / `last_7d` / `today` / `yesterday` / 自定义）。
- **阿里云 DMS（浏览器会话，可选）**：复用已登录的 DMS 控制台会话，直接通过 `onequery` WebSocket 拉取结构化结果集（零 CSV 导出、不触碰用户标签页、不调用 `UpdateSqlConsoleCache`），默认启用独立只读锁。
- **分类连接选择器**：连接下拉框按数据源分类并带吸顶分组头，支持按名称、主机、引擎类型、地域与描述实时搜索；单侧不可用时自动隔离降级，互不影响。

### 原地编辑与精准执行

- **自动识别代码块**：支持 `sql` / `mysql` / `postgres` 等 SQL 标签、`sls` / `sls-sql` / `spl` 等 SLS 标签，以及无标签时的保守内容嗅探。
- **CodeMirror 6 原地编辑**：复用宿主主题色高亮，支持表名/字段名及 SLS 索引字段补全；草稿仅保留在当前卡片内，不写回对话历史。
- **逐条 / 选区执行**：支持行首运行按钮、鼠标划选部分语句运行整条、`⌘/Ctrl + Enter` 快捷键与在途取消。

### 交互式结果面板

- **多视图与导出**：表格 / JSON / 原始文本视图切换；复制为 TSV / JSON / Markdown / VALUES，导出 CSV / JSON / SQL INSERT。
- **筛选、排序与固定**：快捷搜索（`⌘/Ctrl + F`）、多条件筛选器、枚举值勾选、多列排序（`Shift` + 点击）、列固定与显示/隐藏、列宽拖拽自适应；截断的数据库查询支持服务端下推筛选与分页。
- **详情辅助**：双击单元格查看格式化高亮 JSON、表头时间戳一键转日期、纵向记录视图、框选聚合统计、表结构与 DDL 弹窗查看（DBX 连接）。

### 安全模型

- **只读与限流**：支持 `readOnly` 只读闸门（SLS 查询接口本身只读）、`maxRows` 行数上限与 `maxStatements` 语句数上限。
- **同源鉴权**：Host 每次启动生成随机 Token，写接口校验自定义 Token 请求头与 `Origin`，仅建议在本机 loopback 环境使用。

## 架构概览

```text
浏览器卡片 (React + CodeMirror 6 + 虚拟滚动网格)
          │  HTTP + per-boot token
Host 路由 (/dsh-sqlboy/*) → 用例层 (ExecuteSql / ListTargets / Describe*)
          │
  CompositeSqlGateway (按 sls: / dms: 前缀路由，单侧故障隔离)
      ├── DbxSqlGateway ──▶ ctx.tools ──▶ dbx-mcp ──▶ 数据库
      ├── SlsSqlGateway ──▶ aliyun sls CLI ─────────▶ 阿里云 SLS
      └── DmsSqlGateway ──▶ CDP / Ego Lite ─────────▶ 阿里云 DMS (onequery WS)
```

代码遵循单向 DDD 分层：`client` / `infrastructure` → `application` → `domain`，核心规则与传输/UI 解耦。

## 快速开始

### 前置条件

按需准备其一或全部：

- **数据库**：DeepSeek Harness Web 环境已配置 `dbx` MCP 服务器。
- **阿里云 SLS**：本机已安装 `aliyun` CLI、`aliyun-cli-sls` 插件并完成凭据配置（`aliyun configure`）。
- **阿里云 DMS（可选）**：启用 `dms.enabled: true` 后，可使用以下任一浏览器通道登录 DMS 控制台：
  - **Chrome CDP**：启动带调试端口的 Chrome（例如 `chrome --remote-debugging-port=9222`），并在浏览器中打开并登录 `https://dmsnext.console.aliyun.com/_console/sql-console`。
  - **Ego Lite（`ego-browser`）**：安装 `ego-browser` CLI 后设为 `driver: ego-browser`（或保持 `driver: auto` 自动探测）。插件会创建独立的 `dsh-sqlboy-dms` TaskSpace，绝不接管用户现有标签页；需要登录时会自动 hand-off 等待完成。

### 安装与卸载

```sh
git clone https://github.com/sweet-boby/dsh-sqlboy.git
dsh plugin --profile web add /path/to/dsh-sqlboy
```

安装后**重启 DSH Web 进程并刷新页面**即可生效（Host 路由与网关仅在进程启动时加载）。

卸载：

```sh
dsh plugin --profile web remove dsh-sqlboy
```

### 配置（`cordis.patch.yml`）

```yaml
- id: sql-boy
  config:
    serverName: dbx          # mcp-client 中的 DBX 服务名
    maxRows: 100             # 默认行数上限（最大 1000）
    readOnly: true           # 是否仅放行只读 SQL（SLS 查询始终只读）
    maxStatements: 1         # 单次允许执行的 SQL 语句数
    columnMetadata: true     # 是否查询列类型与注释
    completion: true         # 是否启用编辑器补全
    defaultConnectionId: null
    defaultDatabase: null
    sls:
      enabled: true
      cliPath: null          # 留空自动查找 PATH 与 /opt/homebrew/bin 等目录
      profile: null          # 可选，传给 aliyun --profile
      region: null           # 可选，留空跨地域发现所有 Project
      defaultProject: null
      defaultLogstore: null
      defaultTimeRange: last_1h
      timeoutMs: 60000
    dms:
      enabled: false         # 显式开启（默认关闭）
      driver: auto           # auto | cdp | ego-browser
      cdpUrl: null           # 例如 http://127.0.0.1:9222
      cliPath: null          # 可选，ego-browser 可执行文件路径
      readOnly: true         # 独立只读锁（即使全局 readOnly: false 仍拦截写/DDL）
      prodOnly: false        # 设为 true 仅列出生产环境实例
      columnMetadata: false  # 默认关闭，避免额外表结构查询
      changeOrder: false     # 可选，显式开启 V1 数据变更工单（DC_COMMON + TEXT）
      idleTimeoutMs: 900000  # 空闲后自动关闭插件自建标签页/TaskSpace
      queryTimeoutMs: 60000
```

## 阿里云 DMS 说明

- **默认安全策略**：`dms.enabled` 默认 `false`；开启后 `dms.readOnly` 默认 `true`，即使全局 `readOnly: false`，DMS 连接仍会拒绝非只读语句和多语句执行，并在执行前经 `GetSqlConsolePrecheckResult` 复核授权、审核拦截与 `SqlType`。
- **零 CSV / WebSocket 直连**：在浏览器页面上下文内通过 `onequery` WebSocket 接收 `META` / `ROWS` / `EOF` / `ERROR` 帧，避免触发控制台 CSV 下载或写入查询缓存。
- **双模式自动选择**：`driver: auto` 下若配置了 `cdpUrl` 则优先走 CDP，否则探测到 `ego-browser` 时使用 Ego Lite，都未命中时回退到 `http://127.0.0.1:9222`。
- **数据变更工单（可选，`dms.changeOrder: true`）**：支持在 DMS 卡片工具栏对多语句写 SQL（`DC_COMMON` + `TEXT`）发起草稿工单、查看预检结果、调整影响行数或 SQL 重试预检、关闭草稿，并在预检通过且二次确认后提交审批。插件不会跳过预检，也不会自动审批或执行变更。

## SLS 查询示例

使用 `sls` / `sls-sql` / `spl` 代码块，可在顶部通过 `--` 或 `#` 注释指定目标与参数（执行前会自动剥离顶部注释）：

```sls
-- project: example-project
-- logstore: app-logs
-- time-range: last_1h
* | select __time__, count(*) as cnt group by __time__ order by __time__ desc limit 50
```

支持的指令：`project`、`logstore`、`region`、`time-range`、`from` / `to`、`topic`、`power-sql`。

## 开发与验证

```sh
npm install
npm run build      # 编译 Tailwind CSS、Host ESM 模块 (lib/) 与浏览器包 (lib/client.js)
npm run verify     # 运行 tsc --noEmit + eslint + node --test 全部单测
```

单独预览浏览器 UI（不启动 DSH）：运行 `npm run build -- --harness` 后打开 `harness/index.html`。

## License

[MIT](./LICENSE)
