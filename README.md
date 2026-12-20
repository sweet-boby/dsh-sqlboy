# dsh-sqlboy

在 DeepSeek Harness 的对话里，直接执行模型回复中的 SQL 代码块，并在代码块下方看到结果表。

思路来自 [dsh-mermaid](https://github.com/MrmoLabs/dsh-mermaid)：把 markdown 代码块变成可交互区域。
执行能力来自 [DBX](https://github.com/t8y2/dbx) 的 MCP 服务器：DSH 已经连上 `dbx` 这个 MCP，
本插件把「工具调用」接到 SQL 代码块的标题栏上。

```
        ┌──────────────── 浏览器 ────────────────┐
        │ SQL  [运行] [编辑] [连接 ▾] [库 ▾]    │
        │ 原文代码块或 SQL 编辑器                │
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
| domain | `src/domain/` | `SQL_LANGUAGES` 与嗅探、语句分类（read/write/ddl/session）、结果集与失败码、语句里的表引用（`sql-table.ts`）、选中文本规则（`sql-selection.ts`）、列元信息类型（`column-meta.ts`） | 不知道谁执行、怎么传输 |
| application | `src/application/` | `ExecuteSql`（只读策略、行数上限、语句数上限、计时、失败归类）、`ListTargets`、`DescribeColumns`（按语句里的表查目录）、端口定义 | 不知道 cordis / fetch / MCP |
| infrastructure | `src/infrastructure/` | `DbxSqlGateway`（MCP 工具调用 + Markdown 解析）、`createToolInvoker`（`ctx.tools` 适配）、`registerRoutes`（HTTP + 鉴权） | 不知道 UI |
| presentation | `src/client/` | 代码块探测、选中读取、执行卡、结果面板（带类型/注释的网格、列菜单、排序/筛选、JSON/文本、复制格式） | 不知道数据库怎么连 |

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
6. 单次最多 1000 行，默认 100 行（`max_rows`）；达到上限时提示「结果已截断」。DBX 在行数统计前附加的上限说明不计入表格数据。

阶段 2 直连数据库后这些都消失：`ResultCell` 可以扩展出类型与真实 null，网格就能做类型着色、右对齐、单元格编辑等 DBX `DataGrid` 的能力。

## 与宿主集成

当前 DSH 宿主（`packages/client/ui-primitives/src/markdown/CodeBlock.tsx`）把每个 fence 渲染成
`.md-code-block`，banner 里是 fence 语言，正文在 `[data-code-block-content] pre code`，
但 **`<pre>` 上没有 `language-*` class**，也没有 markdown fence slot。因此：

- 语言标签从 banner 读（`sql`/`mysql`/`postgres`… 全表见 `src/domain/sql-source.ts`）；
- 无标签时做保守的内容嗅探（只认 SQL 动词 + SQL 特征，英文句子不会误判）；
- 用 `MutationObserver` 增量发现代码块，代码块静止 350ms 后才挂载，避免流式输出中途闪烁；
- 运行、编辑和连接／数据库选择位于代码块标题栏，原文模式保留宿主的换行和复制按钮。编辑区与结果区挂在代码块后的兄弟节点，编辑模式使用自己的标题栏。React 复用 DSH 的共享模块；CodeMirror 管理编辑区域，现有网格管理单元格。宿主原文只在编辑模式隐藏，内容不变。
- 编辑区沿用宿主代码块的底色、圆角和字体。运行栏突出运行按钮，连接和数据库控件可以随对话宽度换行；结果栏把视图切换和复制留在网格上方。

如果以后宿主暴露 fence slot，`client/index.ts` 的挂载点换成 slot 即可，其余不动。

## 选择数据库

DBX 的连接默认**没有绑定库**（`database: null`），而 `dbx_execute_query` 不带 `database` 时就是不选库，
于是 `SELECT ... FROM media_ad_account` 会拿到 `ERROR 1046 No database selected` —— 这不是插件坏了，是少了一步。

现在的处理：

- 同一浏览器刷新后恢复上次选的连接，以及该连接下选的数据库（包括显式选的「连接默认库」）；首次使用才按插件配置预选。
- 连接和数据库使用同样的搜索下拉框。连接支持按名称或主机地址搜索，数据库支持按库名搜索，均不区分大小写。方向键和回车选择，Esc 关闭而不更改当前选择。
- 没有默认库时，编辑器会提示选库；写成 `库名.表名` 也可以补全该表字段。
- 真的没选库时，`1046` / `1146` 的原文照旧透出，但同时给一句中文提示（"先在运行栏选一个库" /
  "表不在当前库里"），见 `i18n.ts` 的 `failureHint`。

## 一个块里多条语句：选中哪条跑哪条

- 无论 SQL 块里有一条还是多条语句，原文和编辑器都会在每条语句的起始行显示运行按钮，点击只执行对应的完整语句。
- 只选中一条语句的任意一部分，也可以点「运行选中语句」执行整条。选区跨语句、跨代码块或无法唯一定位时，运行栏会提示重新选择。
- 语句范围按引号和注释之外的分号划分；遇到 `DELIMITER`、`GO` 或其他不支持的脚本语法，不提供逐条运行按钮。连接、数据库和只读校验沿用运行栏的设置。

## 编辑模式：在 AI 的 SQL 上改了再跑

操作条上「运行」旁边的「编辑」按钮：

```
[运行] [原文•] [连接 ▾] [库 ▾]  SELECT · 只读
```

- 点「编辑」：原文代码块**被隐藏**（只在它上面加 `data-dsb-editing` 属性，内容和 React 归属都不动），同一位置出现编辑器，初始内容就是 AI 给的 SQL；
- 编辑器是 **CodeMirror 6**（`client/editor.ts`），DBX 的查询控制台用的也是它：MySQL 语法、行号、当前行高亮、括号匹配和自动闭合、撤销/重做；Tab 接受当前高亮的补全项，没有候选时缩进，选中代码时仍可整块缩进；
- **高亮**颜色取宿主的 `--shiki-token-*` 变量（`ui-theme/src/styles/shiki.css`），和回复里的代码块同色，深色主题也跟着走；
- **补全**跟 DBX 一样分位置：`FROM`/`JOIN`/`UPDATE` 后面优先给表（带表注释），`别名.` 后面只给这张表的列（类型 + 注释，主键图标不同），其余位置是关键字 + 表 + 本语句用到的表的列；别名按当前语句（分号之间）解析；字符串和注释里不弹；
  - 数据来自 Host 半新增的 `POST /dsh-sqlboy/schema`（`dbx_list_tables` / `dbx_describe_table`），整页共享缓存（`client/catalog.ts`），打开编辑器时预取，失败了下次按键重试；配置 `completion: false` 可关掉；
- 编辑器打开时**运行的是草稿**；选区只涉及一条语句时运行整条；⌘/Ctrl+Enter 运行，Alt+/ 手动补全，Esc 回原文；
- 再点「原文」切回去：显示并运行 AI 原文，**草稿保留**；改过之后切换按钮旁边有小圆点，编辑器头部「还原」丢掉修改；
- 只读策略照样生效：草稿里写 `DELETE`，chip 变红，Host 半也会拒绝；
- 草稿只存在这张卡片里，**不写回对话、不进 Session 日志**，刷新页面就没了；
- 回复还在流式输出时：没改过的草稿跟着回复更新，改过的保持不变。

## 结果网格：为什么不用 `<table>`

结果栏显示行数、耗时、表格 / JSON / 原始视图和复制格式。新查询开始后，结果区显示进度，不再显示上一条结果；取消表示浏览器停止等待，不代表数据库确认停止。

查询成功且识别到表名时，结果栏的「表结构 / DDL」可查看字段、类型、主键、默认值和注释；关联多张表时可在弹窗里切换。元数据按执行查询时的连接和数据库读取，显式限定的库名优先。DDL 只读展示，使用与对话 SQL 代码块相同的主题色做语法高亮：支持 `SHOW CREATE TABLE` 的连接会读取建表定义，DBX 截断时明确标注；不支持时仍可查看字段。

表头的「转日期」可按浏览器时区显示整列的 Unix 时间戳（10 位秒或 13 位毫秒），点「看原值」恢复。只改变表格显示，不改变排序、筛选、复制或查询数据。

第一版用 `<table>`，宽表会把每个列都撑开（`min-width:100%` 让浏览器把多余宽度均分给列），
于是 4 列数据会摊成一张满是空白的表，列宽也不受控。现在改成 **div 网格 + 显式列宽**，和 DBX 的
`DataGrid` 一个思路：每行是一排 `flex` 单元格，表头和行号列 `position: sticky`。
列宽由 `domain/column-fit.ts` 算：取「列名 / 类型 / 注释 / 前 40 行的值」里最宽的那个，
单个值最多按 40 字符算，再加内边距，夹在 76–300 px 之间；拖过之后就用你拖的宽度。
表头和单元格写的是**同一个像素值**，所以横向滚动时列不会错位（用 canvas 量字宽，不读布局）。

滚动只有一个 `overflow:auto` 的容器：滚轮先滚网格，网格到底了继续滚页面。
之前这里写了 `overscroll-behavior: contain`，它的语义就是**切断**滚动链——鼠标停在表格上时页面就不动了，
这正是你遇到的「滚轮失效」，现在去掉了。

双击单元格查看详情时，有效 JSON 默认按两格缩进，并按主题高亮键名、字符串、数字、布尔值和 `null`；可以关闭「格式化 JSON」查看原文；复制始终使用原值。大整数不会因格式化而取整，不完整的 JSON 仍按原文显示。

## 列信息：类型与注释

结果值走的是 Markdown 文本，**类型和注释不在里面**。所以插件在结果落地之后，再问一次目录：
把语句里的表名（`FROM` / `JOIN` / `UPDATE` / `INTO` 后第一个标识符，最多 4 张）交给
`mcp__dbx__dbx_describe_table`，拿回 `Column | Type | Nullable | Default | Comment`，按**列名小写**匹配到结果列上
（两张表有同名列时先出现的表胜出，菜单里会标明来源表，这和 DBX 的
`resolveDataGridColumnsByResultIndex` 是同一套规则）。

这一步是**尽力而为**：查不到表、语句里没有表名、被取消，都只是让表头没有类型行 —— 不会让已经拿到的行消失。

但「尽力而为」不等于「装没事」。三种失败在结果下方各自说清楚：

| 情况 | 结果下方的提示 |
| --- | --- |
| Host 半是旧版本（`/config.json` 里没有 `columnMetadata` 键） | 列信息不可用：Host 半是旧版本，重启 DSH 后生效 |
| `/columns` 请求本身失败（404/405/500） | 列信息不可用（HTTP 404）：类型与注释不显示 |
| 目录答了，但表查不到（表名不对、不在这个库） | 列信息不可用（`genesis.x`: ERROR 1146 …）：类型与注释不显示 |

第一种最常遇到，也最难自己看出来：Host 半在**进程启动时**加载，改完代码只刷新浏览器换不掉路由表和配置。

表头因此变成三行，和 DBX 的 `DataGridColumnHeader` 对齐：

```
order_id  ┃ PK          ← 名称 + 主键徽标（describe 里的 "(PK)"）
varchar(32)            ← 类型
订单号                  ← 注释
```

点表头任意位置打开**列菜单**（同样受 `DataGrid` 那张表头菜单的启发）：

| 区域 | 内容 |
| --- | --- |
| 列信息 | 列名（可复制）、类型、注释（可复制）、可空、主键、来源表 |
| 操作 | 复制列名 / 复制整列、升序、降序、清除排序、隐藏此列、显示全部列 |
| 筛选 | 输入子串回车过滤（大小写不敏感，`NULL` 也能按名字筛到） |

表头交互：

| 操作 | 行为 |
| --- | --- |
| 单击表头 | 打开列菜单（上面那张） |
| 拖动表头右边缘 | 调整列宽（64–640 px） |
| 双击表头右边缘 | 自适应：按内容重新算一次宽度 |

单元格：**单击只选中**（描边高亮，方便对齐读数），**双击**才弹出单元格详情（大段 JSON、备注这类长内容），
详情里有复制和关闭。第一版单击就弹面板，在网格里点一下就挡住半张表，是纯噪音。

结果头部还有「列信息」开关（关掉只留列名，省空间）和「重置视图」按钮（清掉排序/筛选/隐藏/列宽）。
列目录要是读不到（比如 Host 半没重启、路由不存在），网格不会装没事：会在结果下方写
「列信息不可用（HTTP 404）：类型与注释不显示」，一眼看出是版本不对还是查询失败。

排序、筛选、隐藏列都是**视图状态**（`client/grid-view.ts`），不改结果本身：复制永远复制你看到的那份，
排序不会重排底层行，`NULL` 在升序和降序里都排最后。

## 安全模型

- 默认 `readOnly: true`：只有 read 类语句（SELECT / WITH / SHOW / EXPLAIN…）能到数据库；
  write / ddl / session 在用例层就被拒绝，**不会**触发任何工具调用。
- `maxStatements` 默认 1：一次只放一条语句（结果只解析第一张表）。多个语句的块要靠**选中**来挑一条，
  拒绝时给的提示就是这句话。
- 列目录查询（`/columns`）只读、只发 `dbx_describe_table`，最多 4 张表，可以用 `columnMetadata: false` 关掉。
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
dsh plugin --profile web add /path/to/dsh-sqlboy
```

这会做三件事：把包加进 profile 的 `dependencies`（`link:`，改代码后重新 `npm run build` 即可生效）、
把 `dsh-sqlboy` 加进 `dsh.profile.bundles`、然后 `pnpm install`。

之后**重启 DSH 进程**，再刷新页面。两者缺一不可：

- Host 半（路由表、`/config.json` 的字段、MCP 网关）只在进程启动时加载，改代码后不重启就还是旧的；
- 浏览器半由 Host 从 `lib/client.js` 提供，带 `&rev=<hash>` 缓存键，重启后 hash 才会变。

判断跑的是不是新构建，不用猜：

```sh
curl -s http://127.0.0.1:3080/dsh-sqlboy/config.json | grep -c columnMetadata   # 1 才是新构建
```

卸载：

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
    columnMetadata: true   # 关掉就不查列类型/注释，也不调 describe_table
    defaultConnectionId: null
    defaultDatabase: null
    sls:
      enabled: true
      cliPath: null          # 为空时自动查找 PATH 及 /opt/homebrew/bin 等目录
      profile: null          # 可选，传给 aliyun --profile
      region: null           # 可选，留空时跨区域发现所有 Project
      defaultProject: null
      defaultLogstore: null
      defaultTimeRange: last_1h
      timeoutMs: 60000
```

## 阿里云 SLS 日志与 SQL/SPL 分析

插件同时支持通过本机 `aliyun sls` CLI（需要已安装 `aliyun-cli-sls` 插件）执行阿里云日志服务查询与分析：

- **识别语言标签**：`sls`、`sls-sql`、`slssql`、`aliyun-sls`、`spl`，以及无标签但符合 SLS 语法的查询（如 `* | select ...`、`level:ERROR | stats ...`）。
- **连接与库映射**：下拉列表里的「连接」同时包含 DBX 连接与 SLS Project（`sls:<region>:<project>`）；选中 SLS Project 后，「数据库」切换为 **Logstore** 选择器，并出现 **时间范围** 下拉框（`last_15m` / `last_1h` / `last_6h` / `last_24h` / `last_3d` / `last_7d` / `today` / `yesterday` / 自定义）。
- **可选头部指令**：在代码块顶部写 `--` 或 `#` 注释指令，可在执行前自动剥离注释并预选目标：

```sls
-- project: example-project
-- logstore: app-logs
-- time-range: last_1h
* | select __time__, count(*) as cnt group by __time__ order by __time__ desc limit 50
```

- **支持的指令**：`project`、`logstore`、`region`、`time-range`、`from` / `to`、`topic`、`power-sql`。
- **执行模式**：自动识别 `sql`（分析 SQL / `set session mode=scan;`）、`spl`（管道 SPL）和 `search`（全文/条件检索，自动传 `--reverse=true` 和 `--line` 上限）。
- **隔离降级**：DBX 不可用不影响 SLS，未安装 `aliyun` CLI 不影响 DBX。

## 开发

```sh
cd /path/to/dsh-sqlboy
npm install          # esbuild + typescript
npm run build        # lib/index.js（Host，逐文件 ESM）+ lib/client.js（浏览器，ModuleLoader 包装）
npm test             # node --test：115 个用例（见下）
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
| `routes.test.mjs` | 五条 HTTP 路由，跑在真实 `node:http` 上：token 校验、Origin 校验、方法校验、坏 body、404/405/502、取消传播，以及**回归用例**「请求体读完不会把执行误判为取消」 |
| `dbx-gateway.test.mjs` | 工具名 `mcp__dbx__*`、`database` 省略规则、`cell_char_limit`、ragged/truncated 透传、失败码透传、`describe_table` 的参数与目录解析（`(PK)` 后缀、YES/NO、空默认值） |
| `sql-table.test.mjs` | 语句里的表引用：FROM/JOIN/UPDATE/INTO、`db.t` 与反引号/双引号/方括号、派生表与表函数不算表、注释和字符串里的 `FROM` 不算表、去重与上限 |
| `sql-selection.test.mjs` | 选中规则：多行拼接、半行选中、空白选中等于没选中、有选中用选中没有用整块 |
| `grid-view.test.mjs` | 视图状态：数值/文本排序、升序降序都让 NULL 最后、排序不改原数组、子串筛选、隐藏列与重置 |
| `column-fit.test.mjs` | 列宽：最宽的一项加内边距、超长值不独占整张卡、注释只能把列加宽到两倍、上下限夹取、空列仍留下列名宽度；数值类型与「看起来像数字」的判定 |
| `describe-columns.test.mjs` | 目录用例：按语句里的表逐个查、同名列先到先得、查不到的表不影响其它列、关闭开关与无表语句都不发请求、表数量上限、取消后不再发下一次 |
| `execute-sql.test.mjs` | 只读闸门、语句数上限、行数夹取、计时与失败归类 |
| `statement.test.mjs` | 语句分类（`WITH … INSERT` 是写、注释剥离、多语句计数） |
| `format.test.mjs` | TSV / JSON / Markdown / VALUES 四种复制格式，含 NULL、含 `|`、含 tab、含引号、超宽行 |
| `i18n.test.mjs` | 字典选择、模板填充、失败文案只由 code 决定、`1046/1146` 提示 |
| `prefs.test.mjs` | 库选择记忆：按连接存取、上限、JSON 损坏、存储被拒、无存储、SLS 项目与时间范围独立记忆 |
| `detect.test.mjs` | 代码块判定：SQL/SLS 标签、别的语言标签不劫持、无标签时按内容嗅探 |
| `sls-query.test.mjs` | SLS 连接 ID 编解码、语言标签、头部指令解析与注释剥离、`sql`/`spl`/`search` 模式识别与启发式嗅探 |
| `sls-gateway.test.mjs` | SLS Project/Logstore/索引/查询 JSON 解析、合成字段过滤、错误提取、CLI `--flag=value` 参数、跨区域与 `list-all` 回退 |
| `composite-gateway.test.mjs` | DBX + SLS 组合路由、单侧失败容忍、SLS 禁止 DBX 桌面端 handoff |

浏览器界面可以不启动 DSH 单独看：`harness/index.html` 用桩 `fetch` 喂真实结构的数据
（包含成功 / 多语句选中 / 200 行长表 / 失败 / 非 SQL）。先运行 `npm run build -- --harness` 生成本地 React 加载器，再 `open harness/index.html`。

为了让 harness 准，它会加载**宿主自己的样式表**（生成的，不入库）：

```sh
node scripts/fetch-app-css.mjs "http://127.0.0.1:3080/?token=…"   # 写 harness/app.css
```

截图和交互检查不是靠肉眼：`/tmp/cdp-*.mjs` 那类脚本用 CDP 驱动真实 Chrome，滚轮事件走
`Input.dispatchMouseEvent`，然后断言 `scrollTop`、`scrollY`、表头与单元格的
`getBoundingClientRect().width` 是否相等。

## 已验证 / 未验证

已验证（本机）：

- Host 半启动、五条路由注册成功；`/config.json`、`/connections` 返回真实 DBX 连接列表；
- **列目录真实跑通**：POST `/columns` 带 `media_ad_account` 的 SQL，返回
  `id / bigint(20) / 主键ID / primaryKey=true`、`sync_at / int(11) / 后台用户表 id-负责人` 等真实类型与注释
  （独立 3199 实例上验证）；
- 选中执行与列菜单在 harness 里验证：选中第二个语句后按钮变「运行选中」，
  表头三行（名称/类型/注释）加 PK 徽标，列菜单里的列信息与操作齐全（`harness/harness.png`）；
- **滚轮与列宽在真实 Chrome 里断言过**（CDP，不是肉眼）：鼠标停在 200 行的网格上滚动 →
  `gridScrollTop=200` 且 `window.scrollY` 不动；继续滚到网格底部 → 页面接着滚（`pageChained=true`）；
  拖动表头右边缘 90px → 表头与单元格宽度同时从 105 变 195，六列全部 `th === cell`；
- **增量诊断**：`/dsh-sqlboy/config.json` 里有没有 `columnMetadata` 这个键，就能看出跑的是不是新构建
  （Host 半在进程启动时加载，光刷新页面不会换路由表）；
- 宿主确实把每行渲染成 `<span class="line">`（`packages/client/ui-primitives/src/markdown/CodeBlock.tsx`），
  选中读取按行重建，与 harness 一致；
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
- 在真实 GUI 里用鼠标划选的实际手感（harness 里是按行构造的选中）；
- MySQL 之外的连接类型（StarRocks/ADB）的 describe 输出差异 —— 解析器按 MySQL 的
  `Column | Type | Nullable | Default | Comment` 写，换引擎要看实际表头。

## 路线图

1. **阶段 2：DSH 直连数据库**。新增 `DirectMysqlGateway implements SqlGateway`，用 `mysql2`/驱动返回带类型的行；
   连接信息从 DSH 自己的凭据存储读，不再依赖 DBX 桌面版与 MCP 子进程。
2. 结果网格继续对齐 DBX `DataGrid`：按列类型着色、固定首列、导出 CSV、单元格内 `JSON` 展开视图。
3. 语句级拆分：一个代码块多条语句时按语句分页展示各自结果（现在靠选中来挑一条，`maxStatements` 调大也只解析第一张表）。
4. 可选：把执行结果作为观测写回会话（`Model-visible ⟺ logged` 需要新增 session event），让模型看到自己 SQL 的真实返回。
