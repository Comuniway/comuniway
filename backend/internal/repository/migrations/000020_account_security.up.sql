-- Legacy sessions have no trustworthy issuance time or persistence flag.
-- Reauthentication is required once when upgrading from schema version 19.
DELETE FROM sessions;
ALTER TABLE sessions
    ADD COLUMN created_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp(),
    ADD COLUMN expires_at TIMESTAMPTZ NOT NULL,
    ADD COLUMN remember_me BOOLEAN NOT NULL DEFAULT false,
    ADD CONSTRAINT sessions_user_id_fkey FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE;
CREATE INDEX sessions_expires_at_idx ON sessions (expires_at);
CREATE INDEX sessions_user_id_idx ON sessions (user_id);

-- Enforce the FK for all new writes without deleting legacy credentials.
ALTER TABLE auth_passwords
    ADD CONSTRAINT auth_passwords_user_id_fkey FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE NOT VALID;
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM auth_passwords a LEFT JOIN users u ON a.user_id = u.id WHERE u.id IS NULL) THEN
        ALTER TABLE auth_passwords VALIDATE CONSTRAINT auth_passwords_user_id_fkey;
    ELSE
        RAISE WARNING 'Legacy credentials without users require review before validating auth_passwords_user_id_fkey';
    END IF;
END $$;
