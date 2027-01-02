-- A stored object is keyed by its on-disk name. Uploads and placements have
-- their own identities: neither an identical upload nor a new avatar can
-- inherit a decision made against a previous placement.
CREATE TABLE media_assets (
    id SERIAL PRIMARY KEY,
    file_name TEXT UNIQUE NOT NULL CHECK (file_name ~ '^[A-Za-z0-9_-]{43}([.][A-Za-z0-9]+)?$'),
    size_bytes BIGINT NOT NULL CHECK (size_bytes >= 0),
    stored_at TIMESTAMPTZ NOT NULL,
    last_used_at TIMESTAMPTZ NOT NULL,
    revision INT NOT NULL DEFAULT 1,
    quarantined_at TIMESTAMPTZ,
    removed_at TIMESTAMPTZ,
    CHECK (removed_at IS NULL OR quarantined_at IS NOT NULL)
);
CREATE INDEX media_assets_date ON media_assets (stored_at DESC, id DESC) WHERE removed_at IS NULL;
CREATE TABLE media_uploads (
    id BIGSERIAL PRIMARY KEY,
    asset_id INT NOT NULL REFERENCES media_assets(id),
    user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    uploaded_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp(),
    original_bytes BIGINT NOT NULL CHECK (original_bytes >= 0),
    stored_bytes BIGINT NOT NULL CHECK (stored_bytes >= 0)
);
CREATE INDEX media_uploads_asset ON media_uploads(asset_id, uploaded_at);
CREATE INDEX media_uploads_author ON media_uploads(user_id, asset_id);
CREATE INDEX media_uploads_date ON media_uploads(uploaded_at);

-- References are populated before the initial disk inventory. Draft text
-- and paths outside our own storage are never copied into the catalogue.
CREATE TABLE media_links (
    id SERIAL PRIMARY KEY,
    file_name TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('avatar','banner','post','comment','draft')),
    subject_id INT NOT NULL,
    author_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    profile_url TEXT,
    detached_at TIMESTAMPTZ,
    CHECK ((kind IN ('avatar','banner')) = (profile_url IS NOT NULL))
);
CREATE UNIQUE INDEX media_current_link ON media_links(kind,subject_id,file_name) WHERE detached_at IS NULL;
CREATE INDEX media_link_lookup ON media_links(file_name);
CREATE INDEX media_link_author ON media_links(author_id);
ALTER TABLE post_reports
    DROP CONSTRAINT post_reports_check,
    ADD COLUMN media_link_id INT REFERENCES media_links(id),
    ADD UNIQUE(media_link_id,user_id),
    ADD CHECK (num_nonnulls(post_id,comment_id,profile_id,media_link_id)=1);
ALTER TABLE report_decisions
    DROP CONSTRAINT report_decisions_check1,
    ADD COLUMN media_link_id INT REFERENCES media_links(id),
    ADD CHECK (num_nonnulls(post_id,comment_id,profile_id,media_link_id)=1);
CREATE UNIQUE INDEX media_one_hide ON report_decisions(media_link_id)
    WHERE media_link_id IS NOT NULL AND action='hide' AND restored_at IS NULL;
CREATE INDEX media_reports_history ON report_decisions(media_link_id) WHERE media_link_id IS NOT NULL;

CREATE VIEW media_places AS
SELECT l.id, l.file_name, l.kind, l.subject_id, l.author_id, l.profile_url, l.detached_at, d.id AS hide_id,
       COALESCE(p.title,'')::text AS title,
       (l.detached_at IS NULL AND l.kind IN ('avatar','banner','post') AND d.id IS NULL
           AND (l.kind<>'post' OR (p.id IS NOT NULL AND p.hidden_by_report_id IS NULL)))::boolean AS visible,
       (l.detached_at IS NULL AND (p.hidden_by_report_id IS NOT NULL OR c.hidden_by_report_id IS NOT NULL))::boolean AS parent_hidden,
       EXISTS (SELECT 1 FROM post_reports r WHERE r.media_link_id=l.id) AS pending
FROM media_links l
LEFT JOIN comments c ON l.kind='comment' AND c.id=l.subject_id
LEFT JOIN posts p ON p.id=CASE WHEN l.kind='post' THEN l.subject_id ELSE c.post_id END
LEFT JOIN report_decisions d ON d.media_link_id=l.id AND d.action='hide' AND d.restored_at IS NULL
WHERE l.detached_at IS NULL OR d.id IS NOT NULL OR EXISTS (SELECT 1 FROM post_reports r WHERE r.media_link_id=l.id);

CREATE FUNCTION media_suppressed(f TEXT) RETURNS BOOLEAN LANGUAGE sql STABLE AS $$
    SELECT EXISTS (SELECT 1 FROM media_places WHERE file_name=f AND (hide_id IS NOT NULL OR parent_hidden))
       AND NOT EXISTS (SELECT 1 FROM media_places WHERE file_name=f AND visible);
$$;

-- Only storage on this instance or relative paths are managed here. An
-- unrelated host with the same path must not count as a public placement.
CREATE FUNCTION media_names(body TEXT) RETURNS SETOF TEXT LANGUAGE sql IMMUTABLE AS $$
    SELECT m[1] FROM regexp_matches(COALESCE(body,''),
        '(?<![[:alnum:]_./%~-])(?:(?:https?:)?//(?:dev[.]comuniway[.]com|localhost|127[.]0[.]0[.]1|[[]::1[]])(?::[0-9]+)?)?/storage/media/([A-Za-z0-9_-]{43}(?:[.][A-Za-z0-9]+)?)(?![A-Za-z0-9_-])', 'g') m;
$$;

CREATE FUNCTION sync_media_links(k TEXT, subject INT, author INT, content_body TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
    files TEXT[];
    f TEXT;
    asset media_assets%ROWTYPE;
BEGIN
    SELECT ARRAY(SELECT DISTINCT name FROM media_names(content_body) name) INTO files;
    -- The same row lock serializes attachment, quarantine, upload and removal.
    FOR f IN SELECT DISTINCT fn FROM (
          SELECT unnest(files) AS fn
          UNION ALL SELECT file_name FROM media_links
              WHERE kind=k AND subject_id=subject AND detached_at IS NULL
        ) names ORDER BY fn
    LOOP
        IF f=ANY(files) AND EXISTS (SELECT 1 FROM media_links WHERE kind=k
            AND subject_id=subject AND file_name=f AND detached_at IS NULL) THEN
            IF k IN ('avatar','banner') AND EXISTS (SELECT 1 FROM media_places
                WHERE kind=k AND subject_id=subject AND file_name=f AND detached_at IS NULL AND hide_id IS NOT NULL) THEN
                RAISE EXCEPTION 'media_unavailable' USING ERRCODE='P0601';
            END IF;
            CONTINUE;
        END IF;
        -- Clearing a moderated profile slot does not sever its precise
        -- restore target. Choosing a replacement does, even if later cleared.
        IF k IN ('avatar','banner') AND cardinality(files)=0 AND EXISTS (
            SELECT 1 FROM media_links l JOIN report_decisions d ON d.media_link_id=l.id
            WHERE l.kind=k AND l.subject_id=subject AND l.file_name=f AND l.detached_at IS NULL
            AND d.action='hide' AND d.restored_at IS NULL) THEN CONTINUE; END IF;
        UPDATE media_assets SET revision=revision+1, last_used_at=clock_timestamp()
            WHERE file_name=f RETURNING * INTO asset;
        IF f=ANY(files) THEN
            IF asset.quarantined_at IS NOT NULL OR (k IN ('avatar','banner','post') AND
                (media_suppressed(f) OR EXISTS (SELECT 1 FROM media_places
                     WHERE file_name=f AND hide_id IS NOT NULL AND author_id=author))) THEN
                RAISE EXCEPTION 'media_unavailable' USING ERRCODE='P0601';
            END IF;
            INSERT INTO media_links(file_name,kind,subject_id,author_id,profile_url)
            VALUES(f,k,subject,author,CASE WHEN k IN ('avatar','banner') THEN content_body END);
        ELSE
            UPDATE media_links SET detached_at=clock_timestamp() WHERE kind=k
                AND subject_id=subject AND file_name=f AND detached_at IS NULL;
        END IF;
    END LOOP;
END;
$$;

CREATE FUNCTION track_media_usage() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
    IF TG_TABLE_NAME='users' THEN
        PERFORM sync_media_links('avatar',NEW.id,NEW.id,NEW.avatar_url);
        PERFORM sync_media_links('banner',NEW.id,NEW.id,NEW.banner_url);
    ELSIF TG_TABLE_NAME='posts' THEN
        IF TG_OP='DELETE' THEN PERFORM sync_media_links('post',OLD.id,OLD.user_id,NULL);
        ELSE PERFORM sync_media_links('post',NEW.id,NEW.user_id,concat_ws(' ',NEW.content,NEW.files,NEW.seo_meta)); END IF;
    ELSIF TG_TABLE_NAME='comments' THEN
        IF TG_OP='DELETE' THEN PERFORM sync_media_links('comment',OLD.id,OLD.user_id,NULL);
        ELSE PERFORM sync_media_links('comment',NEW.id,NEW.user_id,NEW.content); END IF;
    ELSE
        IF TG_OP='DELETE' THEN PERFORM sync_media_links('draft',OLD.user_id,OLD.user_id,NULL);
        ELSE PERFORM sync_media_links('draft',NEW.user_id,NEW.user_id,NEW.draft::text); END IF;
    END IF;
    RETURN NULL;
END;
$$;
CREATE TRIGGER media_profile AFTER INSERT OR UPDATE OF avatar_url,banner_url ON users
    FOR EACH ROW EXECUTE FUNCTION track_media_usage();
CREATE TRIGGER media_posts AFTER INSERT OR UPDATE OF content,files,seo_meta OR DELETE ON posts
    FOR EACH ROW EXECUTE FUNCTION track_media_usage();
CREATE TRIGGER media_comments AFTER INSERT OR UPDATE OF content OR DELETE ON comments
    FOR EACH ROW EXECUTE FUNCTION track_media_usage();
CREATE TRIGGER media_drafts AFTER INSERT OR UPDATE OF draft OR DELETE ON post_drafts
    FOR EACH ROW EXECUTE FUNCTION track_media_usage();

-- Backfill both public and hidden references without triggering moderation,
-- sending notices, or assigning an assumed uploader to a historical file.
INSERT INTO media_links(kind,subject_id,author_id,file_name,profile_url)
SELECT DISTINCT kind,subject_id,author_id,matched,
       CASE WHEN kind IN ('avatar','banner') THEN source END
FROM (
    SELECT 'avatar'::text AS kind,id AS subject_id,id AS author_id,avatar_url AS source FROM users
    UNION ALL SELECT 'banner',id,id,banner_url FROM users
    UNION ALL SELECT 'post',id,user_id,concat_ws(' ',content,files,seo_meta) FROM posts
    UNION ALL SELECT 'comment',id,user_id,content FROM comments
    UNION ALL SELECT 'draft',user_id,user_id,draft::text FROM post_drafts
) sources CROSS JOIN LATERAL media_names(source) matched;

-- Preserve the raw post and attachments for restoration. All public feeds,
-- detail views and searches read through the same visibility boundary.
CREATE FUNCTION media_visible_text(post_key INT, body TEXT) RETURNS TEXT LANGUAGE plpgsql STABLE AS $$
DECLARE f TEXT;
BEGIN
    FOR f IN SELECT l.file_name FROM media_links l JOIN report_decisions d ON d.media_link_id=l.id
        WHERE l.kind='post' AND l.subject_id=post_key AND l.detached_at IS NULL
          AND d.action='hide' AND d.restored_at IS NULL
    LOOP
        body:=replace(body,'/storage/media/'||f,'/media-hidden.svg');
    END LOOP;
    RETURN body;
END;
$$;
CREATE FUNCTION media_visible_files(post_key INT, body JSONB) RETURNS JSONB LANGUAGE plpgsql STABLE AS $$
BEGIN
    IF body IS NULL OR jsonb_typeof(body)<>'array' THEN RETURN body; END IF;
    RETURN COALESCE((SELECT jsonb_agg(entry ORDER BY position) FROM jsonb_array_elements(body)
        WITH ORDINALITY AS item(entry,position)
        WHERE NOT EXISTS (SELECT 1 FROM media_links l JOIN report_decisions d ON d.media_link_id=l.id
            WHERE l.kind='post' AND l.subject_id=post_key AND l.detached_at IS NULL AND d.action='hide'
              AND d.restored_at IS NULL AND strpos(entry::text,'/storage/media/'||l.file_name)>0)), '[]'::jsonb);
END;
$$;
CREATE OR REPLACE VIEW visible_posts AS
SELECT id,uuid,category_id,type,title,media_visible_text(id,content)::text AS content,user_id,
       media_visible_text(id,seo_meta::text)::jsonb AS seo_meta,media_visible_files(id,files)::jsonb AS files,
       created_at,updated_at,pinned,locked
FROM posts WHERE hidden_by_report_id IS NULL;

CREATE FUNCTION media_label(k TEXT, target INT) RETURNS TEXT LANGUAGE sql IMMUTABLE AS $$
    SELECT (CASE k WHEN 'avatar' THEN 'Аватар участника' WHEN 'banner' THEN 'Обложка профиля'
      ELSE 'Изображение в посте' END) || ' №' || target;
$$;
CREATE OR REPLACE VIEW admin_report_items AS
SELECT r.id,r.user_id AS reporter_id,r.created_at,r.reason,r.profile_snapshot,
       COALESCE(r.post_id,c.post_id) AS post_id,r.comment_id,r.profile_id,
       COALESCE(p.user_id,c.user_id,r.profile_id,l.author_id)::int AS author_id,
       NULL::int AS decision_id,r.created_at AS sort_at,r.media_link_id
FROM post_reports r LEFT JOIN posts p ON p.id=r.post_id LEFT JOIN comments c ON c.id=r.comment_id
LEFT JOIN media_links l ON l.id=r.media_link_id
UNION ALL
SELECT r.id,r.user_id,r.created_at,r.reason,r.profile_snapshot,COALESCE(d.post_id,c.post_id),d.comment_id,d.profile_id,
       COALESCE(p.user_id,c.user_id,d.profile_id,l.author_id)::int,d.id,d.decided_at,d.media_link_id
FROM reviewed_reports r JOIN report_decisions d ON d.id=r.decision_id LEFT JOIN posts p ON p.id=d.post_id
LEFT JOIN comments c ON c.id=d.comment_id LEFT JOIN media_links l ON l.id=d.media_link_id;

CREATE OR REPLACE VIEW admin_queue_items AS
SELECT * FROM admin_report_items
UNION ALL
SELECT d.id,NULL::int,d.decided_at,''::text,NULL::text,COALESCE(d.post_id,c.post_id),
       d.comment_id,NULL::int,COALESCE(p.user_id,c.user_id,l.author_id),d.id,d.decided_at,d.media_link_id
FROM report_decisions d LEFT JOIN comments c ON c.id=d.comment_id LEFT JOIN posts p ON p.id=d.post_id
LEFT JOIN media_links l ON l.id=d.media_link_id
WHERE (d.batch_id IS NOT NULL OR d.media_link_id IS NOT NULL) AND d.action='hide' AND d.restored_at IS NULL
  AND NOT EXISTS (SELECT 1 FROM reviewed_reports r WHERE r.id=d.id);

-- Link media decisions to the normal author timeline, appeals and inbox.
CREATE OR REPLACE VIEW moderation_decisions AS
SELECT a.id,a.action AS kind,a.user_id,a.actor_id,a.reason,a.created_at,a.original_expiry,a.expires_at,
       CASE WHEN a.lifted THEN 'reversed' WHEN a.expires_at<=statement_timestamp() THEN 'expired'
            ELSE 'active' END AS state,
       0 AS item_id,''::text AS title,''::text AS excerpt,a.id AS account_action_id,NULL::int AS hide_id
FROM account_decisions a
UNION ALL
SELECT d.id,CASE WHEN l.id IS NOT NULL THEN 'media' WHEN d.comment_id IS NULL THEN 'post' ELSE 'comment' END,
       COALESCE(l.author_id,c.user_id,p.user_id),d.actor_id,
       COALESCE(d.public_reason,'Материал скрыт по решению администрации форума.'),
       d.decided_at,NULL::timestamptz,NULL::timestamptz,
       CASE WHEN d.restored_at IS NULL THEN 'active' ELSE 'reversed' END,
       COALESCE(l.id,d.comment_id,d.post_id),CASE WHEN l.id IS NOT NULL THEN media_label(l.kind,l.subject_id)
           ELSE COALESCE(p.title,'') END,COALESCE(left(COALESCE(c.content,p.content),600),''),
       0,d.id
FROM report_decisions d LEFT JOIN comments c ON c.id=d.comment_id LEFT JOIN posts p ON p.id=d.post_id
LEFT JOIN media_links l ON l.id=d.media_link_id WHERE d.action='hide';
CREATE OR REPLACE FUNCTION notify_visibility() RETURNS TRIGGER AS $$
BEGIN
    INSERT INTO moderation_notices(user_id,kind,message)
    SELECT user_id,CASE WHEN NEW.restored_at IS NULL THEN 'content_hidden' ELSE 'content_restored' END,
        CASE WHEN kind='media' THEN title || CASE WHEN NEW.restored_at IS NULL THEN ' — изображение скрыто. ' || reason
                ELSE ' — скрытие отменено.' END
        ELSE CASE WHEN kind='post' THEN 'Пост №' ELSE 'Комментарий №' END || item_id ||
             CASE WHEN NEW.restored_at IS NULL THEN ' скрыт. '||reason ELSE ' восстановлен.' END END
    FROM moderation_decisions WHERE hide_id=NEW.id;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TABLE media_events (
    id SERIAL PRIMARY KEY,
    actor_id INT NOT NULL REFERENCES users(id),
    happened_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    asset_id INT NOT NULL REFERENCES media_assets(id),
    action TEXT NOT NULL CHECK (action IN ('block','quarantine','release','purge')),
    note TEXT NOT NULL CHECK (char_length(btrim(note)) BETWEEN 1 AND 1000)
);
CREATE TABLE media_previews (
    token UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    actor_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at TIMESTAMPTZ NOT NULL DEFAULT (statement_timestamp()+INTERVAL '10 minutes'),
    snapshot JSONB NOT NULL
);
CREATE INDEX media_previews_expiry ON media_previews(actor_id,expires_at);
CREATE OR REPLACE VIEW admin_events AS
SELECT j.* FROM admin_journal j WHERE j.scope<>'reports' OR NOT EXISTS
    (SELECT 1 FROM report_decisions d WHERE d.id=j.report_id AND d.media_link_id IS NOT NULL)
UNION ALL
SELECT 'moderation-' || e.id,e.happened_at,e.actor_id,'automod',e.action,e.subject,
       COALESCE(e.target_id,e.id),e.label,e.note,NULL::int FROM moderation_events e
UNION ALL
SELECT 'review-' || e.id,e.happened_at,e.actor_id,'appeals',e.action,e.subject,
       e.target_id,e.label,e.note,NULL::int FROM review_events e
UNION ALL
SELECT 'media-' || e.id,e.happened_at,e.actor_id,'media',e.action,'media',e.asset_id,a.file_name,e.note,NULL::int
FROM media_events e JOIN media_assets a ON a.id=e.asset_id
UNION ALL
SELECT 'media-'||ev.key||d.id,ev.at_time,ev.actor_id,'media',ev.action,'media',a.id,
    media_label(l.kind,l.subject_id)||' · '||a.file_name,ev.note,r.id
FROM report_decisions d JOIN media_links l ON l.id=d.media_link_id JOIN media_assets a ON a.file_name=l.file_name
LEFT JOIN reviewed_reports r ON r.id=d.id
CROSS JOIN LATERAL (
    SELECT 'decision-' AS key,d.decided_at AS at_time,d.actor_id,d.action,d.note
    UNION ALL SELECT 'restore-',d.restored_at,d.restored_by,'restore',d.restore_note WHERE d.restored_at IS NOT NULL
) ev;

CREATE VIEW media_catalog AS
SELECT a.id,a.file_name,a.size_bytes,a.stored_at,a.last_used_at,a.revision,a.quarantined_at,
       CASE WHEN a.file_name ~ '[.]jpe?g$' THEN 'jpeg' WHEN a.file_name ~ '[.](png|gif|webp)$'
            THEN split_part(a.file_name,'.',2) ELSE 'other' END AS format,
       u.upload_count,u.saved_bytes,l.references_count,l.visible_count,l.drafts,l.hidden_count,
       CASE WHEN a.quarantined_at IS NOT NULL THEN 'quarantine'
            WHEN l.references_count=0 THEN 'unused'
            WHEN l.hidden_count>0 AND l.visible_count=0 THEN 'blocked' ELSE 'active' END AS state,
       (a.quarantined_at IS NULL AND l.references_count=0
           AND a.last_used_at<=statement_timestamp()-INTERVAL '24 hours')::boolean AS can_quarantine,
       (a.quarantined_at IS NOT NULL AND l.references_count=0
           AND a.quarantined_at<=statement_timestamp()-INTERVAL '30 days')::boolean AS can_purge
FROM media_assets a
CROSS JOIN LATERAL (
    SELECT count(*) AS upload_count,
        COALESCE(sum(greatest(0,original_bytes-stored_bytes)),0)::bigint AS saved_bytes
    FROM media_uploads WHERE asset_id=a.id AND uploaded_at>=a.stored_at
) u
CROSS JOIN LATERAL (
    SELECT count(*) AS references_count,count(*) FILTER (WHERE visible) AS visible_count,
        count(*) FILTER (WHERE kind='draft') AS drafts,
        count(*) FILTER (WHERE hide_id IS NOT NULL OR parent_hidden) AS hidden_count
    FROM media_places WHERE file_name=a.file_name
) l
WHERE a.removed_at IS NULL;

CREATE OR REPLACE VIEW moderation_items AS
SELECT 'post'::text AS kind, p.id, p.user_id AS author_id, p.id AS post_id,
       p.title, left(p.content,600) AS excerpt, p.created_at, p.moderation_revision AS revision,
       p.hidden_by_report_id AS hidden_id, false AS parent_hidden, d.batch_id, true AS available
FROM posts p LEFT JOIN report_decisions d ON d.id=p.hidden_by_report_id
UNION ALL
SELECT 'comment', c.id, c.user_id, c.post_id, p.title, left(c.content,600), c.created_at, c.moderation_revision,
       c.hidden_by_report_id, p.hidden_by_report_id IS NOT NULL, d.batch_id, true
FROM comments c JOIN posts p ON p.id=c.post_id LEFT JOIN report_decisions d ON d.id=c.hidden_by_report_id
UNION ALL
SELECT 'report', r.id, r.reporter_id, r.post_id,
       CASE WHEN r.media_link_id IS NOT NULL THEN 'Жалоба на изображение №' || r.media_link_id
            WHEN r.comment_id IS NOT NULL THEN 'Жалоба на комментарий №' || r.comment_id
            WHEN r.profile_id IS NOT NULL THEN 'Жалоба на профиль №' || r.profile_id
            ELSE 'Жалоба на пост №' || r.post_id END,
       left(r.reason,1000), r.created_at, r.id, NULL::int, false, NULL::int, r.decision_id IS NULL
FROM admin_report_items r;
