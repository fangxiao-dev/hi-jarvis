import { describe, expect, it } from 'vitest'
import { TaskSchema, serializeTask } from '../src/index'

describe('done_on', () => {
  it('accepts old completed tasks without a date', () => {
    const task = TaskSchema.parse({ id: 'a', title: 'old', status: 'done' })
    expect(task.done_on).toBeUndefined()
    expect(serializeTask(task)).not.toContain('done_on:')
  })
  it.each(['2026-13-01', 'today', ''])('rejects invalid date %s', (done_on) => {
    expect(TaskSchema.safeParse({ id: 'a', title: 'x', done_on }).success).toBe(false)
  })
})
