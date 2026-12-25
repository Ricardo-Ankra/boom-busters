'use client'

import * as React from 'react'
import type { TitleLeftOut } from '@boom-busters/schemas'
import { Button } from '@/components/ui/button'

/** The written titles the fact check refused, behind a button: why the list is shorter than asked. */
export function TitlesLeftOut({ titles }: { titles: readonly TitleLeftOut[] }) {
  const [open, setOpen] = React.useState(false)
  if (titles.length === 0) return null
  const count = `${titles.length} title${titles.length === 1 ? '' : 's'} left out`

  return (
    <div className="flex flex-col items-start gap-2">
      <p className="text-[12px] text-[var(--color-text-secondary)]">
        {count}: the research does not support {titles.length === 1 ? 'it' : 'them'}.
      </p>
      <Button variant="outline" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? 'Hide' : 'Show'} {count}
      </Button>
      {open ? (
        <ul className="flex flex-col gap-2 text-[12px]">
          {titles.map((title, index) => (
            <li key={`${index}-${title.text}`} className="flex flex-col">
              <span className="text-[var(--color-text-primary)]">{title.text}</span>
              <span className="text-[var(--color-text-secondary)]">{title.reason}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}
