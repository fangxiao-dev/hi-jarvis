# 拖拽（dnd-kit）：实现与验证

多区拖拽是这个项目最容易「看起来能用、实际是坏的」的部分。
本文是实测结论，不是 dnd-kit 教程。

## 验证必须用真实指针

**合成的 JS 事件不能可靠触发 dnd-kit 的 sensor。** 用 CDP：

- 鼠标：`Input.dispatchMouseEvent`，顺序 `mouseMoved` → `mousePressed` →
  **多次小步** `mouseMoved` → `mouseReleased`。一步到位不行。
- 触摸：`Input.dispatchTouchEvent`，需要先 `Emulation.setTouchEmulationEnabled`。
- **先 `Page.bringToFront`**。隐藏标签页里 `Input.dispatchMouseEvent` 会卡 5 秒然后报错。
- 键盘：用 JS 聚焦把手，再 `Input.dispatchKeyEvent` keyDown/keyUp。空格的 keyDown 必须带
  `text:' '`，不能传 `text=None`（CDP 会拒绝）。
- `goto_url` 会重置 metrics override，每次导航后要重新
  `Emulation.setDeviceMetricsOverride`。
- **查字节，不只看界面**：拖拽前后对每个 vault 文件做哈希对比，跟踪中的文件再加 `git diff`。
- 撤销 toast 只活约 7 秒，且在底部：视口高度要 ≥ 1300，**并且在同一次调用里**完成
  「拖拽 + 点撤销 + 查 diff」，分两次调用来不及。

## 实现上踩过的坑

- **拖拽监听器放在专门的把手按钮上**（`touch-action:none`），不要放整张卡片。
  这样触摸端的点击和滚动还能用，键盘可达性也是白捡的。
- **不要实时重排**：`SortableContext strategy={() => null}` + 插入线 + 落区高亮。
  落点可能在另一个 widget 里，所以拖拽过程中数据不能变。
- **自定义碰撞**：先判条目（`pointerWithin`）；指针落在非空区但卡在两张卡之间时，
  吸附到最近的卡片——否则「落在缝隙里」会变成追加到末尾。
  键盘路径只考虑条目和空区（大面积的区域矩形会抢走 `closestCorners`），
  要包一层 `sortableKeyboardCoordinates` 并过滤 `droppableContainers.getEnabled()`。
- `onDragMove` 的 `over` 滞后一拍；键盘只移动一次，所以 `onDragOver` 里也要刷新目标。
- 键盘判断前后位置：拿「目标卡中心」和「被拖卡的初始中心」比，键盘没有指针 Y。
- `DragOverlay` 会复制源节点宽度，要传 `style={{width:'auto',height:'auto'}}`，
  否则一张 700px 的卡会盖住窄列。
- **同一个任务可能出现在两个 widget 里**，sortable id 必须带每个 widget 的作用域（`useId`）。

## 只能拖不能排序的源，和非排序的落区

- `sortableKeyboardCoordinates` 内部会 `droppableContainers.get(active.id)`，
  当被拖项只有 `useDraggable`（逾期列表、周顶部横带、全景行）时它**静默返回、不移动**。
  在包装层给 `active.id` 喂一个占位 droppable：
  `{id, key, disabled:false, data:{current:{}}, node:{current:null}}`。
- 一个「只是个大 droppable、没有 sortable 子项」的区域是合法落点：
  注册时标 `empty:true`，让键盘和碰撞把它算进来；指针路径靠 `pointerWithin` 落进去。
- **被拒绝但可见的落点也要被 `collisionDetection` 返回成 `over`**（对未接受的区域做第二轮），
  这样界面才能说明为什么不行；`resolve()` 把它标成 `rejected`，`onDragEnd` 弹 toast
  而不是默默把拖拽吞掉。

## 拖拽中自动导航（翻周、切视图）

- **导航重渲染会让被拖的卡片卸载**（它的 id 带着旧区域），dnd-kit 随后报
  `active.data.current` 为空。解法：在 `onDragStart` 里把被拖项的数据记到 module/ref，
  碰撞、resolve、`onDragEnd`、无障碍播报都从那里读。`DragOverlay` 能活下来（dnd-kit 留着最后的 rect）。
- 悬停翻页 = 一个 `useDroppable` 的导航按钮 + 一个按「当前悬停目标」keyed 的定时器
  （首次约 500ms，之后每约 800ms 重复）。定时器必须调用**最新的** navigate 函数
  （用每次渲染更新的 ref），并且在鼠标完全不动时也要继续触发。
- **`position:sticky` 的 droppable 在页面滚动后会失准**：dnd-kit 按滚动增量平移缓存的
  droppable 矩形，但 sticky 元素根本没动。这类落点要在 `collisionDetection` 内部用
  `getBoundingClientRect` 重新量（视口坐标，和指针同一套）。
- 指针靠近顶边时窗口会自动滚动；而鼠标按下状态**跨 exec 调用保持**，
  于是悬停定时器会在两次调用之间一直翻页（实测翻了 16 周）。
  必须在同一次调用里释放鼠标或按 Esc。

## 顺序：浮点 rank 遇上「并列就重编号」的服务端

- **写最少的字段**：如果任务当前的 rank 已经能把它排在两个**可见**邻居之间
  （rank 升序，并列按快照顺序），就**不要写 rank**。写得越少，撤销越可能回到同样的字节。
- 选中点之后，还要**躲开同一 `do_on` 组里的其它任务**（包括隐藏的、折叠的、以及 `do_on=null`
  这一组里别的主题 / 子项）：显式写 rank 时一旦并列，服务端会重编号整组。
- **创建时带显式 rank 要用 `max(同 do_on 组所有任务的 rank) + 1`**，
  不能用「每个落区 / 每个父项」的 max。`do_on=null` 组包含收件箱 + 所有主题 + 所有子项（原来的收件箱 / 待定两张卡已合并，ADR-0013）；
  实测一次 rank=1 的创建改写了 3 个不相干的文件。
- **已知局限**：撤销一次 rank 写入、回到一个与别人并列的值时，服务端仍会重编号，
  所以撤销是「顺序正确但字节不完全一致」。这个只能靠服务端改（见 `noRenumber`）。

## 测试环境（Windows）

- **`vault.config.json` 在 .gitignore 里**，所以 `git checkout vault.config.json` **什么也不做**。
  要还原就手写回原内容，并在最后把它打印出来确认。
- `git checkout` 后在 autocrlf 环境下，`git diff` 可能显示整文件的幻影 diff，
  直到 `git update-index --refresh`。**验字节用 md5 快照**（在 exec 调用里用 python），别只信 git diff。
- Radix 的 Tooltip/Popover 会合并到同一个元素上：`data-slot` 变成 `tooltip-trigger`；
  复选框要用 `[role=checkbox]` 选。
- 磁盘校验在调用内部用 python 的 subprocess/hashlib 做（bash 在那里的路径不一样）。
