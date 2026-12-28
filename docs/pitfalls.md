# 踩过的坑

只记**查不到、且会再犯**的东西。能从报错信息直接看懂的不写。
每条是「结论 + 为什么」，不是事故记录。

## Node / 构建

**不要用 `@hono/node-server/serve-static`，用 `packages/server/src/static.ts`。**

症状：`pnpm --parallel ... dev` 时后端**一个字都不输出、永远不监听、也不报错**，进程还活着。
同一个后端单独跑 / 去掉 `watch` / 去掉 `--parallel` 都正常。

**去掉这个依赖就好了，但原因没查实。** tracer 把挂死点缩小到
`import @hono/node-server/serve-static` → `node:process` → 触碰 `process.stdin`，
然而**最小复现失败了**：新建一个两包 workspace、同样的 `pnpm --parallel` + `tsx watch` +
`import { versions } from 'node:process'`，启动完全正常。所以真实项目里还有别的因素参与，
上面那条链路**只是症状定位，不是机制解释**。

> 「修好了但原因不明」是一个合法的终态，说清楚即可。
> 不要把推测的机制当事实写进 commit message、ADR 或文档，也不要据此给上游提 issue——
> 没有最小复现的报告大概率提错了项目，会被直接关掉。

如果以后要把这个依赖加回来，**验证方式是启动真实仓库的 dev 编排、确认端口 LISTENING**，
不是跑最小复现（最小复现不重现这个问题）。

自写版本有一个与此无关、但独立成立的好处：静态托管全程走绝对路径，**与 cwd 无关**。
`serveStatic` 的 `root` 文档上就是相对 `process.cwd()` 解析的，而开机自启时任务给的 cwd 不一样。

这个坑**没有回归测试**：复现需要真实的 `pnpm --parallel` + watch 环境，测试太脆。

**静默挂死的通用排查法（这部分才是能复用的）：**
一个不输出、不监听、又没死的进程是**挂住**了不是崩了，永远不会有栈，别等栈，去二分模块图。

1. 先在 dev 脚本里重定向（`tsx watch x.ts > log 2>&1`）——日志仍为空，证明是挂死不是崩溃。
2. 把入口换成 tracer：每次 `await import(m)` 前后 `appendFileSync` 一行（**写文件，不要 console**），
   最后一行就是挂住的模块。
3. 缩到内置模块后，再在 `process.stdin` 前后各记一行。

## Windows

**`.cmd` / `.bat` 只能写 ASCII 注释。** cmd.exe 按 OEM 代码页读取脚本，中文 `REM` 行会被
拆成命令执行，报一堆 `'xxx' is not recognized`。注释写英文，或者干脆不写。

**长驻进程会占着自己的日志文件句柄。** 如果启动脚本用 `>> log` 同时承载「启动器自己的
诊断」和「服务 stdout」，那么第二次调用该脚本时 `>>` 打不开文件，**echo 被静默丢弃**——
等于最需要诊断的时候日志是空的。拆成两个文件：启动器写 `launcher.log`，服务 stdout 重定向到
`server.log`。

**开机自启用启动文件夹，不要用 `schtasks /SC ONLOGON`。** 后者要管理员权限（`Access is denied`），
而启动文件夹是当前用户级、不需要提权，效果一样。把 `.vbs` 直接丢进
`%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\` 即可（Windows 会执行 `.vbs`，
不必做 `.lnk`）。用 VBS 包一层 `.cmd` 是为了隐藏控制台窗口（`Run cmd, 0, False`）。

**自启脚本要先查端口再启动。** 否则手动启过之后，开机那次会直接 `EADDRINUSE` 失败。
`netstat -ano -p tcp | findstr "127.0.0.1:<port>" | findstr "LISTENING"`，命中就 `exit /b 0`。

## 打包成桌面应用（Pake / Tauri）

**Pake 默认 900 秒构建超时不够**，首次编译会被掐断（退出码 3）。要么调大
`pake-cli/dist/cli.js` 里的超时，要么用 debug 构建跳过 release 优化。

**别费劲装 MSI。** Tauri 默认打 per-machine 包，装 `C:\Program Files\` 要管理员，
静默安装会拿到 `1603 / Error 1925: 没有为所有用户安装所需的权限`。
Tauri 的 EXE 是**自包含**的：把 `target/<triple>/release/<name>.exe` 复制到任意目录，
建个快捷方式就能用，脱离 1.8 G 的构建树照常运行。桌面壳子是旁路（ADR-0009），
不值得为它要提权。

**打包前必须先关掉所有在跑的实例。** 构建树里的 exe 被占用时，Pake 在重命名那一步
报「拒绝访问」、退出码 3 —— 而这发生在**编译完成之后**，所以是白等十几分钟才失败。

**哪些改动需要重新打包：只有壳子的「外框属性」。**
壳子本质是个指向 `http://127.0.0.1:4700` 的套壳浏览器，界面和数据全在服务那边。
- **不用重打包**：前端、后端、schema、查询语义、vault 路径 —— `pnpm build` 即可
- **要重打包**：快捷键、窗口尺寸、标题、图标、托盘行为、置顶、壳子指向的 URL

这是单端口架构（ADR-0008）顺带换来的：壳子不知道里面装的是什么，所以里面怎么变都与它无关。

**`--start-to-tray` 必须和 `--show-system-tray` 同时给**，源码里是
`start_to_tray: options.startToTray && options.showSystemTray`，单给前者静默失效。

**`--activation-shortcut` 接受裸功能键**（如 `F8`）。底层 `global-hotkey` 的
`parse_hotkey` 有单键分支。但 **Pake 对这个参数不做任何校验**，格式非法时只
`eprintln!` 然后照常启动 —— 所以「应用能启动」完全不能证明「快捷键生效」，必须真按一下。

**全局热键要避开已被占用的键。** 这台机器上 `F7` 属于 DeskBox（批量显隐桌面格子）。
冲突时同样是静默失效，没有任何报错。

**开机自启要分两个启动项，且应用必须等服务就绪。** 服务和应用是两件事：
服务那个启动项把 4700 拉起来，应用那个启动项轮询 4700 通了才启动 —— 否则应用先开就是白屏，
而用户看到的是「这软件坏了」。轮询比固定 sleep 可靠（启动脚本放在仓库外，归属编排层）。
**只装服务启动项、不装应用启动项的话，全局热键在重启后是死的**（应用根本没在跑）。

## 前端 / SSE

**`EventSource` 一旦进 `readyState=CLOSED` 就永不重试，浏览器不会自己爬起来。** 触发条件：`/api/events` 返回**非 200**
（后端宕机时 Vite 代理给的 502、服务优雅关闭窗口里的 `503 closing`）。纯网络断连（`CONNECTING`）才是浏览器每 3 秒自动重试。
症状极隐蔽：页面一切照旧，实时通道其实已死，退化成 15s 轮询（后台标签页连轮询都没有）。
`httpAdapter.subscribe` 在 `onerror` 里判 `readyState === CLOSED` 自己退避重连；测试用 503 桩服务占住端口复现。

**经 Vite 开发代理时，杀掉后端不会关掉浏览器那端已建立的 SSE。** 实测 `readyState` 一直是 1、没有 error 事件，
只有取数请求拿到 502。所以「连接状态」不能只看 SSE：`connStore` 同时看「最近一次取快照是否成功」，
取数从失败里恢复时重新订阅一条新的 SSE。（生产形态——服务自己托管前端、没有 Vite——不受这条影响。）

**后台标签页不轮询**（`document.visibilityState !== 'visible'` 时跳过），所以隐藏的标签页在上面第二种情况下不会发现断线，
回到前台时 `visibilitychange` 才会触发一次重取。

**Tailwind v4 的 `top-foo` / `inset-foo` 不会去读 `--spacing-foo`。** `--spacing-*` 只给 `p-* m-* gap-* w-* h-*` 这类用，
`top-*` 查的是 `--inset-*`（数字才会走 `--spacing` 乘数）。症状：`sticky top-rail` 不报错、不生效，`getComputedStyle(el).top` 是 `auto`。
要用 token 就写 `top-[var(--spacing-rail-top)]`。验 sticky 要看 `getBoundingClientRect().top` 随滚动是否固定，别只看 class 在不在。

**sticky 栏如果是 grid 里最高的一列，就没有滑动空间。** grid 行高 = 最高那列，sticky 只能在自己的 grid 区域内滑动：
栏本身最高，就一点余量都没有，看起来像没生效。常驻栏要配 `max-height`（视口高度减顶部偏移）+ `overflow-y:auto`，让它的在流高度不超过视口。

**服务端是 `tsx` 跑源码，改了 `packages/schema` 要重启服务才生效。** `WorkspaceConfigSchema` 是 `z.object`（会剥掉未知键），
旧进程会把新加的列属性（`sticky` / `stackOrder`）从 `GET /api/workspace` 里**静默吞掉**——前端拿到的配置没有这些键，布局看起来「没生效」。
调前端布局时起第二个服务（`--config <path>` 指到 vault 副本，换端口），不用改 `vault.config.json`。

## DeskBox 自定义格子（已归档，见 ADR-0009 后续）

格子已经下线，这节只为「以后要接别的声明式桌面壳子」留参考。
详见 `investigation/deskbox/`。会让格子静默空白的几条：

- **`http://127.0.0.1` 这类明文回环地址需要 `LocalNetwork` 权限**，否则请求在发出前就被
  权限闸门拦掉 —— 探针服务器看到的是**零请求**，很容易误判成「源压根没执行」。
  真正的诊断入口是运行时写的 `state.sourceStatus` / `state.sourceError`。
  更糟的是：**每次提交 manifest 都会重置这个授权**（`executableSurfaceHash` 变 → `overrides` 清空），
  所以「改一次格子要重新授权并重启一次宿主」是固定循环，这也是下线它的主要原因。
- **宿主会给每条记录重新生成自己的内部 id。** 服务端的真 id 在 `fields.id` 里。
  直接用 `$item.id` 会把宿主的内部 id 发给服务端，必然写失败。
  要在 `fieldMap` 里映一个 `{"taskId": "id"}` 再用 `${$item.taskId}`。
- 日期 token 是 **`$calendar.today`**，不是 `$calendar.date`。后者恒为空串，
  所有依赖日期比较的 `filter` 会全部落空，格子看起来「没数据」而不是「报错」。
- **staged 预览不执行 `httpJson` 等网络源**（内置 `calendar` 源会执行）。
  所以预览只能验布局，数据绑定必须真正上桌面才能验。用一个会打访问日志的本地
  HTTP 服务当探针，能一眼分清「请求失败」和「压根没发请求」。
- `source.refresh` 的键是 **`sourceId`**，不是 `targetId`。
- 模板里**不要用 `$clock.*`**。校验器会为它自动注入一个 1 秒定时器源，
  桌面常驻挂个秒级心跳不值得。要日期用 `$calendar.today`（60 秒）。
- 方括号包裹插值（`[${...}]`）会让解析器报 unclosed interpolation。
- `List` 支持 `allowReorder`/`onReorder`，但**本项目故意不开**：拖拽改 `rank` 会触发
  服务端整组重编号、一批 `rev` 集体过期，声明式 manifest 没有办法对账。

## 协作与发布

**并行派活的子代理不要都跑全仓库测试。** 两个「互不相干」的小改同时跑 `pnpm -r test`，
后者会读到前者写到一半的源文件，报出**不存在的红**。要么限定各自只跑自己包的测试，
要么别并行。

**公开仓库用孤儿分支发布，不要直接推开发分支。** 敏感词在 `git log -p` 里每一版都在，
只改当前文件没用。流程：在开发分支正常提交 → `git checkout --orphan <public>` →
`git add -A` → 单提交 → 推到远端。本地保留完整历史，远端只有一个干净的初始提交。
推之前用 `git grep -i <词> <分支>` 查**已暂存/已提交的树**，不是查工作区。
