-- The line-up backfill (design 7.10, steps 2 to 5). Moves the titles, approvals
-- and results that lived on thumbnail rows and in publish_records.metadata into
-- title_candidates and publish_variants. Nothing is dropped here: the old columns
-- and metadata keys go in 0063.
--
-- Title text is normalised as the app does it: whitespace runs become one space
-- and the ends are trimmed. Titles are compared on lower() of that text, and the
-- first spelling met is the one stored. Ids are '0' plus 25 upper-case hex
-- characters, hashed from a per-row key and the clock, so they pass UlidSchema.

-- Step 2: for every master, an uploaded thumbnail for each stored key that no
-- thumbnail row of the record holds as its composed key.
INSERT INTO "thumbnails" ("id", "publish_record_id", "position", "source", "state", "composed_key", "approved_at")
SELECT
	'0' || upper(substr(md5(k.rid || ':thumb:' || k.ord::text || clock_timestamp()::text || random()::text), 1, 25)),
	k.rid,
	coalesce((SELECT max(t."position") FROM "thumbnails" t WHERE t."publish_record_id" = k.rid), -1)
		+ row_number() OVER (PARTITION BY k.rid ORDER BY k.ord),
	'uploaded',
	'ready',
	k.key,
	now()
FROM (
	SELECT DISTINCT ON (pr."id", u.key) pr."id" AS rid, u.key AS key, u.ord AS ord
	FROM "publish_records" pr
	CROSS JOIN LATERAL unnest(pr."uploaded_thumb_keys") WITH ORDINALITY AS u(key, ord)
	WHERE pr."target_type" = 'master'
		AND u.key IS NOT NULL
		AND u.key <> ''
		AND NOT EXISTS (
			SELECT 1 FROM "thumbnails" t
			WHERE t."publish_record_id" = pr."id" AND t."composed_key" = u.key
		)
	ORDER BY pr."id", u.key, u.ord
) k;
--> statement-breakpoint

-- Step 3a: title candidates for every record. Stage 1 is the title options in
-- array order (search), stage 2 each thumbnail's own title in position order
-- (thumbnail), stage 3 metadata.title (owner). A text the record already holds,
-- compared lower-cased, is not inserted again. created_at climbs by a
-- millisecond per candidate so the list reads in that order.
INSERT INTO "title_candidates" ("id", "publish_record_id", "text", "origin", "score", "scored_at", "created_at")
SELECT
	'0' || upper(substr(md5(d.rid || ':title:' || d.stage::text || ':' || d.ord::text || clock_timestamp()::text || random()::text), 1, 25)),
	d.rid,
	d.txt,
	d.origin,
	d.score,
	d.scored_at,
	now() + (row_number() OVER (PARTITION BY d.rid ORDER BY d.stage, d.ord)) * interval '1 millisecond'
FROM (
	SELECT DISTINCT ON (s.rid, lower(s.txt)) s.*
	FROM (
		SELECT
			pr."id" AS rid,
			btrim(regexp_replace(o.val #>> '{}', '\s+', ' ', 'g')) AS txt,
			'search' AS origin,
			1 AS stage,
			o.ord AS ord,
			CASE
				WHEN jsonb_typeof(sc.v) = 'number' THEN
					CASE WHEN abs((sc.v #>> '{}')::numeric) < 1000000000
						THEN round((sc.v #>> '{}')::numeric)::integer
						ELSE NULL END
				ELSE NULL
			END AS score,
			CASE WHEN sc.v IS NULL THEN NULL ELSE now() END AS scored_at
		FROM "publish_records" pr
		CROSS JOIN LATERAL jsonb_array_elements(
			CASE WHEN jsonb_typeof(pr."metadata" -> 'titleOptions') = 'array'
				THEN pr."metadata" -> 'titleOptions' ELSE '[]'::jsonb END
		) WITH ORDINALITY AS o(val, ord)
		CROSS JOIN LATERAL (
			SELECT CASE WHEN jsonb_typeof(pr."metadata" -> 'titleScores') = 'object'
				THEN coalesce(
					pr."metadata" -> 'titleScores' -> (o.val #>> '{}'),
					pr."metadata" -> 'titleScores' -> btrim(regexp_replace(o.val #>> '{}', '\s+', ' ', 'g'))
				)
				ELSE NULL END AS v
		) sc
		WHERE jsonb_typeof(o.val) = 'string'

		UNION ALL

		SELECT
			t."publish_record_id",
			btrim(regexp_replace(t."title", '\s+', ' ', 'g')),
			'thumbnail',
			2,
			row_number() OVER (PARTITION BY t."publish_record_id" ORDER BY t."position", t."id"),
			NULL::integer,
			NULL::timestamptz
		FROM "thumbnails" t

		UNION ALL

		SELECT
			pr."id",
			btrim(regexp_replace(pr."metadata" ->> 'title', '\s+', ' ', 'g')),
			'owner',
			3,
			1,
			NULL::integer,
			NULL::timestamptz
		FROM "publish_records" pr
		WHERE jsonb_typeof(pr."metadata" -> 'title') = 'string'
	) s
	WHERE s.txt <> ''
	ORDER BY s.rid, lower(s.txt), s.stage, s.ord
) d
WHERE NOT EXISTS (
	SELECT 1 FROM "title_candidates" c
	WHERE c."publish_record_id" = d.rid AND lower(c."text") = lower(d.txt)
);
--> statement-breakpoint

-- Step 3a-2: the saved title's spelling wins. The candidate with the same words
-- as metadata.title stores metadata.title's normalised spelling, whatever its
-- origin, so a published video's title is never rewritten in another case.
-- lower(text) does not change, so the unique index and the joins below hold.
UPDATE "title_candidates" c
SET "text" = btrim(regexp_replace(pr."metadata" ->> 'title', '\s+', ' ', 'g'))
FROM "publish_records" pr
WHERE pr."id" = c."publish_record_id"
	AND jsonb_typeof(pr."metadata" -> 'title') = 'string'
	AND btrim(regexp_replace(pr."metadata" ->> 'title', '\s+', ' ', 'g')) <> ''
	AND lower(btrim(regexp_replace(pr."metadata" ->> 'title', '\s+', ' ', 'g'))) = lower(c."text")
	AND btrim(regexp_replace(pr."metadata" ->> 'title', '\s+', ' ', 'g')) <> c."text";
--> statement-breakpoint

-- Step 3b: each thumbnail with a title of its own is paired with the candidate
-- of its record that has the same words.
UPDATE "thumbnails" t
SET "paired_title_id" = c."id"
FROM "title_candidates" c
WHERE c."publish_record_id" = t."publish_record_id"
	AND btrim(regexp_replace(t."title", '\s+', ' ', 'g')) <> ''
	AND lower(c."text") = lower(btrim(regexp_replace(t."title", '\s+', ' ', 'g')));
--> statement-breakpoint

-- Step 4: variants for masters. The approved thumbnails with a composed image,
-- plus the one holding the first stored key even when it was never approved
-- (it is what is on the video), the one holding the first stored key first, the rest in position order, three
-- at most. Position 0 takes metadata.title when it has words, else its own title;
-- the others take their own title, or position 0's when they have none. A record
-- whose position 0 has no title at all gets no variants. Results and shares move
-- with their thumbnail.
INSERT INTO "publish_variants" ("id", "publish_record_id", "position", "thumbnail_id", "title_id", "result", "watch_time_share")
WITH ranked AS (
	SELECT
		pr."id" AS rid,
		t."id" AS thumb_id,
		t."result" AS result,
		t."watch_time_share" AS share,
		btrim(regexp_replace(t."title", '\s+', ' ', 'g')) AS own,
		CASE WHEN jsonb_typeof(pr."metadata" -> 'title') = 'string'
			THEN btrim(regexp_replace(pr."metadata" ->> 'title', '\s+', ' ', 'g'))
			ELSE '' END AS owner_title,
		row_number() OVER (
			PARTITION BY pr."id"
			ORDER BY coalesce(t."composed_key" = pr."uploaded_thumb_keys"[1], false) DESC, t."position", t."id"
		) AS rn
	FROM "publish_records" pr
	JOIN "thumbnails" t ON t."publish_record_id" = pr."id"
	WHERE pr."target_type" = 'master'
		AND (t."approved_at" IS NOT NULL OR t."composed_key" = pr."uploaded_thumb_keys"[1])
		AND t."composed_key" IS NOT NULL
),
top AS (
	SELECT * FROM ranked WHERE rn <= 3
),
zero AS (
	SELECT rid, coalesce(nullif(owner_title, ''), nullif(own, '')) AS txt
	FROM top WHERE rn = 1
)
SELECT
	'0' || upper(substr(md5(top.rid || ':variant:' || top.rn::text || clock_timestamp()::text || random()::text), 1, 25)),
	top.rid,
	top.rn - 1,
	top.thumb_id,
	c."id",
	top.result,
	top.share
FROM top
JOIN zero z ON z.rid = top.rid AND z.txt IS NOT NULL
JOIN "title_candidates" c
	ON c."publish_record_id" = top.rid
	AND lower(c."text") = lower(CASE WHEN top.rn = 1 THEN z.txt ELSE coalesce(nullif(top.own, ''), z.txt) END);
--> statement-breakpoint

-- Step 5: a master that now has a variant records what is on the video: the
-- variant that won once a test has ended on a scheduled or live record, else
-- position 0. Its title goes into metadata.title and its thumbnail's composed
-- key becomes the only stored key. A record with no variant, and every Short,
-- keeps both fields as they were.
UPDATE "publish_records" pr
SET
	"metadata" = pr."metadata" || jsonb_build_object('title', x.title_text),
	"uploaded_thumb_keys" = ARRAY[x.composed_key]
FROM (
	SELECT DISTINCT ON (v."publish_record_id")
		v."publish_record_id" AS rid,
		c."text" AS title_text,
		t."composed_key" AS composed_key
	FROM "publish_variants" v
	JOIN "title_candidates" c ON c."id" = v."title_id"
	JOIN "thumbnails" t ON t."id" = v."thumbnail_id"
	JOIN "publish_records" r ON r."id" = v."publish_record_id"
	WHERE r."target_type" = 'master'
	ORDER BY
		v."publish_record_id",
		coalesce(r."status" IN ('scheduled', 'live') AND r."test_ended_at" IS NOT NULL AND v."result" = 'won', false) DESC,
		v."position"
) x
WHERE pr."id" = x.rid;

