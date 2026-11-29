'use client'

import { loadBrandFonts } from '@boom-busters/compositions'
import {
  GOOGLE_FONTS,
  availableFont,
  nearestWeight,
  type GoogleFont,
} from '@boom-busters/compositions/fonts'
import type { Settings } from '@boom-busters/schemas'
import * as React from 'react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Dialog } from '@/components/ui/dialog'
import { Input, Label, Select } from '@/components/ui/input'
import { loadFontPreviews, previewFamily } from './font-previews'

type Typography = Settings['brandKit']['typography']
export type TypeRoleKey = keyof Typography

/** The text roles, named for where a viewer sees them (decision 491). */
const ROLES: { key: TypeRoleKey; label: string; hint: string }[] = [
  { key: 'heading', label: 'Headings', hint: 'Chapter cards, lower thirds, graphic headings' },
  { key: 'title', label: 'Titles', hint: 'Chart titles and the end card' },
  { key: 'body', label: 'Body', hint: 'Social post cards and end card text' },
  { key: 'numbers', label: 'Numbers', hint: 'Chart figures and counters' },
  { key: 'captions', label: 'Captions', hint: 'Spoken captions, labels, the watermark' },
]

const SAMPLE = 'Revenue fell 47% to $2.1bn in 2019'
/** Fonts listed at a time in the picker; Show more adds as many again. */
const PAGE = 60

/**
 * The Brand Kit's typography: any Google Fonts family for each text role, at
 * a weight the family has. Rendered video loads a family that is not a house
 * pick from Google at render, so whatever is chosen here is what renders.
 */
export function TypographyCard({
  typography,
  saving,
  onChange,
}: {
  typography: Typography
  saving: boolean
  onChange: (role: TypeRoleKey, face: { family: string; weight: number }) => void
}) {
  const [picking, setPicking] = React.useState<(typeof ROLES)[number] | null>(null)

  // The samples draw in the chosen faces; the same loader the renders use.
  React.useEffect(() => {
    void loadBrandFonts(typography).catch(() => undefined)
  }, [typography])

  return (
    <Card>
      <CardHeader>
        <CardTitle>Typography</CardTitle>
        <CardDescription>
          Any Google Fonts family for each kind of text in the film. Choose Change font to browse or
          search all of them. All Google Fonts are free for commercial use.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col divide-y divide-[var(--color-border)]">
        {ROLES.map((role) => {
          const face = typography[role.key]
          return (
            <TypeRoleRow
              key={role.key}
              role={role}
              face={face}
              saving={saving}
              onChangeFont={() => setPicking(role)}
              onChangeWeight={(weight) => onChange(role.key, { family: face.family, weight })}
            />
          )
        })}
      </CardContent>
      {picking !== null ? (
        <FontPicker
          roleLabel={picking.label}
          current={typography[picking.key].family}
          onClose={() => setPicking(null)}
          onPick={(family) => {
            const role = picking
            setPicking(null)
            onChange(role.key, {
              family,
              weight: nearestWeight(family, typography[role.key].weight),
            })
          }}
        />
      ) : null}
    </Card>
  )
}

function TypeRoleRow({
  role,
  face,
  saving,
  onChangeFont,
  onChangeWeight,
}: {
  role: (typeof ROLES)[number]
  face: Typography[TypeRoleKey]
  saving: boolean
  onChangeFont: () => void
  onChangeWeight: (weight: number) => void
}) {
  const weightId = `weight-${role.key}`
  const weights = availableFont(face.family)?.weights ?? []
  const weightOptions = weights.includes(face.weight)
    ? weights
    : [...weights, face.weight].sort((a, b) => a - b)

  return (
    <div className="grid gap-3 py-3 first:pt-0 last:pb-0 sm:grid-cols-[10rem_1fr_7rem] sm:items-start">
      <div className="flex flex-col gap-0.5">
        <span className="text-[14px] font-medium">{role.label}</span>
        <span className="text-[12px] text-[var(--color-text-secondary)]">{role.hint}</span>
      </div>
      <div className="flex min-w-0 flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <span data-testid={`font-${role.key}`} className="text-[15px] font-medium">
            {face.family}
          </span>
          <Button
            type="button"
            variant="outline"
            disabled={saving}
            aria-label={`Change ${role.label} font`}
            onClick={onChangeFont}
          >
            Change font
          </Button>
        </div>
        <p
          className="truncate text-[22px] leading-tight"
          style={{
            fontFamily: `"${face.family}", sans-serif`,
            fontWeight: face.weight,
            letterSpacing: `${face.letterSpacing}em`,
            textTransform: face.transform,
          }}
        >
          {SAMPLE}
        </p>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={weightId} className="text-[12px] text-[var(--color-text-secondary)]">
          Weight
        </Label>
        <Select
          id={weightId}
          aria-label={`${role.label} weight`}
          value={String(face.weight)}
          disabled={saving}
          onChange={(event) => onChangeWeight(Number(event.target.value))}
        >
          {weightOptions.map((weight) => (
            <option key={weight} value={weight}>
              {weight}
            </option>
          ))}
        </Select>
      </div>
    </div>
  )
}

/** Families matching a search: names that start with it first, then names that contain it. */
function matching(query: string): readonly GoogleFont[] {
  const q = query.trim().toLowerCase()
  if (q === '') return GOOGLE_FONTS
  const starts: GoogleFont[] = []
  const contains: GoogleFont[] = []
  for (const font of GOOGLE_FONTS) {
    const name = font.family.toLowerCase()
    if (name.startsWith(q)) starts.push(font)
    else if (name.includes(q)) contains.push(font)
  }
  return [...starts, ...contains]
}

function FontPicker({
  roleLabel,
  current,
  onPick,
  onClose,
}: {
  roleLabel: string
  current: string
  onPick: (family: string) => void
  onClose: () => void
}) {
  const [query, setQuery] = React.useState('')
  const [shown, setShown] = React.useState(PAGE)
  const results = React.useMemo(() => matching(query), [query])
  const visible = results.slice(0, shown)

  const visibleKey = visible.map((font) => font.family).join('|')
  React.useEffect(() => {
    if (visibleKey === '') return
    void loadFontPreviews(visibleKey.split('|'))
  }, [visibleKey])

  return (
    <Dialog label={`Choose the ${roleLabel} font`} onClose={onClose} className="max-w-2xl">
      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="font-search">Search Google Fonts</Label>
          <Input
            id="font-search"
            autoFocus
            autoComplete="off"
            spellCheck={false}
            placeholder="Type part of a name, such as serif, mono or sans"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value)
              setShown(PAGE)
            }}
          />
          <span className="text-[12px] text-[var(--color-text-secondary)]">
            {query.trim() === ''
              ? `${GOOGLE_FONTS.length.toLocaleString('en-US')} Google fonts, A to Z`
              : `${results.length.toLocaleString('en-US')} ${results.length === 1 ? 'match' : 'matches'}`}
          </span>
        </div>

        {results.length === 0 ? (
          <p className="text-[14px] text-[var(--color-text-secondary)]">
            No Google font matches &ldquo;{query.trim()}&rdquo;.
          </p>
        ) : (
          <ul className="grid gap-1 sm:grid-cols-2">
            {visible.map((font) => {
              const isCurrent = font.family === current
              return (
                <li key={font.family}>
                  <button
                    type="button"
                    aria-label={`Use ${font.family}`}
                    aria-pressed={isCurrent}
                    onClick={() => onPick(font.family)}
                    className={[
                      'flex min-h-10 w-full items-center justify-between gap-2 rounded-[8px] border px-3 py-2 text-left',
                      'hover:bg-[var(--color-surface-raised)]',
                      'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)]',
                      isCurrent
                        ? 'border-[var(--color-accent)] bg-[var(--color-surface-raised)]'
                        : 'border-[var(--color-border)]',
                    ].join(' ')}
                  >
                    <span
                      className="truncate text-[18px]"
                      style={{ fontFamily: `"${previewFamily(font.family)}", sans-serif` }}
                    >
                      {font.family}
                    </span>
                    <span className="shrink-0 text-[11px] text-[var(--color-text-secondary)]">
                      {isCurrent
                        ? 'Current'
                        : `${font.weights.length} ${font.weights.length === 1 ? 'weight' : 'weights'}`}
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        )}

        {results.length > shown ? (
          <Button type="button" variant="outline" onClick={() => setShown(shown + PAGE)}>
            Show more
          </Button>
        ) : null}
      </div>
    </Dialog>
  )
}
