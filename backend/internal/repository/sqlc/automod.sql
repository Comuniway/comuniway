-- name: AdminPolicy :one
SELECT version, settings FROM moderation_policy WHERE singleton;

-- name: AdminSavePolicy :execrows
UPDATE moderation_policy SET settings = $1, version = version + 1
WHERE singleton AND version = $2;

-- name: AdminRecordEvent :one
INSERT INTO moderation_events (actor_id,subject,action,target_id,label,note)
VALUES ($1,$2,$3,$4,$5,$6) RETURNING id;

-- name: AdminReportObservation :one
SELECT r.id, (SELECT count(*) FROM admin_report_items older
              WHERE older.reporter_id=r.user_id AND older.created_at > r.created_at - INTERVAL '1 hour'
                AND (older.created_at,older.id)<(r.created_at,r.id)) AS previous
FROM post_reports r
WHERE r.user_id=sqlc.arg(reporter)::int
  AND (r.post_id=sqlc.arg(post_id)::int OR r.comment_id=sqlc.arg(comment_id)::int OR r.profile_id=sqlc.arg(profile_id)::int
     OR (r.media_link_id IS NOT NULL AND r.id=sqlc.arg(media_report_id)::int));

-- name: AdminMaterialObservation :one
WITH current_item AS (
    SELECT p.user_id,p.id,p.created_at,p.title,p.content FROM posts p
    WHERE sqlc.arg(kind)::text='post' AND p.id=sqlc.arg(item_id)::int
    UNION ALL
    SELECT c.user_id,c.id,c.created_at,''::text,c.content FROM comments c
    WHERE sqlc.arg(kind)::text='comment' AND c.id=sqlc.arg(item_id)::int
), earlier AS (
    SELECT p.created_at,p.content FROM posts p JOIN current_item i ON p.user_id=i.user_id
    WHERE sqlc.arg(kind)::text='post' AND (p.created_at,p.id)<(i.created_at,i.id)
      AND p.created_at>i.created_at-INTERVAL '1 day'
    UNION ALL
    SELECT c.created_at,c.content FROM comments c JOIN current_item i ON c.user_id=i.user_id
    WHERE sqlc.arg(kind)::text='comment' AND (c.created_at,c.id)<(i.created_at,i.id)
      AND c.created_at>i.created_at-INTERVAL '1 day'
)
SELECT i.user_id::int AS author_id, i.title::text AS title, i.content::text AS content,
       extract(epoch FROM i.created_at-u.created_at)::bigint AS age_seconds,
       COALESCE(floor(extract(epoch FROM i.created_at-(SELECT max(e.created_at) FROM earlier e))),86400)::int AS gap,
       (SELECT count(*) FROM earlier e WHERE e.created_at>i.created_at-INTERVAL '1 hour') AS previous,
       EXISTS (SELECT 1 FROM earlier e
           WHERE e.created_at>i.created_at-sqlc.arg(minutes)::int*INTERVAL '1 minute'
             AND lower(trim(regexp_replace(e.content COLLATE pg_unicode_fast,'[[:space:]]+',' ','g')))=
                 lower(trim(regexp_replace(i.content COLLATE pg_unicode_fast,'[[:space:]]+',' ','g')))) AS repeated
FROM current_item i JOIN users u ON u.id=i.user_id;

-- name: AdminObserve :exec
INSERT INTO moderation_signals (kind,subject_id,author_id,policy_version,matches)
VALUES ($1,$2,$3,$4,$5) ON CONFLICT (kind,subject_id) DO NOTHING;

-- name: AdminSignals :many
WITH page AS (
    SELECT s.*, count(*) OVER () AS total FROM moderation_signals s
    WHERE s.status=sqlc.arg(status)::text AND (sqlc.arg(kind)::text='' OR s.kind=sqlc.arg(kind))
      AND (sqlc.arg(source_id)::int=0 OR s.id=sqlc.arg(source_id))
      AND (sqlc.arg(rule)::text='' OR s.matches @> jsonb_build_array(jsonb_build_object('code',sqlc.arg(rule)::text)))
    ORDER BY s.id DESC LIMIT sqlc.arg(page_size) OFFSET sqlc.arg(page_offset)
)
SELECT s.id,s.kind,s.subject_id,s.author_id,s.policy_version,s.detected_at,s.matches,s.status,s.reviewed_at,s.note,
       u.name AS author, reviewer.name AS reviewer, COALESCE(m.title,'Материал недоступен')::text AS title,
       COALESCE(m.excerpt,'')::text AS excerpt, COALESCE(m.post_id,0)::int AS post_id,
       COALESCE(m.revision,0)::int AS revision, COALESCE(m.created_at,s.detected_at)::timestamptz AS created_at,
       (m.hidden_id IS NOT NULL)::boolean AS hidden, COALESCE(m.parent_hidden,false)::boolean AS parent_hidden,
       COALESCE(m.available,false)::boolean AS available, COALESCE(m.batch_id,0)::int AS batch_id, s.total
FROM page s JOIN users u ON u.id=s.author_id LEFT JOIN users reviewer ON reviewer.id=s.reviewed_by
LEFT JOIN moderation_items m ON m.kind=s.kind AND m.id=s.subject_id AND m.author_id=s.author_id
ORDER BY s.id DESC;

-- name: AdminReviewSignal :one
UPDATE moderation_signals SET status=sqlc.arg(verdict)::text, reviewed_by=sqlc.arg(actor_id)::int,
    reviewed_at=clock_timestamp(), note=sqlc.arg(note)::text
WHERE id=sqlc.arg(signal_id)::int AND status='pending'
  AND (sqlc.arg(kind)::text='' OR (kind=sqlc.arg(kind) AND subject_id=sqlc.arg(subject_id)::int))
RETURNING kind,subject_id;

-- name: AdminStats :one
SELECT (SELECT count(*) FROM admin_report_items WHERE created_at>=sqlc.arg(since)::timestamptz) AS reports,
       (SELECT count(*) FROM account_actions WHERE action='ban' AND created_at>=sqlc.arg(since)) AS bans,
       (SELECT count(*) FROM account_actions WHERE action='mute' AND created_at>=sqlc.arg(since)) AS mutes,
       (SELECT count(*) FROM account_actions WHERE action='warn' AND created_at>=sqlc.arg(since)) AS warnings,
       (SELECT count(*) FROM report_decisions WHERE action='hide' AND decided_at>=sqlc.arg(since)) AS hidden,
       (SELECT count(*) FROM report_decisions WHERE restored_at>=sqlc.arg(since)) AS restored,
       count(*) AS signals,
       COALESCE(sum(jsonb_array_length(s.matches)),0)::bigint AS matches,
       count(*) FILTER (WHERE s.status='confirmed') AS confirmed,
       count(*) FILTER (WHERE s.status='falsePositive') AS false_positives,
       count(*) FILTER (WHERE s.status='pending') AS pending
FROM moderation_signals s WHERE s.detected_at>=sqlc.arg(since);

-- name: AdminRuleStats :many
SELECT (m.value->>'code')::text AS code, count(*) AS matches,
       count(*) FILTER (WHERE s.status='falsePositive') AS false_positives
FROM moderation_signals s, jsonb_array_elements(s.matches) m
WHERE s.detected_at>=sqlc.arg(since)::timestamptz
GROUP BY m.value->>'code' ORDER BY matches DESC,code;

-- name: AdminModerationItems :many
WITH selected AS (
    SELECT m.*,u.name AS author,u.role, count(*) OVER () AS total
    FROM moderation_items m JOIN users u ON u.id=m.author_id
    WHERE m.available
      AND ((sqlc.arg(action)::text='dismiss' AND m.kind='report')
        OR (sqlc.arg(action)='hide' AND m.kind<>'report' AND m.hidden_id IS NULL)
        OR (sqlc.arg(action)='restore' AND m.hidden_id IS NOT NULL))
      AND (sqlc.arg(kind)::text='' OR m.kind=sqlc.arg(kind))
      AND (sqlc.arg(author_id)::int=0 OR m.author_id=sqlc.arg(author_id))
      AND (sqlc.arg(batch_id)::int=0 OR m.batch_id=sqlc.arg(batch_id))
      AND (sqlc.arg(hours)::int=0 OR m.created_at>=statement_timestamp()-sqlc.arg(hours)*INTERVAL '1 hour')
      AND (NOT sqlc.arg(explicit_ids)::boolean
        OR (m.kind='post' AND m.id=ANY(sqlc.arg(post_ids)::int[]))
        OR (m.kind='comment' AND m.id=ANY(sqlc.arg(comment_ids)::int[]))
        OR (m.kind='report' AND m.id=ANY(sqlc.arg(report_ids)::int[])))
      AND (sqlc.arg(search)::text='' OR m.id::text=ltrim(sqlc.arg(search),'#')
        OR strpos(lower((u.name || ' ' || m.title || ' ' || m.excerpt) COLLATE pg_unicode_fast),
                  lower(sqlc.arg(search)::text COLLATE pg_unicode_fast))>0)
    ORDER BY m.created_at DESC,m.id DESC,m.kind LIMIT sqlc.arg(page_size) OFFSET sqlc.arg(page_offset)
)
SELECT m.kind::text AS kind,m.id::int AS id,m.author_id::int AS author_id,m.author,m.role,
       COALESCE(m.post_id,0)::int AS post_id,m.title::text AS title,m.excerpt::text AS excerpt,m.created_at,
       m.revision::int AS revision, COALESCE(m.hidden_id,0)::int AS hidden_id,
       m.parent_hidden::boolean AS parent_hidden, COALESCE(m.batch_id,0)::int AS batch_id, m.total,
       ARRAY(SELECT r.id FROM post_reports r
             WHERE (m.kind='post' AND r.post_id=m.id) OR (m.kind='comment' AND r.comment_id=m.id)
             ORDER BY r.id)::int[] AS pending,
       (SELECT count(*) FROM comments c WHERE m.kind='post' AND c.post_id=m.id AND c.hidden_by_report_id IS NULL) AS replies
FROM selected m ORDER BY m.created_at DESC,m.id DESC,m.kind;

-- name: AdminExpirePreviews :exec
DELETE FROM moderation_previews
WHERE expires_at<=statement_timestamp() OR token IN (
    SELECT p.token FROM moderation_previews p WHERE p.actor_id=sqlc.arg(actor_id)::int ORDER BY p.expires_at DESC OFFSET 9
);

-- name: AdminCreatePreview :one
INSERT INTO moderation_previews (actor_id,snapshot) VALUES ($1,$2) RETURNING token,expires_at;

-- name: AdminConsumePreview :one
DELETE FROM moderation_previews WHERE actor_id=$1 AND token=$2 AND expires_at>statement_timestamp()
RETURNING snapshot;

-- name: AdminLockBatchPosts :many
SELECT id FROM posts WHERE id=ANY(sqlc.arg(ids)::int[]) ORDER BY id FOR UPDATE;

-- name: AdminLockBatchReports :many
SELECT id FROM post_reports WHERE id=ANY(sqlc.arg(ids)::int[]) ORDER BY id FOR UPDATE;

-- Direct actions share the sequence with real reports to keep their IDs
-- disjoint. They do not appear in the report history unless reports existed.
-- name: AdminDirectHide :one
INSERT INTO report_decisions(id,post_id,comment_id,action,actor_id,note,batch_id,public_reason)
VALUES (nextval('post_reports_id_seq'), NULLIF(sqlc.arg(post_id)::int,0), NULLIF(sqlc.arg(comment_id)::int,0),
        'hide',sqlc.arg(actor_id)::int,sqlc.arg(note)::text,sqlc.arg(batch_id)::int,sqlc.narg(public_reason)::text)
RETURNING id;
