import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { TypingProvider, useTyping } from './typing'

const STORED = { body: 'Saved.', tags: 'a, b', hashtags: '#a', glosses: { c1: 'One', c2: '' } }

function typing() {
  return renderHook(() => useTyping(), { wrapper: TypingProvider }).result
}

describe('typing', () => {
  it('holds only what was touched, per video', () => {
    const t = typing()
    act(() => t.current.setText('film', { body: 'New.' }, STORED))
    act(() => t.current.setText('film', { glosses: { c2: 'Two' } }, STORED))
    expect(t.current.text('film')).toEqual({ body: 'New.', glosses: { c2: 'Two' } })
    expect(t.current.text('short')).toEqual({})
  })
  it('drops a field typed back to what is stored', () => {
    const t = typing()
    act(() => t.current.setText('film', { body: 'New.', tags: 'c' }, STORED))
    act(() => t.current.setText('film', { body: 'Saved.' }, STORED))
    expect(t.current.text('film')).toEqual({ tags: 'c' })
    act(() => t.current.setText('film', { glosses: { c1: 'x' } }, STORED))
    act(() => t.current.setText('film', { glosses: { c1: 'One' }, tags: 'a, b' }, STORED))
    expect(t.current.text('film')).toEqual({})
  })
  it('clears one video and keeps the others', () => {
    const t = typing()
    act(() => t.current.setText('film', { body: 'x' }, STORED))
    act(() => t.current.setText('short', { body: 'y' }, STORED))
    act(() => t.current.clearText('film'))
    expect(t.current.text('film')).toEqual({})
    expect(t.current.text('short')).toEqual({ body: 'y' })
  })
  it('keeps small boxes by name until they are put away', () => {
    const t = typing()
    expect(t.current.box('headline-1')).toBeUndefined()
    act(() => t.current.setBox('headline-1', ''))
    expect(t.current.box('headline-1')).toBe('')
    act(() => t.current.setBox('headline-1', undefined))
    expect(t.current.box('headline-1')).toBeUndefined()
  })
})
