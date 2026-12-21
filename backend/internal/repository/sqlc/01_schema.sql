-- only schema DDL queries. File used by sqlc AND e2e test setup
CREATE TABLE IF NOT EXISTS users (
    id SERIAL PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    avatar_url TEXT,
    rank INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NULL
);
-- used for password authentication
CREATE TABLE IF NOT EXISTS auth_passwords (
    user_id INTEGER PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
    login TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
    session_id UUID PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp(),
    expires_at TIMESTAMPTZ NOT NULL,
    remember_me BOOLEAN NOT NULL DEFAULT false
);
CREATE INDEX IF NOT EXISTS sessions_expires_at_idx ON sessions (expires_at);
CREATE INDEX IF NOT EXISTS sessions_user_id_idx ON sessions (user_id);
CREATE TABLE IF NOT EXISTS posts (
    id SERIAL PRIMARY KEY,
    uuid UUID UNIQUE NOT NULL DEFAULT uuidv7(),
    category_id INTEGER NOT NULL DEFAULT 0,
    type TEXT NOT NULL DEFAULT 'Обсуждение',
    title TEXT NOT NULL,
    content TEXT NOT NULL,
    user_id INTEGER NOT NULL,
    seo_meta jsonb DEFAULT NULL,
    files jsonb DEFAULT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NULL
);
-- actively changed fields for posts
CREATE TABLE IF NOT EXISTS posts_extras (
    post_id INTEGER PRIMARY KEY,
    likes_count   INTEGER NOT NULL DEFAULT 0,
    views_count   INTEGER NOT NULL DEFAULT 0,
    comments_count INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS comments (
    id SERIAL PRIMARY KEY,
    parent_id INTEGER, -- parent comment id for nested comments
    post_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    content TEXT NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NULL
);
CREATE TABLE IF NOT EXISTS categories (
    id SERIAL PRIMARY KEY,
    name TEXT NOT NULL UNIQUE
);
CREATE TABLE IF NOT EXISTS post_tags (
    post_id INTEGER NOT NULL REFERENCES posts (id) ON DELETE CASCADE,
    tag TEXT NOT NULL,
    PRIMARY KEY (post_id, tag)
);
CREATE INDEX IF NOT EXISTS post_tags_tag_idx ON post_tags (tag);
CREATE TABLE IF NOT EXISTS post_likes (
    post_id INTEGER NOT NULL REFERENCES posts (id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    PRIMARY KEY (post_id, user_id)
);
CREATE INDEX IF NOT EXISTS post_likes_user_idx ON post_likes (user_id);

CREATE TABLE IF NOT EXISTS post_favorites (
    post_id INTEGER NOT NULL REFERENCES posts (id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (post_id, user_id)
);
CREATE INDEX IF NOT EXISTS post_favorites_user_created_idx
    ON post_favorites (user_id, created_at DESC, post_id DESC);

-- Only actual row changes affect the counter, including cascaded deletions.
CREATE OR REPLACE FUNCTION posts_update_likes_count()
RETURNS TRIGGER AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        INSERT INTO posts_extras (post_id, likes_count) VALUES (NEW.post_id, 1)
        ON CONFLICT (post_id) DO UPDATE SET likes_count = posts_extras.likes_count + 1;
    ELSE
        UPDATE posts_extras SET likes_count = GREATEST(likes_count - 1, 0)
        WHERE post_id = OLD.post_id;
    END IF;
    RETURN NULL;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_post_likes_count ON post_likes;
CREATE TRIGGER trg_post_likes_count
AFTER INSERT OR DELETE ON post_likes
FOR EACH ROW
EXECUTE FUNCTION posts_update_likes_count();

CREATE INDEX IF NOT EXISTS comments_post_recent_idx ON comments (post_id, created_at DESC);
CREATE INDEX IF NOT EXISTS posts_user_id_idx ON posts (user_id);

CREATE TABLE IF NOT EXISTS analytics_visit_batches (
    id BIGSERIAL PRIMARY KEY,
    user_id INTEGER REFERENCES users (id) ON DELETE SET NULL,
    client_batch_id UUID NOT NULL UNIQUE,
    active_duration_ms BIGINT NOT NULL CHECK (active_duration_ms >= 0),
    visible_duration_ms BIGINT NOT NULL CHECK (visible_duration_ms >= 0),
    is_mobile BOOLEAN NOT NULL,
    had_compose_activity BOOLEAN NOT NULL DEFAULT FALSE,
    had_read_activity BOOLEAN NOT NULL DEFAULT TRUE,
    batch_start_at TIMESTAMP WITH TIME ZONE NOT NULL,
    batch_end_at TIMESTAMP WITH TIME ZONE NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS analytics_visit_batches_start_at_idx ON analytics_visit_batches (batch_start_at);
CREATE INDEX IF NOT EXISTS analytics_visit_batches_user_id_idx ON analytics_visit_batches (user_id);

CREATE OR REPLACE FUNCTION posts_bump_comments_count()
RETURNS TRIGGER AS $$
BEGIN
    INSERT INTO posts_extras (post_id, comments_count) VALUES (NEW.post_id, 1)
    ON CONFLICT (post_id) DO UPDATE SET comments_count = posts_extras.comments_count + 1;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_comments_bump_post_count ON comments;
CREATE TRIGGER trg_comments_bump_post_count
AFTER INSERT ON comments
FOR EACH ROW
EXECUTE FUNCTION posts_bump_comments_count();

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

-- Account-only fields are deliberately excluded from the forum_members view.
ALTER TABLE users ADD COLUMN IF NOT EXISTS birth_date DATE;
ALTER TABLE users ADD COLUMN IF NOT EXISTS policy_accepted_at TIMESTAMPTZ;

-- Keep the revision even for a cleared draft to reject writes from stale tabs.
CREATE TABLE IF NOT EXISTS post_drafts (
    user_id INTEGER PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
    revision INTEGER NOT NULL CHECK (revision > 0),
    draft JSONB CHECK (draft IS NULL OR jsonb_typeof(draft) = 'object'),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
