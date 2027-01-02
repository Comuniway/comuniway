-- name: MyDecisions :many
SELECT sqlc.embed(d), count(*) OVER () AS total FROM moderation_decisions d
WHERE d.user_id=sqlc.arg(user_id)::int
ORDER BY (d.state='active') DESC, d.created_at DESC, d.kind, d.id DESC
LIMIT sqlc.arg(page_size) OFFSET sqlc.arg(page_offset);

-- name: LatestAppeals :many
SELECT DISTINCT ON (a.account_action_id, a.hide_id) a.*
FROM appeals a
WHERE a.account_action_id=ANY(sqlc.arg(action_ids)::int[]) OR a.hide_id=ANY(sqlc.arg(hide_ids)::int[])
ORDER BY a.account_action_id, a.hide_id, a.id DESC;

-- name: IssueBanTicket :one
INSERT INTO ban_appeal_tickets (action_id)
SELECT a.id FROM active_restrictions a WHERE a.id=$1 AND a.action='ban'
    AND NOT EXISTS (SELECT 1 FROM appeals r WHERE r.account_action_id=a.id AND r.resolved_at IS NULL)
ON CONFLICT (action_id) DO UPDATE SET token=excluded.token,expires_at=excluded.expires_at
RETURNING token;

-- name: ConsumeBanTicket :one
DELETE FROM ban_appeal_tickets t USING active_restrictions a
WHERE t.token=$1 AND t.expires_at>statement_timestamp() AND t.action_id=a.id AND a.action='ban'
RETURNING t.action_id;

-- name: DecisionByID :one
SELECT * FROM moderation_decisions d
WHERE d.id=sqlc.arg(decision_id)::int AND (d.hide_id IS NOT NULL)=sqlc.arg(is_hide)::boolean;

-- name: CreateAppeal :one
INSERT INTO appeals(account_action_id,hide_id,message)
SELECT NULLIF(d.account_action_id,0),d.hide_id,sqlc.arg(message)::text FROM moderation_decisions d
WHERE d.id=sqlc.arg(decision_id)::int AND d.kind=sqlc.arg(kind)::text
  AND d.user_id=sqlc.arg(user_id)::int AND d.state='active'
  AND NOT EXISTS (SELECT 1 FROM appeals a WHERE (a.account_action_id=d.account_action_id OR a.hide_id=d.hide_id)
      AND a.resolved_at IS NOT NULL AND a.message=sqlc.arg(message))
ON CONFLICT DO NOTHING RETURNING *;

-- name: AdminAppeals :many
SELECT sqlc.embed(a), sqlc.embed(d), u.name AS author, actor.name AS decided_by,
       COALESCE(ma.id,0)::int AS media_id,
       COALESCE(reviewer.name,'')::text AS reviewer, COALESCE(h.note,'')::text AS private_reason,
       count(*) OVER () AS total
FROM appeals a JOIN moderation_decisions d
    ON d.id=COALESCE(a.account_action_id,a.hide_id) AND (d.hide_id IS NOT NULL)=(a.hide_id IS NOT NULL)
JOIN users u ON u.id=d.user_id JOIN users actor ON actor.id=d.actor_id
LEFT JOIN users reviewer ON reviewer.id=a.reviewer_id
LEFT JOIN report_decisions h ON h.id=d.hide_id
LEFT JOIN media_links ml ON ml.id=h.media_link_id
LEFT JOIN media_assets ma ON ma.file_name=ml.file_name AND ma.removed_at IS NULL
WHERE (sqlc.arg(source_id)::int=0 OR a.id=sqlc.arg(source_id))
  AND (sqlc.arg(status_filter)::text='' OR (sqlc.arg(status_filter)='open' AND a.resolved_at IS NULL)
    OR a.status=sqlc.arg(status_filter))
  AND (sqlc.arg(kind_filter)::text='' OR d.kind=sqlc.arg(kind_filter))
  AND (sqlc.arg(search)::text='' OR a.id::text=ltrim(sqlc.arg(search),'#')
    OR u.id::text=ltrim(sqlc.arg(search),'#') OR d.id::text=ltrim(sqlc.arg(search),'#')
    OR strpos(lower(u.name COLLATE pg_unicode_fast), lower(sqlc.arg(search)::text COLLATE pg_unicode_fast))>0)
ORDER BY (a.resolved_at IS NULL) DESC, a.resolved_at DESC, a.id
LIMIT sqlc.arg(page_size) OFFSET sqlc.arg(page_offset);

-- name: LockOpenAppeal :one
SELECT * FROM appeals WHERE id=$1 AND revision=$2 AND resolved_at IS NULL FOR UPDATE;

-- name: UpdateAppeal :execrows
UPDATE appeals SET status='reviewing', revision=revision+1, reviewer_id=COALESCE(reviewer_id,sqlc.arg(actor_id)::int),
    internal_note=COALESCE(sqlc.narg(note)::text,internal_note)
WHERE id=sqlc.arg(id)::int AND resolved_at IS NULL;

-- name: ResolveAppeal :execrows
UPDATE appeals SET revision=revision+1, reviewer_id=sqlc.arg(actor_id)::int, reply=sqlc.arg(reply)::text,
    resolution=sqlc.arg(resolution)::text, resolved_at=statement_timestamp(),
    status=CASE WHEN sqlc.arg(resolution)='uphold' THEN 'rejected' ELSE 'approved' END,
    shortened_until=statement_timestamp()+sqlc.narg(minutes)::int*INTERVAL '1 minute'
WHERE id=sqlc.arg(id)::int AND resolved_at IS NULL
    AND (sqlc.arg(resolution)<>'shorten' OR EXISTS (
        SELECT 1 FROM active_restrictions r WHERE r.id=appeals.account_action_id
        AND (r.expires_at IS NULL OR r.expires_at>statement_timestamp()+sqlc.narg(minutes)::int*INTERVAL '1 minute')
    ));

-- name: AppealNotice :exec
INSERT INTO moderation_notices(user_id,kind,message) VALUES ($1,'appeal_result',$2);

-- name: RecordReviewEvent :exec
INSERT INTO review_events(actor_id,subject,action,target_id,label,note) VALUES ($1,$2,$3,$4,$5,$6);

-- name: DecisionTemplates :many
SELECT * FROM decision_templates ORDER BY id;

-- name: CreateTemplate :one
INSERT INTO decision_templates (name,body) VALUES ($1,$2) RETURNING id;

-- name: UpdateTemplate :execrows
UPDATE decision_templates SET name=$1,body=$2,revision=revision+1 WHERE id=$3 AND revision=$4;

-- name: DeleteTemplate :one
DELETE FROM decision_templates WHERE id=$1 AND revision=$2 RETURNING *;

-- Count distinct sanctions reviewed during the period. Shortening a term
-- does not constitute a reversal, and a restored post is not a sanction.
-- name: AppealStats :one
SELECT (SELECT count(*) FROM appeals WHERE created_at>=sqlc.arg(since)::timestamptz) AS submitted,
    count(*) AS reviewed, count(*) FILTER (WHERE status='approved') AS approved,
    count(DISTINCT account_action_id) AS reviewed_sanctions,
    count(DISTINCT account_action_id) FILTER (WHERE resolution='reverse') AS reversed_sanctions,
    COALESCE(round(avg(extract(epoch FROM (resolved_at-created_at)))),0)::bigint AS average_seconds,
    (SELECT count(*) FROM account_decisions d WHERE d.created_at>=sqlc.arg(since)
        AND NOT EXISTS (SELECT 1 FROM appeals a WHERE a.account_action_id=d.id AND a.resolution='reverse')
        AND EXISTS (SELECT 1 FROM account_decisions prior WHERE prior.user_id=d.user_id AND prior.id<d.id
            AND NOT EXISTS (SELECT 1 FROM appeals a WHERE a.account_action_id=prior.id AND a.resolution='reverse'))
    ) AS repeat_violations
FROM appeals WHERE resolved_at>=sqlc.arg(since);
