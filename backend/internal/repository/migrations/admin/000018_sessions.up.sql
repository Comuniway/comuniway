-- Earlier clients only recorded batches. Do not infer a browser or session
-- from timestamps, IP addresses, or account ids.
ALTER TABLE analytics_visit_batches
    ADD COLUMN session_id UUID,
    ADD COLUMN visitor_id UUID,
    ADD COLUMN device TEXT CHECK (device IN ('desktop','mobile','tablet')),
    ADD COLUMN source TEXT CHECK (source IN ('search','direct','social','referral')),
    ADD COLUMN referrer_domain TEXT CHECK (length(referrer_domain) BETWEEN 1 AND 253),
    ADD COLUMN utm_source TEXT CHECK (length(utm_source) BETWEEN 1 AND 48),
    ADD COLUMN utm_medium TEXT CHECK (length(utm_medium) BETWEEN 1 AND 48),
    ADD COLUMN utm_campaign TEXT CHECK (length(utm_campaign) BETWEEN 1 AND 48),
    ADD CONSTRAINT analytics_session_identity CHECK (
        (session_id IS NULL AND visitor_id IS NULL AND device IS NULL AND source IS NULL)
        OR (session_id IS NOT NULL AND visitor_id IS NOT NULL AND device IS NOT NULL AND source IS NOT NULL)
    );

CREATE INDEX analytics_session_start_idx ON analytics_visit_batches (session_id, batch_start_at)
    WHERE session_id IS NOT NULL;
CREATE INDEX analytics_visitor_start_idx ON analytics_visit_batches (visitor_id, batch_start_at)
    WHERE visitor_id IS NOT NULL;

CREATE TABLE analytics_tracking_start (
    feature TEXT PRIMARY KEY,
    since TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO analytics_tracking_start (feature) VALUES ('sessions');

-- Attribute each session to its first batch, including across day boundaries.
-- Keep the start-time filter on the outer row so short windows can use the index.
CREATE VIEW analytics_session_entries AS
SELECT b.session_id, b.visitor_id, b.batch_start_at, b.device, b.source,
       b.referrer_domain, b.utm_source, b.utm_medium, b.utm_campaign
FROM analytics_visit_batches b
WHERE b.session_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM analytics_visit_batches older
    WHERE older.session_id=b.session_id
      AND (older.batch_start_at, older.id)<(b.batch_start_at, b.id)
);
