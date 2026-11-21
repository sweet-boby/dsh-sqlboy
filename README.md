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

真实格式比"标准 Markdown 表格"糟，`markdown-table.ts` 是按**实测输出**写的（不是按 Markdown 规范）：

1. **行数行是 `(4 rows, 2546ms)`**，行数与服务端耗时在一起 —— 不是 `4 row(s)`。解析器同时容忍两种写法。
2. **单元格里的 `|` 不转义**，原样写回。于是这一行比表头多出单元格，且无法判断多出来的属于哪一列。插件不猜：整行保留、表格标记 `ragged`、网格按最宽的行扩列，并在结果下方提示「有行的列数和表头不一致」。
3. **单元格里的换行也不折叠**，一行逻辑数据会占多个物理行。解析器把不以 `|` 开头的行并回上一条记录。
4. **超长单元格**被截断并追加 `[chars 0..200; next cell_char_offset=200]`；标记被剥离、计入 `truncatedCells`，已到达的文本保留（插件显式传 `cell_char_limit: 4000`）。
5. 列类型丢失，NULL 用字面量 `NULL`，与字符串 `'NULL'` 不可区分；空单元格是空串，不是 NULL。
6. 单次最多 1000 行，默认 100 行（`max_rows`）；达到上限时提示「结果已截断」。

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

## 选择数据库

DBX 的连接默认**没有绑定库**（`database: null`），而 `dbx_execute_query` 不带 `database` 时就是不选库，
于是 `SELECT ... FROM media_ad_account` 会拿到 `ERROR 1046 No database selected` —— 这不是插件坏了，是少了一步。

现在的处理：

- 选中连接后立即拉该连接的库列表；**上次在这个连接上用过的库会被记住**（`localStorage`，见 `client/prefs.ts`），
  其次是配置里的 `defaultDatabase`，都没有就保持「连接默认库」；
- 真的没选库时，`1046` / `1146` 的原文照旧透出，但同时给一句中文提示（"先在上面的下拉里选一个库" /
  "表不在当前库里"），见 `i18n.ts` 的 `failureHint`。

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
npm test             # node --test：71 个用例（见下）
npm run test:coverage # 同上，带覆盖率
npm run check        # tsc --noEmit
npm run lint         # eslint（flat config：类型 import、no-any、行尾、禁 as unknown）
npm run verify       # check + lint + test，提交前跑这个
```

仓库用 git 管理，`lib/` 是构建产物不入库：

```sh
git log --oneline    # 提交历史
npm run build        # 改完源码重新构建（profile 是 link: 安装，构建即生效，Host 需重启）
```

测试覆盖（`tests/`，全部只依赖 `lib/` 构建产物，不需要 DSH、不需要数据库）：

| 文件 | 覆盖什么 |
| --- | --- |
| `markdown-table.test.mjs` | 解析器；夹具是从 `dbx_execute_query` **原样抓的真实输出**：行数行、单元格里的 `|`、单元格里的换行、截断标记、server messages、affected rows |
| `routes.test.mjs` | 四条 HTTP 路由，跑在真实 `node:http` 上：token 校验、Origin 校验、方法校验、坏 body、404/405/502、取消传播，以及**回归用例**「请求体读完不会把执行误判为取消」 |
| `dbx-gateway.test.mjs` | 工具名 `mcp__dbx__*`、`database` 省略规则、`cell_char_limit`、ragged/truncated 透传、失败码透传 |
| `execute-sql.test.mjs` | 只读闸门、语句数上限、行数夹取、计时与失败归类 |
| `statement.test.mjs` | 语句分类（`WITH … INSERT` 是写、注释剥离、多语句计数） |
| `format.test.mjs` | TSV / JSON / Markdown / VALUES 四种复制格式，含 NULL、含 `|`、含 tab、含引号、超宽行 |
| `i18n.test.mjs` | 字典选择、模板填充、失败文案只由 code 决定、`1046/1146` 提示 |
| `prefs.test.mjs` | 库选择记忆：按连接存取、上限、JSON 损坏、存储被拒、无存储 |
| `detect.test.mjs` | 代码块判定：SQL 标签、别的语言标签不劫持、无标签时按内容嗅探 |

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
- **真实数据跑通**：`测试库` + `genesis` 执行对话里那条 SQL，返回 4 行、`rowCount=4`、`ragged=false`，
  首行 `521384 / 1864042636816523 / 15 / 73 / 0 / 拉数据勿用`；
- 不选库时 `1046` 原文 + 中文提示同时出现；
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
