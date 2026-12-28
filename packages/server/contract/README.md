# 服务端实际契约（`packages/server`）

本文只描述**代码里已经存在**的行为，依据：`packages/server/src/{app,service,asset,workspace,file-io,vault-index,bus}.ts`、
`packages/schema/src/{contract,entities,entity-file}.ts`、`packages/server/tests/*`、`packages/web/src/data/{adapter,httpAdapter}.ts`。
同目录的 `*.json` 是样例，文件名即用途。**这里是契约的唯一真相源**；契约测试直接读这个目录，样例改坏了测试就红。

> 同目录 JSON 样例由 `packages/server/tests/contract-fixtures.test.ts` 校验对应 Zod schema；端点行为另有集成测试。`rev` 是示意用占位符，不是真实 sha256；错误文案不要按字符串匹配。

## 1. 全局约定

| 项 | 实际行为（出处） |
|---|---|
| 监听 | `vault.config.json` 的 `host`（只能是 `127.0.0.1` / `localhost` / `::1`，默认 `127.0.0.1`）与 `port`（默认 `4700`）。可选 `indexPath`：派生索引 SQLite 的**文件**路径，相对路径同 `vault` 一样相对配置文件所在目录（不是 cwd）；不写 = `<vault>/.index/index.db`。vault 在云盘同步目录时把它指到同步目录之外（云盘不看 `.gitignore`，会扫描/锁 SQLite）。配置 schema 是 strict 的，唯一例外是 `"//"` 键（字符串或字符串数组，只当注释、被忽略）。`config.ts` |
| Host 校验 | 有 `Host` 头且不匹配 `localhost` / `127.0.0.1` / `[::1]`（可带端口）→ `403 forbidden_host`。`app.ts` |
| Origin 校验 | 有 `Origin` 头且其 hostname 不是上述回环名 → `403 forbidden_origin`；解析不了的 Origin 也拒。**没有 `Origin` 头的请求放行**（curl、同源 GET）。 |
| 关闭中 | `svc.closed` 后所有请求 → `503 closing`（先于 Host 校验）。 |
| 请求体 | 仅 `POST /api/mutate`、`PUT /api/workspace` 读 body：`content-type` 必须以 `application/json` 开头，否则 `415`；上限 5 MiB（先看 `content-length` 头，再看读出文本的 `.length`——后者是 UTF-16 码元数，不是字节）→ `413`；不是 JSON → `400 invalid_json`。 |
| 错误体 | 非 2xx 一律 `{ error, message, issues?, ids? }`（`ApiErrorSchema`），`content-type: application/json; charset=utf-8`。`issues` 仅 mutate / workspace 的 `400`；`ids` 仅 mutate 的 `404`。 |
| 业务结果 | stale / write_failed / exists 是 **200** + 逐项结果（mutate）或 200 + `ok:false`（workspace PUT）。 |
| 未知路由 / 方法 | `404 not_found "没有这个接口"`（Hono 对「路径对、方法错」同样走这里，不给 405）。 |
| 未捕获异常 | `500 internal`，`message` 是异常原文，服务端同时 `console.error`。 |
| rev | 文件**原文**的 sha256（hex）。实体 rev = 其 Markdown 文件；workspace rev = `workspace.json`；文件不存在 → 空串的 sha256（`e3b0c442…b855`）。 |
| id | task / event / thread 三者共用一个 id 空间；`mutate` 只带 id、不带种类。 |
| 路径 | `errors[].path`、备份里的 `path` 一律相对 vault 根、正斜杠。 |

## 2. `GET /api/snapshot`

无请求体。`200` → `SnapshotSchema`（strict）。样例：[`snapshot.flattened.json`](./snapshot.flattened.json)、[`snapshot.with-errors.json`](./snapshot.with-errors.json)。

### 扁平结构（这是「flattened」的含义）

```
{ tasks: [{...Task, rev}], events: [{...Event, rev}], threads: [{...Thread, rev}],
  workspace: { config, rev }, errors: [{ path, id?, kind, message }] }
```

- `rev` 与实体字段**平铺在同一层**（不是 `{ entity, rev }` 嵌套）。`workspace` 才是嵌套的 `{config, rev}`。
- 缺省字段取默认：`status:"todo"`（旧文件 / 旧写入方的 `status: inbox` 读成 `todo`，ADR-0013；落盘要等这个任务下一次被写入）、`do_on/due/thread/parent/end_date/canvas: null`、`rank: 0`、`links: []`、`notes: ""`、`state:"active"`。
  task 的 `notes` 是 frontmatter 之下的 Markdown 正文；event / thread **没有** `notes`（正文原样留在文件里，不进实体）。
- 顺序：行按文件 `path` 升序（`ORDER BY path`）进入各数组；`errors` 按 `path` 的 `localeCompare` 排序。
- 每次请求现读 `workspace.json`（不走缓存），其余来自索引。

### `errors[]`

| `kind` | 含义 | `id` |
|---|---|---|
| `invalid` | frontmatter 可解析，字段没过 Zod；`message` 形如 `task 校验失败：<path>: <msg>（原值 …）` | 尽力给出（取得到字符串 id 才有） |
| `parse_error` | 不是合法 frontmatter 文件：缺 `---` / 未闭合 / 空 / 多文档 / 含锚点别名 / 非映射 / YAML 语法错 | 无 |
| `duplicate_id` | 同一 id 有 ≥2 个 `status=ok` 的文件：**每个文件一条**，且这个 id 谁都不进 `tasks/events/threads` | 有 |

- `workspace.json` 存在但坏：`config` 回落 `DEFAULT_WORKSPACE`，并追加一条 `path:"workspace.json"`、`kind` 为 `parse_error`（不是 JSON）或 `invalid`（没过 `WorkspaceConfigSchema`）。此时 `workspace.rev` 仍是**坏文件**的 hash。
- 只有 `tasks/ events/ threads/` 下的 `.md` 被扫描（递归；`.` 开头的文件/目录、符号链接文件、非 `.md` 忽略）。`_trash/`、`assets/`、`.backup/`、`.index/` 不进快照也不进 `errors`。
- 坏文件不影响其余读写。
- 可能的失败：`workspace.json` 读取出 `ENOENT` 以外的错（如它是个目录）→ 整个请求 `500 internal`（见 [`error.internal-500.json`](./error.internal-500.json)）。

## 3. `POST /api/mutate` —— 唯一写入口

请求：`{ mutationId: string(1..200), items: Item[](1..500) }`。响应 `200`：`{ mutationId, results: Result[], renumbered?: RenumberReport[] }`，`results` 与 `items` **同序同长**；`renumbered` 只在这次请求顺带触发了自动重编号时出现（§3.1）。

### item 种类（update / create / drop / restore / discard）

| item | 形状 | 备注 |
|---|---|---|
| 改字段 | `{ id, rev, patch }`，`op:"update"` 可省 | strict：多余键 400。`rev` 必填。`patch` 键必须是该实体的真实字段、不含 `id`、不能为空对象；值逐字段过 Zod（`validatePatch`，不会补默认值）。`null` 清空可空字段（canonical 文件里删掉那一行）。event / thread 不能 patch `notes`（`未知字段 notes`）。 |
| 新建 | `{ op:"create", kind:"task"\|"event"\|"thread", entity }` | `entity` 必须带 `id`，严格校验（未知键 400），补默认值；`id` 须匹配 `^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$`。落盘 `tasks\|events\|threads/<id>--<slug>.md`，`slug` 取 title（NFKC、小写、非字母数字→`-`，≤40 字符；空则用 kind 名）；重名则追加 `-2`、`-3`…。**文件名只在这一刻生成一次**，见下「文件名不跟随标题」。 |
| 删除 | `{ op:"drop", id, rev }` | **只能 task**。= 把 `status` 改成 `dropped`，再把文件移到 `_trash/<原文件名>`；重名时改成 `<stem>.<UTC时间14位>[-n].md`。不物理删除。成功结果带 `trashed:{from,trash,status}`（从哪来、在 `_trash` 里叫什么、原 status），**这是撤销它的唯一凭据**，客户端要留着。 |
| 撤销删除 | `{ op:"restore", id, rev, trashed }` | `rev` = drop 结果的 `newRev`；`trashed` = drop 结果里的 `trashed` **原样回传**。把 `_trash/` 里那份**原路挪回** `trashed.from`（原目录、原文件名），再把 `status` 改回 `trashed.status`。服务端重新校验回传值：`from` 必须是 `tasks/` 下的 `.md`、`trash` 必须是 `_trash/<一层>.md`，段内不许 `..` / 以 `.` 开头 / `\` / `:`，`status` 不能是 `dropped`；不合格 → 整批 `400`。 |
| 撤销新建 | `{ op:"discard", id, rev }` | **真删文件**（先把原文追加进 `.backup`，备份失败就不删）。`rev` 必须是文件**当前**的 rev（= create 的 `newRev`）：被改过 → `stale`，不删。task / event / thread 都行。不进 `_trash/`，所以不留任何残留。成功结果 `newRev` = 被删那份内容的 rev；事件里 `removed` 含该 id；删的是有子项的 task 时子项 `parent` 照常被置空。id 不存在 → `404`。 |

注意 `op` 不是 `create` / `drop` / `restore` / `discard` 的任何值（含拼错）都按 update 校验，随后因 strict 报错。

### 文件名不跟随标题

文件名 `<id>--<slug>.md` **只在 create 时生成一次**。之后改 `title`（update）**不会重命名文件**；`id` 才是标识，文件名不参与标识（计划 0.5）。理由：每改一次标题就重命名会让 git 历史碎掉，Obsidian 里打开的标签 / 双链会断。所以文件名里的 slug 可能和现在的标题不一致——这是预期。`restore` 回来的也是 drop 之前的那个文件名，不会按新标题重算。

样例：[`mutate-request.update.json`](./mutate-request.update.json)、[`mutate-request.create-drop.json`](./mutate-request.create-drop.json)、[`mutate-request.restore-discard.json`](./mutate-request.restore-discard.json)。

### 结果（逐项）

| 形状 | 何时 |
|---|---|
| `{ id, ok:true, newRev, normalized?, trashed? }` | 已落盘。`normalized:true` 仅当**原文件不是 canonical**（CRLF / BOM / 多余空白等）、这次被整体规范化时出现。drop 的 `newRev` 是 `status:dropped` 那份内容的 rev（也就是 `_trash` 里文件的 rev），并带 `trashed`（撤销凭据）。restore 的 `newRev` 是回到原位、status 已恢复之后那份的 rev。**注意：若这次请求触发了重编号，被写 rank 的那几个任务（含这一项本身）的 rev 会在这个结果之后再变一次，见 §3.1。** |
| `{ id, ok:false, reason:"stale", currentRev, current }` | 磁盘**此刻**的 hash ≠ 带来的 `rev`。`current` 是磁盘上当前实体（不含 `rev` 键，task 含 `notes`）。不写、不备份、不重试。 |
| `{ id, ok:false, reason:"write_failed", detail }` | 没写成（备份失败 / 临时文件失败 / rename 退避后仍失败 / 文件读不了或解析不了 / 索引里有但已消失 / 意外异常）。`detail` 是给人看的一句话。 |
| `{ id, ok:false, reason:"exists" }` | create：id 已被某个 `status=ok` 的文件占用（跨 kind），**不覆盖**。restore：该 id 此刻已有可见任务（不制造重复 id），文件仍在 `_trash/`。 |

样例：[`mutate-response.all-ok.json`](./mutate-response.all-ok.json)、[`mutate-response.normalized.json`](./mutate-response.normalized.json)、
[`mutate-response.per-item-failure.json`](./mutate-response.per-item-failure.json)、[`mutate-response.drop-write-failed.json`](./mutate-response.drop-write-failed.json)、
[`mutate-response.drop-trashed.json`](./mutate-response.drop-trashed.json)、[`mutate-response.renumbered.json`](./mutate-response.renumbered.json)、[`mutate-response.renumbered-aborted.json`](./mutate-response.renumbered-aborted.json)。

restore 的失败形态（全是逐项结果，整批其余项照常）：

| 情形 | 结果 | 磁盘 |
|---|---|---|
| `_trash/…` 里的文件已不存在 / 解析不了 / id 对不上 | `write_failed` | 不动 |
| 文件被人改过（hash ≠ `rev`） | `stale`（带 `current`） | 不动 |
| `trashed.from` 已被别的文件占用 | `write_failed`（`detail` 写明） | 不覆盖、文件仍在 `_trash/` |
| 移回时 rename 失败（退避后） | `write_failed` | 文件仍在 `_trash/` |
| 已移回、但把 `status` 改回去失败 | `write_failed`（`detail` 写明文件已在原位、status 仍是 `dropped`） | 文件在原位，快照里 `status:"dropped"`——**按快照对账** |

先挪后改（与 drop 的「先改后挪」对称）：无论哪一步失败，都不会丢文件、不会在 `_trash/` 与 `tasks/` 各留一份。

**restore 不会把被 drop 清掉 `parent` 的子项重新挂回去**（drop 时服务端把它们的 `parent` 置空，那是独立的写入）。客户端要还原就得自己对那些子项再发 patch（子项 id 在 drop 的事件 `changed` 里）。

**逐字节还原的前提**：被 drop 的文件当时是 canonical，且有显式的 `status` 行。非 canonical 文件在 drop 那一步已被规范化（结果带 `normalized`），回不到原字节；没有 `status` 行（默认 todo）的文件回来后会多一行 `status: todo`；原本写着 `status: inbox` 的旧文件回来后写的是 `status: todo`。

特例：patch 后字节与原文完全相同 → `ok:true`、`newRev` 为当前 rev，**不写盘、不备份、不发事件**（stale 检查仍在它之前）。

### 整批预校验：400 / 404（此时一个文件都不写）

顺序：信封 → 逐项形状 → 批内重复 id → 逐项内容 → 若有任何 issue 则 `400` → 否则若有不存在的 id 则 `404`。**两者都有时只返回 400。**

| 状态 | 条件 | body |
|---|---|---|
| `400 invalid_request` | 非 JSON 走 `invalid_json`；信封不合法（缺 / 超长 `mutationId`、`items` 非数组或为空或 >500）；item 形状不对（缺 `rev`、未知键、`op` 非法…）；批内同一 id 出现不止一次（含 create 的 `entity.id`）；patch 空 / 未知字段 / 改 `id` / 值不合法；`parent` 会成环；create 的 entity 不合法；drop 的不是 task；restore 回传的 `trashed` 路径 / status 不合格 | `message:"请求体不合法"`，`issues[]` 形如 `items[i].…`（样例 [`error.invalid-request-400.json`](./error.invalid-request-400.json)；`invalid_json` 见 [`error.invalid-json-400.json`](./error.invalid-json-400.json)） |
| `404 not_found` | update / drop 的 id 不存在**或重复**（重复 id 对前端不可见，不猜） | `ids[]` 列出全部，见 [`error.not-found-404.json`](./error.not-found-404.json) |
| `415` / `413` | 见全局约定 | [`error.unsupported-media-type-415.json`](./error.unsupported-media-type-415.json)、[`error.payload-too-large-413.json`](./error.payload-too-large-413.json) |

`issues[]` 的前缀：信封 `mutationId: …`、`items: …`；逐项 `items[i].<路径>: …`；patch 内容 `items[i].patch.<…>`；create 内容 `items[i].entity.<…>`。
预校验**不检查**：`thread` / `parent` / `links` 指向的东西是否存在（只检查 `parent` 成环）。

### 执行语义

1. **逐项、按请求顺序**执行，**不是事务**：成功的已落盘、失败的没落盘；单项意外异常只折成该项的 `write_failed`。
2. 同一 id 的写入进同一条队列（`id:<id>`），不同 id 互不阻塞；队列里**重读磁盘**再比 rev。
3. 写盘：先把原文追加到 `.backup/YYYY-MM-DD.jsonl`（`{path, content, ts}`，fsync；备份失败 = 不写）→ 同目录 `<原文件>.<8位>.tmp` → fsync → rename。
   rename 只对 `EBUSY/EPERM/EACCES/EAGAIN/EMFILE/ENFILE` 退避重试（40/80/160/320/640 ms，共 6 次尝试），其余错立即放弃；放弃时原文不动、临时文件保留。**读原文**（update / drop / restore 读 `_trash/` / discard，以及读 `workspace.json`）走**同一套**退避（`transient.ts`）：文件被杀毒 / 云盘 / 编辑器以 `FileShare=None` 独占时 `readFile` 报 `EBUSY`，通常几百毫秒内释放，所以在同一次请求内等一等再失败。读失败的 `detail` 区分两种：`ENOENT` →「找不到了（可能刚被移动或删除）」；`EBUSY/EPERM/EACCES` →「正被别的程序占用…文件还在、没有被改动」。新建没有原文，不备份；stale 不备份。备份保留 14 天。
4. 先同步索引，再发事件；**整个请求最多发一个事件**（见 §4），带本次 `mutationId`。
5. drop 的部分失败：`status:dropped` 已落盘、但移入 `_trash` 失败 → 报 `write_failed`（`detail` 写明文件仍在 `tasks/…`）。快照里该 task 会是 `status:"dropped"`，**必须按快照重新对账，不能只回滚乐观状态**。
6. drop（或外部删掉 task 文件）之后，引用它的子项 `parent` 由服务端置空——走同一写入器（有备份、有事件）。**它不出现在 `results` 里**，只体现在事件的 `changed` 里；仅当子项磁盘上的 `parent` 仍是被删 id 时才改。
7. 碰了顺序的批次（含 task 的 create，或 patch 里有 `rank` / `do_on` 的 update）进同一条全局「排序队列」，一次只跑一个——重编号要确信自己看到的整组是完整的。其余批次（勾完成、改标题…）不进这条队列，互不阻塞。

## 3.1 同组自动重编号（ADR-0004 的维护动作）

浮点 `rank` 取中点，同一位置连插约 52 次后 double 精度耗尽（`rankBetween` 返回 `null`）。服务端**在那之前**自动把同组重新均匀编号，客户端不需要请求、也不需要知道。

**触发**：一次 mutate 里，某个**成功**写入了 `rank` / `do_on` 的 task（含 create task、patch 带 `rank` 或 `do_on`），在它所在的组（**同一个 `do_on` 值**，含 `null` 一组）里与相邻项的 rank 间隔 `gap < max(1, |rank|) × 2⁻³²`。阈值留了约 20 次折半的余量，所以客户端自己算中点时正常不会撞到 `null`。并列（`gap = 0`）只在**这个任务这次显式写了 `rank`** 时才触发——新建不给 rank（默认 0）、或只改 `do_on`，不会因为组里本来就有一堆并列的 0 而整组改写。**勾完成、改标题这类不碰 `rank` / `do_on` 的写入永远不触发。**

**撤销例外**：前端在撤销路径中，将旧 `rank` / `do_on` 写回的每个 update item 上带 `noRenumber: true`（与 `id`、`rev`、`patch` 同级，不放在 `patch` 里）。该项不参与间隔或并列检测，也不会自行触发重编号；仍使用排序队列、rev 乐观锁、备份和逐项结果。`false` 或省略时行为不变。此标志只供撤销使用，普通写入不应带：否则并列 rank 可能积累，排序最终不确定。混合批次中其他未带标志的项仍可触发整组重编号，包括改写带标志的项；要还原整组时，所有相关撤销 update 都要带标志，且不要与普通顺序写入混批。逐字节还原还要求原文件是 canonical，且撤销覆盖之前重编号改动的所有任务并使用当前 rev。

**做什么**：把整组（所有 `status=ok`、id 唯一的 task，按 `rank` 升序，并列保持文件路径升序——即快照里的顺序）重新编号成 `1024, 2048, 3072, …`（`RANK_STEP=1024`）。**只改 `rank` 这一个字段**，走和普通 update 完全相同的写入路径：每个文件先备份原文、`rev` 比对、临时文件 + rename（`rank` 没变的文件不写）。若原文件不是 canonical，和任何一次写入一样会被整体规范化一次（结果里带 `normalized:true`）。这次请求的所有改动（本体 + 重编号）合并进**一个** SSE 事件。

**写入顺序是特意算的**（`planRenumber`）：目标值比旧值大的项从右往左写、小的从左往右写，保证**执行到任意一步停下，全组相对顺序都与重编号前完全相同**（新旧 rank 混着，但仍然单调）。所以失败时只需要「停」，不需要回滚。

**中途失败 / stale 的规则（不是事务，但数据不会比重编号前更糟）**：

1. 按计划顺序逐个写；**遇到第一个失败（`write_failed` 或 `stale`）立刻停**，后面的不写（不跳过继续——跳过会让后面各步失去保序保证）。
2. **已写成功的保留，不回滚**（回滚本身也是写，也会失败，反而可能更糟）。没写的、失败的文件**原样不动**（`stale` 说明那个文件被外部改过，它的外部修改原样保留）。
3. 此时磁盘上全组顺序仍与重编号前一致，没有丢任何字段；只是 rank 新旧混着。
4. 响应里 `renumbered[i]` = `{ doOn, complete:false, results:[…到失败为止的逐项结果], notAttempted:[没来得及写的 id] }`；服务端 `console.warn`。**触发它的那个写入本身的 `results` 项仍然是 `ok:true`**（它已经落盘了）。
5. 之后任何一次往该组写 `rank` 的请求，只要间隔仍然太小，会**重新检测、从剩下的接着做**；计划是按当时磁盘状态重算的，所以接着做是安全的。若失败原因一直在（如磁盘满），每次写该组 rank 都会再失败一次，**不会越写越乱，也不会阻止本体写入**。
6. 失败的 rename 会按现有规则留下 `<文件>.<8位>.tmp`（新内容保留供恢复），它不是 `.md`，不会被扫描。

**响应里的样子**（样例：[`mutate-response.renumbered.json`](./mutate-response.renumbered.json)、[`mutate-response.renumbered-aborted.json`](./mutate-response.renumbered-aborted.json)）：`renumbered: [{ doOn, complete, results, notAttempted }]`，`results` 与 mutate 的逐项结果同形（`newRev` / `stale` / `write_failed`）。**这些 id 不在请求的 `items` 里，不会出现在顶层 `results`。**

> ### ⚠ 客户端必须对账所有受影响任务的新 rev
>
> **重编号会让客户端手里一批 rev 突然全部过期**——不只是被拖动 / 被插入的那一个，而是整组里 rank 变了的每个任务（可能是几十个）。而且**被插入的那一项自己的 `results[i].newRev` 也已经过期**（它先以插入时的 rank 落盘、返回 `newRev`，随后在重编号里又被改了一次 rank）。
>
> 前端必须：
> 1. 看到响应里有 `renumbered`（或 SSE 事件的 `changed` 里出现了不在自己请求里的 id），就把 `renumbered[*].results[*]` 里每个 `ok:true` 的 `{id, newRev}` 应用到本地记录——**rev 和 rank 一起更新**（本地 rank 还是旧值，rev 换了不换 rank 会让之后的中点计算用错）。最稳妥的做法是直接重取快照。
> 2. 不能把「自己发出去的 mutationId 的事件」整个当回显忽略：事件里有自己没发过的 id，或同一个 id 的 rev 与 HTTP 结果里的不同，都说明发生了重编号。
> 3. 在对账完成之前，别用旧 rev 发针对这些任务的后续写入——会得到 `stale`（无害但会丢掉这次操作；撤销栈里存的旧 rev 同理）。
> 4. `complete:false` 时按快照为准：已写的是新值，没写的仍是旧值，顺序一致。

样例（单一位置连插 100 次的真文件测试）：`packages/server/tests/renumber.test.ts`。

## 4. `GET /api/events`（SSE）

- `200`，`content-type: text/event-stream; charset=utf-8`，`cache-control: no-cache, no-transform`，`x-accel-buffering: no`。
- 连接成功立即写一行注释 `: ok\n\n`（此刻订阅已生效）；之后每 15 s 写 `: hb\n\n`（心跳）。**没有** `event:` / `id:` / `retry:` 字段，所以 `EventSource.onmessage` 能收到全部数据帧。
- 数据帧：`data: <ServerEvent JSON>\n\n`，`ServerEvent = { changed: [{id, rev}], removed: [id], mutationId? }`。`changed` 与 `removed` 都空则**不发**。

```
: ok

data: {"changed":[{"id":"t1","rev":"66ff…ee55"}],"removed":[],"mutationId":"m-3f9a"}

: hb

data: {"changed":[{"id":"t1","rev":"88aa…8899"}],"removed":[]}

```

样例：[`event.own-mutation.json`](./event.own-mutation.json)（自己的写）、[`event.external-edit.json`](./event.external-edit.json)（外部编辑，无 `mutationId`）、[`event.drop-with-orphan-fix.json`](./event.drop-with-orphan-fix.json)（drop + 孤儿清理：`removed` 含被删 task，`changed` 是被置空 `parent` 的子项）。

- 事件只反映「前端可见集合」的变化（id→rev 变了、新出现、消失），所以同一 `(id, rev)` 只推一次：写入器推过后，watcher 再看到同一次 rename 不会重复。
- 带 `mutationId`：由 `mutate` 引起，只含**成功**的项 + 孤儿清理的连带项；全 stale / 全失败 / 全空操作的请求**不发事件**。没有 `mutationId`：外部变更（watcher），~120 ms 去抖、最长 1 s 合并。
- 外部把文件改坏 → `removed`（同时进 `errors`）；改回 → `changed`。重复 id 出现 → 两个文件都不可见 → `removed`。移动 / 重命名文件按 id 重新绑定：内容没变则 rev 不变、无事件。
- 先更新索引、后发事件：收到事件再拉 `/api/snapshot` 必然不旧。
- 断线期间的事件**不补发**；`onopen` 后（含重连）应整体重取 snapshot（`SubscribeHandlers.onOpen` 的注释就是这个约定）。
- **workspace 没有事件通道**：`PUT /api/workspace` 或外部改 `workspace.json` 都不推送。
- 服务关闭（`close()`）时服务端主动结束所有流；此后新请求得到 `503 closing`。

## 5. `GET /api/workspace` 与 `PUT /api/workspace`

`GET` → `200 { config, rev }`，与 `snapshot.workspace` 同构（样例 [`workspace-get-response.json`](./workspace-get-response.json)）。
没有 `workspace.json` → 默认布局 + 空串 sha256 作 rev（所以 `PUT` 可以直接创建文件）；文件坏 → 默认布局 + 坏文件的 rev（此时 `GET` **不报**错，错误只在 `snapshot.errors` 里）。
**读时迁移（ADR-0013）**：旧文件里的 `Inbox` + `Someday` 两张卡在读的时候合成一张 `Inbox`（只有 `Someday` 则改名成 `Inbox`；`migrateWorkspace`；ADR-0014 起读和写都会把没有 widget 的空栏整列拿掉 `compactColumns`）。`rev` 仍是**磁盘原文**的 sha；磁盘文件要等下一次 `PUT` 才会被重写成新形状。
默认布局（`DEFAULT_WORKSPACE`）：`breakpoint 1280`，`spans {main:44, side:28, rail:28}`，main 列 `TodayList`（`groupBy:"thread"`）/ `WeekList`，side 列 `Inbox`（收件箱与待定已合并，ADR-0013），rail 列 `Overdue`（`groupBy:"thread"`）。
rail 列带两个**可选**的列属性：`sticky:true`（宽屏钉在视口里、内容太高时自己滚）和 `stackOrder:-1`（窄屏拉直成一列时排最前，逾期仍在今日待办上方）。缺省 = 旧行为；没有 `Overdue` widget 的老配置里，逾期仍内联画在 `TodayList` 上方，不会丢。

`PUT` 请求 `{ config, rev }`（strict，样例 [`workspace-put-request.json`](./workspace-put-request.json)）：

| 状态 | body |
|---|---|
| `200` | `{ ok:true, newRev }`（[`workspace-put-response.ok.json`](./workspace-put-response.ok.json)）。已原子写 `workspace.json`（带备份；内容是 `JSON.stringify(config, null, 2)` + 换行）。 |
| `200` | `{ ok:false, reason:"stale", currentRev, current }`（[`workspace-put-response.stale.json`](./workspace-put-response.stale.json)）。`rev` 不是磁盘此刻的；`current` 是当前 config（文件坏 / 不存在时是默认布局）。 |
| `400 invalid_request` | `message:"workspace 请求不合法"` + `issues[]`（缺 `columns` / widget 缺 `title` / `groupBy` 不是 `"thread"` / 缺 `rev` / 多余键 …）。 |
| `415` / `413` / `400 invalid_json` | 同全局约定。 |
| `500 write_failed` | 落盘失败（[`error.workspace-write-failed-500.json`](./error.workspace-write-failed-500.json)）。整体失败，没有逐项概念。 |

- `config` 过 `WorkspaceConfigSchema`：**未知键被丢弃**（非 strict），没有 x/y。`groupBy` 目前只接受字面量 `"thread"`；`filter` 形如 `{ thread?: string | null }`。
- 校验先于排队，stale 比对在队列里（`workspace.json` 一条队列）。

## 6. `GET /api/asset?path=<相对 vault 根>`

- `200`：原字节。`content-type` 按扩展名（`png jpg jpeg gif webp svg pdf txt md json canvas`，其余 `application/octet-stream`），并带 `content-length`、`x-content-type-options: nosniff`、`content-security-policy: sandbox`、`cache-control: no-cache`。
- 错误体同 `{error, message}`：

| 状态 | 条件 |
|---|---|
| `400 invalid_request` | 缺 / 空 `path`（[`error.asset-missing-path-400.json`](./error.asset-missing-path-400.json)） |
| `403 forbidden` | 含 `\0`、`\`、`:`；以 `/` 开头；任一段是 `..` 或以 `.` 开头（`.backup` `.index` `.git` …）；对原串及最多 3 层 URL 解码的每一层都查；解码非法；`resolve` 后越出 vault；`realpath` 后越出 vault（符号链接）；`realpath` 后路径含隐藏段（[`error.asset-forbidden-403.json`](./error.asset-forbidden-403.json)） |
| `404 not_found` | 不存在 / 父级不是目录（`文件不存在`，[`error.asset-not-found-404.json`](./error.asset-not-found-404.json)）；是目录（`不是文件`） |
| 其他 | 未预期的读错 → `500 internal` |

- 可以读 vault 里任意非隐藏文件（包括实体 `.md`、`workspace.json`、`_trash/`）；不限于 `assets/`。
- 附件是整文件读入内存，没有 Range / ETag。

## 7. 其它传输层事实

- 没有 CORS 头、没有 `OPTIONS` 处理；靠 Vite 的 `/api` 代理同源使用（`packages/web/vite.config.ts` → `http://127.0.0.1:4700`）。代理默认保留浏览器的 `Host: localhost:5173`，仍是回环，可通过校验；若用局域网 IP 或域名访问前端页面，会被 `forbidden_host` / `forbidden_origin` 拒。
- 没有认证。

## 8. Web adapter（`packages/web/src/data/httpAdapter.ts`）与服务端的差距

`httpAdapter.ts` 文件头自称「未经验证」。逐项对照：

| 项 | 现状 |
|---|---|
| 端点覆盖 | 已接：`getSnapshot` / `mutate` / `subscribe` / `putWorkspace`。**没有**：`GET /api/workspace`、`GET /api/asset` 的封装。 |
| 请求类型 | `domain/types.ts` 的类型来自 `@itinerary/schema/browser`（已含 `restore` / `discard` / `trashed` / `renumbered`），但 **`commit.ts` 的撤销仍是旧逻辑**：撤销 drop = 重新 `create` 同 id 新文件（文件名按新标题重算、`_trash/` 留孤儿）、撤销 create = `drop`（`_trash/` 留残留）。要改成发 `restore` / `discard`，见 §3 与 §3.1 的客户端要求。 |
| 结果类型 | `MutateResult` 少了 `reason:"exists"`；`stale.current` 在服务端是「磁盘实体、无 rev 键」，web 声明为 `Entity`，吻合。 |
| 错误处理 | `json()` 对非 2xx 只抛 `AdapterError("<status> <statusText>", status)`，**丢弃响应体**，所以拿不到 `issues[]` / `ids[]` / `message`。mutate 的 400/404 对调用方只是整批失败。 |
| 200 + 逐项失败 | 不抛（与 `Adapter` 文件头约定一致），调用方须逐项看 `ok` / `reason`。 |
| `groupBy` | web 的 `DimKey = 'thread' \| 'due'`；服务端 `groupBy` 只认 `"thread"`。用 `"due"` 去 `PUT` 会 `400`；磁盘上 `workspace.json` 里写 `"due"` 会让整份 config 回落默认并在 `errors` 里报 `invalid`。 |
| SSE | 用 `EventSource` + `onmessage`，与服务端「纯 `data:` 帧、无 `event:` 名」匹配；非 JSON 帧被忽略（注释 / 心跳本来就不触发 `onmessage`）。 |
| `subscribe` 错误 | `onerror` 每次失败都回调（`sync.ts` 据此更新顶栏连接状态）。**纯网络断连**：浏览器自己每 3s 重试（`readyState=CONNECTING`），成功后再触发 `onopen`。**`/api/events` 返回非 200**（502 / 503 `closing`）：规范规定 `readyState=CLOSED`、**永不重试**——`httpAdapter.subscribe` 在 `onerror` 里识别 CLOSED，自己 `close()` 并按 1s、2s、4s… 封顶 15s 退避重新 `new`；连续失败 20 次 `onGiveUp`，之后靠 15s 轮询兜底（标签页回到前台会重订）。重连成功后 `onOpen` → 整体重取 snapshot。**经 Vite 开发代理时**，后端被杀**不会**关掉已建立的 SSE（实测 `readyState` 一直是 1、没有 error），只有取数请求会 502：所以连接状态还看「最近一次取快照是否成功」，取数从失败里恢复时重新订阅。 |
| Snapshot 类型 | web 的 `Snapshot` 与服务端扁平结构逐字段一致（`rev` 平铺，`workspace:{config,rev}`，`errors[]`）。 |
| `filter.thread` | web 声明 `thread?: string`，服务端允许 `string \| null \| 省略`：服务端读出 `null` 时 web 类型不覆盖。 |

## 9. 需要知道的坑（汇总）

1. 批量不是事务；预校验 400/404 才是「整批不写」。drop 的 `write_failed` 可能是「状态已改、文件未挪」的半成功。
2. 重复 id：快照里不可见，`update` / `drop` 得 `404`，`create` 因为只看 `status=ok` 的文件而得 `exists`。
3. 孤儿清理不在 `results` 里，只在 SSE `changed` 里；仅 task 被真正删除 / drop 才触发，重复 id 或坏文件（仍在磁盘）不触发；停机期间被删的 task 不清。
4. `normalized` 只在原文件非 canonical 时出现一次；空操作的 `newRev` 等于当前 rev 且不发事件。
5. `rev` 绑定的是整个文件的原文：外部（Obsidian）改动即使只改了正文，也会让你手里的 rev 失效 → `stale`。
6. 事件不补发；workspace 无事件；重连必须重拉 snapshot。
7. `PUT /api/workspace` 的 `config` 未知键被静默丢弃（不会 400），写回后丢失。
8. `/api/asset` 不限于 `assets/` 目录。
9. 启动期失败（配置缺失/不合法、vault 不存在或不是目录或不可读写、实体目录建不出、首次扫描失败、索引打不开也删不掉）抛 `StartupError`，不是 HTTP 响应；`tasks/ events/ threads/` 目录启动时会被自动创建。
10. 样例里的 rev、`write_failed.detail`、`invalid` 的 `message` 都是示意值。
11. **重编号会让一批 rev 突然过期**（§3.1）：被插入那一项自己的 `newRev` 也会过期；必须按 `renumbered` / 事件对账所有受影响任务，不能只更新被拖动的那个。
12. 文件名只在 create 时生成，改标题不改名；撤销 drop 靠 `trashed`（只在 drop 的响应里给一次，服务端不记；客户端丢了就只能去 `_trash/` 手动捞）。
13. 撤销 create 是**真删**（`discard`，先备份，14 天内可从 `.backup` 找回）；这是整个写入口里唯一会让文件消失的 op。

## 10. 样例索引

| 文件 | 对应 |
|---|---|
| `snapshot.flattened.json` / `snapshot.with-errors.json` | `GET /api/snapshot` |
| `mutate-request.update.json` / `mutate-request.create-drop.json` / `mutate-request.restore-discard.json` | `POST /api/mutate` 请求 |
| `mutate-response.all-ok.json` / `.normalized.json` / `.per-item-failure.json` / `.drop-write-failed.json` / `.drop-trashed.json` / `.renumbered.json` / `.renumbered-aborted.json` | `POST /api/mutate` 200 |
| `error.invalid-request-400.json` / `error.not-found-404.json` / `error.invalid-json-400.json` / `error.unsupported-media-type-415.json` / `error.payload-too-large-413.json` | mutate / 通用请求体错误 |
| `error.forbidden-host-403.json` / `error.forbidden-origin-403.json` / `error.closing-503.json` / `error.route-not-found-404.json` / `error.internal-500.json` | 全局中间件 / 路由 / 兜底 |
| `error.workspace-write-failed-500.json` | `PUT /api/workspace` 落盘失败 |
| `error.asset-missing-path-400.json` / `error.asset-forbidden-403.json` / `error.asset-not-found-404.json` | `GET /api/asset` |
| `event.own-mutation.json` / `event.external-edit.json` / `event.drop-with-orphan-fix.json` | SSE `data:` 帧 |
| `workspace-get-response.json` / `workspace-put-request.json` / `workspace-put-response.ok.json` / `workspace-put-response.stale.json` | `/api/workspace` |
