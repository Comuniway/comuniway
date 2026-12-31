-- name: MediaImport :exec
INSERT INTO media_assets(file_name,size_bytes,stored_at,last_used_at)
SELECT unnest(sqlc.arg(names)::text[]),unnest(sqlc.arg(sizes)::bigint[]),unnest(sqlc.arg(dates)::timestamptz[]),unnest(sqlc.arg(dates)::timestamptz[])
ON CONFLICT(file_name) DO NOTHING;

-- Mark re-uploads as recent. New bytes must never overwrite a quarantined object.
-- name: MediaRegister :one
INSERT INTO media_assets(file_name,size_bytes,stored_at,last_used_at) VALUES($1,$2,clock_timestamp(),clock_timestamp())
ON CONFLICT(file_name) DO UPDATE SET last_used_at=clock_timestamp(),revision=media_assets.revision+1,
    size_bytes=excluded.size_bytes,removed_at=NULL,quarantined_at=NULL,
    stored_at=CASE WHEN media_assets.removed_at IS NOT NULL THEN excluded.stored_at ELSE media_assets.stored_at END
    WHERE media_assets.quarantined_at IS NULL OR media_assets.removed_at IS NOT NULL
RETURNING id;

-- name: MediaUploadEvent :exec
INSERT INTO media_uploads(asset_id,user_id,original_bytes,stored_bytes) VALUES ($1,$2,$3,$4);

-- name: MediaAvailable :one
SELECT (EXISTS(SELECT 1 FROM media_assets WHERE file_name=sqlc.arg(name)::text AND quarantined_at IS NULL)
    AND NOT media_suppressed(sqlc.arg(name)::text))::boolean AS allowed;

-- name: MediaPreviewName :one
SELECT file_name FROM media_assets WHERE id=$1 AND removed_at IS NULL AND file_name ~ '[.](png|gif|webp|jpe?g)$';

-- name: MediaPage :many
SELECT sqlc.embed(m),count(*) OVER () AS total FROM media_catalog m
WHERE (sqlc.arg(search)::text='' OR m.id::text=ltrim(sqlc.arg(search),'#')
    OR strpos(m.file_name,sqlc.arg(search))>0 OR EXISTS (
        SELECT 1 FROM users u WHERE (u.id::text=ltrim(sqlc.arg(search),'#') OR
            strpos(lower(u.name COLLATE pg_unicode_fast),lower(sqlc.arg(search)::text COLLATE pg_unicode_fast))>0)
          AND (EXISTS (SELECT 1 FROM media_uploads x WHERE x.user_id=u.id AND x.asset_id=m.id AND x.uploaded_at>=m.stored_at)
               OR EXISTS (SELECT 1 FROM media_places p WHERE p.file_name=m.file_name AND p.author_id=u.id AND p.kind<>'draft'))))
  AND (sqlc.arg(kind_filter)::text='' OR EXISTS (SELECT 1 FROM media_places p WHERE p.file_name=m.file_name AND p.kind=sqlc.arg(kind_filter)))
  AND (sqlc.arg(format_filter)::text='' OR m.format=sqlc.arg(format_filter))
  AND (sqlc.arg(state_filter)::text='' OR m.state=sqlc.arg(state_filter)
      OR (sqlc.arg(state_filter)='cleanup' AND m.can_quarantine)
      OR (sqlc.arg(state_filter)='duplicates' AND m.upload_count>1)
      OR (sqlc.arg(state_filter)='hidden' AND m.hidden_count>0))
  AND (sqlc.narg(since)::timestamptz IS NULL OR m.stored_at>=sqlc.narg(since))
  AND (sqlc.narg(until)::timestamptz IS NULL OR m.stored_at<sqlc.narg(until))
  AND m.size_bytes>=sqlc.arg(min_bytes)::bigint
  AND (sqlc.narg(max_bytes)::bigint IS NULL OR m.size_bytes<=sqlc.narg(max_bytes))
ORDER BY CASE WHEN sqlc.arg(largest)::boolean THEN m.size_bytes END DESC,m.stored_at DESC,m.id DESC
LIMIT sqlc.arg(page_size) OFFSET sqlc.arg(page_offset);

-- name: MediaUses :many
SELECT a.id AS asset_id,p.id,p.kind,p.subject_id,p.author_id,u.name AS author,p.title,p.visible,p.parent_hidden,p.pending,
       (p.detached_at IS NOT NULL)::boolean AS detached,COALESCE(p.hide_id,0)::int AS hide_id
FROM media_assets a JOIN media_places p ON p.file_name=a.file_name JOIN users u ON u.id=p.author_id
WHERE a.id=ANY(sqlc.arg(ids)::int[]) AND p.kind<>'draft' ORDER BY a.id,p.id;

-- name: MediaUploaders :many
SELECT x.asset_id,x.user_id,u.name,count(*) AS uploads
FROM media_uploads x JOIN users u ON u.id=x.user_id JOIN media_assets a ON a.id=x.asset_id
WHERE x.asset_id=ANY(sqlc.arg(ids)::int[]) AND x.uploaded_at>=a.stored_at
GROUP BY x.asset_id,x.user_id,u.name ORDER BY x.asset_id,min(x.id);

-- name: MediaSummary :one
SELECT count(*) AS files,COALESCE(sum(size_bytes),0)::bigint AS bytes,
    count(*) FILTER (WHERE format<>'other') AS images,
    count(*) FILTER (WHERE state='quarantine') AS quarantined,
    COALESCE(sum(size_bytes) FILTER (WHERE state='quarantine'),0)::bigint AS quarantine_bytes,
    count(*) FILTER (WHERE can_quarantine) AS unused,
    COALESCE(sum(size_bytes) FILTER (WHERE can_quarantine),0)::bigint AS unused_bytes,
    count(*) FILTER (WHERE upload_count>1) AS duplicates,
    (SELECT COALESCE(sum(greatest(0,original_bytes-stored_bytes)),0)::bigint FROM media_uploads) AS saved_bytes,
    (SELECT count(*) FROM media_uploads) AS uploads
FROM media_catalog;

-- name: MediaTrend :many
SELECT to_char(uploaded_at AT TIME ZONE 'UTC','YYYY-MM-DD')::text AS day,count(*) AS uploads,
       sum(stored_bytes)::bigint AS bytes,sum(greatest(0,original_bytes-stored_bytes))::bigint AS saved_bytes
FROM media_uploads WHERE uploaded_at >= (date_trunc('day',now() AT TIME ZONE 'UTC')-interval '29 days') AT TIME ZONE 'UTC'
GROUP BY 1 ORDER BY 1;

-- Count each physical file exactly once per uploader, even for retries.
-- name: MediaTop :many
SELECT u.id,u.name,count(*) AS files,sum(x.size_bytes)::bigint AS bytes
FROM (SELECT DISTINCT m.asset_id,m.user_id,a.size_bytes FROM media_uploads m
      JOIN media_assets a ON a.id=m.asset_id WHERE a.removed_at IS NULL AND m.uploaded_at>=a.stored_at) x
JOIN users u ON u.id=x.user_id
GROUP BY u.id,u.name ORDER BY bytes DESC,u.id LIMIT 10;

-- name: MediaLock :one
SELECT id FROM media_assets WHERE id=$1 AND removed_at IS NULL FOR UPDATE;

-- name: MediaLockLink :one
SELECT a.id FROM media_assets a JOIN media_links l ON l.file_name=a.file_name
WHERE l.id=$1 AND a.quarantined_at IS NULL FOR UPDATE OF a;

-- name: MediaLink :one
SELECT * FROM media_places WHERE id=$1;

-- name: MediaByID :one
SELECT * FROM media_catalog WHERE id=$1;

-- name: MediaTouch :execrows
UPDATE media_assets SET revision=revision+1,last_used_at=clock_timestamp()
WHERE file_name=(SELECT l.file_name FROM media_links l WHERE l.id=$1) AND quarantined_at IS NULL;

-- name: MediaClearProfile :execrows
UPDATE users u SET avatar_url=CASE WHEN l.kind='avatar' THEN NULL ELSE u.avatar_url END,
       banner_url=CASE WHEN l.kind='banner' THEN '' ELSE u.banner_url END
FROM media_links l WHERE l.id=$1 AND l.author_id=u.id AND l.detached_at IS NULL
  AND ((l.kind='avatar' AND u.avatar_url=l.profile_url) OR (l.kind='banner' AND u.banner_url=l.profile_url));

-- Never overwrite a replacement, including a newer image that has since been cleared.
-- name: MediaRestoreProfile :exec
UPDATE users u SET avatar_url=CASE WHEN l.kind='avatar' THEN l.profile_url ELSE u.avatar_url END,
       banner_url=CASE WHEN l.kind='banner' THEN l.profile_url ELSE u.banner_url END
FROM media_links l WHERE l.id=$1 AND l.author_id=u.id
  AND ((l.kind='avatar' AND COALESCE(u.avatar_url,'')='') OR (l.kind='banner' AND u.banner_url=''))
  AND NOT EXISTS (SELECT 1 FROM media_links x WHERE x.kind=l.kind AND x.subject_id=l.subject_id AND x.id>l.id);

-- name: MediaReport :one
INSERT INTO post_reports(media_link_id,user_id,reason)
SELECT p.id,sqlc.arg(user_id)::int,sqlc.arg(reason)::text FROM media_places p
JOIN media_assets a ON a.file_name=p.file_name WHERE a.file_name=sqlc.arg(file_name)::text
  AND p.subject_id=sqlc.arg(subject_id)::int AND p.kind=sqlc.arg(kind)::text
  AND p.author_id<>sqlc.arg(user_id) AND p.visible AND a.quarantined_at IS NULL
  AND a.file_name ~ '[.](png|gif|webp|jpe?g)$'
ON CONFLICT (media_link_id,user_id) DO UPDATE SET reason=EXCLUDED.reason,
    id=CASE WHEN post_reports.reason=EXCLUDED.reason THEN post_reports.id ELSE EXCLUDED.id END,
    created_at=CASE WHEN post_reports.reason=EXCLUDED.reason THEN post_reports.created_at ELSE CURRENT_TIMESTAMP END
RETURNING id;

-- name: MediaLockFile :one
SELECT id FROM media_assets WHERE file_name=$1 AND quarantined_at IS NULL FOR UPDATE;

-- name: MediaHide :one
INSERT INTO report_decisions(id,media_link_id,action,actor_id,note,public_reason)
VALUES(nextval('post_reports_id_seq'),$1,'hide',$2,$3,$4) RETURNING id;

-- name: MediaSetState :execrows
UPDATE media_assets SET revision=revision+1,
    quarantined_at=CASE sqlc.arg(action)::text WHEN 'quarantine' THEN clock_timestamp()
        WHEN 'release' THEN NULL ELSE quarantined_at END,
    removed_at=CASE WHEN sqlc.arg(action)='purge' THEN clock_timestamp() ELSE removed_at END,
    last_used_at=CASE WHEN sqlc.arg(action)='release' THEN clock_timestamp() ELSE last_used_at END
WHERE id=sqlc.arg(asset_id)::int AND removed_at IS NULL;

-- name: MediaRecordEvent :exec
INSERT INTO media_events(actor_id,asset_id,action,note) VALUES ($1,$2,$3,$4);

-- name: MediaExpirePreviews :exec
DELETE FROM media_previews WHERE expires_at<=statement_timestamp() OR token IN
    (SELECT p.token FROM media_previews p WHERE p.actor_id=$1 ORDER BY expires_at DESC OFFSET 9);

-- name: MediaCreatePreview :one
INSERT INTO media_previews(actor_id,snapshot) VALUES($1,$2) RETURNING token,expires_at;

-- name: MediaUsePreview :one
DELETE FROM media_previews WHERE actor_id=$1 AND token=$2 AND expires_at>statement_timestamp() RETURNING snapshot;
