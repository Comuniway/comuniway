-- One row per identified session. The first batch determines attribution,
-- even when packets arrive late or in a different order from two tabs.
-- Lock writers until the initial snapshot and incremental trigger agree.
BEGIN;
LOCK TABLE analytics_visit_batches IN SHARE ROW EXCLUSIVE MODE;
CREATE TABLE analytics_session_rollups (
    session_id uuid PRIMARY KEY,
    first_id bigint NOT NULL REFERENCES analytics_visit_batches (id) ON DELETE CASCADE,
    started_at timestamptz NOT NULL,
    ended_at timestamptz NOT NULL,
    active_ms bigint NOT NULL CHECK (active_ms >= 0)
);

INSERT INTO analytics_session_rollups
SELECT session_id, (array_agg(id ORDER BY batch_start_at,id))[1],
       min(batch_start_at),max(batch_end_at),sum(active_duration_ms)
FROM analytics_visit_batches WHERE session_id IS NOT NULL GROUP BY session_id;

CREATE INDEX analytics_session_time_idx ON analytics_session_rollups (started_at);
CREATE INDEX analytics_member_activity_idx ON analytics_visit_batches(batch_start_at,user_id)
    WHERE user_id IS NOT NULL AND active_duration_ms > 0;

-- The write path is append-only. A retransmitted client_batch_id that
-- conflicts on insert does not fire this trigger.
CREATE FUNCTION analytics_track_visit() RETURNS trigger AS $$
BEGIN
    INSERT INTO analytics_session_rollups AS r (session_id,first_id,started_at,ended_at,active_ms)
    VALUES (NEW.session_id,NEW.id,NEW.batch_start_at,NEW.batch_end_at,NEW.active_duration_ms)
    ON CONFLICT (session_id) DO UPDATE SET
       first_id=CASE WHEN (excluded.started_at,excluded.first_id)<(r.started_at,r.first_id)
                     THEN excluded.first_id ELSE r.first_id END,
       started_at=least(r.started_at,excluded.started_at),
       ended_at=greatest(r.ended_at,excluded.ended_at),
       active_ms=r.active_ms+excluded.active_ms;
    RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER analytics_visit_insert AFTER INSERT ON analytics_visit_batches
    FOR EACH ROW WHEN (NEW.session_id IS NOT NULL) EXECUTE FUNCTION analytics_track_visit();

CREATE OR REPLACE VIEW analytics_session_entries AS
SELECT r.session_id, b.visitor_id, r.started_at AS batch_start_at, b.device, b.source,
       b.referrer_domain, b.utm_source, b.utm_medium, b.utm_campaign
FROM analytics_session_rollups r JOIN analytics_visit_batches b ON b.id=r.first_id;
COMMIT;
