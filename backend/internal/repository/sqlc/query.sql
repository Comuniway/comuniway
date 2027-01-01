-- name: UserGet :one
SELECT *
FROM users
WHERE id = $1;

-- name: UserGetByNameOrEmail :many
SELECT name, email
FROM users
WHERE name = $1 OR email = $2;

-- name: UserCreate :one
INSERT INTO users (name, display_name, email, birth_date, policy_accepted_at)
VALUES (sqlc.arg(name), sqlc.arg(name), sqlc.arg(email), sqlc.narg(birth_date)::date,
        CASE WHEN sqlc.arg(policy)::boolean THEN CURRENT_TIMESTAMP END)
RETURNING *;

-- name: UserUpdate :one
UPDATE users
SET name = $1, display_name = CASE WHEN name = $1 THEN display_name ELSE $1 END, email = $2
WHERE id = $3
RETURNING *;

-- name: AuthCreate :exec
INSERT INTO auth_passwords (user_id, login, password_hash) VALUES ($1, $2, $3);
-- name: AuthUpdatePassword :exec
UPDATE auth_passwords SET password_hash = $2 WHERE user_id = $1;
-- name: AuthUpdateLogin :exec
UPDATE auth_passwords SET login = $2 WHERE user_id = $1;

-- name: AuthPassword :one
SELECT password_hash FROM auth_passwords WHERE user_id = $1;

-- name: AuthLockCredentials :one
SELECT a.password_hash, a.login, u.name FROM auth_passwords a JOIN users u ON u.id = a.user_id
WHERE a.user_id = $1 FOR UPDATE OF a;

-- name: AuthCreateSession :one
INSERT INTO sessions (session_id, user_id, remember_me, expires_at)
VALUES (sqlc.arg(session_id), sqlc.arg(user_id), sqlc.arg(remember_me),
        statement_timestamp() + sqlc.arg(ttl_seconds)::integer * interval '1 second')
RETURNING *;

-- name: AuthRotateSession :one
UPDATE sessions SET session_id = sqlc.arg(new_id)
WHERE session_id = sqlc.arg(old_id) AND user_id = sqlc.arg(user_id) AND expires_at > statement_timestamp()
RETURNING *;

-- name: AuthDeleteOtherSessions :exec
DELETE FROM sessions WHERE user_id = $1 AND session_id <> $2;

-- name: AuthCleanupExpired :execrows
DELETE FROM sessions WHERE session_id IN (
    SELECT session_id FROM sessions WHERE expires_at <= statement_timestamp()
    ORDER BY expires_at LIMIT 100 FOR UPDATE SKIP LOCKED
);

-- name: AuthGetUserAndPasswordHash :one
SELECT a.user_id, a.password_hash FROM auth_passwords a JOIN users u ON u.id = a.user_id
WHERE a.login = sqlc.arg(login)::text
   OR (strpos(sqlc.arg(login), '@') = 0 AND u.name = sqlc.arg(login))
ORDER BY (a.login = sqlc.arg(login)) DESC
LIMIT 1;
-- name: AuthDeleteSession :exec
DELETE FROM sessions WHERE session_id = $1;
-- name: AuthDeleteAllUserSessions :exec
DELETE FROM sessions WHERE user_id = $1;
-- name: AuthGetUserIDBySessionID :one
SELECT s.user_id FROM sessions s WHERE s.session_id = $1 AND s.expires_at > statement_timestamp()
    AND NOT EXISTS (SELECT 1 FROM active_restrictions a WHERE a.user_id = s.user_id AND a.action = 'ban');

-- name: RecordLogin :exec
INSERT INTO account_logins (user_id, last_login) VALUES ($1, statement_timestamp())
ON CONFLICT (user_id) DO UPDATE SET last_login = EXCLUDED.last_login;

-- name: AccountRestriction :one
SELECT id, action, reason, expires_at FROM active_restrictions
WHERE user_id = $1 AND (action = 'ban' OR sqlc.arg(publishing)::boolean)
ORDER BY (action = 'ban') DESC LIMIT 1;

-- name: LockPublisher :one
SELECT id FROM users WHERE id = $1 FOR SHARE;

-- Acquire this lock before checking the parent in a fresh snapshot. Closing
-- a discussion and hiding/restoring individual comments use the same lock.
-- name: CommentThread :one
SELECT locked FROM posts WHERE id = $1 AND hidden_by_report_id IS NULL FOR SHARE;

-- name: CommentCreate :one
INSERT INTO comments (post_id, user_id, content, parent_id)
SELECT p.id, sqlc.arg(user_id)::int, sqlc.arg(content)::text, sqlc.narg(parent_id)::int
FROM visible_posts p WHERE p.id = sqlc.arg(post_id)::int AND NOT p.locked AND (sqlc.narg(parent_id)::int IS NULL
    OR EXISTS (SELECT 1 FROM visible_comments c WHERE c.id = sqlc.narg(parent_id) AND c.post_id = p.id)) FOR SHARE OF p
RETURNING id, parent_id, post_id, user_id, content, created_at, updated_at;
-- name: CommentListByPostId :many
SELECT c.id, c.parent_id, c.post_id, c.user_id, c.content, c.created_at, c.updated_at,
       u.name AS username, u.display_name, u.avatar_url, u.rank, u.role
FROM visible_comments c JOIN users u ON u.id = c.user_id
WHERE c.post_id = $1 ORDER BY c.created_at DESC, c.id DESC;

-- name: PostCreate :one
INSERT INTO posts (uuid, category_id, type, title, content, user_id, files)
SELECT sqlc.arg(uuid)::uuid, c.id, sqlc.arg(type)::text, sqlc.arg(title)::text,
       sqlc.arg(content)::text, sqlc.arg(user_id)::int, sqlc.arg(files)::jsonb
FROM categories c
WHERE c.name = sqlc.arg(category)
  AND (sqlc.narg(expected_category_id)::int IS NULL OR c.id = sqlc.narg(expected_category_id))
FOR KEY SHARE
RETURNING id, uuid, category_id, type, title, content, user_id, seo_meta, files, created_at, updated_at;
-- name: PostGetById :one
SELECT p.id, p.uuid, p.pinned, p.locked, COALESCE(c.name, 'default')::text AS category, p.type, p.title,
       p.content, p.user_id, p.seo_meta, p.files, p.created_at, p.updated_at
FROM visible_posts p
LEFT JOIN categories c ON c.id = p.category_id
WHERE p.id = $1;
-- name: PostPage :many
SELECT p.id, p.uuid, p.pinned, p.locked, p.type, p.title, p.seo_meta, p.files, p.created_at, p.updated_at,
       COALESCE(c.name, 'default')::text AS category, u.id AS user_id, u.name AS username, u.display_name, u.avatar_url, u.rank, u.role,
       COALESCE(e.comments_count, 0)::int AS comments_count,
       COALESCE(e.likes_count, 0)::int AS likes_count,
       COALESCE(e.views_count, 0)::int AS views_count,
       (l.post_id IS NOT NULL)::boolean AS liked,
       (f.post_id IS NOT NULL)::boolean AS favorited,
       ARRAY(SELECT t.tag FROM post_tags t WHERE t.post_id = p.id ORDER BY t.tag)::text[] AS tags
FROM visible_posts p
LEFT JOIN categories c ON c.id = p.category_id
JOIN users u ON u.id = p.user_id
LEFT JOIN posts_extras e ON e.post_id = p.id
LEFT JOIN post_likes l ON l.post_id = p.id AND l.user_id = sqlc.arg(viewer_id)::int
LEFT JOIN post_favorites f ON f.post_id = p.id AND f.user_id = sqlc.arg(viewer_id)::int
WHERE (sqlc.arg(category)::text = '' OR COALESCE(c.name, 'default') = sqlc.arg(category))
  AND (NOT sqlc.arg(favorites)::boolean OR f.post_id IS NOT NULL)
  AND (sqlc.arg(author_id)::int = 0 OR p.user_id = sqlc.arg(author_id))
  AND (sqlc.arg(search)::text = '' OR strpos(lower(p.title), lower(sqlc.arg(search))) > 0
       OR strpos(lower(p.content), lower(sqlc.arg(search))) > 0
       OR EXISTS (SELECT 1 FROM post_tags st WHERE st.post_id = p.id AND strpos(lower(st.tag), lower(sqlc.arg(search))) > 0))
  AND (sqlc.arg(post_type)::text = '' OR p.type = sqlc.arg(post_type))
  AND (NOT sqlc.arg(without_comments)::boolean OR COALESCE(e.comments_count, 0) = 0)
  AND (sqlc.arg(period_days)::int = 0 OR p.created_at >= CURRENT_TIMESTAMP - sqlc.arg(period_days)::int * INTERVAL '1 day')
  AND (COALESCE(cardinality(sqlc.arg(tags)::text[]), 0) = 0 OR p.id IN (
      SELECT t.post_id FROM post_tags t
      WHERE t.tag = ANY(sqlc.arg(tags)::text[])
      GROUP BY t.post_id HAVING COUNT(*) = cardinality(sqlc.arg(tags)::text[])
  ))
  AND (sqlc.arg(before_id)::int = 0 OR (sqlc.arg(pins)::boolean AND p.pinned, p.id) <
      (sqlc.arg(pins)::boolean AND COALESCE((SELECT v.pinned FROM visible_posts v WHERE v.id = sqlc.arg(before_id)),false), sqlc.arg(before_id)::int))
  AND (sqlc.arg(after_id)::int = 0 OR (sqlc.arg(pins)::boolean AND p.pinned, p.id) >
      (sqlc.arg(pins)::boolean AND COALESCE((SELECT v.pinned FROM visible_posts v WHERE v.id = sqlc.arg(after_id)),false), sqlc.arg(after_id)::int))
-- For an after cursor, select the closest newer posts, not the newest overall.
ORDER BY CASE WHEN sqlc.arg(pins)::boolean AND sqlc.arg(after_id)::int > 0 THEN p.pinned END ASC,
         CASE WHEN sqlc.arg(pins)::boolean AND sqlc.arg(after_id)::int = 0 THEN p.pinned END DESC,
         CASE WHEN sqlc.arg(favorites)::boolean AND sqlc.arg(sort_by)::text = '' THEN f.created_at END DESC,
         CASE WHEN sqlc.arg(sort_by)::text = 'likes' THEN COALESCE(e.likes_count, 0) END DESC,
         CASE WHEN sqlc.arg(sort_by)::text = 'views' THEN COALESCE(e.views_count, 0) END DESC,
         CASE WHEN sqlc.arg(sort_by)::text = 'popular'
              THEN COALESCE(e.likes_count, 0)::bigint + COALESCE(e.comments_count, 0) END DESC,
         CASE WHEN sqlc.arg(sort_by)::text = 'last_activity'
              THEN GREATEST(p.created_at, p.updated_at,
                   (SELECT MAX(cm.created_at) FROM visible_comments cm WHERE cm.post_id = p.id)) END DESC,
         CASE WHEN sqlc.arg(sort_by)::text = 'oldest' THEN p.id END ASC,
         CASE WHEN sqlc.arg(after_id)::int > 0 THEN p.id END ASC, p.id DESC
LIMIT sqlc.arg(page_size) OFFSET sqlc.arg(page_offset);

-- name: PostPageTotals :one
SELECT COUNT(*) AS total,
       COALESCE(MIN(p.id) FILTER (WHERE NOT (sqlc.arg(pins)::boolean AND p.pinned)), MIN(p.id), 0)::int AS oldest,
       COALESCE(MAX(p.id) FILTER (WHERE sqlc.arg(pins)::boolean AND p.pinned), MAX(p.id), 0)::int AS newest
FROM visible_posts p
LEFT JOIN categories c ON c.id = p.category_id
JOIN users u ON u.id = p.user_id
LEFT JOIN posts_extras e ON e.post_id = p.id
LEFT JOIN post_favorites f ON f.post_id = p.id AND f.user_id = sqlc.arg(viewer_id)::int
WHERE (sqlc.arg(category)::text = '' OR COALESCE(c.name, 'default') = sqlc.arg(category))
  AND (NOT sqlc.arg(favorites)::boolean OR f.post_id IS NOT NULL)
  AND (sqlc.arg(author_id)::int = 0 OR p.user_id = sqlc.arg(author_id))
  AND (sqlc.arg(search)::text = '' OR strpos(lower(p.title), lower(sqlc.arg(search))) > 0
       OR strpos(lower(p.content), lower(sqlc.arg(search))) > 0
       OR EXISTS (SELECT 1 FROM post_tags st WHERE st.post_id = p.id AND strpos(lower(st.tag), lower(sqlc.arg(search))) > 0))
  AND (sqlc.arg(post_type)::text = '' OR p.type = sqlc.arg(post_type))
  AND (NOT sqlc.arg(without_comments)::boolean OR COALESCE(e.comments_count, 0) = 0)
  AND (sqlc.arg(period_days)::int = 0 OR p.created_at >= CURRENT_TIMESTAMP - sqlc.arg(period_days)::int * INTERVAL '1 day')
  AND (COALESCE(cardinality(sqlc.arg(tags)::text[]), 0) = 0 OR p.id IN (
      SELECT t.post_id FROM post_tags t
      WHERE t.tag = ANY(sqlc.arg(tags)::text[])
      GROUP BY t.post_id HAVING COUNT(*) = cardinality(sqlc.arg(tags)::text[])
  ));

-- name: ForumTotals :one
SELECT (SELECT COUNT(*) FROM users) AS user_count,
       (SELECT COUNT(*) FROM visible_comments) AS comment_count,
       COUNT(*) AS post_count,
       COUNT(*) FILTER (WHERE created_at >= CURRENT_TIMESTAMP - INTERVAL '7 days') AS posts_last_week
FROM visible_posts;

-- name: ForumCategories :many
SELECT c.id, c.name, c.description, COUNT(p.id) AS post_count,
       COALESCE(SUM(e.comments_count), 0)::bigint AS comment_count
FROM categories c
LEFT JOIN visible_posts p ON p.category_id = c.id
LEFT JOIN posts_extras e ON e.post_id = p.id
GROUP BY c.id, c.name
ORDER BY post_count DESC, comment_count DESC, c.sort_order, c.id
LIMIT 4;

-- name: ForumNewUsers :many
SELECT id, name, display_name, avatar_url FROM users
ORDER BY created_at DESC NULLS LAST, id DESC LIMIT 5;

-- name: ForumActiveUsers :many
WITH contributions AS (
    SELECT user_id FROM visible_posts WHERE created_at >= CURRENT_TIMESTAMP - INTERVAL '30 days'
    UNION ALL
    SELECT user_id FROM visible_comments WHERE created_at >= CURRENT_TIMESTAMP - INTERVAL '30 days'
)
SELECT u.id, u.name, u.display_name, u.avatar_url, COUNT(*) AS contribution_count
FROM contributions a
JOIN users u ON u.id = a.user_id
GROUP BY u.id, u.name, u.display_name, u.avatar_url
ORDER BY contribution_count DESC, u.id
LIMIT 4;
-- name: PostDeleteById :exec
DELETE FROM posts WHERE id = $1;

-- name: PostStats :one
SELECT COALESCE(e.comments_count, 0)::int AS comments_count,
       COALESCE(e.likes_count, 0)::int AS likes_count,
       COALESCE(e.views_count, 0)::int AS views_count,
       (l.post_id IS NOT NULL)::boolean AS liked,
       (f.post_id IS NOT NULL)::boolean AS favorited
FROM visible_posts p
LEFT JOIN posts_extras e ON e.post_id = p.id
LEFT JOIN post_likes l ON l.post_id = p.id AND l.user_id = sqlc.arg(viewer_id)::int
LEFT JOIN post_favorites f ON f.post_id = p.id AND f.user_id = sqlc.arg(viewer_id)::int
WHERE p.id = sqlc.arg(post_id)::int;

-- name: PostLockForReaction :one
SELECT id FROM visible_posts WHERE id = $1 FOR SHARE;

-- name: PostLikeAdd :exec
INSERT INTO post_likes (post_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING;

-- name: PostLikeRemove :exec
DELETE FROM post_likes WHERE post_id = $1 AND user_id = $2;

-- name: PostFavoriteAdd :exec
INSERT INTO post_favorites (post_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING;

-- name: PostFavoriteRemove :exec
DELETE FROM post_favorites WHERE post_id = $1 AND user_id = $2;

-- name: PostTagCounts :many
SELECT t.tag, COUNT(*) AS post_count
FROM post_tags t
JOIN visible_posts p ON p.id = t.post_id
JOIN users u ON u.id = p.user_id
LEFT JOIN categories c ON c.id = p.category_id
LEFT JOIN post_favorites f ON f.post_id = p.id AND f.user_id = sqlc.arg(viewer_id)::int
WHERE (sqlc.arg(category)::text = '' OR COALESCE(c.name, 'default') = sqlc.arg(category))
  AND (NOT sqlc.arg(favorites)::boolean OR f.post_id IS NOT NULL)
  AND (sqlc.arg(author_id)::int = 0 OR p.user_id = sqlc.arg(author_id))
  AND (sqlc.arg(search)::text = '' OR strpos(lower(p.title), lower(sqlc.arg(search))) > 0
       OR strpos(lower(p.content), lower(sqlc.arg(search))) > 0
       OR EXISTS (SELECT 1 FROM post_tags st WHERE st.post_id = p.id AND strpos(lower(st.tag), lower(sqlc.arg(search))) > 0))
  AND (sqlc.arg(post_type)::text = '' OR p.type = sqlc.arg(post_type))
GROUP BY t.tag
ORDER BY post_count DESC, t.tag;

-- name: MyPostStats :one
SELECT COUNT(*) AS posts_count,
       COALESCE(SUM(e.likes_count), 0)::bigint AS likes_received,
       (SELECT COUNT(*) FROM post_likes r JOIN visible_posts v ON v.id = r.post_id WHERE r.user_id = sqlc.arg(user_id)::int) AS likes_given,
       (SELECT COUNT(*) FROM post_favorites r JOIN visible_posts v ON v.id = r.post_id WHERE r.user_id = sqlc.arg(user_id)::int) AS favorites_count
FROM visible_posts p
LEFT JOIN posts_extras e ON e.post_id = p.id
WHERE p.user_id = sqlc.arg(user_id)::int;

-- name: PostTags :many
SELECT tag FROM visible_tags WHERE post_id = $1;

-- name: GetAllCategories :many
SELECT * FROM categories ORDER BY (id = 0) DESC, sort_order, id;
-- name: GetCategoriesByIDList :many
SELECT id, name FROM categories WHERE id = ANY($1::bigint[]);
-- name: GetCategoryByID :one
SELECT id, name FROM categories WHERE id = $1;
-- name: GetCategoryByName :one
SELECT id, name FROM categories WHERE name = $1;

-- name: PostTagInsert :exec
INSERT INTO post_tags (post_id, tag) VALUES ($1, $2) ON CONFLICT DO NOTHING;

-- name: MemberGet :one
SELECT * FROM forum_members WHERE id = $1;

-- name: MemberCount :one
SELECT COUNT(*) FROM users u
WHERE sqlc.arg(search)::text = '' OR strpos(lower(u.name), lower(sqlc.arg(search))) > 0
    OR strpos(lower(u.display_name), lower(sqlc.arg(search))) > 0;

-- name: MemberPage :many
SELECT * FROM forum_members u
WHERE sqlc.arg(search)::text = '' OR strpos(lower(u.name), lower(sqlc.arg(search))) > 0
    OR strpos(lower(u.display_name), lower(sqlc.arg(search))) > 0
ORDER BY CASE WHEN sqlc.arg(active)::boolean THEN contributions END DESC,
         CASE WHEN sqlc.arg(active)::boolean THEN u.id END ASC, u.created_at DESC NULLS LAST, u.id DESC
LIMIT sqlc.arg(page_size) OFFSET sqlc.arg(page_offset);

-- name: UpdateProfile :execrows
UPDATE users SET display_name = sqlc.arg(display_name), description = sqlc.arg(description),
    city = sqlc.arg(city), country = sqlc.arg(country), website = sqlc.arg(website),
    avatar_url = NULLIF(sqlc.arg(avatar_url)::text, ''), banner_url = sqlc.arg(banner_url),
    birth_date = CASE WHEN sqlc.arg(change_birth_date)::boolean THEN sqlc.narg(birth_date)::date ELSE birth_date END,
    updated_at = CURRENT_TIMESTAMP
WHERE id = sqlc.arg(user_id);

-- name: GetPostDraft :one
SELECT revision, draft FROM post_drafts WHERE user_id = $1;

-- name: SavePostDraft :one
INSERT INTO post_drafts (user_id, revision, draft)
SELECT sqlc.arg(user_id)::int, 1, sqlc.narg(draft)::jsonb
WHERE sqlc.arg(expected_revision)::int = 0 OR EXISTS (
    SELECT 1 FROM post_drafts d WHERE d.user_id = sqlc.arg(user_id) AND d.revision = sqlc.arg(expected_revision)
)
ON CONFLICT (user_id) DO UPDATE SET revision = post_drafts.revision + 1,
    draft = EXCLUDED.draft, updated_at = CURRENT_TIMESTAMP
WHERE post_drafts.revision = sqlc.arg(expected_revision)
RETURNING revision;

-- name: MyCommentCount :one
SELECT COUNT(*) FROM visible_comments c JOIN visible_posts p ON p.id = c.post_id WHERE c.user_id = $1;

-- name: MyCommentPage :many
SELECT c.id, c.post_id, c.content, c.created_at, p.title,
       COALESCE(cat.name, 'default')::text AS category,
       COALESCE(e.views_count, 0)::int AS views_count,
       COALESCE(e.comments_count, 0)::int AS comments_count
FROM visible_comments c JOIN visible_posts p ON p.id = c.post_id
LEFT JOIN categories cat ON cat.id = p.category_id
LEFT JOIN posts_extras e ON e.post_id = p.id
WHERE c.user_id = sqlc.arg(user_id)::int
ORDER BY c.created_at DESC, c.id DESC
LIMIT sqlc.arg(page_size) OFFSET sqlc.arg(page_offset);

-- name: NotificationTotals :one
SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE read_at IS NULL) AS unread
FROM user_inbox WHERE recipient_id = $1;

-- name: NotificationUnread :one
SELECT COUNT(*) FROM user_inbox WHERE recipient_id = $1 AND read_at IS NULL;

-- name: NotificationPage :many
SELECT n.id, n.kind, n.created_at, (n.read_at IS NOT NULL)::boolean AS is_read,
       COALESCE(p.id,0)::int AS post_id, COALESCE(p.title,'')::text AS title, n.comment_id,
       COALESCE(n.reason,LEFT(c.content, 300),'')::text AS excerpt, n.expires_at,
       u.id AS actor_id, u.name AS username, u.display_name, u.avatar_url, u.rank, u.role
FROM user_inbox n
JOIN users u ON u.id = n.actor_id LEFT JOIN visible_posts p ON p.id = n.post_id
LEFT JOIN visible_comments c ON c.id = n.comment_id
WHERE n.recipient_id = sqlc.arg(user_id)::int
ORDER BY n.id DESC
LIMIT sqlc.arg(page_size) OFFSET sqlc.arg(page_offset);

-- name: ReadNotifications :exec
WITH system_notices AS (
    UPDATE moderation_notices SET read_at = CURRENT_TIMESTAMP
    WHERE user_id = sqlc.arg(user_id)::int AND read_at IS NULL
      AND (id = sqlc.arg(notification_id)::int OR (sqlc.arg(through)::boolean AND id < sqlc.arg(notification_id)))
), notices AS (
    UPDATE account_actions SET read_at = CURRENT_TIMESTAMP
    WHERE user_id = sqlc.arg(user_id)::int AND read_at IS NULL AND notice_id IS NOT NULL
      AND (notice_id = sqlc.arg(notification_id)::int OR (sqlc.arg(through)::boolean AND notice_id < sqlc.arg(notification_id)))
)
UPDATE forum_notifications SET read_at = CURRENT_TIMESTAMP
WHERE recipient_id = sqlc.arg(user_id)::int AND read_at IS NULL
  AND id IN (SELECT id FROM visible_notifications)
  AND (id = sqlc.arg(notification_id)::int OR (sqlc.arg(through)::boolean AND id < sqlc.arg(notification_id)));

-- name: ViewPost :one
INSERT INTO posts_extras (post_id, views_count)
SELECT id, 1 FROM visible_posts WHERE id = $1 FOR SHARE
ON CONFLICT (post_id) DO UPDATE SET views_count = posts_extras.views_count + 1
RETURNING views_count;

-- name: ReportPost :one
INSERT INTO post_reports (post_id, user_id, reason)
SELECT id, sqlc.arg(user_id)::int, sqlc.arg(reason)::text FROM visible_posts WHERE id = sqlc.arg(post_id)::int FOR SHARE
ON CONFLICT (post_id, user_id) DO UPDATE
SET reason = EXCLUDED.reason,
    id = CASE WHEN post_reports.reason = EXCLUDED.reason THEN post_reports.id ELSE EXCLUDED.id END,
    created_at = CASE WHEN post_reports.reason = EXCLUDED.reason THEN post_reports.created_at ELSE CURRENT_TIMESTAMP END
RETURNING post_id;

-- name: AnalyticsVisitBatchInsert :exec
INSERT INTO analytics_visit_batches (
    user_id, client_batch_id, active_duration_ms, visible_duration_ms,
    is_mobile, had_compose_activity, had_read_activity, batch_start_at, batch_end_at,
    session_id, visitor_id, device, source, referrer_domain, utm_source, utm_medium, utm_campaign
) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)
ON CONFLICT (client_batch_id) DO NOTHING;

-- name: AnalyticsAvgDurations :one
WITH visits AS (
    SELECT session_id,
           LEAST(sum(active_duration_ms), extract(epoch FROM max(batch_end_at)-min(batch_start_at))*1000) AS active_duration_ms,
           LEAST(sum(visible_duration_ms), extract(epoch FROM max(batch_end_at)-min(batch_start_at))*1000) AS visible_duration_ms
    FROM analytics_visit_batches WHERE session_id IS NOT NULL GROUP BY session_id
)
SELECT
    COALESCE(AVG(active_duration_ms), 0)::double precision AS avg_active_ms,
    COALESCE(AVG(visible_duration_ms), 0)::double precision AS avg_visible_ms,
    COALESCE(MAX(active_duration_ms), 0)::bigint AS max_active_ms
FROM visits;

-- name: AnalyticsConnectionDensity :one
SELECT
    COALESCE(
        (SELECT COUNT(*)::double precision FROM visible_comments) / NULLIF((
        SELECT COUNT(*)::double precision FROM (
            SELECT user_id FROM visible_comments
            UNION
            SELECT user_id FROM visible_posts
        ) AS u
    ), 0.0),
    0.0
    )::double precision AS density;

-- name: AnalyticsDropoffPercent :one
WITH user_stats AS (
    SELECT user_id,
           COUNT(*) AS post_count,
           MAX(created_at) AS last_post_at
    FROM visible_comments
    GROUP BY user_id
),
eligible AS (
    SELECT * FROM user_stats WHERE post_count >= sqlc.arg(threshold_n)::int
)
SELECT
    CASE WHEN COUNT(*) = 0 THEN 0::float8
    ELSE 100.0 * COUNT(*) FILTER (
        WHERE last_post_at < NOW() - (sqlc.arg(inactive_days)::int * INTERVAL '1 day')
    )::float8 / COUNT(*)::float8
    END::float8 AS churn_percent
FROM eligible;

-- name: AnalyticsMobileSessionShares :one
WITH visits AS (
    SELECT session_id, bool_or(is_mobile) AS is_mobile,
           bool_or(had_read_activity) AS had_read_activity,
           bool_or(had_compose_activity) AS had_compose_activity
    FROM analytics_visit_batches WHERE session_id IS NOT NULL GROUP BY session_id
)
SELECT
    CASE WHEN COUNT(*) FILTER (WHERE had_read_activity) = 0 THEN 0::float8
    ELSE 100.0 * COUNT(*) FILTER (WHERE had_read_activity AND is_mobile)::float8
         / COUNT(*) FILTER (WHERE had_read_activity)::float8
    END::float8 AS pct_mobile_readers,
    CASE WHEN COUNT(*) FILTER (WHERE had_compose_activity) = 0 THEN 0::float8
    ELSE 100.0 * COUNT(*) FILTER (WHERE had_compose_activity AND is_mobile)::float8
         / COUNT(*) FILTER (WHERE had_compose_activity)::float8
    END::float8 AS pct_mobile_writers,
    CASE WHEN COUNT(*) = 0 THEN 0::float8
    ELSE 100.0 * COUNT(*) FILTER (WHERE is_mobile)::float8 / COUNT(*)::float8
    END::float8 AS pct_mobile_sessions
FROM visits;

-- name: AnalyticsMobileUserPercent :one
WITH u AS (
    SELECT user_id, BOOL_OR(is_mobile) AS used_mobile
    FROM analytics_visit_batches
    WHERE user_id IS NOT NULL
    GROUP BY user_id
)
SELECT
    CASE WHEN COUNT(*) = 0 THEN 0::float8
    ELSE 100.0 * COUNT(*) FILTER (WHERE used_mobile)::float8 / COUNT(*)::float8
    END::float8 AS pct_users_with_mobile
FROM u;

-- name: AnalyticsActivityHourDistribution :many
WITH visits AS (
    SELECT min(batch_start_at) AS batch_start_at
    FROM analytics_visit_batches WHERE session_id IS NOT NULL GROUP BY session_id
), hourly AS (
    SELECT EXTRACT(HOUR FROM batch_start_at AT TIME ZONE 'UTC')::int AS hr, COUNT(*) AS cnt
    FROM visits
    GROUP BY 1
),
tot AS (SELECT COALESCE(SUM(cnt), 0)::float8 AS total FROM hourly)
SELECT hourly.hr AS hour_utc,
       CASE WHEN tot.total = 0 THEN 0::float8
       ELSE 100.0 * hourly.cnt::float8 / tot.total END::float8 AS share_percent
FROM hourly CROSS JOIN tot
ORDER BY hourly.hr;

-- name: AnalyticsTopTag :one
SELECT tag, COUNT(*)::bigint AS usage_count
FROM visible_tags
GROUP BY tag
ORDER BY usage_count DESC, tag ASC
LIMIT 1;

-- name: AnalyticsTopPostInRange :one
SELECT t.id, t.title, COUNT(c.id)::bigint AS reply_count_in_range
FROM visible_posts t
LEFT JOIN visible_comments c ON c.post_id = t.id
    AND c.created_at >= sqlc.arg(start_at)
    AND c.created_at < sqlc.arg(end_at)
GROUP BY t.id, t.title
ORDER BY reply_count_in_range DESC, t.id ASC
LIMIT 1;

-- name: AnalyticsTopUsersByComments :many
SELECT u.id, u.name, COUNT(c.id)::bigint AS comment_count
FROM users u
JOIN visible_comments c ON u.id = c.user_id
GROUP BY u.id, u.name
ORDER BY comment_count DESC, u.id ASC
LIMIT 10;

-- name: AnalyticsPopularTagsByPostCount :many
SELECT tag, COUNT(*)::bigint AS post_count
FROM visible_tags
GROUP BY tag
ORDER BY post_count DESC, tag ASC;

-- name: AnalyticsCommentsActivityByDay :many
SELECT DATE(created_at) AS day, COUNT(*)::bigint AS comments_count
FROM visible_comments
GROUP BY day
ORDER BY day;

-- name: AnalyticsTopUsersByPosts :many
SELECT u.id, u.name, COUNT(t.id)::bigint AS post_count
FROM users u
JOIN visible_posts t ON u.id = t.user_id
GROUP BY u.id, u.name
ORDER BY post_count DESC, u.id ASC;

-- name: AnalyticsUsersWithCommentsButNoPosts :many
SELECT u.id, u.name, COUNT(c.id)::bigint AS comment_count
FROM users u
JOIN visible_comments c ON u.id = c.user_id
LEFT JOIN visible_posts t ON u.id = t.user_id
WHERE t.id IS NULL
GROUP BY u.id, u.name
ORDER BY comment_count DESC, u.id ASC;

-- name: ReportComment :one
INSERT INTO post_reports (comment_id, user_id, reason)
SELECT c.id, sqlc.arg(user_id)::int, sqlc.arg(reason)::text FROM comments c JOIN posts p ON p.id = c.post_id
WHERE c.id = sqlc.arg(comment_id)::int AND c.hidden_by_report_id IS NULL AND p.hidden_by_report_id IS NULL
    AND c.user_id <> sqlc.arg(user_id)::int FOR SHARE OF p,c
ON CONFLICT (comment_id, user_id) DO UPDATE
SET reason = EXCLUDED.reason,
    id = CASE WHEN post_reports.reason = EXCLUDED.reason THEN post_reports.id ELSE EXCLUDED.id END,
    created_at = CASE WHEN post_reports.reason = EXCLUDED.reason THEN post_reports.created_at ELSE CURRENT_TIMESTAMP END
RETURNING id;

-- Capture only public profile fields at submission. Do not copy contact or
-- authentication details. A changed snapshot invalidates an older decision.
-- name: ReportProfile :one
INSERT INTO post_reports (profile_id, user_id, reason, profile_snapshot)
SELECT u.id, sqlc.arg(user_id)::int, sqlc.arg(reason)::text,
       concat_ws(E'\n', u.display_name, nullif(u.description,''), nullif(u.website,''),
                 nullif(u.country,''), nullif(u.city,''), nullif(u.avatar_url,''), nullif(u.banner_url,''))
FROM users u WHERE u.id = sqlc.arg(profile_id)::int AND u.id <> sqlc.arg(user_id)::int FOR SHARE
ON CONFLICT (profile_id, user_id) DO UPDATE
SET reason = EXCLUDED.reason, profile_snapshot = EXCLUDED.profile_snapshot,
    id = CASE WHEN (post_reports.reason, post_reports.profile_snapshot) = (EXCLUDED.reason, EXCLUDED.profile_snapshot)
              THEN post_reports.id ELSE EXCLUDED.id END,
    created_at = CASE WHEN (post_reports.reason, post_reports.profile_snapshot) = (EXCLUDED.reason, EXCLUDED.profile_snapshot)
              THEN post_reports.created_at ELSE CURRENT_TIMESTAMP END
RETURNING id;
