# 实现方案 v2

从原型到可每天使用的本地工作台。本文件是执行依据，每一步都带**可验证的完成标准**。

设计依据：`CONTEXT.md`（领域）+ `docs/adr/`（决策）+ `AGENTS.md`（约定）。本文件只讲**怎么落地**，不重复语义。

> **v2 修订**：v1 有三条经实测被推翻的承诺（yaml 逐字节保真、乐观锁锁错对象、批量跨文件当成事务），已全部改写。
> 被验证为**非**问题、不必再紧张的：`better-sqlite3@13.2.0` 在本机 Node 24 Windows 装得上并可查询；`zod@4.6.7` 的 `z.toJSONSchema()` 真实存在；`chokidar@4.0.3` 在 Windows 上「临时文件替换目标」实测约 135ms 出一次 `change`。

---

## 0. 技术栈

| 层 | 选型 | 理由 |
|---|---|---|
| 存储 | Markdown + YAML frontmatter + `assets/` | 唯一真相源，git 可 diff，Obsidian 可读可改 |
| 解析 | `gray-matter`（**只读**）+ `yaml` 的 Document API（**写**） | gray-matter 写回会重排键序、丢注释，每次 agent 改一个字段整个 frontmatter 被重排，git diff 全是噪音 |
| 校验 | **Zod** 单一真相，`z.toJSONSchema()` 派生 | 同一份 schema 约束文件读写、HTTP 入参、前端表单、以后的 MCP 工具 |
| 索引 | `better-sqlite3`（**派生，可丢弃**） | 只为查得快；删掉能全量重建（ADR-0005） |
| watcher | `chokidar` v4 | 成熟；v4 移除了 glob，用显式目录 + 自己过滤扩展名 |
| 后端 | **Hono + @hono/node-server，独立进程** | 独立进程才能同时服务 Web / watcher / 以后的 MCP，且能单独重启（AGENTS.md 分层） |
| 实时 | **SSE**（`GET /api/events`） | 单向变更集够用，没有 WS 的握手和重连负担 |
| 前端 | **Vite + React + TS**，Tailwind v4 + shadcn/ui | ADR-0007。不用 Next：这是纯客户端渲染的本地工具，SSR 是负担 |
| 拖拽 | **dnd-kit** | 原生 HTML5 拖拽触屏不工作、不能自定义预览 |
| 状态 | TanStack Query + 一个轻量 store（zustand） | Query 管服务端状态与 SSE 失效，store 只管纯 UI 状态（展开、筛选） |

仓库结构：

```
itinerary-manager/
├── CONTEXT.md  AGENTS.md  docs/adr/
├── packages/
│   ├── schema/      # Zod 定义 + Markdown 序列化/反序列化。前后端都依赖它
│   ├── server/      # Hono + chokidar + sqlite 索引
│   └── web/         # Vite + React + Tailwind + shadcn
├── prototype/       # 一次性原型，只读参考
└── vault.config.json  # 指向真实 vault 目录（gitignore）
```

---

## 0.5 先定死这几条语义（v1 漏掉，必须先有答案）

### Vault 位置：全新目录，不迁移旧数据

`D:\CodeSpace\TaskManager\10_Tasks` 里那批任务用的是旧的中文 frontmatter（`任务名`/`状态`/`项目ID`），半年没碰过，**没有迁移价值**。

- 新 vault = **全新目录**，旧的 `10_Tasks`/`20_Sources`/`30_Bases` 一个字不动。
- 全景引用的 Canvas（`feat1210.canvas`、`知识债.canvas`）仍指向 TaskManager 里的原文件，只存路径。
- **不写迁移器。** 省下的时间全部用在写入器正确性上。

> 这条的连带效果很重要：**所有任务文件都由本系统自己生成**，格式完全由我们控制——这是下面「canonical 保真」能成立的前提。

### 文件身份

- **`id` 是唯一标识，文件名不参与标识。** 文件名 `<id>--<slug>.md`，`slug` 只为人眼可读，改了不影响任何东西。
- 索引维护 `id ↔ 路径` 唯一映射。**扫描发现两个文件同 `id`：两者都标记为错误并在 API 里暴露，不猜哪个对。**
- 文件被 Obsidian 重命名/移动：靠 `id` 重新绑定路径，**不当成「删除+新增」**。
- 文件被真正删除：索引移除该 id，并把引用它的 `parent` 置空（走和删除主题同一套批量路径）。

### 删除任务 = 改状态 + 移动，不物理删除

- `status: dropped` + 文件移到 `_trash/`（仍在 vault 内，Obsidian 仍能看到）。
- 清空 `_trash/` 是独立的、需显式确认的维护操作。
- 理由：个人工具里误删的代价远大于目录干净。

### 附件

- 图片等放 `assets/`，`links` 存**相对 vault 根**的路径。
- 后端 `GET /api/asset?path=`，**服务前做路径规范化并拒绝越出 vault 根**（`..`、绝对路径、符号链接一律拒）。
- 删除任务不连带删附件。

### 备份

- 每次 `POST /api/mutate` 写入前，把**被改动文件的原内容**追加进 `.backup/YYYY-MM-DD.jsonl`（路径 + 原文 + 时间戳）。
- 这是「派生索引可丢弃」之外的另一条命：**索引能重建，Markdown 不能凭空恢复。**
- 保留 14 天，超期自动清理。

---

## 阶段 1 · Schema 包（地基）

`packages/schema`，不依赖前后端任何东西。

**做什么**

1. Zod 定义 `Task` / `Event` / `Thread` / `WorkspaceConfig`，枚举和字段严格照 `CONTEXT.md`。
2. `do_on` 的**三种精度解析器收敛在这里一个函数**（ADR-0001 要求）：日期 `YYYY-MM-DD` / 周 `YYYY-Www` / 空。任何地方不许自己 parse。
3. `parseTaskFile(raw) -> {task, rev}`，`rev` = 内容 hash。
4. `serializeTask(task, originalRaw) -> string`。
5. 文件正文即 `notes`（frontmatter 之下全部）。
6. 工具函数：`descendantsOf`、`wouldCycle`、`rankBetween`。

### 保真承诺：改为「canonical 稳定」

v1 写的「往返逐字节相同」**做不到**——本机 `yaml@2.9.1` 实测，即使开 `keepSourceTokens`，未修改就 `toString()`：CRLF 变 LF、BOM 消失、`id   :   t1` 的空格被规范化、行内 flow mapping 增加空格；含 `---` 的多文档直接报错。

改成三条可兑现的承诺：

1. **我们自己生成的文件（canonical：LF、无 BOM、单文档、无锚点）往返逐字节相同。** 这是主路径，因为所有文件都由本系统生成。
2. **被外部手改成非 canonical 的文件**：第一次写入时**整体规范化一次**，返回里带 `normalized: true`，前端提示「这个文件被规范化了」。不拒绝写入，也不假装没发生。
3. **只改一个字段时，canonical 文件的 diff 只有那一行**（注释和键序保留）。

**完成标准（必须有自动化测试）**

- 50 个 canonical 样例 `parse → serialize` **逐字节相同**。
- 只改 `do_on` 后，canonical 文件 diff **只有那一行**。
- 构造非 canonical 输入（CRLF / BOM / 多余空格 / 中文引号 / 注释）：不报错、被规范化一次、第二次往返稳定。
- 含 `---` 多文档、含锚点的输入：**明确拒绝并给可读错误**，不要静默吞掉。
- 非法枚举、成环 `parent`、`2026-W60` 这类非法周，全部被拒绝且错误可读。
- **顺序键在同一位置连插 100 次不丢序。** 注意：纯浮点取中点实测只能产生约 52 个区间内的不同值（ADR-0004 已记此代价），所以这条测的是**完整流程**——插到精度将尽时自动触发同组重新均匀编号，再继续插，全程顺序不变。重编号本身是一次批量写入，走 `commit` 路径。**不要把这条理解成「浮点必须撑住 100 次」。**

> 这一步做扎实，后面所有数据正确性问题都不会再出现。做松了，后面每一层都要替它擦屁股。

---

## 阶段 2 · 服务进程

`packages/server`，Hono 独立进程，默认 `127.0.0.1:4700`。

### 2a 索引与 watcher

- **启动全量扫描** vault → 解析 → Zod 校验 → 写入 SQLite 索引（`tasks`/`events`/`threads`，存路径、mtime、**内容 hash（= rev）**、标准化字段）。
- 校验失败的文件**不让服务崩**：标记为错误，`GET /api/snapshot` 带 `errors[]` 返回。
- **chokidar 监听**（显式目录 + 自己过滤 `.md`）。Obsidian 保存是「写临时文件 + rename」，要能正确识别；适度 debounce，**不要**用很长的 `awaitWriteFinish`。
- **索引先更新，事件后发。** 顺序反了会推出前端拉不到的 id。

### 2b 写入协议（本系统最核心的正确性，没有现成库）

**每个 patch 必须携带客户端读到的 `rev`。** 这是 v1 最大的错：只比对磁盘 mtime/hash 只能发现「磁盘变了」，发现不了「**客户端那一版已经过期**」——一个开着的旧页面能提交基于旧视图的 patch，而服务端比对「当前磁盘 vs 当前磁盘」永远一致，于是静默覆盖。

```
POST /api/mutate
{ mutationId, items: [ {id, rev, patch}, ... ] }

200 { mutationId, results: [
        {id, ok:true,  newRev, normalized?:true} |
        {id, ok:false, reason:"stale",        currentRev, current} |
        {id, ok:false, reason:"write_failed", detail}
      ] }
```

规则：

1. **按文件串行**：同一文件的写入进单队列，避免自己和自己打架。
2. 队列里：重读磁盘 → 比对 `rev` → 不一致立刻返回 `stale` 并附当前内容，**绝不重试覆盖**。
3. 一致则：备份原文 → 合成 → Zod 校验 → 写**同目录**临时文件 → fsync → rename。
4. **rename 失败不得退化为截断重写。** 原文保留、临时文件保留供恢复、返回 `write_failed`。Windows 上目标文件被 Obsidian/杀毒/云盘占用时会出现 sharing violation，有限次退避重试后放弃。
5. **批量不是事务。** `items` 横跨多个文件时，逐文件 rename 不构成一个事务。做法：预校验全部 → 逐项执行 → **返回逐项结果**。前端必须按逐项结果显示「3 成功 1 失败」，**不许假装整批成功**；撤销也是逐项的。

### 2c 事件与去重

- 写入器写完后自己发 SSE（比等 watcher 回环快且不丢）。
- watcher 也会看见这次 rename → **按 `rev` 去重**：事件带 `rev`，前端已持有该 `rev` 就忽略。
- 事件带 `mutationId`：**自己发起的那次**只用于确认乐观状态，不触发覆盖式刷新；**外部编辑**（无 mutationId）才失效重取。
- 事件形状：`{ changed:[{id, rev}], removed:[id], mutationId? }`

### 2d API

- `GET /api/snapshot` —— 全量（任务/事件/主题/workspace 配置）+ `errors[]`
- `POST /api/mutate` —— **唯一写入口**（见 2b）
- `GET /api/events` —— SSE（见 2c）
- `GET/PUT /api/workspace` —— 布局配置（也走 rev 乐观锁）
- `GET /api/asset?path=` —— 路径必须限制在 vault 内
- 全部出入参过 Zod。

**完成标准**

- 在 Obsidian 里手改一个任务的 `do_on`，SSE 推出变更。**在本机实测延迟分布并记录 p50/p95，不写死「300ms 内」这种拍脑袋数字**（受 Obsidian 保存方式、系统负载、同步软件影响）。
- `POST /api/mutate` 改一个字段，canonical 文件 diff 只有那一行。
- **拿旧 `rev` 提交 → 返回 `stale`，且文件未被改动。**
- **故障注入**：rename 阶段强制失败 → 原文完好、返回 `write_failed`、`.backup/` 里有原文。
- **批量部分失败** → 返回逐项结果，成功的已落盘、失败的未落盘。
- 并发：两个请求同时改同一文件，后到的拿到冲突而不是静默覆盖。
- **删掉 `index.db` 重启，所有数据一条不差**（ADR-0005 的验收）。
- 构造一个非法文件（枚举值写错），服务**不崩**，该文件在 `errors[]` 里可见。
- 同 `id` 的两个文件 → 两者都进 `errors[]`。

---

## 阶段 3 · 前端骨架

`packages/web`，Vite + React + TS。

> **前置：阶段 2b/2c/2d 的 API 契约必须先用契约测试固定**（请求、响应、错误样例各一份）。
> v1 说「靠阶段 1 末尾定死契约就能并行」是错的——客户端 rev、冲突响应、批量部分成功、SSE 事件形状、workspace 写入协议，没有一条是从实体 schema 自动推出来的。

**做什么**

1. Tailwind v4（CSS-first）+ shadcn init。按需 add 起步十个组件（ADR-0007）。
2. **先定 design token**：颜色（含 6 个主题色位）、间距梯度、圆角、字号梯度。
3. TanStack Query 拉 `/api/snapshot`，订阅 SSE 按 id 局部失效。
4. **`commit()` 单一写入口**：乐观更新 → `POST /api/mutate` → **按逐项结果**决定回滚哪些 → toast / 批量抽屉 / 撤销全部挂在这里。**任何新交互只要走它就自动有撤销。**
   - 拿到 `stale`：**不要盲目重试**，提示「这条在别处被改过」并给「用对方的」/「覆盖」两个选择。
   - 外部 SSE 事件到达时，**不要直接用快照覆盖未确认的乐观状态**（会闪回）；按 `mutationId` 对账，失败回滚也不得覆盖随后收到的外部编辑。
5. **Widget 注册表 + `workspace` 配置渲染器**，形状照原型（`columns[].span` + `widgets[]{widget,title,groupBy,filter}`），窄屏拉直成一列。
6. `ctxDims` 维度去重照搬。

**完成标准**

- 工作台能渲染真实 vault 数据，620px 单列 / 1400px 双栏，`scrollWidth == clientWidth`。
- 改一次 `workspace` 配置对象，布局跟着变，没有任何 widget 位置写死在 CSS 里。
- 任意一次写入都能撤销，且撤销逻辑只写了一遍。
- **在 Obsidian 里改一条、同时在页面上改同一条 → 看到冲突提示，没有静默覆盖。**

---

## 阶段 4 · 四个视图

照原型逐个实现：**工作台**（逾期 / 今日 / 本周 / 收件箱 / 待定；后来收件箱与待定合并成一张「收件箱」，见 ADR-0013）、**挂历**、**全景**。

拖拽全部用 dnd-kit 重做（原型的 HTML5 拖拽不迁移）。

**完成标准**

- 原型里验证过的交互全部可用：三种 `do_on` 精度互转、重复分组折叠、空日合并、周末降精度成下周、主题生命周期（搁置/完结/隐藏/删除）、链式父子与级联改主题、备注弹窗（Markdown 往返稳定）。
- 两个宽度截图自测通过。
- **拖拽用真实鼠标验证**（原型阶段只用合成事件测过，这是已知缺口）。

---

## 阶段 5 · 接 Hermes（旁路）

1. `<HERMES_HOME>\.env` 开 `API_SERVER_ENABLED=true` + `API_SERVER_KEY`，并设 `API_SERVER_CORS_ORIGINS=http://localhost:5173`（**不配 CORS 浏览器直连会全被拦**）。
2. 前端指令栏：`POST http://127.0.0.1:8642/v1/runs`，带当前 widget 上下文；订阅 `GET /v1/runs/{id}/events`（SSE）显示执行过程。
3. Hermes 侧写入**不直接碰文件**，调 `POST /api/mutate`——这样它和前端共用同一套 Zod 校验和写入器，写不出前端渲染不了的东西。
4. 主动巡检：cron 读 `/api/snapshot` 做每日汇总。

**完成标准**

- 说一句「把整理报销材料挪到周六」，文件被改、前端在一秒内重排、改动可撤销。
- **把 Hermes 关掉，整个工作台照常可用**（ADR-0006 的验收）。

---

## 风险与已知难点

| 风险 | 应对 |
|---|---|
| **写入器**是最容易出正确性问题的地方，且没有现成库 | 2b 的五条规则 + 故障注入测试（rename 失败、并发、外部同时改、批量部分失败） |
| Windows 文件占用（Obsidian / 杀毒 / 云盘）导致 rename 失败 | 有限退避重试后放弃并保留原文；**在装了这些软件的真实环境验收**，不在干净环境测完就宣布通过 |
| 浮点 `rank` 连续插入会耗尽精度 | 阶段 1 测 60 次；加一个重新均匀编号的维护命令（ADR-0004 已记此代价） |
| `gray-matter` 写回会破坏文件 | 阶段 1 就禁止它出现在写路径，用 `yaml` Document |
| 乐观 UI 与 SSE 对账出错导致闪回/覆盖 | `mutationId` + `rev` 双重对账，阶段 3 完成标准里有专门一条 |
| 误删、级联改错、云盘同步冲突副本 | `.backup/` 原文日志 + `_trash/` 不物理删除；**做一次恢复演练**，不要只写了备份就算数 |

## 顺序与并行

1. **阶段 1 必须先完成且测试通过**，它是所有东西的地基。
2. **阶段 2b/2c/2d 的 API 契约固定下来**（契约测试落地）——这才是阶段 3 的真正前置，不是阶段 1。
3. 契约固定后，阶段 2 剩余实现与阶段 3 可并行。
4. 阶段 4 依赖 2 和 3。阶段 5 最后。
