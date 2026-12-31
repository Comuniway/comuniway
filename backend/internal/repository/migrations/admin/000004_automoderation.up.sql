-- Observation has no enforcement state. Only the authenticated admin endpoints
-- can write decisions, restrictions and visibility changes.
CREATE TABLE moderation_policy (
    singleton BOOLEAN PRIMARY KEY DEFAULT true CHECK (singleton),
    version INTEGER NOT NULL DEFAULT 1,
    settings JSONB
);
INSERT INTO moderation_policy DEFAULT VALUES;

CREATE TABLE moderation_signals (
    id SERIAL PRIMARY KEY,
    kind TEXT NOT NULL CHECK (kind IN ('post','comment','report')),
    subject_id INTEGER NOT NULL,
    author_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    policy_version INTEGER NOT NULL,
    detected_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    matches JSONB NOT NULL CHECK (jsonb_array_length(matches) > 0),
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','confirmed','falsePositive')),
    reviewed_by INTEGER REFERENCES users(id),
    reviewed_at TIMESTAMPTZ,
    note TEXT,
    UNIQUE (kind, subject_id),
    CHECK ((status = 'pending' AND num_nonnulls(reviewed_by, reviewed_at, note) = 0)
        OR (status <> 'pending' AND num_nonnulls(reviewed_by, reviewed_at, note) = 3))
);
CREATE INDEX moderation_queue_idx ON moderation_signals (status,id);
CREATE INDEX moderation_time_idx ON moderation_signals (detected_at);
CREATE INDEX posts_observe_idx ON posts (user_id,created_at,id);
CREATE INDEX comments_observe_idx ON comments (user_id,created_at,id);
CREATE INDEX reports_observe_idx ON post_reports (user_id,created_at,id);
CREATE INDEX reviewed_observe_idx ON reviewed_reports (user_id,created_at,id);

CREATE TABLE moderation_events (
    id SERIAL PRIMARY KEY,
    actor_id INTEGER NOT NULL REFERENCES users(id),
    happened_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    subject TEXT NOT NULL CHECK (subject IN ('signal','settings','batch')),
    action TEXT NOT NULL CHECK (action IN ('configure','confirm','clear','batch_hide','batch_restore','batch_dismiss')),
    target_id INTEGER,
    label TEXT NOT NULL,
    note TEXT NOT NULL
);
CREATE TABLE moderation_previews (
    token UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    actor_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at TIMESTAMPTZ NOT NULL DEFAULT (clock_timestamp() + INTERVAL '10 minutes'),
    snapshot JSONB NOT NULL
);
CREATE INDEX moderation_previews_expiry_idx ON moderation_previews (expires_at);
ALTER TABLE comments ADD COLUMN moderation_revision INTEGER NOT NULL DEFAULT 1;
ALTER TABLE report_decisions ADD COLUMN batch_id INTEGER REFERENCES moderation_events(id);
CREATE INDEX decisions_batch_idx ON report_decisions (batch_id) WHERE batch_id IS NOT NULL;

-- Direct hides use the same decision IDs and undo path as report hides but
-- never create a complaint or change a user's report statistics.
CREATE VIEW admin_queue_items AS
SELECT * FROM admin_report_items
UNION ALL
SELECT d.id, NULL::int, d.decided_at, ''::text, NULL::text, COALESCE(d.post_id,c.post_id),
       d.comment_id, NULL::int, COALESCE(p.user_id,c.user_id), d.id, d.decided_at
FROM report_decisions d LEFT JOIN comments c ON c.id=d.comment_id LEFT JOIN posts p ON p.id=d.post_id
WHERE d.batch_id IS NOT NULL AND d.action='hide' AND d.restored_at IS NULL;

CREATE VIEW admin_events AS
SELECT * FROM admin_journal
UNION ALL
SELECT 'moderation-' || e.id, e.happened_at, e.actor_id, 'automod', e.action, e.subject,
       COALESCE(e.target_id,e.id), e.label, e.note, NULL::int
FROM moderation_events e;

-- Signals refer to the current material by ID. No second copy of the post,
-- profile or complaint is retained when the material is removed.
CREATE VIEW moderation_items AS
SELECT 'post'::text AS kind, p.id, p.user_id AS author_id, p.id AS post_id,
       p.title, left(p.content,600) AS excerpt, p.created_at, p.moderation_revision AS revision,
       p.hidden_by_report_id AS hidden_id, false AS parent_hidden, d.batch_id, true AS available
FROM posts p LEFT JOIN report_decisions d ON d.id=p.hidden_by_report_id
UNION ALL
SELECT 'comment', c.id, c.user_id, c.post_id, p.title, left(c.content,600), c.created_at, c.moderation_revision,
       c.hidden_by_report_id, p.hidden_by_report_id IS NOT NULL, d.batch_id, true
FROM comments c JOIN posts p ON p.id=c.post_id LEFT JOIN report_decisions d ON d.id=c.hidden_by_report_id
UNION ALL
SELECT 'report', r.id, r.reporter_id, r.post_id,
       CASE WHEN r.comment_id IS NOT NULL THEN 'Жалоба на комментарий №' || r.comment_id
            WHEN r.profile_id IS NOT NULL THEN 'Жалоба на профиль №' || r.profile_id
            ELSE 'Жалоба на пост №' || r.post_id END,
       left(r.reason,1000), r.created_at, r.id, NULL::int, false, NULL::int, r.decision_id IS NULL
FROM admin_report_items r;
