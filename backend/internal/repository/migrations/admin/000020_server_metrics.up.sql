-- One successful process/database heartbeat per UTC minute. Only aggregate
-- request counts and latency bins are stored, never URLs, identities or bodies.
CREATE TABLE admin_server_samples (
    minute timestamptz PRIMARY KEY,
    observed_at timestamptz NOT NULL,
    requests bigint NOT NULL CHECK (requests >= 0),
    errors bigint NOT NULL CHECK (errors BETWEEN 0 AND requests),
    histogram bigint[] NOT NULL,
    cpu double precision,
    memory_bytes bigint NOT NULL,
    memory_total bigint NOT NULL,
    process_only boolean NOT NULL,
    connections bigint NOT NULL,
    max_connections bigint NOT NULL,
    db_latency_ms bigint NOT NULL,
    database_bytes bigint NOT NULL
);

-- Read complete hours for long charts and minutes only for partial hours.
-- This keeps annual comparisons from fetching a million samples per refresh.
CREATE TABLE admin_server_hours (
    start_at timestamptz PRIMARY KEY,
    samples bigint NOT NULL,
    requests bigint NOT NULL,
    errors bigint NOT NULL,
    histogram bigint[] NOT NULL,
    cpu_sum double precision NOT NULL,
    cpu_samples bigint NOT NULL,
    peak_cpu double precision,
    peak_memory bigint NOT NULL,
    peak_connections bigint NOT NULL
);

-- Current warnings share the normal personal read receipts. A sustained
-- incident is announced at most once per half-hour, with no side effects.
CREATE VIEW admin_server_warnings AS
WITH recent AS (
    SELECT * FROM admin_server_samples
    WHERE minute >= date_trunc('minute',now(),'UTC') - interval '5 minutes'
      AND minute < date_trunc('minute',now(),'UTC')
), totals AS (
    SELECT max(observed_at) AS at_time,
           sum(errors) AS errors,
           count(*) FILTER(WHERE NOT process_only AND cpu >= 90) AS cpu,
           count(*) FILTER(WHERE memory_total > 0 AND memory_bytes >= memory_total * 0.9) AS ram,
           count(*) FILTER(WHERE max_connections > 0 AND connections >= max_connections * 0.9) AS db,
           count(*) FILTER(WHERE db_latency_ms >= 1000) AS slow
    FROM recent
), warnings AS (
    SELECT 'errors'::text AS kind,'Ошибки API 5xx за последние 5 минут'::text AS label,at_time,errors AS n FROM totals WHERE errors>=5
    UNION ALL SELECT 'cpu','Загрузка CPU от 90% · минут за последние 5 минут',at_time,cpu FROM totals WHERE cpu>=3
    UNION ALL SELECT 'ram','Занято от 90% памяти · минут за последние 5 минут',at_time,ram FROM totals WHERE ram>=3
    UNION ALL SELECT 'db','Занято от 90% подключений PostgreSQL · минут за последние 5 минут',at_time,db FROM totals WHERE db>=3
    UNION ALL SELECT 'slow','Ответ PostgreSQL от 1 с · минут за последние 5 минут',at_time,slow FROM totals WHERE slow>=3
    UNION ALL SELECT 'heartbeat','Нет данных мониторинга больше 3 минут',latest.observed_at,1
    FROM (SELECT observed_at FROM admin_server_samples ORDER BY minute DESC LIMIT 1) latest
    WHERE latest.observed_at<now()-interval '3 minutes'
)
SELECT kind::text AS kind, floor(extract(epoch FROM at_time)/1800)::bigint::text AS version,
       (label||' — '||n::text)::text AS label, at_time::timestamptz AS at_time,least(n,2147483647)::int AS item_count
FROM warnings;
