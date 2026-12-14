/*
 * 全景的「怎么排」——和「排什么」（panorama.ts）分开的一层。
 *
 * 位置不存（ADR-0004 / 约定 5）：布局是**算出来的**，输入是区的列表，输出是一份纯数据的排布（容器样式 + 每个区的样式）。
 * PanoramaView 只负责把这份排布画出来，它不知道自己用的是网格、泳道还是力导向。
 * 换算法 = 写一个 PanoLayout、改下面的 DEFAULT_PANO_LAYOUT。组件、拖拽、写入都不用动。
 *
 * 需要知道容器宽度的算法（力导向、时间轴）以后给 arrange 加一个 env 参数即可——现在的网格靠 CSS 自适应，用不着。
 */
import type { PanoZone } from './panorama'

/** 样式只用原始值（不依赖 React 的 CSSProperties），这样布局算法是纯函数、能在 node 里单测。 */
export type StyleMap = Record<string, string | number>

export interface PanoCell {
  zone: PanoZone
  style?: StyleMap
  className?: string
}
export interface PanoArrangement {
  containerStyle?: StyleMap
  containerClassName?: string
  /** 渲染顺序 = 数组顺序（也是键盘 Tab 的顺序） */
  cells: PanoCell[]
}
export interface PanoLayout {
  id: string
  label: string
  arrange(zones: PanoZone[]): PanoArrangement
}

/** 自适应网格：每个区至少 340px 宽（窄屏时 min(340px,100%)，所以 620px 下是一列、不横向溢出），顺序 = 区的顺序。 */
export const gridLayout: PanoLayout = {
  id: 'grid',
  label: '网格',
  arrange: (zones) => ({
    containerStyle: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(340px, 100%), 1fr))', alignItems: 'start' },
    containerClassName: 'gap-3',
    cells: zones.map((zone) => ({ zone })),
  }),
}

export const DEFAULT_PANO_LAYOUT: PanoLayout = gridLayout
