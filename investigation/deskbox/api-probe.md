# API 实测（curl，经 `http.request` 要发的同形请求）

环境：Windows 11 + git-bash，服务 `pnpm --filter @itinerary/server start`（`tsx src/main.ts`），
用 `ITINERARY_CONFIG` 指向临时配置，**从不碰 `itinerary-vault`**：

- 探针 A：`sample-vault` 的副本 → `D:/hermes/cache/scratch/deskbox-probe/vault`，端口 **4799**
- 探针 B：`itinerary-vault` 的**副本** → `D:/hermes/cache/scratch/deskbox-probe-real/vault`，端口 **4798**（只为拿真实形状的数据，读+在副本上写）

两个进程的启动日志确认了 vault 路径：

```
itinerary server  http://127.0.0.1:4799
  vault  D:\hermes\cache\scratch\deskbox-probe\vault
  index  D:\hermes\cache\scratch\deskbox-probe\vault\.index\index.db
  config D:\hermes\cache\scratch\deskbox-probe\vault.config.json
---
itinerary server  http://127.0.0.1:4798
  vault  D:\hermes\cache\scratch\deskbox-probe-real\vault
  index  D:\hermes\cache\scratch\deskbox-probe-real\vault\.index\index.db
  config D:\hermes\cache\scratch\deskbox-probe-real\vault.config.json
```

真实 vault 事后核对：`sha256sum tasks/042ea7c0--hide-stores.md` = `7b700c88…ded2`，`status: todo` —— 未被本轮动过。
（`itinerary-vault/.index/` 在我开工前就存在，mtime 10:40。）

---

## 1. 读：`GET /api/snapshot`

```bash
curl -sS -i http://127.0.0.1:4799/api/snapshot
```

```http
HTTP/1.1 200 OK
content-type: application/json; charset=utf-8
Content-Length: 2617
Date: Mon, 14 Dec 2026 10:28:16 GMT
Connection: keep-alive
Keep-Alive: timeout=5

```

响应体（**只截 `tasks` 数组**，`events` / `threads` / `workspace` / `errors` 原样省略；`notes` 含换行）：

```json
[
  {
    "id": "t1",
    "title": "提交课程大作业",
    "status": "todo",
    "do_on": "2026-12-16",
    "due": "2027-01-10",
    "rank": 1024,
    "thread": "study",
    "parent": null,
    "links": [],
    "notes": "- 导师反馈改完\n- 附上参考文献\n",
    "rev": "3f8b9a4435ba8e742ce3523e5711665c592153eb7466afa75df091a4465ce55e"
  },
  {
    "id": "t2",
    "title": "整理报销材料",
    "status": "todo",
    "do_on": "2026-W51",
    "due": null,
    "rank": 1024,
    "thread": "life",
    "parent": null,
    "links": [],
    "notes": "",
    "rev": "f3d20b197bb03d0785fe1788f7ee3050b827afb2d1eb47ef7f2135b31d4a6bef"
  },
  {
    "id": "t3",
    "title": "导出月度账单",
    "status": "todo",
    "do_on": null,
    "due": null,
    "rank": 1024,
    "thread": "life",
    "parent": "t2",
    "links": ["assets/README.txt"],
    "notes": "还没认领哪天做：do_on 为空 + status 为 todo = 「待定」。\n",
    "rev": "757e5b6b5e1eef8a7175bd1fb311723ead4fff3deea48a76ac56d8dacd7e807e"
  },
  {
    "id": "t4",
    "title": "跑通导入流程验收",
    "status": "doing",
    "do_on": "2026-12-14",
    "due": null,
    "rank": 1024,
    "thread": "product",
    "parent": null,
    "links": [],
    "notes": "",
    "rev": "4f50d7ed42c8f0cd1ddd6c41d4699a05d1977d4c5eca0872b5e07a180610d5a5"
  },
  {
    "id": "t5",
    "title": "想一想周末要不要去看展",
    "status": "inbox",
    "do_on": null,
    "due": null,
    "rank": 1024,
    "thread": null,
    "parent": null,
    "links": [],
    "notes": "",
    "rev": "7a5c3d631bc0558ef1d999c4c3cdafe556407f20b3b2c92eba2530a2a6e054d3"
  }
]
```

要点：`rev` 与实体字段**平铺在同一层**（不是 `{entity, rev}`）；`do_on` 三种精度都在（`2026-12-16` / `2026-W51` / `null`）；任务里**没有**任何「今天 / 逾期」字段。

---

## 2. 写：`POST /api/mutate`（勾完成的完整链路）

### 2.1 请求

```bash
REV=3f8b9a4435ba8e742ce3523e5711665c592153eb7466afa75df091a4465ce55e
curl -sS -i -X POST http://127.0.0.1:4799/api/mutate \
  -H 'content-type: application/json' \
  -d "{\"mutationId\":\"dbx-probe-1797244104\",\"items\":[{\"id\":\"t1\",\"rev\":\"$REV\",\"patch\":{\"status\":\"done\"}}]}"
```

请求体（就是 manifest 里 `http.request.body` 展开后的样子）：

```json
{"mutationId":"dbx-probe-1797244104","items":[{"id":"t1","rev":"3f8b9a4435ba8e742ce3523e5711665c592153eb7466afa75df091a4465ce55e","patch":{"status":"done"}}]}
```

### 2.2 响应

```http
HTTP/1.1 200 OK
content-type: application/json; charset=utf-8
Content-Length: 147
Date: Mon, 14 Dec 2026 10:28:24 GMT
Connection: keep-alive
Keep-Alive: timeout=5

```

```json
{"mutationId":"dbx-probe-1797244104","results":[{"id":"t1","ok":true,"newRev":"a4321c122ea4200d36d40c97461dc1ffb5ff6af9624f5e85a6dc6ee69ae08011"}]}
```

### 2.3 磁盘（`vault/tasks/t1--submit-assignment.md`）

```markdown
---
id: t1
title: 提交课程大作业
status: done
do_on: 2026-12-16
due: 2027-01-10
rank: 1024
thread: study
---
- 导师反馈改完
- 附上参考文献
```

`status: todo` → `status: done`，其余字段与正文不动。**读写闭环成立。**

---

## 3. 失败面（DeskBox 一定会撞到的几种）

### 3.1 `stale`（拿旧 rev 再写一次）

```bash
curl -sS -w "\n[http %{http_code}]\n" -X POST http://127.0.0.1:4799/api/mutate \
  -H 'content-type: application/json' \
  -d '{"mutationId":"dbx-probe-stale-1","items":[{"id":"t1","rev":"3f8b9a4435ba8e742ce3523e5711665c592153eb7466afa75df091a4465ce55e","patch":{"status":"done"}}]}'
```

```json
{"mutationId":"dbx-probe-stale-1","results":[{"id":"t1","ok":false,"reason":"stale","currentRev":"a4321c122ea4200d36d40c97461dc1ffb5ff6af9624f5e85a6dc6ee69ae08011","current":{"id":"t1","title":"提交课程大作业","status":"done","do_on":"2026-12-16","due":"2027-01-10","rank":1024,"thread":"study","parent":null,"links":[],"notes":"- 导师反馈改完\n- 附上参考文献\n"}}]}
[http 200]
```

**注意：stale 是 HTTP 200**，只有 `results[0].ok=false`。`state.httpStatus` 在这种情况会是 `ok` —— 光看 HTTP 状态分不出来。

### 3.2 不带 `content-type` 头 → 415

```bash
curl -sS -w "\n[http %{http_code}]\n" -X POST http://127.0.0.1:4799/api/mutate \
  -d '{"mutationId":"dbx-probe-noct-1","items":[{"id":"t2","rev":"x","patch":{"status":"done"}}]}'
```

```json
{"error":"unsupported_media_type","message":"请求必须是 content-type: application/json"}
[http 415]
```

`content-type: text/plain` 结果完全相同（415）。→ manifest 里必须显式写 `headers: { "content-type": "application/json" }`。

### 3.3 `Origin: null` / `Origin: file://` → 403（**读也会 403**）

```bash
curl -sS -X POST http://127.0.0.1:4799/api/mutate -H 'content-type: application/json' -H 'Origin: null' -d '{...}'
curl -sS -H 'Origin: file://' http://127.0.0.1:4799/api/snapshot
```

```json
{"error":"forbidden_origin","message":"不接受 Origin: null"}
[http 403]
```
```json
{"error":"forbidden_origin","message":"不接受 Origin: file://"}
[http 403]
```

对照：`Origin: http://localhost:5173` 放行（200）；**没有 Origin 头**放行。这是服务端的全局中间件，和 DeskBox 无关——但若 DeskBox 的 fetch 带 `Origin: null` 或 `file://`，读和写会全挂。**这一条能否成立取决于 DeskBox 是否带 Origin 头，无法在本机验证。**

### 3.4 `rev` 为空串 → 400（不是 stale）

```bash
curl -sS -w "\n[http %{http_code}]\n" -X POST http://127.0.0.1:4799/api/mutate -H 'content-type: application/json' \
  -d '{"mutationId":"deskbox-EMPTYREV","items":[{"id":"t2","rev":"","patch":{"status":"done"}}]}'
```

```json
{"error":"invalid_request","message":"请求体不合法","issues":["items[0].rev: Too small: expected string to have >=1 characters"]}
[http 400]
```

→ 如果 `fieldMap` 没把 `rev` 带出来（`${$item.rev}` 展开成空串），后果是 **400**（整批不写），不是静默 stale。

### 3.5 `mutationId` 为空串 → 400

```bash
curl -sS -w "\n[http %{http_code}]\n" -X POST http://127.0.0.1:4799/api/mutate -H 'content-type: application/json' \
  -d '{"mutationId":"","items":[{"id":"t2","rev":"f3d20b197bb03d0785fe1788f7ee3050b827afb2d1eb47ef7f2135b31d4a6bef","patch":{"status":"done"}}]}'
```

```json
{"error":"invalid_request","message":"请求体不合法","issues":["mutationId: Too small: expected string to have >=1 characters"]}
[http 400]
```

→ 文档说 `uuid()` 失败时**返回空字符串**。所以 manifest 用 `"deskbox-${uuid('upper')}"`：uuid 挂了也还是非空串。

---

## 4. 真实数据（`itinerary-vault` 副本，4798）：13 条任务

`GET /api/snapshot` → `tasks.length = 13`，`errors.length = 0`：

```
  042ea7c0  todo   do_on=2026-12-02  rev=7b700c88dd…  feat：把指定渠道屏蔽掉
  189ca7c3  todo   do_on=2026-12-02  rev=2cd1812bbb…  提交课程大作业
  29efb708  inbox  do_on=null        rev=bcaab7ee4e…  把课程笔记整理成卡片，按周回顾
  2e1363cb  inbox  do_on=null        rev=12ab0db5cc…  报表模块 staging 上线
  2fc0b7ff  inbox  do_on=null        rev=dff54590d8…  间隔重复 drill
  5f587447  todo   do_on=2026-12-02  rev=8fee6fc8f0…  feat：统计-月度支出分类汇总 pdf + csv
  8341be38  inbox  do_on=null        rev=c563db3b12…  本地不用框架怎么实现多步骤的脚本调用
  aca2dfcc  todo   do_on=2026-12-02  rev=1aac35da49…  feat：对账-退款单不参与对账
  b5e660b2  todo   do_on=2026-12-02  rev=740a9504d2…  原型理解+同步github
  b9faa6a2  todo   do_on=2026-12-02  rev=1e21f1b62e…  fix：任务取消后不应阻塞下游
  e0f95f86  todo   do_on=2026-12-02  rev=9a25cef2b0…  整理报销材料
  f4f09d58  inbox  do_on=null        rev=8976e5d02b…  pnpm 脚本命令怎么组织的、lint 的原理是什么
  fb8164fe  inbox  do_on=null        rev=6aaa9842e6…  邮件通知配置好，测收件
```

用 manifest 里两条 `filter` 表达式**在 node 里逐字重放**（不是 DeskBox 跑的），today = `2026-12-14`：

```
overdue 命中: 7 [ '042ea7c0', '189ca7c3', '5f587447', 'aca2dfcc', 'b5e660b2', 'b9faa6a2', 'e0f95f86' ]
today 命中: 0 []
周型 do_on 条数: 0
```

- 逾期 7 条 = 全部 `status: todo` 且 `do_on: 2026-12-02` 的任务（与「13 条任务 / 7 条逾期」对得上）。
- 今日 **0 条**：真实数据里今天没有认领的事（这是数据，不是 bug）。
- 周型 do_on 目前 **0 条** —— 字符串比较的缺陷暂时碰不到真实数据。

### 4.1 真实形状的再写一次（副本上）

```json
{"mutationId":"deskbox-A1B2C3D4-E5F6-4789-9ABC-DEF012345678","items":[{"id":"042ea7c0","rev":"7b700c88ddf8dc55eb14f4f7ebd4444181b8bb81527e70ceeb52484143a0ded2","patch":{"status":"done"}}]}
```
```json
HTTP 200
{"mutationId":"deskbox-A1B2C3D4-E5F6-4789-9ABC-DEF012345678","results":[{"id":"042ea7c0","ok":true,"newRev":"db85bb153912ccd76d8d2072f6bd892e1c42ecf3aadadb48affc291247e85ccd"}]}
```

再发一次同一个请求（此时磁盘 rev 已经是 `db85…`）：

```json
HTTP 200
{"mutationId":"deskbox-A1B2C3D4-E5F6-4789-9ABC-DEF012345678","results":[{"id":"042ea7c0","ok":false,"reason":"stale","currentRev":"db85bb153912ccd76d8d2072f6bd892e1c42ecf3aadadb48affc291247e85ccd","current":{"id":"042ea7c0","title":"feat：把指定渠道屏蔽掉","status":"done","do_on":"2026-12-02","due":null,"rank":2048,"thread":"product","parent":null,"links":[],"notes":""}}]}
```

---

## 5. 本轮没验证的（属于 DeskBox 一侧，本机无 DeskBox）

- `httpJson` 是否原样保留 `fieldMap` 之外的字段、是否把 64 位 hex 当字符串（manifest 用显式映射绕开前者）
- `http.request` 的 `body` 能否在**嵌套**对象 / 数组里插值 `${$item.*}`（文档只有一层平面对象示例）
- `http.request` 是否自动发 `content-type: application/json`（manifest 已显式写头）
- `http.request` / `httpJson` 是否带 `Origin` 头（服务端对 `null` / `file://` 会 403）
- `stateMap` 路径 `json.results.0.ok` 的具体语法（文档只有一层的 `json.message`）
