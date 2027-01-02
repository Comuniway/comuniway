-- Site configuration lives in the current environment's own database.
CREATE TABLE site_revisions (
    revision INTEGER PRIMARY KEY,
    actor_id INTEGER REFERENCES users(id),
    settings JSONB NOT NULL CHECK (jsonb_typeof(settings)='object'),
    summary TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
INSERT INTO site_revisions (revision,settings,summary) VALUES (1,
    '{"name":"Comuniway","description":"Место, где идеи становятся реальностью, а люди — друзьями",
      "logo":"","icon":"","uploadLimitMiB":5,"maintenance":false,
      "maintenanceMessage":"Ведём технические работы. Пожалуйста, зайдите позже.",
      "registration":true,"posts":true,"comments":true,"likes":true,"images":true,"support":true}',
    'Начальные настройки');

CREATE TABLE site_audit (
    id SERIAL PRIMARY KEY,
    actor_id INTEGER NOT NULL REFERENCES users(id),
    action TEXT NOT NULL CHECK (action IN ('site_settings','site_document','site_help','site_announcement')),
    entity_id INTEGER NOT NULL,
    detail TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp()
);
ALTER VIEW admin_events RENAME TO pre_site_events;
CREATE VIEW admin_events AS
SELECT * FROM pre_site_events
UNION ALL
SELECT 'site-'||e.id,e.created_at,e.actor_id,'site',e.action,'site',e.entity_id,
       CASE e.action WHEN 'site_settings' THEN 'Настройки сайта'
            WHEN 'site_document' THEN 'Страницы' WHEN 'site_help' THEN 'База знаний'
            ELSE 'Объявления' END,e.detail,NULL::int
FROM site_audit e;

-- Active branding must not be offered for quarantine as an unused upload.
ALTER VIEW media_catalog RENAME TO pre_site_media_catalog;
CREATE VIEW media_catalog AS
WITH branding AS (SELECT settings FROM site_revisions ORDER BY revision DESC LIMIT 1)
SELECT m.id,m.file_name,m.size_bytes,m.stored_at,m.last_used_at,m.revision,m.quarantined_at,
       m.format,m.upload_count,m.saved_bytes,(m.references_count+b.used)::bigint AS references_count,
       (m.visible_count+b.used)::bigint AS visible_count,m.drafts,m.hidden_count,
       CASE WHEN b.used>0 AND m.state='unused' THEN 'active' ELSE m.state END::text AS state,
       (m.can_quarantine AND b.used=0)::boolean AS can_quarantine,(m.can_purge AND b.used=0)::boolean AS can_purge
FROM pre_site_media_catalog m CROSS JOIN branding
CROSS JOIN LATERAL (
    SELECT (m.file_name=branding.settings->>'logo')::int+(m.file_name=branding.settings->>'icon')::int AS used
) b;
