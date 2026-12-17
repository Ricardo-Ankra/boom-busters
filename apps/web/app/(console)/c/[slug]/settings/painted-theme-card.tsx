'use client'

import { nearestWeight } from '@boom-busters/compositions/fonts'
import type { Settings, SettingsPatch } from '@boom-busters/schemas'
import * as React from 'react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import type { PaintedThemeResult } from '@/lib/painted-theme'
import { loadFontPreviews, previewFamily } from './font-previews'
import { proposePaintedThemeAction } from './painted-theme-actions'

type Colors = Settings['brandKit']['colors']
type FontRole = 'heading' | 'title' | 'body'

const BASE_ROLES: { key: Exclude<keyof Colors, 'chartSeries' | 'semantic'>; label: string }[] = [
  { key: 'background', label: 'Background' },
  { key: 'surface', label: 'Surface' },
  { key: 'textPrimary', label: 'Text' },
  { key: 'textSecondary', label: 'Secondary text' },
  { key: 'primary', label: 'Primary' },
  { key: 'accent', label: 'Accent' },
  { key: 'captionHighlight', label: 'Caption highlight' },
]

const FONT_ROLES: { key: FontRole; label: string }[] = [
  { key: 'heading', label: 'Heading' },
  { key: 'title', label: 'Title' },
  { key: 'body', label: 'Body' },
]

const mutedClass = 'text-[12px] text-[var(--color-text-secondary)]'

function Swatch({ hex }: { hex: string }) {
  return (
    <span className="inline-flex items-center gap-2">
      <span
        aria-hidden
        className="size-5 rounded-[4px] border border-[var(--color-border)]"
        style={{ backgroundColor: hex }}
      />
      <span className="font-mono text-[12px]">{hex}</span>
    </span>
  )
}

function Strip({ colours }: { colours: readonly string[] }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {colours.map((hex, index) => (
        <span
          key={`${hex}-${index}`}
          title={hex}
          aria-hidden
          className="size-5 rounded-[4px] border border-[var(--color-border)]"
          style={{ backgroundColor: hex }}
        />
      ))}
      <span className="font-mono text-[12px]">{colours.join(' ')}</span>
    </span>
  )
}

function Face({ family }: { family: string }) {
  return <span style={{ fontFamily: `'${previewFamily(family)}', inherit` }}>{family}</span>
}

/**
 * "Match the painted look" (painted graphics theme, 2026-12-17): one paid call
 * proposes a Brand Kit palette, fonts and motion style guide from the
 * character's picture. The proposal is shown as current against proposed;
 * nothing is saved until Apply, which reads the settings as they are at the
 * click so an edit made while the proposal sat open is never undone.
 */
export function PaintedThemeCard({
  channelId,
  settings,
  saving,
  commit,
  estimateUsd,
  painted = true,
}: {
  channelId: string
  settings: Settings
  saving: boolean
  commit: (patch: SettingsPatch, optimistic: Settings) => Promise<unknown>
  estimateUsd: number
  painted?: boolean
}) {
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const [proposal, setProposal] = React.useState<PaintedThemeResult | null>(null)
  const [changeFonts, setChangeFonts] = React.useState(true)
  const [replaceGuide, setReplaceGuide] = React.useState(false)

  if (!painted) return null

  const propose = async () => {
    setBusy(true)
    setError(null)
    try {
      const answer = await proposePaintedThemeAction(channelId)
      if (!answer.ok) {
        setProposal(null)
        setError(answer.error)
        return
      }
      const { fonts } = answer.result.proposal
      void loadFontPreviews([fonts.heading, fonts.title, fonts.body])
      void loadFontPreviews(FONT_ROLES.map(({ key }) => settings.brandKit.typography[key].family))
      setChangeFonts(true)
      setReplaceGuide(settings.motion.styleGuideMd.trim() === '')
      setProposal(answer.result)
    } catch {
      setProposal(null)
      setError('The request never reached the server. Try again.')
    } finally {
      setBusy(false)
    }
  }

  const apply = async () => {
    if (!proposal || proposal.issues.length > 0) return
    const next = structuredClone(settings)
    const { colors, fonts, styleGuideMd } = proposal.proposal
    next.brandKit.colors = { ...next.brandKit.colors, ...colors }
    if (changeFonts) {
      for (const { key } of FONT_ROLES) {
        const family = fonts[key]
        const current = next.brandKit.typography[key]
        next.brandKit.typography[key] = {
          ...current,
          family,
          weight: nearestWeight(family, current.weight),
        }
      }
    }
    next.brandKit.look.graphicGround = 'paper'
    const writeGuide = styleGuideMd !== null && replaceGuide
    if (writeGuide) next.motion.styleGuideMd = styleGuideMd
    // A failed save keeps the proposal on screen: it cost a model call, and
    // the settings are rolled back, so Apply can be pressed again.
    const saved = await commit(
      { brandKit: next.brandKit, ...(writeGuide ? { motion: next.motion } : {}) },
      next,
    )
    if (saved !== false) setProposal(null)
  }

  const current = settings.brandKit
  const guide = proposal?.proposal.styleGuideMd ?? null

  return (
    <Card>
      <CardHeader>
        <CardTitle>Match the painted look</CardTitle>
        <CardDescription>
          Proposes a palette, fonts and style guide for the graphics from the character&apos;s
          picture, so they look painted like the stills. Nothing changes until you apply it.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="outline" disabled={busy || saving} onClick={() => void propose()}>
            {busy ? 'Proposing...' : `Propose (from about $${estimateUsd.toFixed(2)})`}
          </Button>
        </div>
        {error ? (
          <p role="alert" className="text-[13px] text-[var(--color-warning)]">
            {error}
          </p>
        ) : null}

        {proposal ? (
          <div className="flex flex-col gap-3">
            <p className="text-[13px]">{proposal.proposal.why}</p>

            <table className="w-full text-left text-[13px]">
              <thead>
                <tr className={mutedClass}>
                  <th scope="col" className="py-1 font-normal">
                    Colour
                  </th>
                  <th scope="col" className="py-1 font-normal">
                    Current
                  </th>
                  <th scope="col" className="py-1 font-normal">
                    Proposed
                  </th>
                </tr>
              </thead>
              <tbody>
                {BASE_ROLES.map(({ key, label }) => (
                  <tr key={key}>
                    <th scope="row" className="py-1 font-normal">
                      {label}
                    </th>
                    <td className="py-1">
                      <Swatch hex={current.colors[key]} />
                    </td>
                    <td className="py-1">
                      <Swatch hex={proposal.proposal.colors[key]} />
                    </td>
                  </tr>
                ))}
                <tr>
                  <th scope="row" className="py-1 font-normal">
                    Collapse
                  </th>
                  <td className="py-1">
                    <Swatch hex={current.colors.semantic.collapse} />
                  </td>
                  <td className="py-1">
                    <Swatch hex={proposal.proposal.colors.semantic.collapse} />
                  </td>
                </tr>
                <tr>
                  <th scope="row" className="py-1 font-normal">
                    Recovery
                  </th>
                  <td className="py-1">
                    <Swatch hex={current.colors.semantic.recovery} />
                  </td>
                  <td className="py-1">
                    <Swatch hex={proposal.proposal.colors.semantic.recovery} />
                  </td>
                </tr>
                <tr>
                  <th scope="row" className="py-1 font-normal">
                    Chart series
                  </th>
                  <td className="py-1">
                    <Strip colours={current.colors.chartSeries} />
                  </td>
                  <td className="py-1">
                    <Strip colours={proposal.proposal.colors.chartSeries} />
                  </td>
                </tr>
              </tbody>
            </table>

            <label className="flex items-center gap-2 text-[13px]">
              <input
                type="checkbox"
                checked={changeFonts}
                onChange={(event) => setChangeFonts(event.target.checked)}
              />
              Change the fonts
            </label>
            <table className={`w-full text-left text-[13px] ${changeFonts ? '' : 'opacity-50'}`}>
              <thead>
                <tr className={mutedClass}>
                  <th scope="col" className="py-1 font-normal">
                    Font
                  </th>
                  <th scope="col" className="py-1 font-normal">
                    Current
                  </th>
                  <th scope="col" className="py-1 font-normal">
                    Proposed
                  </th>
                </tr>
              </thead>
              <tbody>
                {FONT_ROLES.map(({ key, label }) => (
                  <tr key={key}>
                    <th scope="row" className="py-1 font-normal">
                      {label}
                    </th>
                    <td className="py-1">
                      <Face family={current.typography[key].family} />
                    </td>
                    <td className="py-1">
                      <Face family={proposal.proposal.fonts[key]} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            {guide !== null ? (
              <div className="flex flex-col gap-2">
                <label className="flex items-center gap-2 text-[13px]">
                  <input
                    type="checkbox"
                    checked={replaceGuide}
                    onChange={(event) => setReplaceGuide(event.target.checked)}
                  />
                  Replace the style guide
                </label>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="flex flex-col gap-1">
                    <span className={mutedClass}>Current style guide</span>
                    <pre className="max-h-48 overflow-auto rounded-[8px] border border-[var(--color-border)] p-2 text-[12px] whitespace-pre-wrap">
                      {settings.motion.styleGuideMd.trim() === ''
                        ? 'Empty.'
                        : settings.motion.styleGuideMd}
                    </pre>
                  </div>
                  <div className="flex flex-col gap-1">
                    <span className={mutedClass}>Proposed style guide</span>
                    <pre className="max-h-48 overflow-auto rounded-[8px] border border-[var(--color-border)] p-2 text-[12px] whitespace-pre-wrap">
                      {guide}
                    </pre>
                  </div>
                </div>
              </div>
            ) : null}

            {proposal.issues.length > 0 ? (
              <ul className="list-disc pl-5 text-[13px] text-[var(--color-warning)]">
                {proposal.issues.map((issue) => (
                  <li key={issue}>{issue}</li>
                ))}
              </ul>
            ) : null}
            {proposal.notes.length > 0 ? (
              <ul className="list-disc pl-5 text-[13px] text-[var(--color-text-secondary)]">
                {proposal.notes.map((note) => (
                  <li key={note}>{note}</li>
                ))}
              </ul>
            ) : null}

            <div className="flex flex-wrap gap-2">
              <Button
                variant="primary"
                disabled={saving || proposal.issues.length > 0}
                onClick={() => void apply()}
              >
                Apply
              </Button>
              <Button variant="ghost" disabled={saving} onClick={() => setProposal(null)}>
                Discard
              </Button>
            </div>
          </div>
        ) : null}
      </CardContent>
    </Card>
  )
}
