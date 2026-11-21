# dsh-sqlboy

在 DeepSeek Harness 的对话里，直接执行模型回复中的 SQL 代码块，并在代码块下方看到结果表。

思路来自 [dsh-mermaid](https://github.com/MrmoLabs/dsh-mermaid)：把 markdown 代码块变成可交互区域。
执行能力来自 [DBX](https://github.com/t8y2/dbx) 的 MCP 服务器：DSH 已经连上 `dbx` 这个 MCP，
本插件只是把「工具调用」接到「代码块下方的按钮」上。

```
        ┌──────────────── 浏览器 ────────────────┐
        │ 代码块（宿主渲染，保持不变）            │
        │ [运行] [连接 ▾] [库 ▾]  SELECT · 只读   │  ← 本插件插入的兄弟节点
        │ ┌ 12 行 · 34 ms  表格|JSON|原始  复制 ┐│
        │ │ 结果网格                            ││
        └────────────────────────────────────────┘
                       │ POST /dsh-sqlboy/execute (带 token)
        ┌──────────────▼─────────── Host ────────┐
        │ HTTP 路由 → 用例 → 网关 → ctx.tools    │
        └──────────────┬─────────────────────────┘
                       │ mcp__dbx__dbx_execute_query
                  ┌────▼────┐        ┌──────────┐
                  │ dbx-mcp │───────▶│ 数据库    │
                  └─────────┘        └──────────┘
```

## 分层（DDD）

依赖方向只有一个：`client` / `infrastructure` → `application` → `domain`。domain 不认识 cordis、HTTP、MCP。

| 层 | 目录 | 职责 | 不知道什么 |
| --- | --- | --- | --- |
| domain | `src/domain/` | `SQL_LANGUAGES` 与嗅探、语句分类（read/write/ddl/session）、结果集与失败码 | 不知道谁执行、怎么传输 |
| application | `src/application/` | `ExecuteSql`（只读策略、行数上限、语句数上限、计时、失败归类）、`ListTargets`、端口定义 | 不知道 cordis / fetch / MCP |
| infrastructure | `src/infrastructure/` | `DbxSqlGateway`（MCP 工具调用 + Markdown 解析）、`createToolInvoker`（`ctx.tools` 适配）、`registerRoutes`（HTTP + 鉴权） | 不知道 UI |
| presentation | `src/client/` | 代码块探测、执行卡、结果面板（网格/JSON/文本 + 复制格式） | 不知道数据库怎么连 |

端口（seam）只有三个，换实现不动上层：

- `SqlGateway`：**阶段 2 直连驱动**就实现这个端口，返回带类型的单元格，上层一行不改。
- `ToolInvoker`：把「调用一个已注册工具」抽象成函数，只有 `infrastructure/cordis/tool-invoker.ts` 知道它是 cordis 服务。
- `wire.ts`：Host 与浏览器共用的 HTTP 契约类型，两侧 import 同一个文件，字段不会漂移。

## 为什么结果是「解析出来的网格」

DBX MCP 的工具全部返回 Markdown 文本（`crates/dbx-mcp/src/server.rs` → `format_query_result`）：

```
| id | name |
| --- | --- |
| 1 | a\|b |

2 row(s)
```

由此带来的**阶段 1 硬约束**（`infrastructure/dbx/markdown-table.ts` 忠实处理了它们）：

1. 列类型丢失，单元格只有文本；NULL 用字面量 `NULL` 表示，与字符串 `'NULL'` 不可区分。
2. 单元格内换行被折成空格，`|` 被转义成 `\|`。
3. 字符串默认截断到 200 字符（本插件显式传 `cell_char_limit: 4000`，DBX 上限）。
4. 单次最多 1000 行，默认 100 行（`max_rows`）；超出时插件在结果面板提示「结果已截断」。

阶段 2 直连数据库后这些都消失：`ResultCell` 可以扩展出类型与真实 null，网格就能做类型着色、右对齐、单元格编辑等 DBX `DataGrid` 的能力。

## 与宿主集成

当前 DSH 宿主（`packages/client/ui-primitives/src/markdown/CodeBlock.tsx`）把每个 fence 渲染成
`.md-code-block`，banner 里是 fence 语言，正文在 `[data-code-block-content] pre code`，
但 **`<pre>` 上没有 `language-*` class**，也没有 markdown fence slot。因此：

- 语言标签从 banner 读（`sql`/`mysql`/`postgres`… 全表见 `src/domain/sql-source.ts`）；
- 无标签时做保守的内容嗅探（只认 SQL 动词 + SQL 特征，英文句子不会误判）；
- 用 `MutationObserver` 增量发现代码块，代码块静止 350ms 后才挂载，避免流式输出中途闪烁；
- 卡片是代码块**后面的兄弟节点**，宿主重渲染替换掉代码块时自动跟随重建，从不修改消息内容。

如果以后宿主暴露 fence slot，`client/index.ts` 的挂载点换成 slot 即可，其余不动。

## 安全模型

- 默认 `readOnly: true`：只有 read 类语句（SELECT / WITH / SHOW / EXPLAIN…）能到数据库；
  write / ddl / session 在用例层就被拒绝，**不会**触发任何工具调用。
- `maxStatements` 默认 1，避免一次点出多条语句、结果只解析第一张表。
- HTTP 面：每次启动随机 token（`GET /config.json` 同源可读，跨站读不到），POST 还要 Origin 与 Host 一致；
  没有 token 直接 403（已验证）。
- 仍然建议只在本机 loopback 使用：能打开这个 Web UI 的人就能跑 SELECT。

## 文案与语言（Host 不发句子）

失败的响应体只有两样东西：`code` 和 `detail`。

- `code` 是枚举（`read-only-blocked` / `too-many-statements` / `unauthorized` …），界面负责把它翻成中文或英文；
- `detail` **只放从外部原样拿到的文本**（数据库驱动报错、工具名），Host 从不自己拼句子。

所以上面截图里 "数据库返回错误: MySQL connection failed…" 的后半句仍是英文 —— 那是 DBX 驱动的原文，
照原样透出比编一句中文更有用。

语言来源是 DSH 客户端自己的 locale 服务（`client/index.ts` 用 `ctx.inject(['locale'], …)` 读
`locale.getLocale().active`，并订阅切换事件重建卡片），**不是** `document.documentElement.lang`
—— 后者在 Web 壳里恒为 dist 的默认值，跟着它读会永远得到英文。没有 locale 服务时退回 `navigator.language`。

## 安装

```sh
dsh plugin --profile web add /Users/staff/myProject/dsh-sqlboy
```

这会做三件事：把包加进 profile 的 `dependencies`（`link:`，改代码后重新 `npm run build` 即可生效）、
把 `dsh-sqlboy` 加进 `dsh.profile.bundles`、然后 `pnpm install`。

之后**重启 DSH**（浏览器端刷新页面）。卸载：

```sh
dsh plugin --profile web remove dsh-sqlboy
```

配置写在 profile 的 `cordis.patch.yml` 里（包自带默认值，改这里覆盖）：

```yaml
- id: sql-boy
  config:
    serverName: dbx        # mcp-client 的 serverName
    maxRows: 100
    readOnly: true
    maxStatements: 1
    defaultConnectionId: null
    defaultDatabase: null
```

## 开发

```sh
cd /Users/staff/myProject/dsh-sqlboy
npm install          # esbuild + typescript
npm run build        # lib/index.js（Host，逐文件 ESM）+ lib/client.js（浏览器，ModuleLoader 包装）
npm test             # node --test：分类、Markdown 解析、用例策略，18 个用例
npm run check        # tsc --noEmit
npm run lint         # eslint（flat config：类型 import、no-any、行尾、禁 as unknown）
npm run verify       # check + lint + test，提交前跑这个
```

仓库用 git 管理，`lib/` 是构建产物不入库：

```sh
git log --oneline    # 提交历史
npm run build        # 改完源码重新构建（profile 是 link: 安装，构建即生效，Host 需重启）
```

浏览器界面可以不启动 DSH 单独看：`harness/index.html` 用桩 `fetch` 喂真实结构的数据，
直接 `open harness/index.html`（截图 `harness/harness.png` 就是这么来的）。

## 已验证 / 未验证

已验证（本机）：

- Host 半启动、四条路由注册成功；`/config.json`、`/connections` 返回真实 DBX 连接列表；
- 执行链路真的走到了 `ctx.tools.execute` → `mcp__dbx__dbx_execute_query`（返回的是 DBX 的驱动报错原文，
  说明参数与解析都通了，只是那四个 RDS 从当前网络连不上，握手被断开）；
- 只读闸门在用例层拦住 `DELETE`，未触发工具调用；
- 无 token 的 POST 返回 403；
- 浏览器 bundle 进入 boot manifest（`plugins/??dsh-sqlboy/client.js`）并能被 Host 正常吐出；
- 客户端在真实宿主 DOM 契约下渲染、成功/失败两种状态、中文文案（`harness/harness.png`）；
- 失败响应已无英文散文：`{"code":"read-only-blocked","detail":""}`、`{"code":"unauthorized","detail":""}`；
- 改名后 `/dsh-sqlboy/*` 生效、旧 `/dsh-sql-runner/*` 返回 404、boot manifest 里是 `dsh-sqlboy/client.js`。

未验证：

- 在**真实对话**里点运行的端到端（需要一次模型回复；宿主重启后即可自己点一次）；
- 成功的真实结果表（当前四个连接都连不上：`connection closed`，通常是 RDS 白名单没放行当前出口 IP）。

## 路线图

1. **阶段 2：DSH 直连数据库**。新增 `DirectMysqlGateway implements SqlGateway`，用 `mysql2`/驱动返回带类型的行；
   连接信息从 DSH 自己的凭据存储读，不再依赖 DBX 桌面版与 MCP 子进程。
2. 结果网格补齐 DBX `DataGrid` 能力：列宽拖拽、排序/过滤、行详情、按列类型着色、导出 CSV。
3. 语句级拆分：一个代码块多条语句时按语句分页展示各自结果（现在默认拒绝，`maxStatements` 调大也只解析第一张表）。
4. 可选：把执行结果作为观测写回会话（`Model-visible ⟺ logged` 需要新增 session event），让模型看到自己 SQL 的真实返回。
