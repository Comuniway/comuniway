-- The four routes are fixed. Nothing from this table is public until an
-- administrator explicitly publishes one of the independently saved versions.
CREATE TABLE site_help_categories (
    id SERIAL PRIMARY KEY,
    name TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 2 AND 70),
    revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0)
);
CREATE UNIQUE INDEX site_help_category_name ON site_help_categories(lower(name));
INSERT INTO site_help_categories(name) VALUES ('Общие вопросы'),('Аккаунт'),('Публикации');

CREATE TABLE site_documents (
    id SERIAL PRIMARY KEY,
    page_key TEXT NOT NULL CHECK (page_key IN ('rules','agreement','privacy','about','faq')),
    source_ticket_id INTEGER UNIQUE REFERENCES support_tickets(id),
    draft_version_id INTEGER,
    published_version_id INTEGER,
    published_at TIMESTAMPTZ,
    revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp(),
    CHECK (page_key='faq' OR source_ticket_id IS NULL),
    CHECK ((published_version_id IS NULL) = (published_at IS NULL)),
    CHECK (draft_version_id <> published_version_id)
);
CREATE UNIQUE INDEX site_document_page ON site_documents(page_key) WHERE page_key<>'faq';
INSERT INTO site_documents(page_key) VALUES ('rules'),('agreement'),('privacy'),('about');

-- Restoring an old version creates a new draft. Neither the old text nor
-- the currently public version is overwritten.
CREATE TABLE site_doc_versions (
    id SERIAL PRIMARY KEY,
    document_id INTEGER NOT NULL REFERENCES site_documents(id),
    category_id INTEGER REFERENCES site_help_categories(id),
    actor_id INTEGER NOT NULL REFERENCES users(id),
    title TEXT NOT NULL CHECK (char_length(btrim(title)) BETWEEN 2 AND 150),
    body TEXT NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 30000),
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    UNIQUE(document_id,id)
);
CREATE INDEX site_doc_category ON site_doc_versions(category_id);
ALTER TABLE site_documents
    ADD FOREIGN KEY (id, draft_version_id) REFERENCES site_doc_versions(document_id,id),
    ADD FOREIGN KEY (id, published_version_id) REFERENCES site_doc_versions(document_id,id);

-- Approval belongs to this exact published text. A new draft or a restored
-- copy must be reviewed again, even if an earlier revision was approved.
CREATE TABLE site_doc_releases (
    version_id INTEGER PRIMARY KEY REFERENCES site_doc_versions(id),
    actor_id INTEGER NOT NULL REFERENCES users(id),
    privacy_checked BOOLEAN NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp()
);

CREATE TABLE site_help_votes (
    version_id INTEGER NOT NULL REFERENCES site_doc_versions(id),
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    helpful BOOLEAN NOT NULL,
    PRIMARY KEY (version_id,user_id)
);

-- Project only public columns. No draft, support identifier, reviewer,
-- unpublished category or vote identity can appear in the public API.
CREATE VIEW site_public_documents AS
SELECT d.id,d.page_key,v.title,v.body,v.category_id,d.published_at,v.id AS version_id
FROM site_documents d
JOIN site_doc_versions v ON v.document_id=d.id AND v.id=d.published_version_id
JOIN site_doc_releases r ON r.version_id=v.id
WHERE d.source_ticket_id IS NULL OR r.privacy_checked;
