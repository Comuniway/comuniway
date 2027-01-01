-- name: DashboardOpen :one
SELECT (SELECT count(*) FROM post_reports) AS pending_reports,
       (SELECT count(*) FROM support_tickets WHERE status IN ('new','working')) AS open_tickets,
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
    SELECT 'registrations'::text AS kind, NULL::int AS author, u.created_at AS instant, NULL::int AS post_id, NULL::float8 AS delay
    FROM users u WHERE u.created_at >= sqlc.arg(previous_start)::timestamptz AND u.created_at < sqlc.arg(end_time)::timestamptz
    UNION ALL
    SELECT 'posts', p.user_id, p.created_at, p.id, NULL FROM posts p
    WHERE p.created_at >= sqlc.arg(previous_start) AND p.created_at < sqlc.arg(end_time)
    UNION ALL
    SELECT 'comments', c.user_id, c.created_at, NULL, NULL FROM comments c
    WHERE c.created_at >= sqlc.arg(previous_start) AND c.created_at < sqlc.arg(end_time)
    UNION ALL
    SELECT 'reports', NULL::int, r.created_at, NULL, NULL FROM post_reports r
    WHERE r.created_at >= sqlc.arg(previous_start) AND r.created_at < sqlc.arg(end_time)
    UNION ALL
    SELECT 'reports', NULL::int, r.created_at, NULL, NULL FROM reviewed_reports r
    WHERE r.created_at >= sqlc.arg(previous_start) AND r.created_at < sqlc.arg(end_time)
    UNION ALL
    SELECT CASE WHEN v.is_mobile THEN 'mobile' ELSE 'desktop' END,
           CASE WHEN v.active_duration_ms > 0 THEN v.user_id END, v.batch_start_at, NULL, NULL FROM analytics_visit_batches v
    WHERE v.batch_start_at >= sqlc.arg(previous_start) AND v.batch_start_at < sqlc.arg(end_time)
    UNION ALL
    SELECT 'signals', NULL::int, s.detected_at, NULL, NULL FROM moderation_signals s
    WHERE s.detected_at >= sqlc.arg(previous_start) AND s.detected_at < sqlc.arg(end_time)
    UNION ALL
    SELECT 'appeals', NULL::int, a.created_at, NULL, NULL FROM appeals a
    WHERE a.created_at >= sqlc.arg(previous_start) AND a.created_at < sqlc.arg(end_time)
    UNION ALL
    SELECT 'decisions', NULL::int, d.decided_at, NULL,
           greatest(0,extract(epoch FROM d.decided_at - min(r.created_at)))::float8
    FROM report_decisions d JOIN reviewed_reports r ON r.decision_id=d.id
    WHERE d.decided_at >= sqlc.arg(previous_start) AND d.decided_at < sqlc.arg(end_time)
    GROUP BY d.id, d.decided_at
    UNION ALL
    SELECT 'newAuthors', NULL::int, p.created_at, NULL, NULL FROM posts p
    WHERE p.created_at >= sqlc.arg(previous_start) AND p.created_at < sqlc.arg(end_time)
      AND NOT EXISTS (SELECT 1 FROM posts old WHERE old.user_id = p.user_id
                      AND (old.created_at, old.id) < (p.created_at,p.id))
), buckets AS (
    SELECT e.kind, e.author, e.post_id, e.delay, (e.instant < sqlc.arg(current_start)::timestamptz) AS previous,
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
       count(*) FILTER (WHERE b.kind='reports') AS reports,
       count(*) FILTER (WHERE b.kind IN ('mobile','desktop')) AS visits,
       count(*) FILTER (WHERE b.kind='mobile') AS mobile_visits,
       COALESCE(sum(x.views_count),0)::bigint AS views,
       COALESCE(sum(x.likes_count),0)::bigint AS reactions,
       count(DISTINCT b.author) FILTER (WHERE u.created_at < CASE WHEN b.previous THEN sqlc.arg(previous_start)
           ELSE sqlc.arg(current_start) END) AS returning_members,
       count(*) FILTER (WHERE b.kind='newAuthors') AS new_authors,
       count(*) FILTER (WHERE b.kind='appeals') AS appeals,
       count(*) FILTER (WHERE b.kind='decisions') AS decisions,
       COALESCE(percentile_cont(0.5) WITHIN GROUP (ORDER BY b.delay),0)::bigint AS median_seconds,
       count(*) FILTER (WHERE b.kind='signals') AS signals
FROM buckets b LEFT JOIN users u ON u.id=b.author LEFT JOIN posts_extras x ON x.post_id=b.post_id
GROUP BY GROUPING SETS ((b.previous,b.bucket), (b.previous));

-- name: DashboardCategories :many
WITH activity AS (
    SELECT p.category_id, 1 AS posts, 0 AS comments, COALESCE(e.views_count,0) AS views
    FROM posts p LEFT JOIN posts_extras e ON e.post_id=p.id
    WHERE p.created_at >= sqlc.arg(start_time)::timestamptz AND p.created_at < sqlc.arg(end_time)::timestamptz
    UNION ALL
    SELECT p.category_id, 0, 1, 0 FROM comments c JOIN posts p ON p.id=c.post_id
    WHERE c.created_at >= sqlc.arg(start_time) AND c.created_at < sqlc.arg(end_time)
)
SELECT k.id, k.name, sum(a.posts)::bigint AS posts,
       sum(a.comments)::bigint AS comments, sum(a.views)::bigint AS views
FROM activity a JOIN categories k ON k.id=a.category_id
GROUP BY k.id, k.name ORDER BY count(*) DESC,k.id LIMIT 10;

-- Use the same publication window as the dashboard, including hidden posts.
-- name: DashboardRankings :many
WITH selected AS (
    SELECT p.id, p.user_id FROM posts p
    WHERE p.created_at >= sqlc.arg(start_time)::timestamptz AND p.created_at < sqlc.arg(end_time)::timestamptz
), authors AS (
    SELECT u.name, count(*) AS post_count
    FROM selected p JOIN users u ON u.id=p.user_id
    GROUP BY u.name ORDER BY post_count DESC, u.name LIMIT 5
), tags AS (
    SELECT t.tag, count(*) AS post_count
    FROM selected p JOIN post_tags t ON t.post_id=p.id
    GROUP BY t.tag ORDER BY post_count DESC, t.tag LIMIT 5
)
SELECT true::boolean AS is_author, a.name::text AS name, a.post_count::bigint AS post_count FROM authors a
UNION ALL
SELECT false, t.tag, t.post_count FROM tags t
ORDER BY is_author DESC, post_count DESC, name;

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
