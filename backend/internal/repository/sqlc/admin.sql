-- This lock is also the authorization boundary for writes. A concurrent
-- role change or logout cannot take effect halfway through a decision.
-- name: AdminAuthorize :one
SELECT u.role FROM sessions s JOIN users u ON u.id = s.user_id
WHERE s.session_id = $1 AND s.user_id = $2 AND s.expires_at > statement_timestamp()
    AND NOT EXISTS (SELECT 1 FROM active_restrictions a WHERE a.user_id = u.id AND a.action = 'ban')
FOR SHARE OF u, s;

-- name: AdminCounts :one
SELECT (SELECT count(*) FROM post_reports) AS pending,
       (SELECT count(*) FROM posts WHERE hidden_by_report_id IS NOT NULL) AS hidden,
       (SELECT count(*) FROM reviewed_reports) AS history,
       (SELECT count(*) FROM users) AS users;

-- name: AdminCategories :many
SELECT c.id, c.name, c.description, c.revision, count(p.id) AS post_count
FROM categories c LEFT JOIN posts p ON p.category_id = c.id
GROUP BY c.id ORDER BY (c.id = 0) DESC, c.sort_order, c.id;

-- name: AdminCategoryCreate :exec
INSERT INTO categories (name, description, sort_order)
VALUES ($1, $2, (SELECT COALESCE(max(sort_order), 0) + 1 FROM categories));

-- name: AdminCategoryUpdate :execrows
UPDATE categories SET name = $1, description = $2, revision = revision + 1
WHERE id = $3 AND id <> 0 AND revision = $4;

-- name: AdminCategoryDelete :execrows
DELETE FROM categories c WHERE c.id = $1 AND c.id <> 0 AND c.revision = $2
    AND NOT EXISTS (SELECT 1 FROM posts p WHERE p.category_id = c.id);

-- name: AdminCategoryOrder :exec
UPDATE categories c SET sort_order = pos - 1
FROM unnest(sqlc.arg(ids)::int[]) WITH ORDINALITY AS sorted(category_id, pos)
WHERE c.id = sorted.category_id AND c.id <> 0;

-- name: AdminReportPage :many
WITH reports AS (
    SELECT r.id, r.post_id, r.user_id, r.reason, r.created_at, NULL::int AS decision_id,
           r.created_at AS sort_at
    FROM post_reports r WHERE sqlc.arg(queue)::text = 'pending'
    UNION ALL
    SELECT r.id, d.post_id, r.user_id, r.reason, r.created_at, d.id AS decision_id,
           d.decided_at AS sort_at
    FROM reviewed_reports r JOIN report_decisions d ON d.id = r.decision_id
    WHERE sqlc.arg(queue)::text = 'history' OR (sqlc.arg(queue)::text = 'hidden'
        AND r.id = d.id AND d.action = 'hide' AND d.restored_at IS NULL)
), page AS (
    SELECT * FROM reports
    ORDER BY CASE WHEN sqlc.arg(queue)::text = 'pending' THEN sort_at END ASC,
             sort_at DESC, id ASC
    LIMIT sqlc.arg(page_size) OFFSET sqlc.arg(page_offset)
)
SELECT r.id::int AS id, r.post_id, p.title, p.content,
       (p.hidden_by_report_id IS NOT NULL)::boolean AS hidden,
       author.name AS author, author.id AS author_id, reporter.name AS reporter, r.reason, r.created_at,
       d.id AS decision_id, d.action, d.note, d.decided_at, actor.name AS decided_by,
       d.restored_at, d.restore_note, restorer.name AS restored_by
FROM page r JOIN posts p ON p.id = r.post_id
JOIN users author ON author.id = p.user_id JOIN users reporter ON reporter.id = r.user_id
LEFT JOIN report_decisions d ON d.id = r.decision_id
LEFT JOIN users actor ON actor.id = d.actor_id
LEFT JOIN users restorer ON restorer.id = d.restored_by
ORDER BY CASE WHEN sqlc.arg(queue)::text = 'pending' THEN r.sort_at END ASC,
         r.sort_at DESC, r.id ASC;

-- Lock the post before moving any reports. Comment, reaction, view and
-- report writers take a shared lock on this same row, then check visibility.
-- name: AdminLockReportedPost :one
SELECT p.id FROM posts p WHERE p.id = (SELECT r.post_id FROM post_reports r WHERE r.id = sqlc.arg(report_id)::int)
AND p.hidden_by_report_id IS NULL FOR UPDATE OF p;

-- name: AdminDecideReport :execrows
INSERT INTO report_decisions (id, post_id, action, actor_id, note)
SELECT r.id, r.post_id, sqlc.arg(action)::text, sqlc.arg(actor_id)::int, sqlc.arg(note)::text
FROM post_reports r WHERE r.id = sqlc.arg(report_id)::int AND r.post_id = sqlc.arg(post_id)::int;

-- name: AdminArchiveReports :execrows
WITH moved AS (
    DELETE FROM post_reports r
    WHERE r.post_id = sqlc.arg(post_id)::int AND (r.id = sqlc.arg(report_id)::int OR sqlc.arg(hide)::boolean)
    RETURNING r.id, r.user_id, r.reason, r.created_at
)
INSERT INTO reviewed_reports (id, decision_id, user_id, reason, created_at)
SELECT id, sqlc.arg(report_id)::int, user_id, reason, created_at FROM moved;

-- name: AdminHidePost :execrows
UPDATE posts SET hidden_by_report_id = sqlc.arg(report_id)::int
WHERE id = sqlc.arg(post_id)::int AND hidden_by_report_id IS NULL;

-- name: AdminRestorePost :execrows
UPDATE posts SET hidden_by_report_id = NULL WHERE hidden_by_report_id = sqlc.arg(report_id)::int;

-- name: AdminRecordRestore :execrows
UPDATE report_decisions SET restored_by = sqlc.arg(restored_by)::int, restore_note = sqlc.arg(restore_note)::text,
    restored_at = clock_timestamp()
WHERE id = sqlc.arg(id)::int AND action = 'hide' AND restored_at IS NULL;

-- name: AdminAccount :one
SELECT * FROM admin_accounts WHERE id = $1;

-- name: AdminAccountsSearch :many
-- Filter IDs before loading activity, counts and contact details.
WITH matches AS (
    SELECT u.id FROM users u
    WHERE (sqlc.arg(role_filter)::text = '' OR u.role = sqlc.arg(role_filter))
      AND (sqlc.arg(search)::text = ''
         OR u.id::text = ltrim(sqlc.arg(search), '#')
         OR strpos(lower(u.name COLLATE pg_unicode_fast), lower(sqlc.arg(search)::text COLLATE pg_unicode_fast)) > 0
         OR strpos(lower(u.display_name COLLATE pg_unicode_fast), lower(sqlc.arg(search)::text COLLATE pg_unicode_fast)) > 0
         OR strpos(lower(u.email COLLATE pg_unicode_fast), lower(sqlc.arg(search)::text COLLATE pg_unicode_fast)) > 0)
      AND (sqlc.arg(status_filter)::text = ''
         OR (sqlc.arg(status_filter) = 'active' AND NOT EXISTS (
             SELECT 1 FROM active_restrictions a WHERE a.user_id = u.id))
         OR EXISTS (SELECT 1 FROM active_restrictions a
                    WHERE a.user_id = u.id AND a.action = sqlc.arg(status_filter)))
), page AS (
    SELECT id FROM matches ORDER BY id DESC
    LIMIT sqlc.arg(page_size) OFFSET sqlc.arg(page_offset)
)
SELECT sqlc.embed(ac), (SELECT count(*) FROM matches) AS total
FROM page JOIN admin_accounts ac ON ac.id = page.id
ORDER BY ac.id DESC;

-- name: AdminActionPage :many
SELECT a.id, a.action, a.created_at, a.reason, a.expires_at, a.previous_role, a.new_role,
       a.ended_sessions, a.lifted_id, actor.id AS actor_id, actor.name AS actor,
       count(*) OVER () AS total
FROM account_actions a JOIN users actor ON actor.id = a.actor_id
WHERE a.user_id = sqlc.arg(user_id)::int
ORDER BY a.id DESC LIMIT sqlc.arg(page_size) OFFSET sqlc.arg(page_offset);

-- name: AdminLockTarget :one
SELECT role FROM users WHERE id = $1 AND role <> 'superAdmin' FOR UPDATE;

-- name: AdminChangeRole :exec
UPDATE users SET role = $2 WHERE id = $1 AND role <> 'superAdmin'
    AND $2::text IN ('member','moderator','rude');

-- name: AdminRevokeSessions :execrows
DELETE FROM sessions WHERE user_id = $1 AND expires_at > statement_timestamp();

-- name: AdminActionCreate :exec
INSERT INTO account_actions
(user_id, actor_id, action, reason, expires_at, previous_role, new_role, lifted_id, ended_sessions, notice_id)
VALUES (sqlc.arg(user_id), sqlc.arg(actor_id), sqlc.arg(action)::text, sqlc.arg(reason),
        statement_timestamp() + sqlc.narg(duration_minutes)::integer * interval '1 minute',
        sqlc.narg(previous_role), sqlc.narg(new_role), sqlc.narg(lifted_id), sqlc.arg(ended_sessions),
        CASE WHEN sqlc.arg(action) IN ('warn','mute','ban','unmute','unban')
             THEN nextval('forum_notifications_id_seq')::integer END);
