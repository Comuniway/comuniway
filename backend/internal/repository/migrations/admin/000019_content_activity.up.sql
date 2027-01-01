-- Existing counters have no reliable event time and must not be backfilled.
INSERT INTO analytics_tracking_start(feature) VALUES ('content');

-- Keep at most one row per active minute and post, with no identity or
-- association between a visitor and the posts they viewed or saved.
CREATE TABLE analytics_post_minutes (
    minute_at timestamptz NOT NULL,
    post_id integer NOT NULL REFERENCES posts (id) ON DELETE CASCADE,
    views integer NOT NULL DEFAULT 0,
    reactions integer NOT NULL DEFAULT 0,
    favorites integer NOT NULL DEFAULT 0,
    PRIMARY KEY (minute_at, post_id)
);
CREATE INDEX analytics_post_minutes_post ON analytics_post_minutes (post_id);

-- Distinct members reacting in a UTC day; do not retain which post they liked.
CREATE TABLE analytics_reacting_members (
    active_day date NOT NULL,
    user_id integer NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    PRIMARY KEY (active_day, user_id)
);
CREATE INDEX analytics_reacting_members_user ON analytics_reacting_members (user_id);

CREATE FUNCTION analytics_count_post_action() RETURNS trigger AS $$
DECLARE
    occurred_at timestamptz := statement_timestamp();
    view_delta integer := 0;
    reaction_delta integer := 0;
    favorite_delta integer := 0;
BEGIN
    IF TG_TABLE_NAME = 'posts_extras' THEN
        view_delta := NEW.views_count;
        IF TG_OP = 'UPDATE' THEN
            view_delta := view_delta - OLD.views_count;
        END IF;
        IF view_delta <= 0 THEN
            RETURN NULL;
        END IF;
    ELSIF TG_TABLE_NAME = 'post_likes' THEN
        reaction_delta := 1;
        INSERT INTO analytics_reacting_members(active_day, user_id)
        VALUES ((occurred_at AT TIME ZONE 'UTC')::date, NEW.user_id)
        ON CONFLICT DO NOTHING;
    ELSE
        favorite_delta := 1;
    END IF;
    INSERT INTO analytics_post_minutes(minute_at, post_id, views, reactions, favorites)
    VALUES (date_trunc('minute', occurred_at, 'UTC'), NEW.post_id, view_delta, reaction_delta, favorite_delta)
    ON CONFLICT (minute_at, post_id) DO UPDATE SET
        views = analytics_post_minutes.views + EXCLUDED.views,
        reactions = analytics_post_minutes.reactions + EXCLUDED.reactions,
        favorites = analytics_post_minutes.favorites + EXCLUDED.favorites;
    RETURN NULL;
END;
$$ LANGUAGE plpgsql;

-- Log successful additions only. Retries with ON CONFLICT DO NOTHING and
-- removals do not fire these INSERT triggers or rewrite past measurements.
CREATE TRIGGER trg_post_views_stats AFTER INSERT OR UPDATE OF views_count ON posts_extras
    FOR EACH ROW EXECUTE FUNCTION analytics_count_post_action();
CREATE TRIGGER trg_post_likes_stats AFTER INSERT ON post_likes
    FOR EACH ROW EXECUTE FUNCTION analytics_count_post_action();
CREATE TRIGGER trg_post_favorites_stats AFTER INSERT ON post_favorites
    FOR EACH ROW EXECUTE FUNCTION analytics_count_post_action();
