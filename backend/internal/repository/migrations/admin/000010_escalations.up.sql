-- Keep the hand-off after the source leaves the live queue so it remains
-- auditable. Report IDs and appeal IDs belong to separate sequences.
CREATE TABLE admin_escalations (
    id SERIAL PRIMARY KEY,
    actor_id INTEGER NOT NULL REFERENCES users(id),
    kind TEXT NOT NULL CHECK (kind IN ('report', 'appeal')),
    source_id INTEGER NOT NULL CHECK (source_id > 0),
    -- Editing a complaint replaces its pending ID. Follow the live record
    -- but preserve the exact source ID that the employee handed off.
    open_report_id INTEGER UNIQUE REFERENCES post_reports(id) ON UPDATE CASCADE ON DELETE SET NULL,
    reason TEXT NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 1 AND 1000),
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (kind, source_id)
);

-- Hiding material closes every report against it. Until the escalated
-- report is resolved, no sibling may bypass its hand-off to a superAdmin.
CREATE VIEW admin_escalated_reports AS
SELECT sibling.id AS report_id, e.id AS escalation_id
FROM admin_escalations e
JOIN post_reports source ON source.id=e.open_report_id AND e.kind='report'
JOIN post_reports sibling ON sibling.post_id=source.post_id OR sibling.comment_id=source.comment_id;
