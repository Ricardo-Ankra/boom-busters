import { beforeEach, describe, expect, it, vi } from 'vitest'

const replaceNotices = vi.fn()
const addNotice = vi.fn()
const addNotices = vi.fn()
vi.mock('@boom-busters/db', () => ({ replaceNotices, addNotice, addNotices }))
vi.mock('@/lib/db', () => ({ db: { marker: 'db' } }))

const { recordCardNotes, recordNotices, recordRepairs, recordSkip, recordStop } =
  await import('./notices')

const target = { projectId: 'P', subject: 'direction' as const, subjectId: null }

describe('recording notices (decision 293)', () => {
  beforeEach(() => {
    replaceNotices.mockReset()
    addNotice.mockReset()
    addNotices.mockReset()
  })

  it('replaces the subject with one trimmed line when an answer was trimmed', async () => {
    await recordRepairs(target, [{ action: 'trimmed', field: 'era rule 1' }])
    expect(replaceNotices).toHaveBeenCalledWith({ marker: 'db' }, target, [
      { kind: 'trimmed', message: 'Trimmed to fit: era rule 1.' },
    ])
  })

  it('marks the line dropped when any item was dropped', async () => {
    await recordRepairs(target, [
      { action: 'trimmed', field: 'the summary' },
      { action: 'dropped', field: 'claim 3', reason: 'its text ran over 1,000 characters' },
    ])
    expect(replaceNotices.mock.calls[0]![2]).toEqual([
      {
        kind: 'dropped',
        message:
          'Trimmed to fit: the summary. Dropped claim 3: its text ran over 1,000 characters.',
      },
    ])
  })

  it('writes the repairs line, then the extra notices, replacing what was there', async () => {
    const extra = [{ kind: 'trimmed' as const, message: 'Chapter 2 revised for craft: x.' }]
    await recordRepairs(target, [{ action: 'trimmed', field: 'era rule 1' }], extra)
    expect(replaceNotices).toHaveBeenCalledWith({ marker: 'db' }, target, [
      { kind: 'trimmed', message: 'Trimmed to fit: era rule 1.' },
      ...extra,
    ])
  })

  it('writes the extra notices alone when nothing was repaired', async () => {
    const extra = [{ kind: 'stopped' as const, message: 'Chapter 1: the craft check stopped: x.' }]
    await recordRepairs(target, [], extra)
    expect(replaceNotices).toHaveBeenCalledWith({ marker: 'db' }, target, extra)
  })

  it('retires the old notes when a clean answer lands', async () => {
    await recordRepairs(target)
    expect(replaceNotices).toHaveBeenCalledWith({ marker: 'db' }, target, [])
  })

  it('adds a stop without retiring the notes already there', async () => {
    await recordStop(target, 'stopped', 'The redraft stopped: the answer was cut off.')
    expect(addNotice).toHaveBeenCalledWith({ marker: 'db' }, target, {
      kind: 'stopped',
      message: 'The redraft stopped: the answer was cut off.',
    })
    expect(replaceNotices).not.toHaveBeenCalled()
  })

  it('replaces the notes with one line when a thing is skipped, so a retry does not stack (decision 294)', async () => {
    await recordSkip(target, 'The teaser was skipped: its script could not be written: 529')
    expect(replaceNotices).toHaveBeenCalledWith({ marker: 'db' }, target, [
      { kind: 'skipped', message: 'The teaser was skipped: its script could not be written: 529' },
    ])
    expect(addNotice).not.toHaveBeenCalled()
  })

  it('does not fail the work when a skip cannot be recorded', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      replaceNotices.mockRejectedValue(new Error('connection lost'))
      await expect(recordSkip(target, 'The teaser was skipped.')).resolves.toBeUndefined()
      expect(spy).toHaveBeenCalled()
    } finally {
      spy.mockRestore()
    }
  })

  it('does not fail the work when the repairs cannot be recorded', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      replaceNotices.mockRejectedValue(new Error('connection lost'))
      await expect(
        recordRepairs(target, [{ action: 'trimmed', field: 'the summary' }]),
      ).resolves.toBeUndefined()
      expect(spy).toHaveBeenCalledWith(
        '[notices] could not record a notice',
        target,
        expect.anything(),
      )
    } finally {
      spy.mockRestore()
    }
  })

  it('does not fail the work when a stop cannot be recorded', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      addNotice.mockRejectedValue(new Error('connection lost'))
      await expect(recordStop(target, 'stopped', 'The redraft stopped.')).resolves.toBeUndefined()
      expect(spy).toHaveBeenCalled()
    } finally {
      spy.mockRestore()
    }
  })

  it('appends a list of notices beside the open ones, in one write', async () => {
    const list = [
      { kind: 'trimmed' as const, message: 'Chapter 2 revised in review.' },
      { kind: 'stopped' as const, message: 'Chapter 3: the automatic fix was refused.' },
    ]
    await recordNotices(target, list)
    expect(addNotices).toHaveBeenCalledWith({ marker: 'db' }, target, list)
    expect(replaceNotices).not.toHaveBeenCalled()
  })

  it('writes nothing for an empty list', async () => {
    await recordNotices(target, [])
    expect(addNotices).not.toHaveBeenCalled()
  })

  it('does not fail the work when the appended notices cannot be recorded', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      addNotices.mockRejectedValue(new Error('connection lost'))
      await expect(
        recordNotices(target, [{ kind: 'trimmed', message: 'x' }]),
      ).resolves.toBeUndefined()
      expect(spy).toHaveBeenCalled()
    } finally {
      spy.mockRestore()
    }
  })
})

describe('the card designs an assembly skipped (decision 575)', () => {
  it("replaces the last assembly's lines, and clears them when nothing was skipped", async () => {
    replaceNotices.mockReset()
    const cards = { projectId: 'P', subject: 'project', subjectId: 'cards' }
    await recordCardNotes('P', ['Your design is not used'])
    await recordCardNotes('P', [])
    expect(replaceNotices.mock.calls).toEqual([
      [{ marker: 'db' }, cards, [{ kind: 'skipped', message: 'Your design is not used.' }]],
      [{ marker: 'db' }, cards, []],
    ])
  })
})
