-- Keep this preview additive. Deploying a different branch to dev must
-- still allow its original migration runner to start.
ALTER TABLE categories
    ADD COLUMN description TEXT NOT NULL DEFAULT '' CHECK (char_length(description) <= 300),
    ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;
UPDATE categories SET sort_order = id;

CREATE INDEX posts_category_idx ON posts (category_id);
ALTER TABLE posts ADD CONSTRAINT posts_category_fk
    FOREIGN KEY (category_id) REFERENCES categories (id) ON DELETE RESTRICT;

-- Pending reports keep the existing unique (post, reporter) key. Each
-- revision has an opaque ID so a stale review cannot close a newer report.
ALTER TABLE post_reports ADD COLUMN id SERIAL UNIQUE;
CREATE INDEX post_reports_queue_idx ON post_reports (created_at, id);

-- One decision may close several reports on the same post. Its ID is the
-- report that was reviewed. A restore refers to that exact hide operation.
CREATE TABLE report_decisions (
    id INTEGER PRIMARY KEY,
    post_id INTEGER NOT NULL REFERENCES posts (id) ON DELETE CASCADE,
    action TEXT NOT NULL CHECK (action IN ('dismiss', 'hide')),
    note TEXT NOT NULL CHECK (char_length(note) BETWEEN 1 AND 1000),
    actor_id INTEGER NOT NULL REFERENCES users (id),
    decided_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    restored_by INTEGER REFERENCES users (id),
    restored_at TIMESTAMPTZ,
    restore_note TEXT CHECK (char_length(restore_note) BETWEEN 1 AND 1000),
    CHECK ((restored_at IS NULL AND restored_by IS NULL AND restore_note IS NULL)
        OR (action = 'hide' AND restored_at IS NOT NULL AND restored_by IS NOT NULL AND restore_note IS NOT NULL))
);
CREATE INDEX report_decisions_history_idx ON report_decisions (decided_at, id);
CREATE INDEX report_decisions_post_idx ON report_decisions (post_id);
CREATE TABLE reviewed_reports (
    id INTEGER PRIMARY KEY,
    decision_id INTEGER NOT NULL REFERENCES report_decisions (id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users (id),
    reason TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX reviewed_reports_decision_idx ON reviewed_reports (decision_id);

ALTER TABLE posts ADD COLUMN hidden_by_report_id INTEGER REFERENCES report_decisions (id);
CREATE UNIQUE INDEX posts_hidden_idx ON posts (hidden_by_report_id) WHERE hidden_by_report_id IS NOT NULL;

CREATE VIEW visible_posts AS
    SELECT id, uuid, category_id, type, title, content, user_id, seo_meta, files, created_at, updated_at
    FROM posts WHERE hidden_by_report_id IS NULL;
CREATE VIEW visible_comments AS
    SELECT c.* FROM comments c JOIN visible_posts p ON p.id = c.post_id;
CREATE VIEW visible_tags AS
    SELECT t.* FROM post_tags t JOIN visible_posts p ON p.id = t.post_id;
CREATE VIEW visible_notifications AS
    SELECT n.* FROM forum_notifications n JOIN visible_posts p ON p.id = n.post_id;

CREATE OR REPLACE VIEW forum_members AS
SELECT u.id, u.name, u.display_name, u.avatar_url, u.rank, u.role,
       u.description, u.city, u.country, u.website, u.banner_url, u.created_at, u.updated_at,
       p.posts_count, c.comments_count, p.likes_received,
       (p.recent + c.recent)::bigint AS contributions,
       GREATEST(p.latest, c.latest)::timestamptz AS last_activity
FROM users u
CROSS JOIN LATERAL (
    SELECT COUNT(*) AS posts_count, COALESCE(SUM(e.likes_count), 0)::bigint AS likes_received,
           COUNT(*) FILTER (WHERE p.created_at >= CURRENT_TIMESTAMP - INTERVAL '30 days') AS recent,
           MAX(GREATEST(p.created_at, p.updated_at)) AS latest
    FROM visible_posts p LEFT JOIN posts_extras e ON e.post_id = p.id WHERE p.user_id = u.id
) p
CROSS JOIN LATERAL (
    SELECT COUNT(*) AS comments_count,
           COUNT(*) FILTER (WHERE c.created_at >= CURRENT_TIMESTAMP - INTERVAL '30 days') AS recent,
           MAX(GREATEST(c.created_at, c.updated_at)) AS latest
    FROM visible_comments c WHERE c.user_id = u.id
) c;
