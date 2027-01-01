-- This lock is also the authorization boundary for writes. A concurrent
-- role change or logout cannot take effect halfway through a decision.
-- name: AdminAuthorize :one
SELECT u.role FROM sessions s JOIN users u ON u.id = s.user_id
WHERE s.session_id = $1 AND s.user_id = $2 AND s.expires_at > statement_timestamp()
    AND NOT EXISTS (SELECT 1 FROM active_restrictions a WHERE a.user_id = u.id AND a.action = 'ban')
FOR SHARE OF u, s;

-- name: AdminCounts :one
SELECT (SELECT count(*) FROM post_reports) AS pending,
       (SELECT count(*) FROM report_decisions WHERE action = 'hide' AND restored_at IS NULL) AS hidden,
       (SELECT count(*) FROM reviewed_reports) AS history,
       (SELECT count(*) FROM users) AS users,
       (SELECT count(*) FROM moderation_signals WHERE status = 'pending') AS automod_pending,
       (SELECT count(*) FROM appeals WHERE resolved_at IS NULL) AS appeals_pending;

-- name: AdminCategories :many
SELECT c.id, c.name, c.description, c.revision, count(p.id) AS post_count
FROM categories c LEFT JOIN posts p ON p.category_id = c.id
GROUP BY c.id ORDER BY (c.id = 0) DESC, c.sort_order, c.id;

-- name: AdminCategoryCreate :one
INSERT INTO categories (name, description, sort_order)
VALUES ($1, $2, (SELECT COALESCE(max(sort_order), 0) + 1 FROM categories)) RETURNING id;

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
WITH page AS (
    SELECT r.* FROM admin_queue_items r
    WHERE (sqlc.arg(source_id)::int=0 OR r.id=sqlc.arg(source_id)) AND (
       (sqlc.arg(queue)::text = 'pending' AND r.decision_id IS NULL)
       OR (sqlc.arg(queue)::text = 'history' AND r.decision_id IS NOT NULL AND r.reporter_id IS NOT NULL)
       OR (sqlc.arg(queue)::text = 'hidden' AND r.id = r.decision_id AND EXISTS (
           SELECT 1 FROM report_decisions h WHERE h.id = r.id AND h.action = 'hide' AND h.restored_at IS NULL)))
    ORDER BY CASE WHEN sqlc.arg(queue)::text = 'pending' THEN r.sort_at END ASC,
             r.sort_at DESC, r.id ASC
    LIMIT sqlc.arg(page_size) OFFSET sqlc.arg(page_offset)
)
SELECT r.id::int AS id, COALESCE(r.post_id,0)::int AS post_id, COALESCE(r.comment_id,0)::int AS comment_id,
       CASE WHEN ml.id IS NOT NULL THEN media_label(ml.kind,ml.subject_id)::text ELSE COALESCE(p.title,author.display_name)::text END AS title,
       COALESCE(ma.id,0)::int AS media_id,COALESCE(ml.id,0)::int AS media_link_id,
       (ml.detached_at IS NOT NULL OR mp.hidden_by_report_id IS NOT NULL)::boolean AS media_changed,
       COALESCE(r.profile_snapshot, c.content, p.content, '')::text AS content,
       COALESCE(parent.content, '')::text AS parent_content,
       (CASE WHEN ml.id IS NOT NULL THEN EXISTS (SELECT 1 FROM report_decisions x WHERE x.media_link_id=ml.id AND x.action='hide' AND x.restored_at IS NULL)
             WHEN r.comment_id IS NOT NULL THEN c.hidden_by_report_id IS NOT NULL
             ELSE p.hidden_by_report_id IS NOT NULL END)::boolean AS hidden,
       (p.hidden_by_report_id IS NOT NULL)::boolean AS post_hidden,
       author.name AS author, author.id AS author_id, COALESCE(reporter.name,'')::text AS reporter, r.reason::text AS reason, r.created_at,
       COALESCE(d.batch_id,0)::int AS batch_id,
       d.id AS decision_id, d.action, d.note, d.decided_at, actor.name AS decided_by,
       d.restored_at, d.restore_note, restorer.name AS restored_by, sanction.action AS sanction
FROM page r LEFT JOIN posts p ON p.id = r.post_id
LEFT JOIN media_links ml ON ml.id=r.media_link_id
LEFT JOIN posts mp ON ml.kind='post' AND mp.id=ml.subject_id
LEFT JOIN media_assets ma ON ma.file_name=ml.file_name AND ma.removed_at IS NULL
LEFT JOIN comments c ON c.id = r.comment_id
LEFT JOIN comments parent ON parent.id = c.parent_id AND parent.post_id = c.post_id
JOIN users author ON author.id = r.author_id LEFT JOIN users reporter ON reporter.id = r.reporter_id
LEFT JOIN report_decisions d ON d.id = r.decision_id
LEFT JOIN account_actions sanction ON sanction.id = d.account_action_id
LEFT JOIN users actor ON actor.id = d.actor_id
LEFT JOIN users restorer ON restorer.id = d.restored_by
ORDER BY CASE WHEN sqlc.arg(queue)::text = 'pending' THEN r.sort_at END ASC,
         r.sort_at DESC, r.id ASC;

-- name: AdminReportTarget :one
SELECT COALESCE(post_id,0)::int AS post_id, COALESCE(comment_id,0)::int AS comment_id,
       author_id::int AS author_id,COALESCE(media_link_id,0)::int AS media_link_id
FROM admin_report_items WHERE id = $1 AND decision_id IS NULL;

-- Serialize changes on a post before locking its individual reports. Writers
-- of comments and reports lock this same post for share.
-- name: AdminLockPost :one
SELECT id, title, pinned, locked, category_id, moderation_revision,
       (hidden_by_report_id IS NOT NULL)::boolean AS hidden
FROM posts WHERE id = $1 FOR UPDATE;

-- name: AdminDecideReport :execrows
INSERT INTO report_decisions (id, post_id, comment_id, profile_id, media_link_id, action, actor_id, note, account_action_id, batch_id, public_reason)
SELECT r.id, r.post_id, r.comment_id, r.profile_id, r.media_link_id, sqlc.arg(action)::text, sqlc.arg(actor_id)::int,
       sqlc.arg(note)::text, sqlc.narg(account_action_id)::int, sqlc.narg(batch_id)::int, sqlc.narg(public_reason)::text
FROM post_reports r WHERE r.id = sqlc.arg(report_id)::int FOR UPDATE OF r;

-- name: AdminArchiveReports :execrows
WITH moved AS (
    DELETE FROM post_reports r USING report_decisions d
    WHERE d.id = sqlc.arg(report_id)::int AND (r.id = d.id OR
        (d.action = 'hide' AND (r.post_id = d.post_id OR r.comment_id = d.comment_id OR r.media_link_id=d.media_link_id)))
    RETURNING r.id, r.user_id, r.reason, r.created_at, r.profile_snapshot
)
INSERT INTO reviewed_reports (id, decision_id, user_id, reason, created_at, profile_snapshot)
SELECT id, sqlc.arg(report_id)::int, user_id, reason, created_at, profile_snapshot FROM moved;

-- name: AdminHidePost :execrows
UPDATE posts SET hidden_by_report_id = sqlc.arg(report_id)::int, moderation_revision = moderation_revision + 1
WHERE id = sqlc.arg(post_id)::int AND hidden_by_report_id IS NULL;

-- name: AdminHideComment :execrows
UPDATE comments SET hidden_by_report_id = sqlc.arg(report_id)::int, moderation_revision = moderation_revision + 1
WHERE id = sqlc.arg(comment_id)::int AND hidden_by_report_id IS NULL;

-- name: AdminRefreshCommentCount :exec
INSERT INTO posts_extras (post_id, comments_count)
SELECT sqlc.arg(post_id)::int, count(*)::int FROM comments
WHERE post_id = sqlc.arg(post_id)::int AND hidden_by_report_id IS NULL
ON CONFLICT (post_id) DO UPDATE SET comments_count = EXCLUDED.comments_count;

-- name: AdminRestoreTarget :one
SELECT COALESCE(d.post_id,c.post_id,0)::int AS post_id, (d.comment_id IS NOT NULL)::boolean AS is_comment,
       COALESCE(d.media_link_id,0)::int AS media_link_id
FROM report_decisions d LEFT JOIN comments c ON c.id = d.comment_id
WHERE d.id = $1 AND d.action = 'hide' AND d.restored_at IS NULL;

-- name: AdminRestorePost :execrows
UPDATE posts SET hidden_by_report_id = NULL, moderation_revision = moderation_revision + 1 WHERE hidden_by_report_id = $1;

-- name: AdminRestoreComment :execrows
UPDATE comments SET hidden_by_report_id = NULL, moderation_revision = moderation_revision + 1 WHERE hidden_by_report_id = $1;

-- name: AdminRecordRestore :execrows
UPDATE report_decisions SET restored_by = sqlc.arg(restored_by)::int, restore_note = sqlc.arg(restore_note)::text,
    restored_at = clock_timestamp()
WHERE id = sqlc.arg(id)::int AND action = 'hide' AND restored_at IS NULL;

-- name: AdminAccount :one
SELECT * FROM admin_accounts WHERE id = $1;

-- name: AdminAccountBanner :one
SELECT banner_url FROM users WHERE id = $1;

-- name: AdminOnlineAccounts :many
-- Only sessions with evidence of a recent login or visit count as online.
SELECT DISTINCT s.user_id FROM sessions s
WHERE s.expires_at > statement_timestamp()
  AND (sqlc.arg(account_id)::int = 0 OR s.user_id = sqlc.arg(account_id))
  AND (EXISTS (SELECT 1 FROM account_logins l WHERE l.user_id = s.user_id
               AND l.last_login > statement_timestamp() - interval '5 minutes')
       OR EXISTS (SELECT 1 FROM analytics_visit_batches b WHERE b.user_id = s.user_id
                  AND b.created_at > statement_timestamp() - interval '5 minutes'));

-- name: AdminAccountCounts :one
SELECT count(*) AS accounts,
       count(*) FILTER (WHERE role = 'member') AS members,
       count(*) FILTER (WHERE role = 'rude') AS rude,
       (SELECT count(DISTINCT user_id) FROM active_restrictions) AS restricted
FROM users;

-- name: AdminAccountsSearch :many
-- Filter IDs before loading activity, counts and contact details.
WITH matches AS (
    SELECT u.id,
           CASE WHEN sqlc.arg(sort_key)::text = 'name' THEN lower(u.name COLLATE pg_unicode_fast) END AS sort_name,
           CASE WHEN sqlc.arg(sort_key) = 'oldest' THEN u.id END AS sort_oldest
    FROM users u
    WHERE (sqlc.arg(role_filter)::text = '' OR u.role = sqlc.arg(role_filter))
      AND (sqlc.arg(scope_filter)::text = ''
           OR (sqlc.arg(scope_filter) = 'online' AND u.id = ANY(sqlc.arg(online_ids)::int[]))
           OR (sqlc.arg(scope_filter) = 'restricted' AND EXISTS (
               SELECT 1 FROM active_restrictions a WHERE a.user_id = u.id))
           OR (sqlc.arg(scope_filter) = 'team' AND (u.role IN ('moderator', 'superAdmin')
               OR EXISTS (SELECT 1 FROM admin_active_staff a WHERE a.user_id = u.id))))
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
    SELECT id, sort_name, sort_oldest FROM matches ORDER BY sort_name, sort_oldest, id DESC
    LIMIT sqlc.arg(page_size) OFFSET sqlc.arg(page_offset)
)
SELECT sqlc.embed(ac), (SELECT count(*) FROM matches) AS total
FROM page JOIN admin_accounts ac ON ac.id = page.id
ORDER BY page.sort_name, page.sort_oldest, ac.id DESC;

-- name: AdminActionPage :many
SELECT a.id, a.action, a.created_at, a.reason, a.expires_at, a.previous_role, a.new_role,
       a.ended_sessions, a.lifted_id, actor.id AS actor_id, actor.name AS actor,
       r.id AS appeal_id, r.status AS appeal_status, r.reply AS appeal_reply,
       r.resolution AS appeal_resolution, r.shortened_until,
       count(*) OVER () AS total
FROM account_actions a JOIN users actor ON actor.id = a.actor_id
LEFT JOIN appeals r ON r.id=(SELECT max(last_review.id) FROM appeals last_review WHERE last_review.account_action_id=a.id)
WHERE a.user_id = sqlc.arg(user_id)::int
ORDER BY a.id DESC LIMIT sqlc.arg(page_size) OFFSET sqlc.arg(page_offset);

-- name: AdminLockTarget :one
SELECT role FROM users WHERE id = $1 AND role <> 'superAdmin' FOR UPDATE;

-- name: AdminChangeRole :exec
UPDATE users SET role = $2 WHERE id = $1 AND role <> 'superAdmin'
    AND $2::text IN ('member','moderator','rude');

-- name: AdminRevokeSessions :execrows
DELETE FROM sessions WHERE user_id = $1 AND expires_at > statement_timestamp();

-- name: AdminActionCreate :one
INSERT INTO account_actions
(user_id, actor_id, action, reason, expires_at, previous_role, new_role, lifted_id, ended_sessions, notice_id)
VALUES (sqlc.arg(user_id), sqlc.arg(actor_id), sqlc.arg(action)::text, sqlc.arg(reason),
        statement_timestamp() + sqlc.narg(duration_minutes)::integer * interval '1 minute',
        sqlc.narg(previous_role), sqlc.narg(new_role), sqlc.narg(lifted_id), sqlc.arg(ended_sessions),
        CASE WHEN sqlc.arg(action) IN ('warn','mute','ban','unmute','unban')
             THEN nextval('forum_notifications_id_seq')::integer END) RETURNING id;

-- name: AdminPosts :many
WITH pending AS (
    SELECT CASE WHEN sqlc.arg(comments)::boolean THEN r.comment_id ELSE r.post_id END AS target,
           min(r.id)::int AS report_id
    FROM post_reports r
    WHERE (sqlc.arg(comments) AND r.comment_id IS NOT NULL)
       OR (NOT sqlc.arg(comments) AND r.post_id IS NOT NULL AND r.comment_id IS NULL AND r.media_link_id IS NULL)
    GROUP BY 1
), matched AS (
    SELECT m.id::int AS item_id, m.post_id::int AS post_id, m.author_id::int AS author_id, m.created_at,
           m.revision::int AS revision, r.report_id,
           CASE WHEN m.hidden_id IS NOT NULL THEN 'hidden'
                WHEN r.report_id IS NOT NULL THEN 'review' ELSE 'published' END::text AS visibility
    FROM moderation_items m JOIN posts p ON p.id=m.post_id JOIN users u ON u.id=m.author_id
    LEFT JOIN pending r ON r.target=m.id
    LEFT JOIN comments c ON sqlc.arg(comments) AND c.id=m.id
    WHERE m.kind=CASE WHEN sqlc.arg(comments) THEN 'comment' ELSE 'post' END AND NOT m.parent_hidden
      AND (sqlc.narg(category_id)::int IS NULL OR p.category_id=sqlc.narg(category_id))
      AND (sqlc.arg(state)::text='' OR (sqlc.arg(state)='pinned' AND p.pinned) OR (sqlc.arg(state)='locked' AND p.locked))
      AND (sqlc.arg(search)::text='' OR m.id::text=ltrim(sqlc.arg(search),'#')
           OR strpos(lower(p.title COLLATE pg_unicode_fast),lower(sqlc.arg(search)::text COLLATE pg_unicode_fast))>0
           OR strpos(lower(u.name COLLATE pg_unicode_fast),lower(sqlc.arg(search)::text COLLATE pg_unicode_fast))>0
           OR strpos(lower(COALESCE(c.content,p.content) COLLATE pg_unicode_fast),lower(sqlc.arg(search)::text COLLATE pg_unicode_fast))>0
           OR EXISTS (SELECT 1 FROM post_tags t WHERE t.post_id=p.id
                      AND strpos(lower(t.tag COLLATE pg_unicode_fast),lower(sqlc.arg(search)::text COLLATE pg_unicode_fast))>0))
), counted AS (
    SELECT m.*, count(*) FILTER (WHERE m.visibility='published') OVER () AS published,
           count(*) FILTER (WHERE m.visibility='review') OVER () AS review,
           count(*) FILTER (WHERE m.visibility='hidden') OVER () AS hidden_count
    FROM matched m
), selected AS (
    SELECT c.* FROM counted c
    WHERE sqlc.arg(visibility)::text='all' OR c.visibility=sqlc.arg(visibility)
       OR (sqlc.arg(visibility)='' AND c.visibility<>'hidden')
    ORDER BY CASE WHEN sqlc.arg(oldest)::boolean THEN c.item_id END, c.item_id DESC
    LIMIT sqlc.arg(page_size) OFFSET sqlc.arg(page_offset)
)
SELECT p.id,p.title,p.category_id,p.pinned,p.locked,s.revision AS moderation_revision,s.created_at,
       u.name AS author,u.id AS author_id,u.avatar_url,p.type AS post_type,
       COALESCE(c.id,0)::int AS comment_id, left(COALESCE(c.content,p.content),2000)::text AS excerpt,
       ARRAY(SELECT t.tag FROM post_tags t WHERE t.post_id=p.id ORDER BY t.tag)::text[] AS tags,
       COALESCE(e.views_count,0)::int AS views, COALESCE(e.comments_count,0)::int AS replies,
       (s.visibility='hidden')::boolean AS hidden, COALESCE(s.report_id,0)::int AS report_id,
       COALESCE(r.reason,'')::text AS report_reason,s.published,s.review,s.hidden_count
FROM selected s JOIN posts p ON p.id=s.post_id JOIN users u ON u.id=s.author_id
LEFT JOIN comments c ON sqlc.arg(comments) AND c.id=s.item_id
LEFT JOIN post_reports r ON r.id=s.report_id LEFT JOIN posts_extras e ON e.post_id=p.id
ORDER BY CASE WHEN sqlc.arg(oldest) THEN s.item_id END, s.item_id DESC;

-- name: AdminPostEdit :execrows
UPDATE posts SET category_id = sqlc.arg(category_id), pinned = sqlc.arg(pinned), locked = sqlc.arg(locked),
    moderation_revision = moderation_revision + 1
WHERE id = sqlc.arg(post_id) AND hidden_by_report_id IS NULL AND moderation_revision = sqlc.arg(revision);

-- name: AdminLockCategory :one
SELECT name FROM categories WHERE id = $1 FOR SHARE;

-- name: AdminRecordChange :exec
INSERT INTO forum_changes(actor_id, scope, action, target_id, label, note) VALUES ($1,$2,$3,$4,$5,$6);

-- name: AdminJournalPage :many
SELECT e.event_id::text AS event_id, e.happened_at, u.id AS actor_id, u.name AS actor,
       e.scope::text AS scope, e.action::text AS action, e.subject::text AS subject,
       COALESCE(e.target_id,-1)::int AS target_id, (CASE WHEN batch.batch_id IS NULL THEN e.label
           ELSE 'Операция №' || batch.batch_id || ' · ' || e.label END)::text AS label, e.note::text AS note,
       (CASE WHEN batch.action='hide' THEN 0 ELSE COALESCE(e.report_id,0) END)::int AS report_id, a.expires_at, a.previous_role, a.new_role,
       count(*) OVER () AS total
FROM admin_events e JOIN users u ON u.id = e.actor_id
LEFT JOIN report_decisions batch ON e.scope='reports' AND batch.id=e.report_id AND batch.batch_id IS NOT NULL
LEFT JOIN account_actions a ON e.scope='accounts' AND e.event_id='account-' || a.id AND a.user_id=e.target_id
WHERE (sqlc.arg(scope_filter)::text = '' OR e.scope = sqlc.arg(scope_filter))
  AND (sqlc.arg(search)::text = '' OR e.target_id::text = ltrim(sqlc.arg(search),'#') OR e.report_id::text = ltrim(sqlc.arg(search),'#')
       OR batch.batch_id::text = ltrim(sqlc.arg(search),'#')
       OR strpos(lower(e.label COLLATE pg_unicode_fast), lower(sqlc.arg(search)::text COLLATE pg_unicode_fast)) > 0
       OR strpos(lower(u.name COLLATE pg_unicode_fast), lower(sqlc.arg(search)::text COLLATE pg_unicode_fast)) > 0)
ORDER BY e.happened_at DESC, e.event_id DESC LIMIT sqlc.arg(page_size) OFFSET sqlc.arg(page_offset);
