'use client'

import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import type { PublishItemModel, PublishModel } from '@/lib/publish-review'
import { textLocked } from '@/lib/video-text'
import { DescriptionEditor } from './description-editor'
import { LineUp } from './line-up'
import { TestKit } from './test-kit'
import { ThumbnailSet } from './thumbnail-set'
import { TitleCandidates } from './title-candidates'
import { WriteText } from './write-text'

/**
 * The master's Publish panel: the test kit once the video is on YouTube, then
 * the one press that writes its text, then four numbered sections in the order the owner works through them.
 */
export function MasterPanel({
  item,
  model,
  live,
}: {
  item: PublishItemModel
  model: PublishModel
  live: boolean
}) {
  const phase = item.record?.lineUp?.phase ?? 'open'
  const heading = (n: number, text: string) => (
    <h3 className="text-[14px] font-semibold">
      {n} {text}
    </h3>
  )

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-[14px]">Full video: {item.label}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-6">
        {phase !== 'open' ? <TestKit item={item} /> : null}
        <WriteText item={item} model={model} live={live} />
        <section className="flex flex-col gap-3">
          {heading(1, 'Titles')}
          <TitleCandidates item={item} model={model} live={live} />
        </section>
        <section className="flex flex-col gap-3">
          {heading(2, 'Thumbnails')}
          <ThumbnailSet item={item} />
        </section>
        <section className="flex flex-col gap-3">
          {heading(3, 'Line-up for YouTube')}
          <LineUp item={item} />
        </section>
        <section className="flex flex-col gap-3">
          {heading(4, 'Description and tags')}
          <DescriptionEditor
            item={item}
            model={model}
            live={live}
            disabled={textLocked(item.record?.status) || (item.record?.text.job?.running ?? false)}
          />
        </section>
      </CardContent>
    </Card>
  )
}
