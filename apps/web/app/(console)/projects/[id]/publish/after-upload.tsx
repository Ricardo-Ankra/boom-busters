'use client'

import { RefreshCw } from 'lucide-react'
import * as React from 'react'
import { Button } from '@/components/ui/button'
import type { BarPress } from '@/lib/publish-bar'
import type { YoutubeTextComparison } from '@/lib/video-text'
import { DemandNowCard } from '../demand-now-card'
import { unlinkPublishRecord } from '../publish-actions'
import { RetentionOverlay } from '../retention-overlay'
import { SearchReportCard } from '../search-report-card'
import { AskButton, usePress } from './action-bar'
import { LinkComment } from './link-comment'
import { ScheduleStep } from './schedule-step'
import { Folded, Note, PartHeading } from './step'
import type { StepProps } from './step'
import { TextFields } from './text-fields'
import { PartTools } from './text-step'
import { SparePictures } from './thumbnails-step'
import { TitleList } from './title-list'
import { TitleTest } from './title-test'
import { StatusLine } from './video-list'
import { YoutubeTexts } from './youtube-texts'

/** What takes the place of the steps once a video is on YouTube, in order of use. */
export function AfterUpload({
  projectId,
  moving,
  onMove,
  picked,
  onPick,
  now,
  offered,
  unsaved,
  comparison,
  onCompare,
  onCloseComparison,
  ...props
}: StepProps & {
  projectId: string
  /** The times are open to pick another. */
  moving: boolean
  onMove: () => void
  picked: string | null
  onPick: (iso: string | null) => void
  now: Date
  /** What the bar's main button does, so that it is not offered twice. */
  offered: BarPress | null
  unsaved: boolean
  comparison: YoutubeTextComparison | null
  onCompare: () => void
  /** Null while the bar is asking about the texts: Cancel closes them then. */
  onCloseComparison: (() => void) | null
}) {
  const { item, model, view, live, runner, disabled } = props
  const press = usePress()
  const film = item.targetType === 'master'
  const refresh =
    offered === 'refresh-youtube' ? null : (
      <Button
        variant={film ? 'ghost' : 'outline'}
        busy={runner.pressed === 'refresh-youtube'}
        disabled={disabled}
        onClick={() => press('refresh-youtube')}
      >
        <RefreshCw aria-hidden className="size-4" />
        Refresh from YouTube
      </Button>
    )
  const reports = model.searchReports
  const hasReport = reports.live !== null || reports.frozen.length > 0
  const testing = Boolean(item.record?.testStartedAtIso) && !item.record?.testEndedAtIso

  return (
    <section aria-label="On YouTube" className="flex flex-col gap-8">
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <StatusLine status={view.status} />
          {item.record?.status === 'scheduled' && !moving ? (
            <Button variant="outline" disabled={disabled} onClick={onMove}>
              Move
            </Button>
          ) : null}
          {item.studioUrl ? (
            <Button asChild variant="outline">
              <a href={item.studioUrl} target="_blank" rel="noreferrer noopener">
                Open in Studio
              </a>
            </Button>
          ) : null}
          {film ? null : refresh}
        </div>
        {moving ? (
          <ScheduleStep {...props} now={now} picked={picked} onPick={onPick} moving />
        ) : null}
        {film ? null : (
          <>
            <RelatedLink {...props} offered={offered} />
            <LinkComment {...props} />
          </>
        )}
      </div>

      {film ? (
        <>
          <RetentionOverlay
            analytics={model.analytics}
            chapters={model.chapters}
            durationMs={model.masterDurationMs}
            action={refresh}
          />
          <TitleTest {...props} offered={offered} />
        </>
      ) : null}

      <section aria-label="Text on YouTube" className="flex flex-col gap-6">
        <div className="flex flex-wrap items-center gap-3">
          <PartHeading>Text on YouTube</PartHeading>
          <Button
            variant="outline"
            busy={runner.pressed === 'compare-youtube'}
            disabled={disabled || unsaved || testing}
            onClick={onCompare}
          >
            Compare with YouTube
          </Button>
          {comparison && onCloseComparison ? (
            <Button variant="ghost" onClick={onCloseComparison}>
              Close the comparison
            </Button>
          ) : null}
          {testing ? <Note>Record how the test ended first.</Note> : null}
        </div>
        {comparison ? <YoutubeTexts comparison={comparison} /> : null}
        <TextFields {...props} />
      </section>

      <div>
        {film && (hasReport || model.demandNow) ? (
          <Folded label="Search report and demand now">
            <SearchReportCard
              projectId={projectId}
              reports={reports}
              {...{ live, runner, disabled }}
            />
            {model.demandNow ? (
              <DemandNowCard
                projectId={projectId}
                model={model.demandNow}
                {...{ live, runner, disabled }}
              />
            ) : null}
          </Folded>
        ) : null}
        <Folded label="Everything else made for this video">
          <div className="flex flex-col gap-6">
            <div className="flex flex-col gap-3">
              <PartHeading>Write one part again</PartHeading>
              <PartTools {...props} written />
            </div>
            <TitleList {...props} spare />
            {film ? <SparePictures {...props} /> : null}
          </div>
        </Folded>
        <WentWrong {...props} />
      </div>
    </section>
  )
}

/** A Short's link to the full film can only be set in Studio; the app is told. */
function RelatedLink({
  item,
  runner,
  disabled,
  offered,
}: StepProps & { offered: BarPress | null }) {
  const press = usePress()
  if (item.relatedLinkChecked === null) return null
  if (item.relatedLinkChecked) return <Note>The related video link is set.</Note>
  if (offered === 'link-set') return null
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Note>In Studio, set this Short&apos;s related video to the full film.</Note>
      <Button
        variant="outline"
        busy={runner.pressed === 'link-set'}
        disabled={disabled}
        onClick={() => press('link-set')}
      >
        The link is set
      </Button>
    </div>
  )
}

/** The way out when a video went to the wrong channel or broke (2026-09-10). */
export function WentWrong({ item, live, runner, disabled }: StepProps) {
  if (!item.record?.youtubeVideoId) return null
  return (
    <Folded label="Something went wrong with this upload">
      <Note>
        Start over makes the app forget the upload, so you can schedule the video again. What is on
        YouTube stays there until you delete it in Studio.
      </Note>
      <div>
        <AskButton
          live={live}
          runner={runner}
          press="start-over"
          sentence="The app forgets this upload and you can schedule the video again. The one on YouTube stays: delete it in Studio yourself."
          confirmLabel="Forget this upload"
          disabled={disabled}
          run={() =>
            runner.act(
              () => unlinkPublishRecord(item.targetType, item.targetId),
              'Upload forgotten',
              'start-over',
            )
          }
        >
          Start over on YouTube
        </AskButton>
      </div>
    </Folded>
  )
}
