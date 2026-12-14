# 日程工作台做成 DeskBox 桌面格子：可行性调研

调研日期 2026-12-14。依据：`D:\hermes\attachments\pasted_content_2026-12-14_10-19-31-700_6d67a0.txt`（DeskBox Schema v1 手册，2406 行）、
`packages/server/contract/README.md`、`CONTEXT.md`、`docs/adr/0006`。
**本机没有 DeskBox**，所以下面凡是没有标「实测」的，都是读文档推的。逐条清单在 §8。

---

## 1. 结论

**有条件可行**：不用写后端 adapter，一份 `manifest.json` 就能读能写（读 `GET /api/snapshot`、勾完成 `POST /api/mutate` 都在服务端实测过）；
卡点在**「今天 / 逾期」这个查询**——DeskBox 的表达式没有日期函数，得借 `calendar` 源给出 `${$calendar.date}`，再塞进 `List.filter`。
这一步是文档没写死的组合，是整个方案唯一的致命未知数。次一级的未知数是 `body` 里嵌套插值 `${$item.rev}`。

三处主控预判的核对结果：

| 预判 | 结论 |
|---|---|
| `httpJson` + `itemsPath: "$.tasks"` 直接读 `/api/snapshot` | **成立**。`$.stories` 就是同一形状的例子。但 `fieldMap` 要**显式映射 `rev`**（见 §3.2） |
| 集合项里能读 `${$item.rev}` 并放进 `http.request` 的 body | **大概率成立，但有两处文档没写死**：① `fieldMap` 是白名单还是改名表；② `body` 能不能在嵌套对象里插值 `$item.*`（见 §4.2） |
| 不需要后端 adapter、一份 manifest 就够 | **成立**。只是得再挂一个内置 `calendar` 源（纯声明，不算后端改动） |
| 代价是没有 SSE、只能轮询 | **成立**，另外还有 5 条硬限制（见 §6） |

---

## 2. 格子做什么（范围）

认同「只做 今天 + 逾期 一个清单 + 勾完成，其余点开网页端」：

- **逾期区**（`Card` + `List`）：`do_on < 今天` 且 `status ∈ {todo, doing}`，行右侧显示 `do_on` 原值。
- **今天区**（`Card` + `List`）：`do_on == 今天` 且 `status ∉ {done, dropped}`。
- **行 = 一个 `CheckBox`**：勾上 → `POST /api/mutate` `status: done`；取消勾 → `status: todo`。
- 底部一行：写入状态提示 + 「打开工作台」按钮（`url.open` 到 `${$settings.webUrl}`，默认 `http://localhost:5173`）。
  默认值取 `pnpm dev` 的 Vite 端口。**注**：调研期间看到另一个进程正在给服务端加 `packages/web/dist` 静态托管（`app.ts` 的 `serveStatic` 改动，尚未提交）——若那个落地并且 `pnpm build` 过，`webUrl` 直接填 `${serverUrl}/` 更省事（单端口）。
- 右上角右键设置：服务地址、网页地址、是否显示逾期区。

不做的理由不是「省事」，是**格子里做不到或做不对**：拖拽排序（§6.2）、改期（§6.3）、子项层级（§6.4）、thread 色点（没有 join）。
把网页端的维度带进一个 2×2 格子里只会得到一堆错的东西。

---

## 3. 读

### 3.1 数据源

```json
{
  "id": "snapshot",
  "type": "httpJson",
  "url": "${$settings.serverUrl}/api/snapshot",
  "intervalMs": 30000,
  "targetCollection": "tasks",
  "itemsPath": "$.tasks",
  "fieldMap": { "id": "id", "title": "title", "status": "status", "do_on": "do_on", "due": "due", "rev": "rev" }
}
```

- `itemsPath: "$.tasks"`：快照是 `{tasks, events, threads, workspace, errors}`，`tasks` 是扁平 `Task & {rev}`（实测见 `api-probe.md` §1）。
- `intervalMs: 30000`：文档里 `httpJson` 的例子用的是 `intervalMs`（600000），字段存在。30s 是我选的折中，见 §6.1。
- `maxItems: 200`：真实 vault 13 条，留余量。

### 3.2 为什么 `fieldMap` 里必须写 `"rev": "rev"`

文档对 `fieldMap` 只有一句「通过 stateMap 提取单值或 itemsPath 映射列表」，例子里只映射了 3 个键（`title` / `url` / `sub`），**没有说没被映射的字段会不会出现在 `$item` 上**。两种实现都可能：

- 改名表（未映射字段照抄）→ 不写 `rev` 也能用；
- 白名单（只留映射过的）→ 不写 `rev` 就没了。

显式写 `"rev": "rev"` 在两种实现下都成立，所以就这么写。`id` / `title` / `status` / `do_on` 同理全部显式映射，不赌透传。

### 3.3 `$item.rev` 有没有旁证

有**间接**旁证：`collection.update` 的例子里，`itemTemplate` 内部的 action 载荷写了 `"targetId": "${$item.id}"`、`"done": "${$item.done != true}"`。
说明 **itemTemplate 里的 action 载荷能读 `$item.*`** 是文档确认过的机制。`rev` 只是换了个字段名。

没有旁证的是「**嵌套**对象/数组字面量里能不能插值」——`http.request` 的 `body` 示例只有一层：

```json
"body": { "message": "${state.msg}" }
```

而 mutate 的契约要求 `{mutationId, items:[{id, rev, patch:{status}}]}`，是三层。这是 §8 里第 2 号未验项。
**退一步的兜底不存在**：服务端的 mutate 只收这一种形状（`items` 数组不可省），所以这步要是插值不了，写就整体不成立。判断：文档的 `${...}` 是字符串插值，出现在 JSON 任何深度都应当成立，风险低于「今天/逾期」那一步。

---

## 4. 写

### 4.1 动作

`CheckBox.onToggle` → `http.request`：

```json
{
  "type": "http.request",
  "id": "toggle_done",
  "jobKey": "${$item.id}",
  "method": "POST",
  "url": "${$settings.serverUrl}/api/mutate",
  "headers": { "content-type": "application/json" },
  "body": {
    "mutationId": "deskbox-${uuid('upper')}",
    "items": [{ "id": "${$item.id}", "rev": "${$item.rev}", "patch": { "status": "${$value ? 'done' : 'todo'}" } }]
  },
  "stateMap": { "lastOk": "json.results.0.ok", "lastReason": "json.results.0.reason" },
  "then": [{ "type": "source.refresh", "targetId": "snapshot" }]
}
```

逐项说明：

- **`${$value}`**：文档「表达式语法」明写 `CheckBox` 的 `onToggle` 里 `${$value}` 是「控件变更后的即时值」。所以一个 onToggle 同时覆盖勾上和取消勾（`done` ↔ `todo`）。
  副作用：一条 `doing` 的任务取消勾会变 `todo`（不是 `doing`）。可接受：这是桌面格子，不是完整编辑器。
- **`mutationId`**：文档里唯一出现字面形式的是 `${uuid('upper')}`（`uuid` 同时在 25 个文本算子里）；并明说「失败时返回空字符串」。
  实测空 `mutationId` → **400**（`api-probe.md` §3.5）。所以加 `deskbox-` 前缀：uuid 挂了也仍是非空串，只是不唯一。
  为什么不直接用 `deskbox-${$item.id}`（零依赖、一定非空）：契约只要求 `1..200` 字符、不要求唯一，但 `mutationId` 的用途是客户端从 SSE 事件里认出自己的那次写；同一任务的所有写共用一个 id 会把语义弄脏。所以保留 uuid，前缀兜底。
- **`headers.content-type`**：**必须显式写**。实测不带（或 `text/plain`）→ `415 unsupported_media_type`（`api-probe.md` §3.2）。文档没说 `http.request` 带对象 body 时会不会自动补这个头。
- **不写 `collection.update`**：`@collections-lists` 的例子里 `onToggle` 里顺手把本地 `done` 翻过来；我们**不能这样做**——`tasks` 这个 collection 归 `httpJson` 源所有，本地翻转是第二个真相源，而且下一次 30s 轮询会把它覆盖。正确做法是写完 `source.refresh` 让服务端数据回来（见下）。
- **`source.refresh` + `targetId: "snapshot"`**：刷新用的是 source 的 `id`（文档 zhihu 例子有 `id`，并说 targetId / sourceId 都行）。

### 4.2 `rev` 一旦拿不到会怎样（实测过的三种）

| 情形 | 服务端行为 | 实测 |
|---|---|---|
| `rev` 正确 | 200 `{ok:true, newRev}` | §2 |
| `rev` 过期（别人改过） | **200** `{ok:false, reason:"stale", currentRev, current}` | §3.1 |
| `rev` 是空串（`$item.rev` 展开失败） | **400** `issues:["items[0].rev: Too small…"]`，整批不写 | §3.4 |

注意 stale 是 **200**，HTTP 层看不出来。

### 4.3 stale 怎么表现（不静默）

三道，从最可靠到最不可靠：

1. **磁盘回归**（最可靠，纯靠结构不靠表达式）：`then` 里 `source.refresh` → 列表按快照重画 → 没落盘的那条自己回到未勾选。
2. **`state.httpStatus` / `state.httpError`**：文档说明 `http.request` 自动维护（`loading|ok|error`）；4xx（比如 rev 空串的 400、Origin 被拒的 403、服务没起的网络错）走这条 → `http_warn` 一行字。
3. **`stateMap`**（`lastOk` / `lastReason`）→ `write_warn` 一行字 `⚠ 这次勾选没落盘：stale（列表已按磁盘刷新）`。
   这条**语法是猜的**：文档只有一层 `json.message`。我写的是 `json.results.0.ok`，也可能是 `json.results[0].ok`；猜错的话这两个状态字段一直是空，提示不出现，但第 1 条仍然兜着。

所以 manifest 把「正确性」放在第 1 条上，第 2/3 条只是让 stale 有个字面交代。**没有做**「stale 时弹 toast」——`toast.show` 的 `message` 里没法按 `results[0]` 的结果分支，硬写一个「已保存」会在 stale 时说谎。

---

## 5. 「今天 / 逾期」：最大未知数，以及为什么这样绕

### 5.1 事实

- 快照是扁平任务数组，**没有** `today` 字段、没有 `isOverdue`；服务端只有 5 个路由（`/api/snapshot`、`/api/mutate`、`/api/workspace` GET/PUT、`/api/asset`、`/api/events`），**没有任何预过滤视图端点**。视图即查询，查询只能客户端算。
- `do_on` 三种精度同时存在（`2026-12-14` / `2026-W51` / `null`）。
- DeskBox 的表达式语法（文档「表达式语法与上下文变量规范」）只有：`${}` 插值、`??`、`?:`、`== != > >= < <=`、`&& || !`、**数值**四则运算。
  文档点名可在插值里调用的函数只有 `tz(...)`（时区格式化）、`jwtdecode` / `unicodeunescape` / `uuid`。
  **没有日期算术、没有 `includes` / `startsWith` / `length`、没有通用 JS**。
- 「今天」只能来自两个地方：`calendar` 源（`${$calendar.date}`，文档明写 `yyyy-MM-dd`）或 `tz('Europe/Berlin','YYYY-MM-DD')`（`YYYY` 这个 token 在文档里没出现过，只在 `HH:mm:ss` / `MM-dd HH:mm` 里见过）。

### 5.2 怎么绕

用内置 `calendar` 源（零配置，`{ "id":"today", "type":"calendar", "intervalMs":60000 }`）拿 `${$calendar.date}`，两条 `List` 共用同一个 `tasks` collection，各自 `filter`：

```json
"filter": "${$item.do_on != null && $item.do_on < $calendar.date && ($item.status == 'todo' || $item.status == 'doing')}"   // 逾期
"filter": "${$item.do_on == $calendar.date && $item.status != 'done' && $item.status != 'dropped'}"                          // 今天
```

- `List` 有 `filter`：文档里只出现过一次（`calendar-grid` 例子）：

  ```json
  "items": "events",
  "filter": "${state.selectedDate == '' || $item.date == state.selectedDate}",
  ```

  它证明了：`List` 认 `filter`、`filter` 里能读 `$item.*` 和 `state.*`、能用 `==` / `||`。
- 逾期用**字符串比较**：ISO 日期 `YYYY-MM-DD` 的字典序 = 时间序，`'2026-12-02' < '2026-12-14'` 为真。
- 逾期状态按 `CONTEXT.md`「逾期」定义写死：`do_on` 是过去的日期且 `status ∈ {todo, doing}`。今日区用了 `status ∉ {done, dropped}`（`CONTEXT.md` 的今日待办只写了 `do_on == today`，把 done 也捞进来不对，这里是我的取舍）。

### 5.3 拿真实数据验过（node 重放同一表达式，不是 DeskBox 跑的）

真实 vault 副本（4798）：13 条任务，**逾期命中 7 条**（正好是 7 条 `do_on: 2026-12-02` 的 todo；6 条 inbox 的 `do_on` 为空不命中），**今日命中 0 条**（今天没有认领的事——这是数据不是 bug）。完整输出在 `api-probe.md` §4。

### 5.4 已知缺陷

1. **周型 `do_on` 的字符串比较是错的，跨年时才错**：`'2026-W51' < '2026-12-14'` → `'W'`(0x57) > `'1'`(0x31) → **假**，所以当年的周型天然不会进逾期区（符合「周型在该周结束前不算逾期」）。
   但**去年**的周型 `'2025-W50'` 会 `'2025…' < '2026…'` → 真 → **被误判逾期**。表达式里没有 `length` / `includes`，分不出。
   真实 vault 目前 **0 条**周型，所以今天没问题；等哪天用周精度记一条旧的就露馅。
   （`${$calendar.weekOfYear}` 存在，但文档没说它的格式是 `51` 还是 `2026-W51`，拼不出可靠比较。）
2. **`$calendar.date` 能不能在 `filter` 里读，文档没写**。`$calendar.*` 在文档里只出现在 `Text` / `StatCard` 的 `text` 里；`filter` 的示例里只有 `state.*` 和 `$item.*`；`when` 的示例里只有 `$device.*` 和 `$settings.*`。
   如果 filter 的求值作用域里没有 `$calendar`，两条列表会空/报错。**这是最该先验的一条**（§9 第 2 步）。
3. **没有计数**。文档没有「collection 条数」token（只有内置源自己的 `$drives.count` 这种）。所以标题写「逾期」不写「逾期 7」。徽标同理。
4. 日历源还没加载时 `$calendar.date` 是空串 → `'2026-12-02' < ''` 为假 → 首屏一瞬间两条列表都空。可接受。
5. **`@script-sandbox` 的 `logic.js` 能不能补？** 文档上**能**（`onSourceData(ctx, id, raw)` 能拿原始 JSON，QuickJS 跑 ES2023，能自己算 ISO 周区间），
   但文档对它**只给了 hook 名字**：没有 `ctx` 的完整 API、没有一个 `logic.js` 示例、没说明脚本怎么把结果喂给 `List`（`$computed.<key>` 只在 `Canvas.elementsSource` 一处被绑过）。
   写它等于赌 4 个未写明的 API 形状，所以**没有**放进 manifest。真要把周精度算对，这是唯一的路，也是下一步该拿真机试的东西。

---

## 6. 做不到的

### 6.1 没有 SSE，只能轮询

- DeskBox 没有「订阅 SSE」的源（只有 `httpJson` / `rss` / `fileText` / `command` / 内置源）。快照最多 `intervalMs` 一轮。
- manifest 用 30000ms。调小到 5000 也行（本地 loopback，13 条任务 4.4KB），代价是每次全量现读索引 + `workspace.json`。
- 后果：在 Obsidian 或网页端改完，格子最多慢 30s；在格子里勾完的那条靠 `source.refresh` 立刻回来，不用等轮询。
- 另一个后果：**`GET /api/events` 完全用不上**。

### 6.2 拖拽排序：做不到

- DeskBox 手册里没有拖拽 / reorder 组件，`List` 也没有 `onReorder` / `sortable`。唯一沾边的是 `DropZone`（拖文件），不是拖行。
- 就算有也不该做：改 `rank` 会触发服务端整组自动重编号，一批 rev 会突然过期（契约 §3.1），格子得重取快照才能接着写——这套对账逻辑在声明式 manifest 里写不出来。
- 要拖，回网页端。

### 6.3 改期菜单：做不到

- 右键菜单 `menuItems (ContextMenu)` 只在 `@rich-controls-and-shells` 的表格里被点了名（「任意节点可挂载的原生右键菜单」），**没有字段示例**，不知道挂在 itemTemplate 上时 `$item.*` 可不可用、动作怎么写。不敢编。
- 日期算术（明天 = 今天 +1）在表达式里没有；只能 `tz()` 拼，且 `YYYY` token 文档没写过。
- 所以 manifest 里没有改期。真要改，只能做几个固定按钮（「推到明天」/「推到下周」），且得先验证日期加减怎么写——建议等脚本路子打通再做。

### 6.4 子项层级：只能平面

- 文档没有 join / 关联：没法让「子项」列表按 `parent == 当前行.id` 过滤另一个列表。
- 也没有分组（`groupBy` 是网页端 workspace 的概念，DeskBox 没有）+ 没有缩进/树组件。
- 所以子项在格子里就是**一行普通任务**（`do_on == 今天` 时它自己就会浮上来，语义上和 `CONTEXT.md`「你认领了某一步，它才浮上来」一致）。
  带不出「父项作为一行上下文小字」，也带不出 `2/5` 进度。
- 想显示 `parent` 得先把 `parent` 加进 `fieldMap` + 再拉一份 `threads` 做名字对照——对照也做不了（没有 join）。所以 `fieldMap` 里连 `parent` 都没放。

### 6.5 其它

- **thread 色点 / 名称**：同上，没 join（`thread` 是 id）。卡片上没有 theme 上下文。
- **thread 筛选**：「只看产品」可以用一条 `settings` text + filter 拼出来，但当前 manifest 没加——格子里两个分区已经占满。
- **快照 `errors[]`（坏文件 / 重复 id）无展示**：要展示得再挂 `stateMap`（`$.errors.0.message`，路径语法同样未验）。真实 vault 现在 0 条。
- **撤销**：没有。`http.request` 回来了 newRev，但下一次写入靠的是 30s 后轮询到的新 rev（或 `source.refresh` 后的），中间那几秒用旧 rev 写会 stale。格子里不做撤销栈。
- **新建任务 / 改标题 / 备注**：不做。格子只勾选。
- **HTTPS / 远程**：服务只认回环（`forbidden_host`），DeskBox 得在同一台机器上。

---

## 7. 文件

- `manifest.json` —— 完整格子定义，可直接贴进 DeskBox（顶层结构 `{name, icon, settings, state, collections, sources, root, elements}`）。
- `api-probe.md` —— curl 实测原文（读 / 写 / stale / 415 / 403 / 400 / 真实数据 13 条）。

自查脚本在同目录 `validate-manifest.py`（`python investigation/deskbox/validate-manifest.py investigation/deskbox/manifest.json`）。它查的是：JSON 合法、`root` 存在、`children` / `itemTemplate` 引用完整、无不可达元素、元素 type 与 action type 都在手册出现过、`$item.*` 都在 `fieldMap` 或内置字段里、`$settings.*` / `state.*` 都声明过、`$calendar.*` 在文档 token 表里、mutate body 形状对。当前 **PASS / 0 warnings**（2 条 NOTE：`name` / `icon`）。

---

## 8. 没实验过的（全是推导）

1. `manifest.json` **从没被 DeskBox 校验过**（没装）。§7 的脚本只查手册里写明的字段名和引用完整性，不是官方校验器。
2. `List.filter` 里能否读 `${$calendar.date}`（§5.4-2）。**最关键**。
3. `fieldMap` 未映射字段是否保留（已用显式映射规避）。
4. `http.request.body` 能否在嵌套对象 / 数组里插值 `$item.*`（§3.3）。
5. `stateMap` 路径 `json.results.0.ok` 的写法（也可能 `json.results[0].ok`）。
6. `http.request` 的响应是不是等回来才执行 `then`（`then` 在 `@forms-inputs` 例子里跟在 `collection.prepend` 后面，`http.request` 的示例没有 `then`）。若 `then` **不等**响应就 refresh，也可能因为 30s 后又轮询一次而对上——两种时序我都接受，但没验。
7. DeskBox 的 fetch 会不会带 `Origin` 头。**实测服务端**：`Origin: null` / `file://` → 403（读和写都 403），无 Origin 放行（`api-probe.md` §3.3）。若 DeskBox 是 Electron 渲染进程发的请求，这条会让整个方案挂掉，且和 manifest 写得对不对无关。
8. 顶层 `name` / `icon`：手册正文第 6 行说宿主标题栏读 `manifest.icon` / `manifest.name`，但 37 个样例里都**没有**这两个键。若 200ms 校验报「unknown key」，把这两行删掉即可（其余照跑）。
9. `uuid()` 无参能不能调（文档只写了 `${uuid('upper')}` 这一种字面形式）。
10. `List` 的 `items: "tasks"`（裸 collection 名）—— 手册里 `items` 用过两种形式：裸名（`"items": "todos"` / `"events"` / `"items"`）和 `${...}`（`"items": "${$countdown.items}"`）。我的 collection 名 `tasks` 是自取的，没问题，但两种形式是否等价没验。
11. `when` 挂在 `Text`（非 `Card` / `Image`）上是否能隐藏（例子里 `when` 只在 `Card` 和 `Image`）。
12. `state.set` 没被用（manifest 只在 `state` 里声明了 `lastOk`/`lastReason` 交给 `stateMap` 写）。文档没说 `stateMap` 只能写声明过的键，也没说必须声明；我按「先声明」的保守写法做的。
13. `httpJson` 刷新是**覆盖**还是**追加** `targetCollection`（我只让它独占 `tasks`；若是追加，列表会翻倍——这会是贴进去第一个能看出来的问题）。

---

## 9. 上手试的顺序（费时从短到长）

1. 贴 `manifest.json`，看 200ms 校验是否通过 → 若报 `name`/`icon` 未知键，删掉。
2. 看「今天要做」这一区有没有报错 / 是否列出东西。
   - 空且没报错 → 把 `today_list` 的 `filter` 临时换成 `"${true}"`。若此时 13 条全出来，说明 source 没问题、**问题就是 `$calendar.date` 不在 filter 作用域**（§5.4-2）；可换成 `tz('Europe/Berlin','YYYY-MM-DD')` 再试一次，还不行就只能上 `logic.js`（§5.4-5）。
3. 勾一条 → 看 `vault/tasks/*.md` 的 `status` 有没有变、看 `write_warn` / `http_warn` 有没有出字。
4. 用 Obsidian 改同一个文件存一下 → 回来再勾 → 应看到 `write_warn` 的 `stale`（若 `stateMap` 路径猜错，则只看到勾自己弹回去，没有字）。
5. 把 `intervalMs` 调到 5000，在网页端改一条，看 5s 内格子跟上——确认没有 SSE 只有轮询时手感能不能接受。
