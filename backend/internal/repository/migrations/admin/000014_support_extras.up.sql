-- Bytes are private files. Neither file names nor public media URLs go into messages.
CREATE TABLE support_images (
    id SERIAL PRIMARY KEY,
    owner_id INTEGER NOT NULL REFERENCES users(id),
    message_id INTEGER REFERENCES support_messages(id),
    storage_key UUID NOT NULL UNIQUE DEFAULT gen_random_uuid(),
    byte_size INTEGER NOT NULL CHECK (byte_size BETWEEN 1 AND 5242880),
    created_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp()
);
CREATE INDEX support_image_owner ON support_images(owner_id,created_at);
CREATE INDEX support_image_message ON support_images(message_id);

CREATE TABLE support_templates (
    id SERIAL PRIMARY KEY,
    title TEXT NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 100),
    body TEXT NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 4000),
    revision INTEGER NOT NULL DEFAULT 1
);
CREATE UNIQUE INDEX support_template_name ON support_templates(lower(title));
CREATE TABLE support_template_events (
    id SERIAL PRIMARY KEY,
    actor_id INTEGER NOT NULL REFERENCES users(id),
    template_id INTEGER NOT NULL,
    title TEXT NOT NULL,
    note TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
ALTER VIEW admin_events RENAME TO pre_support_template_events;
CREATE VIEW admin_events AS
SELECT * FROM pre_support_template_events
UNION ALL
SELECT 'reply-template-'||e.id,e.created_at,e.actor_id,'support','support_template','support',
       e.template_id,e.title,e.note,NULL::int
FROM support_template_events e;

CREATE INDEX support_period ON support_tickets(created_at);
