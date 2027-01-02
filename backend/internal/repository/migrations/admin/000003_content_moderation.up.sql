-- Keep existing IDs and the (post_id, user_id) conflict key for post reports.
-- One row addresses exactly one subject. The unique keys allow a reporter to
-- update the same pending complaint, never another participant's complaint.
ALTER TABLE post_reports DROP CONSTRAINT post_reports_pkey;
ALTER TABLE post_reports
    ALTER COLUMN post_id DROP NOT NULL,
    ADD COLUMN comment_id INTEGER REFERENCES comments(id) ON DELETE CASCADE,
    ADD COLUMN profile_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
    ADD COLUMN profile_snapshot TEXT,
    ADD UNIQUE (post_id, user_id),
    ADD UNIQUE (comment_id, user_id),
    ADD UNIQUE (profile_id, user_id),
    ADD CHECK (num_nonnulls(post_id, comment_id, profile_id) = 1),
    ADD CHECK ((profile_id IS NOT NULL) = (profile_snapshot IS NOT NULL)),
    ADD CHECK (profile_id IS NULL OR profile_id <> user_id);
-- id already has a unique index (created in the first admin migration).
ALTER TABLE report_decisions
    ALTER COLUMN post_id DROP NOT NULL,
    DROP CONSTRAINT report_decisions_action_check,
    ADD COLUMN comment_id INTEGER REFERENCES comments(id) ON DELETE CASCADE,
    ADD COLUMN profile_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
    ADD COLUMN account_action_id INTEGER UNIQUE REFERENCES account_actions(id),
    ADD CHECK (action IN ('dismiss', 'hide', 'resolve')),
    ADD CHECK (num_nonnulls(post_id, comment_id, profile_id) = 1),
    ADD CHECK (action <> 'hide' OR profile_id IS NULL),
    ADD CHECK (account_action_id IS NULL OR action <> 'dismiss');
CREATE INDEX report_decisions_comment_idx ON report_decisions (comment_id) WHERE comment_id IS NOT NULL;
CREATE INDEX report_decisions_profile_idx ON report_decisions (profile_id) WHERE profile_id IS NOT NULL;
ALTER TABLE reviewed_reports ADD COLUMN profile_snapshot TEXT;

ALTER TABLE comments ADD COLUMN hidden_by_report_id INTEGER REFERENCES report_decisions(id);
CREATE UNIQUE INDEX comments_hidden_idx ON comments(hidden_by_report_id) WHERE hidden_by_report_id IS NOT NULL;
ALTER TABLE posts
    ADD COLUMN pinned BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN locked BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN moderation_revision INTEGER NOT NULL DEFAULT 1;
CREATE INDEX posts_pinned_idx ON posts (pinned DESC, id DESC) WHERE hidden_by_report_id IS NULL;

CREATE OR REPLACE VIEW visible_posts AS
    SELECT id, uuid, category_id, type, title, content, user_id, seo_meta, files, created_at, updated_at, pinned, locked
    FROM posts WHERE hidden_by_report_id IS NULL;
CREATE OR REPLACE VIEW visible_comments AS
    -- Preserve the existing order from c.* across upgraded and fresh databases.
    SELECT c.*
    FROM comments c JOIN visible_posts p ON p.id = c.post_id WHERE c.hidden_by_report_id IS NULL;
CREATE OR REPLACE VIEW visible_notifications AS
    SELECT n.* FROM forum_notifications n JOIN visible_posts p ON p.id = n.post_id
    WHERE n.comment_id IS NULL OR EXISTS (SELECT 1 FROM visible_comments c WHERE c.id = n.comment_id);

-- The queue and the per-user counters use the same mapping from a report to
-- the author. A comment complaint is never attributed to the post owner.
CREATE VIEW admin_report_items AS
SELECT r.id, r.user_id AS reporter_id, r.created_at, r.reason, r.profile_snapshot,
       COALESCE(r.post_id, c.post_id) AS post_id, r.comment_id, r.profile_id,
       COALESCE(p.user_id, c.user_id, r.profile_id)::int AS author_id,
       NULL::int AS decision_id, r.created_at AS sort_at
FROM post_reports r LEFT JOIN posts p ON p.id = r.post_id LEFT JOIN comments c ON c.id = r.comment_id
UNION ALL
SELECT r.id, r.user_id, r.created_at, r.reason, r.profile_snapshot,
       COALESCE(d.post_id, c.post_id), d.comment_id, d.profile_id,
       COALESCE(p.user_id, c.user_id, d.profile_id)::int, d.id, d.decided_at
FROM reviewed_reports r JOIN report_decisions d ON d.id = r.decision_id
LEFT JOIN posts p ON p.id = d.post_id LEFT JOIN comments c ON c.id = d.comment_id;

-- Record changes whose previous values would otherwise be overwritten.
-- Account and report decisions are read directly from their own histories.
CREATE TABLE forum_changes (
    id SERIAL PRIMARY KEY,
    actor_id INTEGER NOT NULL REFERENCES users(id),
    happened_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    scope TEXT NOT NULL CHECK (scope IN ('posts','categories')),
    action TEXT NOT NULL CHECK (action IN ('move','pin','unpin','lock','unlock','create','edit','delete','order')),
    target_id INTEGER,
    label TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT ''
);

CREATE VIEW admin_journal AS
SELECT ('change-' || e.id)::text AS event_id, e.happened_at, e.actor_id, e.scope, e.action,
       CASE WHEN e.scope='posts' THEN 'post' ELSE 'category' END AS subject,
       e.target_id, e.label, e.note, NULL::int AS report_id
FROM forum_changes e
UNION ALL
SELECT 'account-' || a.id, a.created_at, a.actor_id, 'accounts', a.action,
       'profile', a.user_id, u.name, a.reason, d.id
FROM account_actions a JOIN users u ON u.id = a.user_id
LEFT JOIN report_decisions d ON d.account_action_id = a.id
UNION ALL
SELECT event.key || d.id, event.happened_at, event.actor_id, 'reports', event.action,
       CASE WHEN d.comment_id IS NOT NULL THEN 'comment' WHEN d.profile_id IS NOT NULL THEN 'profile' ELSE 'post' END,
       COALESCE(d.post_id, d.comment_id, d.profile_id)::int, COALESCE(p.title,u.name,''), event.note, d.id
FROM report_decisions d
LEFT JOIN comments c ON c.id = d.comment_id
LEFT JOIN posts p ON p.id = COALESCE(d.post_id,c.post_id)
LEFT JOIN users u ON u.id = d.profile_id
CROSS JOIN LATERAL (
    SELECT 'decision-' AS key, d.decided_at AS happened_at, d.actor_id, d.action, d.note
    UNION ALL SELECT 'restore-', d.restored_at, d.restored_by, 'restore', d.restore_note
    WHERE d.restored_at IS NOT NULL
) event;

CREATE OR REPLACE VIEW admin_accounts AS
SELECT u.id, u.name, u.display_name, u.email, u.avatar_url, u.role, u.created_at,
       COALESCE((SELECT max(a.id) FROM account_actions a WHERE a.user_id = u.id), 0)::int AS revision,
       mute.id AS mute_id, mute.expires_at AS muted_until, mute.reason AS mute_reason,
       ban.id AS ban_id, ban.expires_at AS banned_until, ban.reason AS ban_reason,
       (SELECT count(*) FROM sessions s WHERE s.user_id = u.id AND s.expires_at > statement_timestamp()) AS session_count,
       (SELECT count(*) FROM posts p WHERE p.user_id = u.id) AS post_count,
       (SELECT count(*) FROM comments c WHERE c.user_id = u.id) AS comment_count,
       (SELECT count(*) FROM admin_report_items r WHERE r.author_id = u.id AND r.decision_id IS NULL) AS pending_reports,
       (SELECT count(*) FROM admin_report_items r WHERE r.author_id = u.id AND r.decision_id IS NOT NULL) AS reviewed_reports,
       greatest(u.created_at, u.updated_at, l.last_login,
           (SELECT max(b.created_at) FROM analytics_visit_batches b WHERE b.user_id = u.id),
           (SELECT max(greatest(p.created_at,p.updated_at)) FROM posts p WHERE p.user_id = u.id),
           (SELECT max(greatest(c.created_at,c.updated_at)) FROM comments c WHERE c.user_id = u.id),
           (SELECT max(pf.created_at) FROM post_favorites pf WHERE pf.user_id = u.id)
       )::timestamptz AS last_activity
FROM users u
LEFT JOIN account_logins l ON l.user_id = u.id
LEFT JOIN active_restrictions mute ON mute.user_id = u.id AND mute.action = 'mute'
LEFT JOIN active_restrictions ban ON ban.user_id = u.id AND ban.action = 'ban';
