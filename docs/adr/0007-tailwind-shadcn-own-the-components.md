# 前端用 Tailwind + shadcn/ui，组件源码进仓库，不做组件库依赖

UI 层选 **Tailwind CSS + shadcn/ui（底层 Radix primitives）**，而不是 Mantine / Chakra / MUI 这类成品组件库。

决定性的理由只有一条：**这个项目的 UI/UX 是要长期反复打磨的**，而 shadcn 是把组件源码复制进仓库，不是装一个依赖。成品组件库的改法是层层覆盖 props 和样式，浅层很快，但一旦要动组件的内部结构就开始和库打架，覆盖不到的地方只能 `!important` 或再包一层。shadcn 直接改那个文件，因为那文件就是我们的。

Linear / Things 那种信息密度不是选个主题能得到的，是靠几十次微调 padding、字号梯度、行高磨出来的。

## shadcn 真正省掉的是 Radix 那堆脏活

不是「好看的按钮」，是 popover 定位（贴边翻转、滚动跟随）、focus trap、键盘导航、ARIA、Esc / 点外部关闭。

原型里已经有四个这种东西：改期浮层、换主题浮层、备注弹窗、⌘K 指令栏。手写一定会在边界情况上漏——原型阶段就已经出现过「Esc 能关但没有第二个关闭入口」这类问题，而这正是 Radix 一行不用写就处理掉的。

shadcn 的 `command`（基于 cmdk）直接就是指令栏。

## 它不覆盖的三块

| 需求 | 用什么 |
|---|---|
| 拖拽 | **dnd-kit**。这是本应用最核心的交互，shadcn 没有；同时解决原型里 HTML5 原生拖拽在触屏不工作的死胡同 |
| 全景 / 画布 | 自己写；将来需要平移缩放连线再上 xyflow（MIT） |
| 挂历网格 | 自己写 7 列 grid，不要找库 |

## Consequences

- **按需 `add`，不要一次拉全。** 起步大约十个：`dialog` `popover` `dropdown-menu` `command` `input` `button` `checkbox` `tooltip` `scroll-area` `separator`。
- **先定 design token 再写组件**：颜色、间距梯度、圆角、字号梯度集中定义。密度会被反复调整，改 token 和改三百个 class 是两回事。
- Tailwind v4 是 CSS-first 配置，不要照 v3 的 `tailwind.config.js` 教程配。
- 组件源码进仓库意味着升级不是 `npm update`，而是有选择地合并上游改动。这是为了可改性付出的已知代价。
