-- Internal notes are never the explanation sent to an author.
ALTER TABLE report_decisions ADD COLUMN public_reason TEXT
    CHECK (public_reason IS NULL OR (action = 'hide' AND char_length(btrim(public_reason)) BETWEEN 1 AND 1000));

CREATE TABLE appeals (
    id SERIAL PRIMARY KEY,
    account_action_id INTEGER REFERENCES account_actions(id),
    hide_id INTEGER REFERENCES report_decisions(id) ON DELETE CASCADE,
    message TEXT NOT NULL CHECK (char_length(btrim(message)) BETWEEN 1 AND 1000),
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','reviewing','approved','rejected')),
    revision INTEGER NOT NULL DEFAULT 1,
    internal_note TEXT NOT NULL DEFAULT '' CHECK (char_length(internal_note) <= 1000),
    reviewer_id INTEGER REFERENCES users(id),
    resolution TEXT CHECK (resolution IN ('reverse','shorten','uphold')),
    reply TEXT CHECK (char_length(btrim(reply)) BETWEEN 1 AND 1000),
    resolved_at TIMESTAMPTZ,
    shortened_until TIMESTAMPTZ,
    CHECK (num_nonnulls(account_action_id, hide_id) = 1),
    CHECK ((status IN ('new','reviewing') AND num_nonnulls(resolution, reply, resolved_at) = 0)
        OR (status IN ('approved','rejected') AND num_nonnulls(resolution, reply, resolved_at, reviewer_id) = 4
            AND (status = 'rejected') = (resolution = 'uphold'))),
    CHECK ((shortened_until IS NOT NULL) = (resolution IS NOT DISTINCT FROM 'shorten')),
    CHECK (shortened_until IS NULL OR (account_action_id IS NOT NULL AND shortened_until > resolved_at))
);
CREATE UNIQUE INDEX appeals_open_account ON appeals (account_action_id) WHERE resolved_at IS NULL;
CREATE UNIQUE INDEX appeals_open_hide ON appeals (hide_id) WHERE resolved_at IS NULL;
CREATE INDEX appeals_account_history ON appeals (account_action_id, id DESC) WHERE account_action_id IS NOT NULL;
CREATE INDEX appeals_hide_history ON appeals (hide_id, id DESC) WHERE hide_id IS NOT NULL;
CREATE INDEX appeals_queue ON appeals (status, id);
CREATE INDEX appeals_resolved ON appeals (resolved_at) WHERE resolved_at IS NOT NULL;

-- Only the most recent password-verified attempt can submit for this ban.
-- The ticket cannot be exchanged for a session, or used for another decision.
CREATE TABLE ban_appeal_tickets (
    action_id INTEGER PRIMARY KEY REFERENCES account_actions(id) ON DELETE CASCADE,
    token UUID NOT NULL UNIQUE DEFAULT gen_random_uuid(),
    expires_at TIMESTAMPTZ NOT NULL DEFAULT (statement_timestamp() + INTERVAL '15 minutes')
);

-- Preserve the original term in the audit history. All existing enforcement
-- paths, including login and publishing, consume this single effective term.
CREATE VIEW account_decisions AS
SELECT a.id, a.user_id, a.actor_id, a.action, a.reason, a.created_at, a.expires_at AS original_expiry,
       LEAST(a.expires_at, (SELECT min(r.shortened_until) FROM appeals r WHERE r.account_action_id=a.id))::timestamptz AS expires_at,
       EXISTS (SELECT 1 FROM account_actions undo WHERE undo.lifted_id=a.id)
         OR EXISTS (SELECT 1 FROM appeals r WHERE r.account_action_id=a.id AND r.resolution='reverse') AS lifted
FROM account_actions a WHERE a.action IN ('warn','mute','ban');

CREATE OR REPLACE VIEW active_restrictions AS
SELECT a.id, a.user_id, a.action, a.reason, a.expires_at
FROM account_decisions a
WHERE a.action IN ('mute','ban') AND NOT a.lifted
    AND (a.expires_at IS NULL OR a.expires_at > statement_timestamp());

-- An account action and a hide can have the same numeric ID. Never join
-- by ID alone. The author of a comment is independent of the post owner.
CREATE VIEW moderation_decisions AS
SELECT a.id, a.action AS kind, a.user_id, a.actor_id, a.reason, a.created_at, a.original_expiry, a.expires_at,
       CASE WHEN a.lifted THEN 'reversed' WHEN a.expires_at <= statement_timestamp() THEN 'expired'
            ELSE 'active' END AS state,
       0 AS item_id, ''::text AS title, ''::text AS excerpt, a.id AS account_action_id, NULL::int AS hide_id
FROM account_decisions a
UNION ALL
SELECT d.id, CASE WHEN d.comment_id IS NULL THEN 'post' ELSE 'comment' END,
       COALESCE(c.user_id,p.user_id), d.actor_id,
       COALESCE(d.public_reason,'Материал скрыт по решению администрации форума.'),
       d.decided_at, NULL::timestamptz, NULL::timestamptz,
       CASE WHEN d.restored_at IS NULL THEN 'active' ELSE 'reversed' END,
       COALESCE(d.comment_id,d.post_id), COALESCE(p.title,''), left(COALESCE(c.content,p.content),600),
       0, d.id
FROM report_decisions d LEFT JOIN comments c ON c.id=d.comment_id
LEFT JOIN posts p ON p.id=d.post_id
WHERE d.action='hide';

CREATE TABLE decision_templates (
    id SERIAL PRIMARY KEY,
    name TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
    body TEXT NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 1000),
    revision INTEGER NOT NULL DEFAULT 1
);
CREATE UNIQUE INDEX decision_templates_name ON decision_templates (lower(name COLLATE pg_unicode_fast));
INSERT INTO decision_templates (name,body) VALUES
    ('Спам','Публикация содержит повторяющиеся сообщения. Пожалуйста, оставьте одну копию материала.'),
    ('Оскорбления','В сообщении есть оскорбления. Пожалуйста, обсуждайте аргументы и избегайте перехода на личности.'),
    ('Реклама','Размещение рекламы в этом разделе запрещено правилами форума.'),
    ('Правила раздела','Материал нарушает правила раздела. Пожалуйста, ознакомьтесь с ними перед публикацией.'),
    ('Ошибочное ограничение','Мы повторно проверили обстоятельства и отменили ошибочное решение. Приносим извинения.');

CREATE TABLE review_events (
    id SERIAL PRIMARY KEY,
    actor_id INTEGER NOT NULL REFERENCES users(id),
    happened_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    subject TEXT NOT NULL CHECK (subject IN ('appeal','template')),
    action TEXT NOT NULL CHECK (action IN ('submit','review','note','reverse','shorten','uphold',
        'template_create','template_edit','template_delete')),
    target_id INTEGER NOT NULL,
    label TEXT NOT NULL,
    note TEXT NOT NULL
);
CREATE OR REPLACE VIEW admin_events AS
SELECT * FROM admin_journal
UNION ALL
SELECT 'moderation-' || e.id, e.happened_at, e.actor_id, 'automod', e.action, e.subject,
       COALESCE(e.target_id,e.id), e.label, e.note, NULL::int FROM moderation_events e
UNION ALL
SELECT 'review-' || e.id, e.happened_at, e.actor_id, 'appeals', e.action, e.subject,
       e.target_id, e.label, e.note, NULL::int FROM review_events e;

-- System messages do not join to a hidden publication or expose a reporter,
-- moderator, sanction or private note. Use the existing inbox sequence.
CREATE TABLE moderation_notices (
    id INTEGER PRIMARY KEY DEFAULT nextval('forum_notifications_id_seq'),
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('report_received','report_accepted','report_dismissed',
        'appeal_result','content_hidden','content_restored')),
    message TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    read_at TIMESTAMPTZ
);
CREATE INDEX moderation_inbox ON moderation_notices (user_id,id DESC);
CREATE OR REPLACE VIEW user_inbox AS
SELECT n.id, n.recipient_id, n.actor_id, n.kind, n.created_at, n.read_at, n.post_id, n.comment_id,
       NULL::text AS reason, NULL::timestamptz AS expires_at FROM visible_notifications n
UNION ALL
SELECT a.notice_id, a.user_id, a.actor_id, a.action, a.created_at, a.read_at, NULL::int, NULL::int,
       a.reason, a.expires_at FROM account_actions a WHERE a.notice_id IS NOT NULL
UNION ALL
SELECT n.id, n.user_id, n.user_id, n.kind, n.created_at, n.read_at, NULL::int, NULL::int,
       n.message, NULL::timestamptz FROM moderation_notices n;

-- These triggers cover all three report types and every row of a group
-- decision. Sending an unchanged report twice does not add another receipt.
CREATE FUNCTION notify_report_received() RETURNS TRIGGER AS $$
BEGIN
    IF TG_OP='INSERT' OR OLD.id IS DISTINCT FROM NEW.id THEN
        INSERT INTO moderation_notices (user_id,kind,message)
        VALUES (NEW.user_id,'report_received','Жалоба №' || NEW.id || ' принята и ожидает рассмотрения.');
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER report_received AFTER INSERT OR UPDATE OF id ON post_reports
    FOR EACH ROW EXECUTE FUNCTION notify_report_received();

CREATE FUNCTION notify_report_decided() RETURNS TRIGGER AS $$
BEGIN
    INSERT INTO moderation_notices (user_id,kind,message)
    SELECT NEW.user_id, CASE WHEN action='dismiss' THEN 'report_dismissed' ELSE 'report_accepted' END,
        'Жалоба №' || NEW.id || CASE WHEN action='dismiss' THEN ' рассмотрена. Нарушений не обнаружено.'
            ELSE ' рассмотрена. Приняты меры.' END
    FROM report_decisions WHERE id=NEW.decision_id;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER report_decided AFTER INSERT ON reviewed_reports
    FOR EACH ROW EXECUTE FUNCTION notify_report_decided();

CREATE FUNCTION notify_visibility() RETURNS TRIGGER AS $$
BEGIN
    INSERT INTO moderation_notices (user_id,kind,message)
    SELECT user_id, CASE WHEN NEW.restored_at IS NULL THEN 'content_hidden' ELSE 'content_restored' END,
        CASE WHEN kind='post' THEN 'Пост №' ELSE 'Комментарий №' END || item_id ||
        CASE WHEN NEW.restored_at IS NULL THEN ' скрыт. ' || reason ELSE ' восстановлен.' END
    FROM moderation_decisions WHERE hide_id=NEW.id;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER visibility_changed AFTER INSERT OR UPDATE OF restored_at ON report_decisions
    FOR EACH ROW WHEN (NEW.action='hide') EXECUTE FUNCTION notify_visibility();
