-- name: AlertPreferences :one
SELECT * FROM admin_alert_settings WHERE actor_id=$1;

-- The first update with revision zero creates a row. A stale write can
-- neither reset an existing row nor create one with an invented revision.
-- name: AlertCreatePreferences :execrows
INSERT INTO admin_alert_settings(actor_id,urgent,appeal,assignment,overdue,spike,disk)
VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING;

-- name: AlertUpdatePreferences :execrows
UPDATE admin_alert_settings SET urgent=$2,appeal=$3,assignment=$4,overdue=$5,
    spike=$6,disk=$7,revision=revision+1 WHERE actor_id=$1 AND revision=$8;

-- name: AlertMarkRead :exec
INSERT INTO admin_alert_reads(actor_id,alert_key,version) VALUES ($1,$2,$3)
ON CONFLICT(actor_id,alert_key) DO UPDATE SET version=EXCLUDED.version;

-- name: AlertFeed :many
WITH activity AS (
    SELECT count(*) FILTER (WHERE detected_at>=statement_timestamp()-interval '15 minutes')::int AS recent,
           count(*) FILTER (WHERE detected_at<statement_timestamp()-interval '15 minutes')::int AS earlier,
           max(detected_at) AS latest
    FROM moderation_signals WHERE detected_at>=statement_timestamp()-interval '75 minutes'
), active AS (
    SELECT a.kind, a.kind||':'||a.case_key AS alert_key, a.version, a.case_key, left(a.title,180) AS label,
           a.at_time, a.item_count
    FROM admin_case_alerts a
    WHERE a.recipient IS NULL OR a.recipient=sqlc.arg(actor_id)::int
    UNION ALL
    SELECT 'staff','staff:'||w.kind||':'||w.actor_id,extract(epoch FROM w.latest)::text,'',
           u.name||' · '||w.label||' — '||w.amount,w.latest,w.amount
    FROM admin_staff_warnings w JOIN users u ON u.id=w.actor_id
    UNION ALL
    SELECT 'spike','spike',floor(extract(epoch FROM statement_timestamp())/900)::bigint::text,'','',latest,recent
    FROM activity WHERE recent>=10 AND recent*4::bigint>=earlier*3::bigint
    UNION ALL
    SELECT 'disk','disk',(statement_timestamp() AT TIME ZONE 'UTC')::date::text||':'||
        CASE WHEN sqlc.arg(used_percent)::int>=90 THEN '90' ELSE '80' END,'','',
        statement_timestamp(),sqlc.arg(used_percent)::int
    WHERE sqlc.arg(used_percent)>=80
    UNION ALL
    SELECT 'server','server:'||w.kind,w.version,'',w.label,w.at_time,w.item_count FROM admin_server_warnings w
), filtered AS (
    SELECT a.*,COALESCE(r.version=a.version,false) AS seen
    FROM active a LEFT JOIN admin_alert_reads r ON r.actor_id=sqlc.arg(actor_id) AND r.alert_key=a.alert_key
    WHERE a.kind=ANY(sqlc.arg(enabled)::text[]) AND (sqlc.arg(exact_key)::text='' OR a.alert_key=sqlc.arg(exact_key))
)
SELECT kind::text AS kind,alert_key::text AS alert_key,version::text AS version,case_key::text AS case_key,
       label::text AS label,at_time::timestamptz AS at_time,item_count::int AS item_count,seen::boolean AS seen,
       count(*) OVER () AS total,count(*) FILTER (WHERE NOT seen) OVER () AS unread_count
FROM filtered ORDER BY seen,at_time DESC,alert_key
LIMIT sqlc.arg(page_size) OFFSET sqlc.arg(page_offset);
