ALTER TABLE users ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'member'
    CHECK (role IN ('member', 'moderator', 'superAdmin', 'rude'));
ALTER TABLE users ADD COLUMN IF NOT EXISTS description TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN IF NOT EXISTS city TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN IF NOT EXISTS country TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN IF NOT EXISTS website TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN IF NOT EXISTS banner_url TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS comments_user_recent_idx
    ON comments (user_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS posts_user_recent_idx
    ON posts (user_id, created_at DESC, id DESC);

-- Only public forum activity is used here. No email, sessions, private saves or visit data.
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
    FROM posts p LEFT JOIN posts_extras e ON e.post_id = p.id WHERE p.user_id = u.id
) p
CROSS JOIN LATERAL (
    SELECT COUNT(*) AS comments_count,
           COUNT(*) FILTER (WHERE c.created_at >= CURRENT_TIMESTAMP - INTERVAL '30 days') AS recent,
           MAX(GREATEST(c.created_at, c.updated_at)) AS latest
    FROM comments c JOIN posts post ON post.id = c.post_id WHERE c.user_id = u.id
) c;

CREATE TABLE IF NOT EXISTS post_reports (
    post_id INTEGER NOT NULL REFERENCES posts (id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    reason TEXT NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 1000),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (post_id, user_id)
);

CREATE TABLE IF NOT EXISTS forum_notifications (
    id SERIAL PRIMARY KEY,
    recipient_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    actor_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    post_id INTEGER NOT NULL REFERENCES posts (id) ON DELETE CASCADE,
    comment_id INTEGER REFERENCES comments (id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('like', 'comment', 'reply')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    read_at TIMESTAMPTZ,
    CHECK (actor_id <> recipient_id),
    CHECK ((kind = 'like') = (comment_id IS NULL))
);
CREATE INDEX IF NOT EXISTS notifications_recipient_recent_idx ON forum_notifications (recipient_id, id DESC);
CREATE INDEX IF NOT EXISTS notifications_unread_idx ON forum_notifications (recipient_id) WHERE read_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS notifications_like_idx ON forum_notifications (post_id, actor_id) WHERE kind = 'like';
CREATE UNIQUE INDEX IF NOT EXISTS notifications_comment_idx ON forum_notifications (comment_id, recipient_id) WHERE comment_id IS NOT NULL;

-- Emit events in the same transaction as the action. An unlike removes the corresponding event.
CREATE OR REPLACE FUNCTION notify_post_like() RETURNS TRIGGER AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        INSERT INTO forum_notifications (recipient_id, actor_id, post_id, kind)
        SELECT p.user_id, NEW.user_id, p.id, 'like'
        FROM posts p WHERE p.id = NEW.post_id AND p.user_id <> NEW.user_id;
    ELSE
        DELETE FROM forum_notifications WHERE post_id = OLD.post_id AND actor_id = OLD.user_id AND kind = 'like';
    END IF;
    RETURN NULL;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS trg_notify_post_like ON post_likes;
CREATE TRIGGER trg_notify_post_like AFTER INSERT OR DELETE ON post_likes
FOR EACH ROW EXECUTE FUNCTION notify_post_like();

CREATE OR REPLACE FUNCTION notify_post_comment() RETURNS TRIGGER AS $$
BEGIN
    -- A direct reply takes precedence if the same person also owns the post.
    INSERT INTO forum_notifications (recipient_id, actor_id, post_id, comment_id, kind)
    SELECT c.user_id, NEW.user_id, NEW.post_id, NEW.id, 'reply'
    FROM comments c WHERE c.id = NEW.parent_id AND c.post_id = NEW.post_id AND c.user_id <> NEW.user_id;

    INSERT INTO forum_notifications (recipient_id, actor_id, post_id, comment_id, kind)
    SELECT p.user_id, NEW.user_id, p.id, NEW.id, 'comment'
    FROM posts p WHERE p.id = NEW.post_id AND p.user_id <> NEW.user_id
    ON CONFLICT DO NOTHING;
    RETURN NULL;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS trg_notify_post_comment ON comments;
CREATE TRIGGER trg_notify_post_comment AFTER INSERT ON comments
FOR EACH ROW EXECUTE FUNCTION notify_post_comment();
