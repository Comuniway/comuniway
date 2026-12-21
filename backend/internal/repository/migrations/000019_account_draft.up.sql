-- Account-only fields are deliberately excluded from the forum_members view.
ALTER TABLE users ADD COLUMN IF NOT EXISTS birth_date DATE;
ALTER TABLE users ADD COLUMN IF NOT EXISTS policy_accepted_at TIMESTAMPTZ;

-- Keep the revision even for a cleared draft to reject writes from stale tabs.
CREATE TABLE IF NOT EXISTS post_drafts (
    user_id INTEGER PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
    revision INTEGER NOT NULL CHECK (revision > 0),
    draft JSONB CHECK (draft IS NULL OR jsonb_typeof(draft) = 'object'),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
