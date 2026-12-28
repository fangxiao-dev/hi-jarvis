/*
 * 起手阈值（第二十二轮：按输入设备分开）：鼠标只有位移（零等待）、触屏才有时间门槛。
 * 行为在浏览器里用真实指针验过；这里钉住「改回去就会再坏」的：鼠标 sensor 不许带 delay，触屏的 75ms / 8px 不许被顺手动。
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import * as sensors from './sensors'
import { MOUSE_DISTANCE, TOUCH_HOLD_MS, TOUCH_TOLERANCE } from './sensors'

const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
const read = (f: string) => readFileSync(fileURLToPath(new URL(f, import.meta.url)), 'utf8')
const layer = strip(read('./DndLayer.tsx'))
const sens = strip(read('./sensors.ts'))

describe('鼠标：只有位移阈值，没有时间门槛', () => {
  it('位移阈值在 5–8px（当前 6）', () => {
    expect(MOUSE_DISTANCE).toBeGreaterThanOrEqual(5)
    expect(MOUSE_DISTANCE).toBeLessThanOrEqual(8)
  })
  it('鼠标 sensor 的 activationConstraint 只有 distance——没有 delay、没有 tolerance', () => {
    expect(layer).toContain('useSensor(CardMouseSensor, { activationConstraint: { distance: MOUSE_DISTANCE } })')
    const mouseLine = layer.split('\n').find((l) => l.includes('useSensor(CardMouseSensor'))!
    expect(mouseLine).not.toMatch(/delay|tolerance|HOLD/)
  })
  it('sensors.ts 里不再有鼠标的时间常量（MOUSE_HOLD_MS / MOUSE_TOLERANCE 没了，不会被谁顺手又接上）', () => {
    expect(Object.keys(sensors)).not.toContain('MOUSE_HOLD_MS')
    expect(Object.keys(sensors)).not.toContain('MOUSE_TOLERANCE')
    expect(sens).not.toMatch(/MOUSE_HOLD|MOUSE_TOLERANCE/)
  })
})

describe('触屏：时间阈值 + 容差原样保留', () => {
  it('长按 150ms、容差 8px（只影响触屏；鼠标那条零延迟的路径不受它影响）', () => {
    expect(TOUCH_HOLD_MS).toBe(150)
    expect(TOUCH_TOLERANCE).toBe(8)
  })
  it('触屏 sensor 用的就是这两个常量（不在别处另写数字）', () => {
    expect(layer).toContain('useSensor(CardTouchSensor, { activationConstraint: { delay: TOUCH_HOLD_MS, tolerance: TOUCH_TOLERANCE } })')
    expect(layer).not.toMatch(/delay: \d|tolerance: \d|distance: \d/)
  })
})

describe('两个 sensor 是两个：各听各的事件，不用不分设备的 PointerSensor', () => {
  it('CardMouseSensor 只挂 onMouseDown，CardTouchSensor 只挂 onTouchStart；DndLayer 不用 PointerSensor', () => {
    expect(sens).toMatch(/class CardMouseSensor extends MouseSensor[\s\S]*?eventName: 'onMouseDown'/)
    expect(sens).toMatch(/class CardTouchSensor extends TouchSensor[\s\S]*?eventName: 'onTouchStart'/)
    expect(sens).not.toContain('PointerSensor')
    expect(layer).not.toContain('PointerSensor')
  })
  it('两条路径都过同一个 mayStartDrag 守卫', () => {
    expect(sens.match(/mayStartDrag\(e\.target\)/g)).toHaveLength(2)
  })
})
