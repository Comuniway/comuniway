CREATE TABLE site_announcements (
    id SERIAL PRIMARY KEY,
    revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
    title TEXT NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 120),
    body TEXT NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 1000),
    placement TEXT NOT NULL CHECK (placement IN ('home','global')),
    audience TEXT[] NOT NULL CHECK (
        cardinality(audience) BETWEEN 1 AND 5 AND
        audience <@ ARRAY['guest','member','moderator','rude','superAdmin']
    ),
    starts_at TIMESTAMPTZ NOT NULL,
    ends_at TIMESTAMPTZ NOT NULL CHECK (ends_at > starts_at),
    published BOOLEAN NOT NULL DEFAULT false,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp()
);
CREATE INDEX site_announcement_window ON site_announcements(ends_at,starts_at) WHERE published;
CREATE INDEX site_announcement_order ON site_announcements(updated_at DESC,id DESC);

-- The browser generates a new random identifier per announcement revision.
-- It is deliberately unrelated to an account, session or analytics ID.
CREATE TABLE site_announcement_events (
    announcement_id INTEGER NOT NULL REFERENCES site_announcements(id),
    revision INTEGER NOT NULL CHECK (revision > 0),
    visitor_id UUID NOT NULL,
    dismissed BOOLEAN NOT NULL DEFAULT false,
    PRIMARY KEY (announcement_id,revision,visitor_id)
);
