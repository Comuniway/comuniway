-- Decisions form an append-only history. A lift refers to exactly one
-- restriction so an old form cannot accidentally lift a later sanction.
CREATE TABLE account_actions (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users (id),
    actor_id INTEGER NOT NULL REFERENCES users (id),
    action TEXT NOT NULL CHECK (action IN ('warn','mute','ban','unmute','unban','role','logout')),
    reason TEXT NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 1 AND 1000),
    created_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp(),
    expires_at TIMESTAMPTZ,
    lifted_id INTEGER UNIQUE REFERENCES account_actions (id),
    previous_role TEXT CHECK (previous_role IN ('member','moderator','rude')),
    new_role TEXT CHECK (new_role IN ('member','moderator','rude')),
    ended_sessions INTEGER NOT NULL DEFAULT 0,
    -- Personal notices share the inbox sequence with forum activity. No
    -- placeholder posts or public copies of moderation reasons are needed.
    notice_id INTEGER UNIQUE,
    read_at TIMESTAMPTZ,
    CHECK (actor_id <> user_id),
    CHECK ((action IN ('unmute','unban')) = (lifted_id IS NOT NULL)),
    CHECK ((action = 'role' AND previous_role IS NOT NULL AND new_role IS NOT NULL AND previous_role <> new_role)
        OR (action <> 'role' AND previous_role IS NULL AND new_role IS NULL)),
    CHECK (action <> 'mute' OR expires_at IS NOT NULL),
    CHECK (expires_at IS NULL OR (action IN ('mute','ban') AND expires_at > created_at)),
    CHECK ((action IN ('warn','mute','ban','unmute','unban')) = (notice_id IS NOT NULL))
);
CREATE INDEX account_actions_user_idx ON account_actions (user_id, id DESC);
CREATE INDEX account_actions_restrictions_idx ON account_actions (user_id, action, expires_at)
    WHERE action IN ('mute','ban');
CREATE INDEX account_actions_inbox_idx ON account_actions (user_id, notice_id DESC) WHERE notice_id IS NOT NULL;

CREATE VIEW active_restrictions AS
SELECT a.id, a.user_id, a.action, a.reason, a.expires_at
FROM account_actions a
WHERE a.action IN ('mute','ban')
    AND (a.expires_at IS NULL OR a.expires_at > statement_timestamp())
    AND NOT EXISTS (SELECT 1 FROM account_actions undo WHERE undo.lifted_id = a.id);

-- Retain the last login time after logout without storing any session tokens.
CREATE TABLE account_logins (
    user_id INTEGER PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
    last_login TIMESTAMPTZ NOT NULL
);
INSERT INTO account_logins (user_id, last_login)
SELECT user_id, max(created_at) FROM sessions GROUP BY user_id;

CREATE VIEW admin_accounts AS
SELECT u.id, u.name, u.display_name, u.email, u.avatar_url, u.role, u.created_at,
       COALESCE((SELECT max(a.id) FROM account_actions a WHERE a.user_id = u.id), 0)::int AS revision,
       mute.id AS mute_id, mute.expires_at AS muted_until, mute.reason AS mute_reason,
       ban.id AS ban_id, ban.expires_at AS banned_until, ban.reason AS ban_reason,
       (SELECT count(*) FROM sessions s WHERE s.user_id = u.id AND s.expires_at > statement_timestamp()) AS session_count,
       (SELECT count(*) FROM posts p WHERE p.user_id = u.id) AS post_count,
       (SELECT count(*) FROM comments c WHERE c.user_id = u.id) AS comment_count,
       (SELECT count(*) FROM posts p JOIN post_reports r ON r.post_id = p.id WHERE p.user_id = u.id) AS pending_reports,
       (SELECT count(*) FROM posts p JOIN report_decisions d ON d.post_id = p.id
           JOIN reviewed_reports r ON r.decision_id = d.id WHERE p.user_id = u.id) AS reviewed_reports,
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

CREATE VIEW user_inbox AS
SELECT n.id, n.recipient_id, n.actor_id, n.kind, n.created_at, n.read_at, n.post_id, n.comment_id,
       NULL::text AS reason, NULL::timestamptz AS expires_at
FROM visible_notifications n
UNION ALL
SELECT a.notice_id, a.user_id, a.actor_id, a.action, a.created_at, a.read_at, NULL::int, NULL::int,
       a.reason, a.expires_at
FROM account_actions a WHERE a.notice_id IS NOT NULL;
