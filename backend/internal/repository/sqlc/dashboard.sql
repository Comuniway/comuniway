-- name: DashboardOpen :one
SELECT (SELECT count(*) FROM post_reports) AS pending_reports,
       (SELECT count(*) FROM appeals WHERE resolved_at IS NULL) AS pending_appeals;

-- Fetch only the fields displayed on the dashboard. Appeal submissions are
-- actions by members, not administrators, so they belong in the full journal.
-- name: DashboardLatest :many
SELECT e.event_id::text AS event_id, e.happened_at::timestamptz AS happened_at,
       u.name AS actor, e.action::text AS action, left(e.label,150)::text AS label
FROM admin_events e JOIN users u ON u.id=e.actor_id
WHERE e.action <> 'submit'
ORDER BY e.happened_at DESC,e.event_id DESC LIMIT 5;

-- Count distinct members over the whole interval independently of each bucket.
-- A member writing on multiple days only counts once for the period.
-- name: DashboardTrend :many
WITH events AS (
    SELECT 'registrations'::text AS kind, NULL::int AS author, u.created_at AS instant
    FROM users u WHERE u.created_at >= sqlc.arg(previous_start)::timestamptz AND u.created_at < sqlc.arg(end_time)::timestamptz
    UNION ALL
    SELECT 'posts', p.user_id, p.created_at FROM posts p
    WHERE p.created_at >= sqlc.arg(previous_start) AND p.created_at < sqlc.arg(end_time)
    UNION ALL
    SELECT 'comments', c.user_id, c.created_at FROM comments c
    WHERE c.created_at >= sqlc.arg(previous_start) AND c.created_at < sqlc.arg(end_time)
    UNION ALL
    SELECT 'visit', v.user_id, v.batch_start_at FROM analytics_visit_batches v
    WHERE v.batch_start_at >= sqlc.arg(previous_start) AND v.batch_start_at < sqlc.arg(end_time)
        AND v.user_id IS NOT NULL AND v.active_duration_ms > 0
    UNION ALL
    SELECT 'signals', NULL::int, s.detected_at FROM moderation_signals s
    WHERE s.detected_at >= sqlc.arg(previous_start) AND s.detected_at < sqlc.arg(end_time)
), buckets AS (
    SELECT e.kind, e.author, (e.instant < sqlc.arg(current_start)::timestamptz) AS previous,
           floor(extract(epoch FROM e.instant - CASE WHEN e.instant < sqlc.arg(current_start)
               THEN sqlc.arg(previous_start)::timestamptz ELSE sqlc.arg(current_start)::timestamptz END)
               / sqlc.arg(bucket_seconds)::int)::int AS bucket
    FROM events e
    WHERE e.instant < sqlc.arg(previous_end)::timestamptz OR e.instant >= sqlc.arg(current_start)
)
SELECT b.previous::boolean AS previous, COALESCE(b.bucket,-1)::int AS bucket,
       count(*) FILTER (WHERE b.kind='registrations') AS registrations,
       count(DISTINCT b.author) AS active,
       count(*) FILTER (WHERE b.kind='posts') AS posts,
       count(*) FILTER (WHERE b.kind='comments') AS comments,
       count(*) FILTER (WHERE b.kind='signals') AS signals
FROM buckets b
GROUP BY GROUPING SETS ((b.previous,b.bucket), (b.previous));

-- name: DashboardDetails :many
WITH activity AS (
    SELECT p.user_id, p.created_at, true AS published FROM posts p
    WHERE sqlc.arg(metric)::text='active' AND p.created_at >= sqlc.arg(start_time)::timestamptz AND p.created_at < sqlc.arg(end_time)::timestamptz
    UNION ALL
    SELECT c.user_id, c.created_at, true FROM comments c
    WHERE sqlc.arg(metric)='active' AND c.created_at >= sqlc.arg(start_time) AND c.created_at < sqlc.arg(end_time)
    UNION ALL
    SELECT v.user_id, v.batch_start_at, false FROM analytics_visit_batches v
    WHERE sqlc.arg(metric)='active' AND v.batch_start_at >= sqlc.arg(start_time) AND v.batch_start_at < sqlc.arg(end_time)
        AND v.user_id IS NOT NULL AND v.active_duration_ms > 0
), records AS (
    SELECT u.id, u.id AS author_id, 'Регистрация'::text AS label, u.created_at AS instant
    FROM users u
    WHERE sqlc.arg(metric)='registrations' AND u.created_at >= sqlc.arg(start_time) AND u.created_at < sqlc.arg(end_time)
    UNION ALL
    SELECT a.user_id, a.user_id, CASE WHEN bool_or(a.published)
        THEN 'Постов и комментариев · ' || count(*) FILTER (WHERE a.published)
        ELSE 'Активный визит' END, max(a.created_at)
    FROM activity a GROUP BY a.user_id
    UNION ALL
    SELECT p.id, p.user_id, left(p.title,150), p.created_at FROM posts p
    WHERE sqlc.arg(metric)='posts' AND p.created_at >= sqlc.arg(start_time) AND p.created_at < sqlc.arg(end_time)
    UNION ALL
    SELECT c.id, c.user_id, 'К посту №' || c.post_id || ' · ' || left(c.content,150), c.created_at FROM comments c
    WHERE sqlc.arg(metric)='comments' AND c.created_at >= sqlc.arg(start_time) AND c.created_at < sqlc.arg(end_time)
    UNION ALL
    SELECT s.id, s.author_id, CASE s.kind WHEN 'post' THEN 'Пост' WHEN 'comment' THEN 'Комментарий' ELSE 'Жалоба' END
           || ' №' || s.subject_id || ' · совпадений ' || jsonb_array_length(s.matches), s.detected_at
    FROM moderation_signals s
    WHERE sqlc.arg(metric)='signals' AND s.detected_at >= sqlc.arg(start_time) AND s.detected_at < sqlc.arg(end_time)
), page AS (
    SELECT r.*, count(*) OVER () AS total FROM records r
    ORDER BY r.instant DESC,r.id DESC LIMIT sqlc.arg(page_size) OFFSET sqlc.arg(page_offset)
)
SELECT p.id::int AS id, COALESCE(u.name,'Участник удалён')::text AS author,
       p.label::text AS label, p.instant::timestamptz AS instant, p.total::bigint AS total
FROM page p LEFT JOIN users u ON u.id=p.author_id
ORDER BY p.instant DESC,p.id DESC;
