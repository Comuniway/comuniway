-- Alerts are personal, active reminders, not copies of moderation data.
-- Resolved work drops out of the feed. A read receipt never closes a case.
CREATE TABLE admin_alert_settings (
    actor_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
    urgent BOOLEAN NOT NULL DEFAULT true,
    appeal BOOLEAN NOT NULL DEFAULT true,
    assignment BOOLEAN NOT NULL DEFAULT true,
    overdue BOOLEAN NOT NULL DEFAULT true,
    spike BOOLEAN NOT NULL DEFAULT true,
    disk BOOLEAN NOT NULL DEFAULT true
);

CREATE TABLE admin_alert_reads (
    actor_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    alert_key TEXT NOT NULL,
    version TEXT NOT NULL,
    PRIMARY KEY (actor_id, alert_key)
);

-- One row per active reason and case. A new report or reassignment has its
-- own version, so an old acknowledgement cannot suppress it.
CREATE VIEW admin_case_alerts AS
WITH live AS MATERIALIZED (SELECT * FROM admin_desk_cases)
SELECT c.case_key,c.title,'urgent'::text AS kind,(c.latest_report_id::text||':'||c.priority)::text AS version,
       c.latest_report_at AS at_time,c.report_count AS item_count,NULL::int AS recipient
FROM live c WHERE c.report_count>0 AND c.priority IN ('high','critical')
UNION ALL
SELECT c.case_key,c.title,'appeal',c.case_key,c.opened_at,1,NULL::int FROM live c WHERE c.appeal_count>0
UNION ALL
SELECT c.case_key,c.title,'assignment',extract(epoch FROM c.assigned_at)::text,c.assigned_at,1,c.assignee_id
FROM live c WHERE c.assignee_id IS NOT NULL
UNION ALL
SELECT c.case_key,c.title,'overdue',extract(epoch FROM c.due_at)::text,c.due_at,1,NULL::int
FROM live c WHERE c.due_at<=statement_timestamp();
