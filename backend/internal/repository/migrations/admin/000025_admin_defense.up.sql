-- Staff without a factor retain their forum account and their assignment.
-- Every delegated SQL permission check uses this view, including support.
CREATE FUNCTION security_staff_assigned(uid integer) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT FROM admin_staff_grants g WHERE g.user_id=uid
    AND g.role_id IS NOT NULL AND NOT g.suspended
    AND (g.expires_at IS NULL OR g.expires_at>statement_timestamp()))
$$;

CREATE OR REPLACE VIEW admin_active_staff AS
SELECT g.user_id, g.role_id, r.rank,
       CASE WHEN g.all_categories THEN r.permissions
            ELSE array_remove(array_remove(r.permissions,'categories'),'filters') END AS permissions,
       g.all_categories
FROM admin_staff_grants g
JOIN admin_staff_roles r ON r.id = g.role_id
JOIN users u ON u.id = g.user_id
WHERE u.role IN ('member','moderator') AND NOT g.suspended
  AND (g.expires_at IS NULL OR g.expires_at > statement_timestamp())
  AND (NOT ('reports'=ANY(r.permissions)) OR g.all_categories OR EXISTS (SELECT 1 FROM admin_staff_categories c WHERE c.user_id = g.user_id))
  AND NOT EXISTS (SELECT 1 FROM active_restrictions a WHERE a.user_id = g.user_id AND a.action = 'ban')
  AND EXISTS (SELECT FROM security_factors f WHERE f.user_id=g.user_id);

INSERT INTO security_events(subject_id,kind)
SELECT user_id,'staff_factor_required' FROM admin_staff_grants g
WHERE security_staff_assigned(g.user_id)
  AND NOT EXISTS (SELECT FROM security_factors f WHERE f.user_id=g.user_id);

-- Invalidate issued permits if a key is retired, including a revocation
-- from the same browser in which an action prompt was left open.
CREATE FUNCTION security_key_invalidate_permits() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM security_action_permits WHERE session_id IN
    (SELECT session_id FROM sessions WHERE user_id=OLD.user_id);
  RETURN NULL;
END;
$$;
CREATE TRIGGER security_key_retired AFTER DELETE ON security_keys
  FOR EACH ROW EXECUTE FUNCTION security_key_invalidate_permits();

-- Incidents are created and resolved manually. Preserve their original event
-- and append every decision without changing the source security events.
CREATE TABLE security_cases (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    event_id bigint UNIQUE NOT NULL REFERENCES security_events(id),
    revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
    severity text NOT NULL CHECK(severity IN ('low','medium','high','critical')),
    state text NOT NULL CHECK(state IN ('new','investigating','closed','falsePositive')),
    assignee_id integer,
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX security_cases_recent ON security_cases(updated_at DESC,id DESC);
CREATE TABLE security_case_history (
    case_id bigint NOT NULL REFERENCES security_cases(id),
    revision integer NOT NULL,
    at timestamptz NOT NULL DEFAULT clock_timestamp(),
    actor_id integer NOT NULL,
    assignee_id integer,
    severity text NOT NULL,
    state text NOT NULL,
    note text NOT NULL CHECK(char_length(note) BETWEEN 1 AND 1000),
    PRIMARY KEY(case_id,revision)
);
-- The links are frozen at creation. Reopening the case must not silently
-- expand its scope to future activity of the subject.
CREATE TABLE security_case_events (
    case_id bigint NOT NULL REFERENCES security_cases(id),
    event_id bigint NOT NULL REFERENCES security_events(id),
    PRIMARY KEY(case_id,event_id)
);

-- Receipts are produced by an operator comparing the local system journal.
-- The web application exposes no write endpoint for these records.
CREATE TABLE security_journal_checks (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    checked_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    status text NOT NULL CHECK(status IN ('verified','mismatch','unavailable')),
    expected_seq bigint NOT NULL CHECK(expected_seq>0),
    expected_digest bytea NOT NULL CHECK(octet_length(expected_digest)=32),
    after_seq bigint NOT NULL CHECK(after_seq>=0 AND after_seq<expected_seq),
    repeats bigint NOT NULL DEFAULT 0 CHECK(repeats>=0),
    operator_name name NOT NULL DEFAULT session_user
);
CREATE INDEX security_verified_seq ON security_journal_checks(expected_seq DESC) WHERE status='verified';
-- A later discrepancy revokes trust from the beginning of the disputed
-- interval. A temporary read error alone does not invalidate older evidence.
CREATE INDEX security_disputed_ranges ON security_journal_checks(id,after_seq) WHERE status='mismatch';
CREATE VIEW security_journal_anchors AS
SELECT c.id, c.expected_seq, c.expected_digest
FROM security_journal_checks c JOIN security_journal j
  ON j.seq=c.expected_seq AND j.digest=c.expected_digest AND j.emitted_at IS NOT NULL
WHERE c.status='verified' AND NOT EXISTS (
  SELECT FROM security_journal_checks d
  WHERE d.status='mismatch' AND d.id>c.id AND d.after_seq<c.expected_seq
);
ALTER TABLE admin_release_history ADD COLUMN protection integer NOT NULL DEFAULT 0;
