-- Additive, dev/admin migration. Existing sessions keep their original TTL.
-- The public handle returned to the owner must never authenticate a request.
CREATE TABLE security_sessions (
    session_id uuid PRIMARY KEY REFERENCES sessions(session_id) ON DELETE CASCADE ON UPDATE CASCADE,
    handle uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
    device text NOT NULL DEFAULT '',
    network text NOT NULL DEFAULT '',
    seen_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    verified boolean NOT NULL DEFAULT false,
    notice_through bigint NOT NULL DEFAULT 0,
    admin_until timestamptz,
    step_until timestamptz
);

INSERT INTO security_sessions(session_id,seen_at)
SELECT session_id,created_at FROM sessions WHERE expires_at > statement_timestamp();

CREATE TABLE security_factors (
    user_id integer PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    sealed bytea NOT NULL,
    last_step bigint NOT NULL,
    changed_at timestamptz NOT NULL DEFAULT statement_timestamp()
);

CREATE TABLE security_enrollments (
    session_id uuid PRIMARY KEY REFERENCES sessions(session_id) ON DELETE CASCADE ON UPDATE CASCADE,
    sealed bytea NOT NULL,
    expires_at timestamptz NOT NULL
);

-- No cleartext codes, TOTP seeds, passwords or session cookies in the journal.
CREATE TABLE security_codes (
    user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    digest bytea NOT NULL CHECK(octet_length(digest)=32),
    wrapped bytea,
    expires_at timestamptz NOT NULL,
    PRIMARY KEY (user_id,digest)
);

CREATE TABLE security_events (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    at timestamptz NOT NULL DEFAULT clock_timestamp(),
    kind text NOT NULL,
    subject_id integer,
    actor_id integer,
    device text NOT NULL DEFAULT '',
    network text NOT NULL DEFAULT '',
    previous jsonb,
    following jsonb
);
CREATE INDEX security_event_time ON security_events(at DESC, id DESC);
CREATE INDEX security_event_account ON security_events(subject_id, id DESC);
-- This cookie is a random browser label only. It never authenticates anyone.
CREATE TABLE security_known_devices (
    user_id integer REFERENCES users(id) ON DELETE CASCADE,
    marker bytea NOT NULL,
    last_login timestamptz NOT NULL DEFAULT statement_timestamp(),
    PRIMARY KEY (user_id,marker)
);

-- Initial state for future sessions. Already signed-in devices retain their
-- own unread notifications if another browser dismisses the same events.
CREATE TABLE security_receipts (
    user_id integer PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    last_seen bigint NOT NULL
);

-- Aggregate anonymous failures and rate limits. No untrusted login strings or
-- one-row-per-rejected-request growth, even if a single source is very noisy.
CREATE TABLE security_counts (
    minute timestamptz NOT NULL,
    kind text NOT NULL,
    hits bigint NOT NULL DEFAULT 1,
    PRIMARY KEY (minute,kind)
);

-- Keep days before installation out of security charts.
INSERT INTO security_counts(minute,kind,hits)
VALUES (date_trunc('minute',statement_timestamp()),'start',0);

-- Project only permission fields. Do not retain free-text notes or profiles.
CREATE FUNCTION security_track_role() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    before_state jsonb;
    after_state jsonb;
    subject integer;
    actor integer := nullif(current_setting('forum.security_actor',true),'')::int;
    event_kind text;
BEGIN
    IF TG_TABLE_NAME='users' THEN
        IF NEW.role IS NOT DISTINCT FROM OLD.role THEN RETURN NULL; END IF;
        event_kind := 'forum_role';
        subject := NEW.id;
        before_state := jsonb_build_object('role',OLD.role);
        after_state := jsonb_build_object('role',NEW.role);
    ELSIF TG_TABLE_NAME='admin_staff_grants' THEN
        event_kind := 'staff_grant';
        subject := coalesce(NEW.user_id,OLD.user_id);
        IF TG_OP <> 'INSERT' THEN
            before_state := jsonb_build_object('role',OLD.role_id,'all',OLD.all_categories,'paused',OLD.suspended,'until',OLD.expires_at);
        END IF;
        IF TG_OP <> 'DELETE' THEN
            after_state := jsonb_build_object('role',NEW.role_id,'all',NEW.all_categories,'paused',NEW.suspended,'until',NEW.expires_at);
        END IF;
    ELSIF TG_TABLE_NAME='admin_staff_categories' THEN
        event_kind := 'staff_scope';
        subject := coalesce(NEW.user_id,OLD.user_id);
        IF TG_OP <> 'INSERT' THEN before_state := jsonb_build_object('category',OLD.category_id); END IF;
        IF TG_OP <> 'DELETE' THEN after_state := jsonb_build_object('category',NEW.category_id); END IF;
    ELSE
        event_kind := 'staff_role';
        IF TG_OP <> 'INSERT' THEN
            before_state := jsonb_build_object('id',OLD.id,'name',OLD.name,'rank',OLD.rank,'rights',OLD.permissions);
        END IF;
        IF TG_OP <> 'DELETE' THEN
            after_state := jsonb_build_object('id',NEW.id,'name',NEW.name,'rank',NEW.rank,'rights',NEW.permissions);
        END IF;
    END IF;
    IF before_state IS DISTINCT FROM after_state THEN
        INSERT INTO security_events(kind,subject_id,actor_id,previous,following)
        VALUES(event_kind,subject,actor,before_state,after_state);
    END IF;
    RETURN NULL;
END;
$$;
CREATE TRIGGER security_forum_role AFTER UPDATE OF role ON users
    FOR EACH ROW EXECUTE FUNCTION security_track_role();
CREATE TRIGGER security_grants AFTER INSERT OR UPDATE OR DELETE ON admin_staff_grants
    FOR EACH ROW EXECUTE FUNCTION security_track_role();
CREATE TRIGGER security_categories AFTER INSERT OR UPDATE OR DELETE ON admin_staff_categories
    FOR EACH ROW EXECUTE FUNCTION security_track_role();
CREATE TRIGGER security_roles AFTER INSERT OR UPDATE OR DELETE ON admin_staff_roles
    FOR EACH ROW EXECUTE FUNCTION security_track_role();
