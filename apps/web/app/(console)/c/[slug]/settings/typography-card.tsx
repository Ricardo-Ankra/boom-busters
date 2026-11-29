'use client'

import { loadBrandFonts } from '@boom-busters/compositions'
import {
  GOOGLE_FONTS,
  availableFont,
  findGoogleFont,
  nearestWeight,
} from '@boom-busters/compositions/fonts'
import type { Settings } from '@boom-busters/schemas'
import * as React from 'react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input, Label, Select } from '@/components/ui/input'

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
const FAMILIES_LIST_ID = 'google-font-families'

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
  // The samples draw in the chosen faces; the same loader the renders use.
  React.useEffect(() => {
    void loadBrandFonts(typography).catch(() => undefined)
  }, [typography])

  return (
    <Card>
      <CardHeader>
        <CardTitle>Typography</CardTitle>
        <CardDescription>
          Any Google Fonts family, for each kind of text in the film. Type a name or pick one from
          the list. All Google Fonts are free for commercial use.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <datalist id={FAMILIES_LIST_ID}>
          {GOOGLE_FONTS.map((font) => (
            <option key={font.family} value={font.family} />
          ))}
        </datalist>
        {ROLES.map((role) => (
          <TypeRoleRow
            // Remount on a saved change, so the field shows the family's own name.
            key={`${role.key}:${typography[role.key].family}`}
            role={role}
            face={typography[role.key]}
            saving={saving}
            onChange={(face) => onChange(role.key, face)}
          />
        ))}
      </CardContent>
    </Card>
  )
}

function TypeRoleRow({
  role,
  face,
  saving,
  onChange,
}: {
  role: (typeof ROLES)[number]
  face: Typography[TypeRoleKey]
  saving: boolean
  onChange: (face: { family: string; weight: number }) => void
}) {
  const [draft, setDraft] = React.useState(face.family)
  const [unknown, setUnknown] = React.useState<string | null>(null)
  const fontId = `font-${role.key}`
  const weightId = `weight-${role.key}`

  const weights = availableFont(face.family)?.weights ?? []
  const weightOptions = weights.includes(face.weight)
    ? weights
    : [...weights, face.weight].sort((a, b) => a - b)

  const apply = () => {
    const typed = draft.trim()
    if (typed === '' || typed === face.family) {
      setUnknown(null)
      return
    }
    const found = findGoogleFont(typed)
    if (!found) {
      setUnknown(typed)
      return
    }
    setUnknown(null)
    setDraft(found.family)
    onChange({ family: found.family, weight: nearestWeight(found.family, face.weight) })
  }

  return (
    <div className="grid gap-2 sm:grid-cols-[10rem_1fr_7rem] sm:items-start">
      <div className="flex flex-col gap-0.5">
        <span className="text-[14px] font-medium">{role.label}</span>
        <span className="text-[12px] text-[var(--color-text-secondary)]">{role.hint}</span>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={fontId} className="sr-only">
          {role.label} font
        </Label>
        <div className="flex gap-2">
          <Input
            id={fontId}
            list={FAMILIES_LIST_ID}
            autoComplete="off"
            spellCheck={false}
            value={draft}
            disabled={saving}
            aria-invalid={unknown !== null}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={apply}
          />
          <Button
            type="button"
            variant="outline"
            disabled={saving || draft.trim() === face.family}
            onClick={apply}
          >
            Apply
          </Button>
        </div>
        {unknown !== null ? (
          <p role="alert" className="text-[13px] text-[var(--color-danger)]">
            &ldquo;{unknown}&rdquo; is not a Google Fonts family. Pick one from the list.
          </p>
        ) : null}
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
        <Label htmlFor={weightId} className="sr-only">
          {role.label} weight
        </Label>
        <Select
          id={weightId}
          value={String(face.weight)}
          disabled={saving}
          onChange={(event) =>
            onChange({ family: face.family, weight: Number(event.target.value) })
          }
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
