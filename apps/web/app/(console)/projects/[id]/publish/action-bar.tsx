'use client'

import type { Route } from 'next'
import Link from 'next/link'
import * as React from 'react'
import { Button } from '@/components/ui/button'
import type { ButtonProps } from '@/components/ui/button'
import { cn } from '@/lib/cn'
import { inMockWords } from '@/lib/publish-bar'
import type { Bar, BarButton, BarPress, Question } from '@/lib/publish-bar'
import type { Tone } from '@/lib/publish-view'
import type { ActionRunner } from '../project-controls'
import { When } from './when'

/**
 * The bar under the open video: one sentence, one main button, and the place
 * where everything on this screen asks before it runs (design 2026-12-26). The
 * question takes the bar's sentence and button, so there is never a second
 * purple button or a pop-up.
 */

export interface Ask extends Question {
  run: () => Promise<boolean>
  /** The name `ActionRunner.pressed` carries while it runs. */
  press: string
}

/** What came of the last press, when that has to be read and not only seen. */
export interface Notice {
  words: string
  bad: boolean
}

const AskContext = React.createContext<(ask: Ask) => void>(() => {})
const PressContext = React.createContext<(press: BarPress) => void>(() => {})

/** Any part of the open video asks through the bar. */
export const useAsk = () => React.useContext(AskContext)
/** Any part of the open video presses what the bar can press. */
export const usePress = () => React.useContext(PressContext)

/** A button in the open video that asks in the bar before it runs. */
export function AskButton({
  live,
  runner,
  press,
  sentence,
  confirmLabel,
  run,
  ...props
}: Omit<ButtonProps, 'onClick'> & {
  live: boolean
  runner: ActionRunner
  press: string
  /** What the press does and costs. */
  sentence: string
  confirmLabel: string
  run: () => Promise<boolean>
}) {
  const ask = useAsk()
  return (
    <Button
      variant="outline"
      busy={runner.pressed === press}
      {...props}
      onClick={() =>
        ask({ sentence: inMockWords(sentence, live), atIso: null, confirmLabel, press, run })
      }
    />
  )
}

export function BarProvider({
  onAsk,
  onPress,
  children,
}: {
  onAsk: (ask: Ask) => void
  onPress: (press: BarPress) => void
  children: React.ReactNode
}) {
  return (
    <AskContext value={onAsk}>
      <PressContext value={onPress}>{children}</PressContext>
    </AskContext>
  )
}

export const TONE: Record<Tone, string> = {
  plain: 'text-[var(--color-text-primary)]',
  good: 'text-[var(--color-success)]',
  warning: 'text-[var(--color-warning)]',
  danger: 'text-[var(--color-danger)]',
  muted: 'text-[var(--color-text-secondary)]',
}

/** What another stage has to do first is reached by a link, not a press. */
const LINKS: Partial<Record<BarPress, Route>> = {
  'go-assembly': '?stage=assembly' as Route,
  'go-shorts': '?stage=shorts' as Route,
}

export function ActionBar({
  bar,
  ask,
  notice,
  runner,
  onPress,
  onDone,
}: {
  bar: Bar
  ask: Ask | null
  notice: Notice | null
  runner: ActionRunner
  onPress: (press: BarPress) => void
  /** The question was answered or cancelled. */
  onDone: () => void
}) {
  const sentenceId = React.useId()
  const region = React.useRef<HTMLElement>(null)
  const mainRef = React.useRef<HTMLButtonElement>(null)
  const confirmRef = React.useRef<HTMLButtonElement>(null)
  const opener = React.useRef<Element | null>(null)
  const [cancelled, setCancelled] = React.useState(false)
  const { busy, pressed } = runner

  // A question can arrive while the page is still being re-read, when its
  // button is disabled and cannot take the focus: it takes it once it can.
  const focused = React.useRef<Ask | null>(null)
  React.useEffect(() => {
    if (ask === null) {
      focused.current = null
    } else if (focused.current !== ask && !busy) {
      if (focused.current === null) opener.current = document.activeElement
      focused.current = ask
      confirmRef.current?.focus()
    }
  }, [ask, busy])

  React.useEffect(() => {
    if (!cancelled || ask !== null) return
    setCancelled(false)
    const back = opener.current
    if (back instanceof HTMLElement && back.isConnected && back !== document.body) back.focus()
    else if (mainRef.current && !mainRef.current.disabled) mainRef.current.focus()
    else region.current?.focus()
  }, [cancelled, ask])

  const button = ({ label, press, off }: BarButton, main: boolean) => {
    const href = LINKS[press]
    const variant = main ? 'primary' : 'outline'
    return href ? (
      <Button asChild variant={variant}>
        <Link href={href}>{label}</Link>
      </Button>
    ) : (
      <Button
        ref={main ? mainRef : undefined}
        variant={variant}
        aria-describedby={main ? sentenceId : undefined}
        busy={pressed === press}
        disabled={busy || off === true}
        onClick={() => onPress(press)}
      >
        {label}
      </Button>
    )
  }

  // The console's scrolling area keeps room at its bottom, 16 px on a desktop
  // and 80 px on a phone, of which the navigation takes 57 and the phone's own
  // safe area. The offsets cancel that room, so no strip of page shows below.
  return (
    <section
      ref={region}
      tabIndex={-1}
      aria-label="Next step"
      className="sticky bottom-[calc(env(safe-area-inset-bottom)-23px)] z-10 flex flex-col gap-3 rounded-b-[8px] border-t border-[var(--color-border-strong)] bg-[var(--color-surface-raised)] px-5 py-4 outline-none sm:flex-row sm:items-center sm:justify-between md:-bottom-4"
    >
      <div className="flex min-w-0 flex-col gap-1 text-[13px]">
        {notice ? (
          <p role="alert" className={notice.bad ? TONE.danger : TONE.plain}>
            {notice.words}
          </p>
        ) : null}
        <p id={sentenceId} role="status" className={cn(ask ? TONE.plain : TONE[bar.tone])}>
          {ask ? ask.sentence : bar.sentence}
          <Moment iso={ask ? ask.atIso : bar.atIso} />
          {!ask && bar.more ? ` ${bar.more}` : null}
        </p>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        {ask ? (
          <>
            <Button
              variant="ghost"
              disabled={busy}
              onClick={() => {
                setCancelled(true)
                onDone()
              }}
            >
              Cancel
            </Button>
            <Button
              ref={confirmRef}
              variant="primary"
              aria-describedby={sentenceId}
              busy={pressed === ask.press}
              disabled={busy}
              onClick={async (event) => {
                // The second half of a double click is not an answer.
                if (event.detail > 1) return
                await ask.run()
                onDone()
                // The pressed button is gone; keep a keyboard user in the bar.
                window.setTimeout(() => {
                  if (document.activeElement === document.body) region.current?.focus()
                })
              }}
            >
              {ask.confirmLabel}
            </Button>
          </>
        ) : (
          <>
            {bar.side ? button(bar.side, false) : null}
            {bar.main ? button(bar.main, true) : null}
          </>
        )}
      </div>
    </section>
  )
}

function Moment({ iso }: { iso: string | null }) {
  return iso ? (
    <>
      {' '}
      <When iso={iso} />.
    </>
  ) : null
}
