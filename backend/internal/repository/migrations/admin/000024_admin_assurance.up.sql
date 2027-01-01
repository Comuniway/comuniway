-- Dev only. Carry forward the original first-setup policy for the current
-- administrators. A subsequent promotion always needs a new invitation.
CREATE TABLE security_admin_admissions (
    user_id integer PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE
);
INSERT INTO security_admin_admissions SELECT id FROM users WHERE role='superAdmin';
ALTER TABLE security_enrollments ADD COLUMN invited boolean NOT NULL DEFAULT false;

CREATE TABLE security_operator_tickets (
    user_id integer PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    purpose text NOT NULL CHECK (purpose IN ('invite','rescue')),
    digest bytea NOT NULL UNIQUE CHECK (octet_length(digest)=32),
    expires_at timestamptz NOT NULL,
    operator_name name NOT NULL DEFAULT session_user
);
CREATE TABLE security_rescues (
    user_id integer PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
    sealed bytea NOT NULL,
    expires_at timestamptz NOT NULL
);

CREATE TABLE security_key_owners (
    user_id integer PRIMARY KEY REFERENCES security_factors(user_id) ON DELETE CASCADE,
    user_handle uuid NOT NULL UNIQUE DEFAULT gen_random_uuid()
);
CREATE TABLE security_keys (
    handle uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id integer NOT NULL REFERENCES security_key_owners(user_id) ON DELETE CASCADE,
    label text NOT NULL CHECK (char_length(label) BETWEEN 1 AND 64),
    credential_id bytea NOT NULL UNIQUE,
    credential jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    used_at timestamptz
);
CREATE INDEX security_key_by_user ON security_keys(user_id);

-- Store no request parameters, bearer tokens or reusable password fingerprints.
CREATE TABLE security_action_permits (
    token_digest bytea PRIMARY KEY CHECK(octet_length(token_digest)=32),
    session_id uuid NOT NULL REFERENCES sessions(session_id) ON DELETE CASCADE ON UPDATE CASCADE,
    signature bytea NOT NULL CHECK(octet_length(signature)=32),
    expires_at timestamptz NOT NULL
);
CREATE INDEX security_action_expiry ON security_action_permits(expires_at);
CREATE INDEX security_action_session ON security_action_permits(session_id);

CREATE FUNCTION security_clear_pending() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    uid integer;
BEGIN
    IF TG_TABLE_NAME='users' THEN
        IF NEW.role IS NOT DISTINCT FROM OLD.role THEN RETURN NULL; END IF;
        uid := NEW.id;
        DELETE FROM security_admin_admissions WHERE user_id=uid;
        DELETE FROM security_key_owners WHERE user_id=uid;
    ELSIF TG_TABLE_NAME='auth_passwords' THEN
        IF NEW.password_hash IS NOT DISTINCT FROM OLD.password_hash THEN RETURN NULL; END IF;
        uid := NEW.user_id;
    ELSE
        uid := NEW.user_id;
    END IF;
    DELETE FROM security_operator_tickets WHERE user_id=uid;
    DELETE FROM security_rescues WHERE user_id=uid;
    DELETE FROM security_enrollments WHERE session_id IN (SELECT session_id FROM sessions WHERE user_id=uid);
    DELETE FROM security_action_permits WHERE session_id IN (SELECT session_id FROM sessions WHERE user_id=uid);
    RETURN NULL;
END;
$$;
CREATE TRIGGER security_clear_role AFTER UPDATE OF role ON users
    FOR EACH ROW EXECUTE FUNCTION security_clear_pending();
CREATE TRIGGER security_clear_password AFTER UPDATE OF password_hash ON auth_passwords
    FOR EACH ROW EXECUTE FUNCTION security_clear_pending();
CREATE TRIGGER security_clear_factor AFTER INSERT OR UPDATE OF sealed ON security_factors
    FOR EACH ROW EXECUTE FUNCTION security_clear_pending();

ALTER TABLE security_events ADD COLUMN operation text NOT NULL DEFAULT '';
ALTER TABLE security_events ADD COLUMN level text NOT NULL DEFAULT 'info'
    CHECK (level IN ('info','warning','high'));
CREATE FUNCTION security_severity(k text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN k IN ('rescue_issued','rescue_started','rescue_completed','password_recovered','factor_disabled',
               'factor_replaced','admin_action','forum_role','staff_grant','staff_scope','staff_role','key_revoked') THEN 'high'
    WHEN k IN ('failed','factor_failed','recovery_failed','new_device','backup_used','admin_denied',
               'invite_issued','key_added','key_failed','email_changed','password_changed') THEN 'warning'
    ELSE 'info' END;
$$;
UPDATE security_events SET operation=kind,level=security_severity(kind);
CREATE FUNCTION security_categorize() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    NEW.operation := coalesce(nullif(NEW.operation,''),NEW.kind);
    NEW.level := security_severity(NEW.kind);
    RETURN NEW;
END;
$$;
CREATE TRIGGER security_categorize_event BEFORE INSERT ON security_events
    FOR EACH ROW EXECUTE FUNCTION security_categorize();
CREATE INDEX security_actor_time ON security_events(actor_id,at DESC);
CREATE INDEX security_operation_time ON security_events(operation,at DESC);

-- An outbox, independent of the lifetime of the user or source row. New
-- events are queued by the same transaction, but emitted only after commit.
CREATE TABLE security_journal (
    event_id bigint PRIMARY KEY,
    payload text NOT NULL,
    seq bigint UNIQUE,
    previous bytea,
    digest bytea,
    emitted_at timestamptz,
    CHECK ((seq IS NULL AND previous IS NULL AND digest IS NULL AND emitted_at IS NULL)
        OR (seq IS NOT NULL AND seq>0 AND previous IS NOT NULL AND digest IS NOT NULL
            AND octet_length(previous)=32 AND octet_length(digest)=32 AND emitted_at IS NOT NULL))
);
CREATE INDEX security_journal_pending ON security_journal(event_id) WHERE seq IS NULL;
CREATE TABLE security_journal_head (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    seq bigint NOT NULL DEFAULT 0,
    digest bytea NOT NULL DEFAULT decode(repeat('00',32),'hex')
);
INSERT INTO security_journal_head(singleton) VALUES(true);
-- Use a fixed projection. The independent stream contains no free text
-- from permissions, request bodies, logins, codes, cookies or credentials.
CREATE FUNCTION security_payload(e security_events) RETURNS text LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object('id',e.id,'us',(extract(epoch FROM e.at)*1000000)::bigint,
        'kind',e.kind,'operation',e.operation,'level',e.level,'actor',e.actor_id,
        'subject',e.subject_id,'device',e.device,'network',e.network,
        'change',encode(sha256(convert_to(jsonb_build_array(e.previous,e.following)::text,'UTF8')),'hex'))::text;
$$;
CREATE FUNCTION security_enqueue() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO security_journal(event_id,payload) VALUES(NEW.id,security_payload(NEW));
    RETURN NULL;
END;
$$;
CREATE TRIGGER security_enqueue_event AFTER INSERT ON security_events
    FOR EACH ROW EXECUTE FUNCTION security_enqueue();
INSERT INTO security_journal(event_id,payload) SELECT id,security_payload(e) FROM security_events e;
