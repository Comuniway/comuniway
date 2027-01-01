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
    SELECT 'registrations'::text AS kind, NULL::int AS author, u.created_at AS instant, NULL::int AS quantity, NULL::float8 AS delay
    FROM users u WHERE u.created_at >= sqlc.arg(previous_start)::timestamptz AND u.created_at < sqlc.arg(end_time)::timestamptz
    UNION ALL
    SELECT 'posts', p.user_id, p.created_at, NULL, NULL FROM posts p
    WHERE p.created_at >= sqlc.arg(previous_start) AND p.created_at < sqlc.arg(end_time)
    UNION ALL
    SELECT m.kind, NULL::int, a.minute_at, m.quantity, NULL
    FROM analytics_post_minutes a
    CROSS JOIN LATERAL (VALUES ('views',a.views),('reactions',a.reactions),('favorites',a.favorites)) m(kind,quantity)
    -- These counters only have minute precision. Exclude both partial
    -- minutes without rounding events that still have exact timestamps.
    WHERE a.minute_at >= sqlc.arg(previous_start)
      AND a.minute_at < date_trunc('minute',sqlc.arg(end_time)::timestamptz,'UTC')
      AND (a.minute_at < date_trunc('minute',sqlc.arg(previous_end)::timestamptz,'UTC')
           OR a.minute_at >= sqlc.arg(current_start)::timestamptz)
      AND m.quantity > 0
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
    SELECT 'active', v.user_id, v.batch_start_at, NULL, NULL
    FROM analytics_visit_batches v
    WHERE v.batch_start_at >= sqlc.arg(previous_start) AND v.batch_start_at < sqlc.arg(end_time)
      AND v.user_id IS NOT NULL AND v.active_duration_ms > 0
    UNION ALL
    SELECT v.device, NULL, v.batch_start_at, NULL, NULL FROM analytics_session_entries v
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
    SELECT e.kind, e.author, e.quantity, e.delay, (e.instant < sqlc.arg(current_start)::timestamptz) AS previous,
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
       count(*) FILTER (WHERE b.kind IN ('mobile','desktop','tablet')) AS visits,
       count(*) FILTER (WHERE b.kind='mobile') AS mobile_visits,
       COALESCE(sum(b.quantity) FILTER (WHERE b.kind='views'),0)::bigint AS views,
       COALESCE(sum(b.quantity) FILTER (WHERE b.kind='reactions'),0)::bigint AS reactions,
       COALESCE(sum(b.quantity) FILTER (WHERE b.kind='favorites'),0)::bigint AS favorites,
       count(DISTINCT b.author) FILTER (WHERE u.created_at < CASE WHEN b.previous THEN sqlc.arg(previous_start)
           ELSE sqlc.arg(current_start) END) AS returning_members,
       count(*) FILTER (WHERE b.kind='newAuthors') AS new_authors,
       count(*) FILTER (WHERE b.kind='appeals') AS appeals,
       count(*) FILTER (WHERE b.kind='decisions') AS decisions,
       COALESCE(percentile_cont(0.5) WITHIN GROUP (ORDER BY b.delay),0)::bigint AS median_seconds,
       count(*) FILTER (WHERE b.kind='signals') AS signals
FROM buckets b LEFT JOIN users u ON u.id=b.author
GROUP BY GROUPING SETS ((b.previous,b.bucket), (b.previous));

-- name: DashboardCategories :many
WITH activity AS (
    SELECT p.category_id, 1 AS posts, 0 AS comments, 0 AS views, 0 AS reactions, 0 AS favorites
    FROM posts p
    WHERE p.created_at >= sqlc.arg(start_time)::timestamptz AND p.created_at < sqlc.arg(end_time)::timestamptz
    UNION ALL
    SELECT p.category_id, 0, 1, 0, 0, 0 FROM comments c JOIN posts p ON p.id=c.post_id
    WHERE c.created_at >= sqlc.arg(start_time) AND c.created_at < sqlc.arg(end_time)
    UNION ALL
    SELECT p.category_id, 0, 0, a.views, a.reactions, a.favorites
    FROM analytics_post_minutes a JOIN posts p ON p.id=a.post_id
    WHERE a.minute_at >= sqlc.arg(start_time)
      AND a.minute_at < date_trunc('minute',sqlc.arg(end_time)::timestamptz,'UTC')
), totals AS (
SELECT k.id, k.name, sum(a.posts)::bigint AS posts,
       sum(a.comments)::bigint AS comments, sum(a.views)::bigint AS views,
       sum(a.reactions)::bigint AS reactions, sum(a.favorites)::bigint AS favorites
FROM activity a JOIN categories k ON k.id=a.category_id
GROUP BY k.id, k.name
), ranked AS (
    SELECT t.*,
           row_number() OVER (ORDER BY posts+comments DESC,views+reactions+favorites DESC,id) AS activity_rank,
           row_number() OVER (ORDER BY posts DESC,id) AS post_rank
    FROM totals t
)
-- The activity tables use the first ten rows. Also include the three post
-- leaders for the share chart when comments push them out of that list.
SELECT id,name,posts,comments,views,reactions,favorites FROM ranked
WHERE activity_rank <= 10 OR (posts > 0 AND post_rank <= 3)
ORDER BY activity_rank;

-- Use the same publication window as the dashboard, including hidden posts.
-- name: DashboardRankings :many
WITH selected AS (
    SELECT p.id, p.user_id FROM posts p
    WHERE p.created_at >= sqlc.arg(start_time)::timestamptz AND p.created_at < sqlc.arg(end_time)::timestamptz
), authors AS (
    SELECT u.id, u.name, count(*) AS post_count
    FROM selected p JOIN users u ON u.id=p.user_id
    GROUP BY u.id, u.name ORDER BY post_count DESC, u.name LIMIT 5
), tags AS (
    SELECT t.tag, count(*) AS post_count
    FROM selected p JOIN post_tags t ON t.post_id=p.id
    GROUP BY t.tag ORDER BY post_count DESC, t.tag LIMIT 5
), comments_by_author AS (
    SELECT c.user_id, count(*) AS written FROM comments c
    WHERE c.created_at >= sqlc.arg(start_time) AND c.created_at < sqlc.arg(end_time)
    GROUP BY c.user_id
), reactions_by_author AS (
    SELECT p.user_id, sum(m.reactions) AS received
    FROM analytics_post_minutes m JOIN posts p ON p.id=m.post_id
    WHERE m.minute_at >= sqlc.arg(start_time) AND m.minute_at < date_trunc('minute',sqlc.arg(end_time)::timestamptz,'UTC') AND m.reactions > 0
    GROUP BY p.user_id
)
SELECT true::boolean AS is_author, a.name::text AS name, a.post_count::bigint AS post_count,
       COALESCE(c.written,0)::bigint AS comments, COALESCE(r.received,0)::bigint AS reactions
FROM authors a LEFT JOIN comments_by_author c ON c.user_id = a.id LEFT JOIN reactions_by_author r ON r.user_id = a.id
UNION ALL
SELECT false, t.tag, t.post_count, 0, 0 FROM tags t
ORDER BY is_author DESC, post_count DESC, name;

-- Rank activity in the interval, including on publications from earlier periods.
-- name: DashboardPopular :many
WITH activity AS (
    SELECT m.post_id, m.views, m.reactions, m.favorites, 0 AS comments
    FROM analytics_post_minutes m
    WHERE m.minute_at >= sqlc.arg(start_time)::timestamptz AND m.minute_at < date_trunc('minute',sqlc.arg(end_time)::timestamptz,'UTC')
    UNION ALL
    SELECT c.post_id, 0, 0, 0, 1
    FROM comments c
    WHERE c.created_at >= sqlc.arg(start_time) AND c.created_at < sqlc.arg(end_time)
), popular AS (
    SELECT a.post_id, sum(a.views) AS views, sum(a.reactions) AS reactions,
           sum(a.favorites) AS favorites, sum(a.comments) AS comments,
           sum(a.views + a.reactions + a.favorites + a.comments) AS score
    FROM activity a
    GROUP BY a.post_id
    ORDER BY score DESC, a.post_id DESC LIMIT 5
)
SELECT p.id, p.title, a.views::bigint AS views, a.reactions::bigint AS reactions,
       a.favorites::bigint AS favorites, a.comments::bigint AS comments
FROM popular a JOIN posts p ON p.id=a.post_id
ORDER BY a.score DESC, a.post_id DESC;

-- DAU/WAU/MAU end at the same instant, regardless of the cohort selected.
-- Deduplicate a member's activity per UTC day before joining registrations.
-- name: DashboardAudience :one
WITH bounds AS (
    SELECT sqlc.arg(start_time)::timestamptz AS since,
           sqlc.arg(end_time)::timestamptz AS until_time,
           (sqlc.arg(end_time)::timestamptz AT TIME ZONE 'UTC')::date AS today,
           LEAST(sqlc.arg(start_time)::timestamptz,
                 date_trunc('day',sqlc.arg(end_time)::timestamptz,'UTC') - 29 * interval '24 hours') AS scan_start
), activity AS (
    SELECT v.user_id, v.batch_start_at AS instant, false AS posted, false AS commented
    FROM analytics_visit_batches v CROSS JOIN bounds b
    WHERE v.batch_start_at >= b.scan_start AND v.batch_start_at < b.until_time
          AND v.user_id IS NOT NULL AND v.active_duration_ms > 0
    UNION ALL
    SELECT p.user_id, p.created_at, true, false FROM posts p CROSS JOIN bounds b
    WHERE p.created_at >= b.scan_start AND p.created_at < b.until_time
    UNION ALL
    SELECT c.user_id, c.created_at, false, true FROM comments c CROSS JOIN bounds b
    WHERE c.created_at >= b.scan_start AND c.created_at < b.until_time
), daily AS (
    SELECT a.user_id, (a.instant AT TIME ZONE 'UTC')::date AS active_day,
           max(a.instant) AS latest, max(a.instant) FILTER (WHERE a.posted) AS latest_post, bool_or(a.commented) AS commented
    FROM activity a
    GROUP BY a.user_id, (a.instant AT TIME ZONE 'UTC')::date
), members AS (
    SELECT u.id, (u.created_at >= b.since AND u.created_at < b.until_time) AS registered,
           b.today - (u.created_at AT TIME ZONE 'UTC')::date AS age_days,
           b.today - max(d.active_day) AS days_inactive,
           max(d.latest) >= b.since AS active,
           COALESCE(max(d.latest_post) >= b.since,false) AS posted,
           COALESCE(bool_or(d.commented AND d.latest >= b.since),false) AS commented,
           max(d.latest_post) >= u.created_at AS converted,
           bool_or(d.active_day = (u.created_at AT TIME ZONE 'UTC')::date + 1) AS retained1,
           bool_or(d.active_day = (u.created_at AT TIME ZONE 'UTC')::date + 7) AS retained7,
           bool_or(d.active_day = (u.created_at AT TIME ZONE 'UTC')::date + 30) AS retained30
    FROM users u CROSS JOIN bounds b LEFT JOIN daily d ON d.user_id=u.id
    WHERE (u.created_at >= b.since AND u.created_at < b.until_time) OR d.user_id IS NOT NULL
    GROUP BY u.id, u.created_at, b.since, b.until_time, b.today
)
SELECT (SELECT s.since FROM analytics_tracking_start s WHERE s.feature='content')::timestamptz AS since,
       count(*) FILTER (WHERE m.days_inactive=0) AS dau,
       count(*) FILTER (WHERE m.days_inactive<7) AS wau,
       count(*) FILTER (WHERE m.days_inactive<30) AS mau,
       count(*) FILTER (WHERE m.active AND NOT m.posted AND NOT m.commented) AS readers,
       count(*) FILTER (WHERE m.posted OR m.commented) AS writers,
       count(*) FILTER (WHERE m.posted) AS post_authors,
       count(*) FILTER (WHERE m.commented) AS comment_authors,
       (SELECT count(DISTINCT r.user_id) FROM analytics_reacting_members r JOIN members m ON m.id=r.user_id AND m.active CROSS JOIN bounds b
        WHERE r.active_day >= (b.since AT TIME ZONE 'UTC')::date AND r.active_day <= b.today)::bigint AS reactors,
       count(*) FILTER (WHERE m.active AND m.age_days < 30) AS under_month,
       count(*) FILTER (WHERE m.active AND m.age_days BETWEEN 30 AND 364) AS under_year,
       count(*) FILTER (WHERE m.active AND m.age_days >= 365) AS over_year,
       count(*) FILTER (WHERE m.registered AND m.converted) AS converted,
       count(*) FILTER (WHERE m.registered AND m.age_days>1) AS eligible1,
       count(*) FILTER (WHERE m.registered AND m.age_days>1 AND m.retained1) AS returned1,
       count(*) FILTER (WHERE m.registered AND m.age_days>7) AS eligible7,
       count(*) FILTER (WHERE m.registered AND m.age_days>7 AND m.retained7) AS returned7,
       count(*) FILTER (WHERE m.registered AND m.age_days>30) AS eligible30,
       count(*) FILTER (WHERE m.registered AND m.age_days>30 AND m.retained30) AS returned30
FROM members m;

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
