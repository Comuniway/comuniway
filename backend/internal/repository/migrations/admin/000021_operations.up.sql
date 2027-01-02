-- Operations is read-only over HTTP. The observer only records facts, never
-- actions on users, files, service units, or deployments.
CREATE TABLE admin_release_history (
    started_at timestamptz PRIMARY KEY DEFAULT clock_timestamp(),
    revision text NOT NULL CHECK (revision ~ '^[0-9a-f]{40}$'),
    core_version bigint NOT NULL,
    admin_version bigint NOT NULL
);

-- No paths, dump contents, credentials, personal identifiers or command output.
CREATE TABLE admin_backup_checks (
    id uuid PRIMARY KEY,
    started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    completed_at timestamptz,
    state text NOT NULL CHECK (state IN ('running','complete','failed')),
    db_bytes bigint NOT NULL DEFAULT 0 CHECK (db_bytes >= 0),
    media_bytes bigint NOT NULL DEFAULT 0 CHECK (media_bytes >= 0),
    files bigint NOT NULL DEFAULT 0 CHECK (files >= 0),
    checked_at timestamptz,
    restored boolean,
    CHECK ((state = 'complete') = (completed_at IS NOT NULL)),
    CHECK (state <> 'complete' OR db_bytes > 0),
    CHECK ((checked_at IS NULL) = (restored IS NULL)),
    CHECK (state = 'complete' OR checked_at IS NULL)
);

CREATE TABLE admin_monitor_incidents (
    kind text NOT NULL CHECK (kind IN ('errors','cpu','ram','db','slow','heartbeat')),
    started_at timestamptz NOT NULL,
    resolved_at timestamptz CHECK (resolved_at >= started_at),
    PRIMARY KEY (kind, started_at)
);
CREATE UNIQUE INDEX admin_incident_active ON admin_monitor_incidents(kind) WHERE resolved_at IS NULL;
CREATE INDEX admin_incident_recent ON admin_monitor_incidents(started_at DESC);

-- One snapshot per UTC day. Indexes and TOAST are included in total bytes.
CREATE TABLE admin_storage_daily (
    day date NOT NULL,
    relation_name text NOT NULL,
    total_bytes bigint NOT NULL CHECK (total_bytes >= 0),
    PRIMARY KEY (day, relation_name)
);
