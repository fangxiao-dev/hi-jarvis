# 10. 日程管家留在主 profile，不做独立 agent

状态：已接受（2026-12-14）

## 背景

日程管家（见 `CONTEXT.md` 和 `docs/butler-design.md`）要能「扫描你在 Hermes 里的所有痕迹」——
你在任意一个会话里随口提到的承诺、决定、已完成的事，都该有机会反映到日程上。

Hermes 支持 **profile**：每个 profile 有自己的 `config.yaml` / `.env` / `memories/` /
`sessions/` / `cron/` / `state.db`。把日程管家做成一个独立 profile 看起来很自然——
职责单一、配置干净、记忆不互相污染。

## 决定

**日程管家留在主 profile，以 skill + cron 的形式存在，不开独立 profile。**

## 为什么

### 一、扫描跑在 cron 里，而 cron 拿不到跨 profile 读的豁免

这是决定性的技术原因，而且**它比看上去隐蔽**。

profile **不是**安全边界。`session_search` 有 `profile=` 参数，可以只读打开另一个
profile 的 `state.db`；有 terminal 工具的 agent 更是直接按文件路径就能读。
所以「独立 profile 就看不见主 profile」这个说法，**笼统地讲是错的**。

但权限函数 `_cross_profile_reads_confined` 有一条例外：

- **独立单 agent 进程、本地交互会话（CLI / TUI / Desktop / ACP）** → 允许跨 profile 读
- **多 profile 复用 gateway 时的 secondary profile** → 只能读自己
- **cron / messaging 不获得交互豁免**

而日程管家的扫描和早间草稿**都是 cron 驱动的**。
所以：一个独立 `itinerary` profile 里的 cron，**读不到主 profile 的会话**。
它的交互会话能读，但那条路不是我们用的路。

**失败的样子特别难归因**：不会报错，只会「扫描什么都扫不到」，
而你在同一个 profile 里手动试又是通的。

### 二、隔离恰好隔掉了它赖以工作的东西

判断「该建什么、哪条该砍、这件事重不重要」的全部依据，是对你整体处境的了解——
在忙什么项目、什么时候要交接、哪件事已经放弃了。

这些散落在你和 Hermes 的所有对话里，以及个人知识库里。
**把日程隔离出去，等于把这个 agent 变成一个只会记账的工具人**，那还不如自己点。

### 三、人格是一个，记忆库是两个

你要的是「一个带着对你的了解跟你讨论的管家」，它不该被切成两个人格。
个人知识库和日程是**它的两个记忆库**，不是两个它。

## 代价

- 主 profile 的 cron 列表会变长，日程相关的 job 和别的 job 混在一起
- 日程管家的 skill 会在主 profile 的所有会话里参与 description 匹配
  （缓解：自动加载的那次**只能读和提议，不能写**——见 `docs/butler-design.md` 的权限模型）
- 换机器 / 重装时，日程管家跟着主 profile 走，不能单独搬

这些都是可接受的；相比之下，一个扫不到任何东西的管家是不可接受的。

## 给后来者

如果你正打算把日程独立成一个 profile「让它更干净」——
先回答这个问题：**你的扫描是不是跑在 cron 里？**

如果是，那它读不到主 profile 的会话，而且不会报错。
文档首页只会告诉你「profile 之间不是安全边界、可以跨读」，那句话是对的，
但它说的不是 cron 这条路径。
