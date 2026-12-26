'use client'

import * as React from 'react'
import type { PublishItemModel } from '@/lib/publish-review'

/**
 * What the owner has typed and not saved, held above the steps so that opening
 * another step or another video does not lose it. Only touched fields are held,
 * and one typed back to what is stored is dropped: an untouched field follows
 * the data when a run or another tab changes it.
 */

export interface TextTyping {
  body?: string
  tags?: string
  hashtags?: string
  /** By chapter id. */
  glosses?: Record<string, string>
}

export interface Typing {
  text(videoKey: string): TextTyping
  setText(videoKey: string, patch: TextTyping, stored: Required<TextTyping>): void
  /** Drops what was typed and closes the fields. */
  clearText(videoKey: string): void
  /** Small boxes: a title being edited, a headline, a picture's words. */
  box(name: string): string | undefined
  setBox(name: string, value: string | undefined): void
}

const NOTHING: TextTyping = {}

/** The box that is there while a text field is open for editing. */
export const fieldBox = (videoKey: string, field: 'body' | 'tags') => `edit:${videoKey}:${field}`

/** A video's saved text, as its fields show it. */
export function storedText(item: PublishItemModel): Required<TextTyping> {
  const record = item.record
  return {
    body: record?.descriptionBody ?? '',
    tags: (record?.tags ?? []).join(', '),
    hashtags: (record?.hashtags ?? []).join(' '),
    glosses: record?.chapterGlosses ?? {},
  }
}

/** What differs from the saved text; empty when there is nothing to save. */
export function unsavedText(typed: TextTyping, stored: Required<TextTyping>): TextTyping {
  const out: TextTyping = {}
  for (const field of ['body', 'tags', 'hashtags'] as const) {
    if (typed[field] !== undefined && typed[field] !== stored[field]) out[field] = typed[field]
  }
  const glosses = Object.entries(typed.glosses ?? {}).filter(
    ([id, words]) => words !== (stored.glosses[id] ?? ''),
  )
  if (glosses.length > 0) out.glosses = Object.fromEntries(glosses)
  return out
}

/** The box of one field in a picture's tools. */
export const pictureBox = (
  pictureId: string,
  field: 'headline' | 'highlight' | 'idea' | 'subject' | 'framing' | 'change',
) => `picture:${pictureId}:${field}`

/** Whether words on one of the film's pictures in use are typed and not saved. */
export function unsavedHeadline(typing: Typing, item: PublishItemModel): boolean {
  return (item.record?.thumbnails ?? []).some(
    (pack) =>
      pack.inLineUp &&
      (['headline', 'highlight'] as const).some((field) => {
        const typed = typing.box(pictureBox(pack.id, field))
        return typed !== undefined && typed.trim() !== pack[field].trim()
      }),
  )
}

const TypingContext = React.createContext<Typing | null>(null)

export function TypingProvider({ children }: { children: React.ReactNode }) {
  const [texts, setTexts] = React.useState<Record<string, TextTyping>>({})
  const [boxes, setBoxes] = React.useState<Record<string, string | undefined>>({})

  const typing = React.useMemo<Typing>(
    () => ({
      text: (key) => texts[key] ?? NOTHING,
      setText: (key, patch, stored) =>
        setTexts((all) => {
          const held = all[key] ?? NOTHING
          const glosses = { ...held.glosses, ...patch.glosses }
          return { ...all, [key]: unsavedText({ ...held, ...patch, glosses }, stored) }
        }),
      clearText: (key) => {
        setTexts((all) => ({ ...all, [key]: NOTHING }))
        setBoxes((all) => ({
          ...all,
          [fieldBox(key, 'body')]: undefined,
          [fieldBox(key, 'tags')]: undefined,
        }))
      },
      box: (name) => boxes[name],
      setBox: (name, value) => setBoxes((all) => ({ ...all, [name]: value })),
    }),
    [texts, boxes],
  )
  return <TypingContext value={typing}>{children}</TypingContext>
}

export function useTyping(): Typing {
  const typing = React.useContext(TypingContext)
  if (!typing) throw new Error('useTyping needs a TypingProvider above it')
  return typing
}
