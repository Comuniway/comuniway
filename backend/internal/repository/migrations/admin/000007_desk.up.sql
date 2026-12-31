-- The active case is shared by all pending sources for the same object. When
-- the last one closes, its key, reviewer and manual priority are retired.
CREATE TABLE desk_cases (
    id SERIAL PRIMARY KEY,
    kind TEXT NOT NULL CHECK (kind IN ('post','comment','profile','media','report','appeal')),
    target_id INT NOT NULL,
    opened_at TIMESTAMPTZ NOT NULL,
    pending INT NOT NULL CHECK (pending >= 0),
    revision INT NOT NULL DEFAULT 1,
    assignee_id INT REFERENCES users(id),
    assigned_at TIMESTAMPTZ,
    manual_priority TEXT CHECK (manual_priority IN ('critical','high','medium','low')),
    CHECK ((assignee_id IS NULL) = (assigned_at IS NULL))
);
CREATE UNIQUE INDEX desk_open ON desk_cases(kind,target_id) WHERE pending>0;

CREATE TABLE desk_deadlines (
    singleton BOOLEAN PRIMARY KEY DEFAULT true CHECK (singleton),
    revision INT NOT NULL DEFAULT 1,
    critical INT NOT NULL DEFAULT 1,
    high INT NOT NULL DEFAULT 6,
    medium INT NOT NULL DEFAULT 24,
    low INT NOT NULL DEFAULT 72,
    CHECK (1<=critical AND critical<=high AND high<=medium AND medium<=low AND low<=720)
);
INSERT INTO desk_deadlines DEFAULT VALUES;

CREATE TABLE desk_events (
    id SERIAL PRIMARY KEY,
    desk_id INT REFERENCES desk_cases(id),
    actor_id INT NOT NULL REFERENCES users(id),
    happened_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    action TEXT NOT NULL CHECK (action IN ('desk_assign','desk_priority','desk_note','desk_deadlines')),
    label TEXT NOT NULL,
    note TEXT NOT NULL,
    CHECK ((action='desk_deadlines') = (desk_id IS NULL))
);
CREATE INDEX desk_history ON desk_events(desk_id,id);
ALTER VIEW admin_events RENAME TO pre_desk_events;
CREATE VIEW admin_events AS
SELECT * FROM pre_desk_events
UNION ALL
SELECT 'desk-'||e.id,e.happened_at,e.actor_id,'desk',e.action,'desk',
       c.target_id,e.label,e.note,NULL::int
FROM desk_events e LEFT JOIN desk_cases c ON c.id=e.desk_id;

-- These are recommendations only. Nothing here changes visibility, sanctions
-- or the result of a report. A signal about a reporter has kind 'report'
-- and must never increase the priority of a case against a different member.
CREATE VIEW admin_desk_sources AS
SELECT 'report'::text AS source, r.id AS source_id, r.created_at AS received_at,
       CASE WHEN r.media_link_id IS NOT NULL THEN 'media' WHEN r.profile_id IS NOT NULL THEN 'profile'
            WHEN r.comment_id IS NOT NULL THEN 'comment' ELSE 'post' END AS kind,
       COALESCE(r.post_id,r.comment_id,r.profile_id,r.media_link_id)::int AS target_id,
       COALESCE(r.profile_id,l.author_id,c.user_id,p.user_id)::int AS author_id,
       p.category_id,
       (CASE WHEN r.media_link_id IS NOT NULL THEN media_label(l.kind,l.subject_id)
            WHEN r.profile_id IS NOT NULL THEN 'Профиль №'||r.profile_id
            WHEN r.comment_id IS NOT NULL THEN 'Комментарий №'||r.comment_id||' · '||p.title
            ELSE p.title END)::text AS title,
       r.reason AS detail,
       CASE WHEN lower(r.reason COLLATE pg_unicode_fast) ~ '(мошеннич|фишинг|персональн[а-я ]+данн|доксинг|докссинг|fraud|phishing|doxxing)' THEN 1
            WHEN lower(r.reason COLLATE pg_unicode_fast) ~ '(угроз|шантаж|спам|spam|threat)' THEN 2
            WHEN lower(r.reason COLLATE pg_unicode_fast) ~ '(офф?топ|неверн[а-я ]+раздел|off.topic)' THEN 4
            ELSE 3 END AS urgency
FROM post_reports r
LEFT JOIN media_links l ON l.id=r.media_link_id
LEFT JOIN comments c ON c.id=r.comment_id
LEFT JOIN posts p ON p.id=COALESCE(r.post_id,c.post_id,CASE WHEN l.kind='post' THEN l.subject_id END)
UNION ALL
SELECT 'signal',s.id,s.detected_at,s.kind,s.subject_id,s.author_id,p.category_id,
       CASE WHEN s.kind='report' THEN 'Активность отправителя жалобы №'||s.subject_id
            WHEN s.kind='comment' THEN 'Комментарий №'||s.subject_id||COALESCE(' · '||p.title,'')
            ELSE COALESCE(p.title,'Пост №'||s.subject_id) END,
       (SELECT string_agg(COALESCE(m->>'detail',m->>'code'),' · ') FROM jsonb_array_elements(s.matches) m),
       CASE WHEN s.matches @> '[{"action":"block"}]'::jsonb OR s.matches @> '[{"code":"postsHour"}]'::jsonb THEN 2
            ELSE 3 END
FROM moderation_signals s
LEFT JOIN comments c ON s.kind='comment' AND c.id=s.subject_id
LEFT JOIN posts p ON p.id=CASE WHEN s.kind='post' THEN s.subject_id ELSE c.post_id END
WHERE s.status='pending'
UNION ALL
SELECT 'appeal',a.id,a.created_at,'appeal',a.id,COALESCE(aa.user_id,l.author_id,c.user_id,p.user_id)::int,p.category_id,
       'Апелляция №'||a.id||' · решение №'||COALESCE(a.account_action_id,a.hide_id),a.message,
       CASE WHEN aa.action='ban' THEN 2 ELSE 3 END
FROM appeals a
LEFT JOIN account_actions aa ON aa.id=a.account_action_id
LEFT JOIN report_decisions h ON h.id=a.hide_id
LEFT JOIN media_links l ON l.id=h.media_link_id
LEFT JOIN comments c ON c.id=h.comment_id
LEFT JOIN posts p ON p.id=COALESCE(h.post_id,c.post_id,CASE WHEN l.kind='post' THEN l.subject_id END)
WHERE a.resolved_at IS NULL;

-- Include work already waiting at upgrade time, retaining appeal reviewers.
INSERT INTO desk_cases(kind,target_id,opened_at,pending,assignee_id,assigned_at)
SELECT s.kind,s.target_id,min(s.received_at),count(*),a.reviewer_id,
       CASE WHEN a.reviewer_id IS NOT NULL THEN COALESCE((
           SELECT max(e.happened_at) FROM review_events e WHERE e.subject='appeal' AND e.target_id=a.id
               AND e.action IN ('review','note')),a.created_at) END
FROM admin_desk_sources s LEFT JOIN appeals a ON s.source='appeal' AND a.id=s.source_id
GROUP BY s.kind,s.target_id,a.id;

-- Source writes lock the same case row as desk edits, including legacy
-- approval, bulk moderation and media actions. No background sync is needed.
CREATE FUNCTION desk_sync() RETURNS TRIGGER AS $$
DECLARE
    k TEXT;
    target INT;
    started TIMESTAMPTZ;
    delta INT;
    reviewer INT;
    r post_reports%ROWTYPE;
    s moderation_signals%ROWTYPE;
    a appeals%ROWTYPE;
BEGIN
    IF TG_TABLE_NAME='post_reports' THEN
        IF TG_OP='UPDATE' AND NEW.id=OLD.id THEN RETURN NULL; END IF;
        IF TG_OP='DELETE' THEN r:=OLD; ELSE r:=NEW; END IF;
        k:=CASE WHEN r.media_link_id IS NOT NULL THEN 'media' WHEN r.profile_id IS NOT NULL THEN 'profile'
                WHEN r.comment_id IS NOT NULL THEN 'comment' ELSE 'post' END;
        target:=COALESCE(r.post_id,r.comment_id,r.profile_id,r.media_link_id);
        started:=r.created_at;
        delta:=CASE TG_OP WHEN 'INSERT' THEN 1 WHEN 'DELETE' THEN -1 ELSE 0 END;
    ELSIF TG_TABLE_NAME='moderation_signals' THEN
        IF TG_OP='DELETE' THEN s:=OLD; ELSE s:=NEW; END IF;
        k:=s.kind;
        target:=s.subject_id;
        started:=s.detected_at;
        delta:=(TG_OP<>'DELETE' AND NEW.status='pending')::int-(TG_OP<>'INSERT' AND OLD.status='pending')::int;
        IF delta=0 THEN RETURN NULL; END IF;
    ELSE
        IF TG_OP='DELETE' THEN a:=OLD; ELSE a:=NEW; END IF;
        k:='appeal';
        target:=a.id;
        started:=a.created_at;
        reviewer:=a.reviewer_id;
        delta:=(TG_OP<>'DELETE' AND NEW.resolved_at IS NULL)::int-(TG_OP<>'INSERT' AND OLD.resolved_at IS NULL)::int;
    END IF;
    IF delta>0 THEN
        INSERT INTO desk_cases(kind,target_id,opened_at,pending,assignee_id,assigned_at)
        VALUES(k,target,started,1,reviewer,CASE WHEN reviewer IS NOT NULL THEN clock_timestamp() END)
        ON CONFLICT(kind,target_id) WHERE pending>0 DO UPDATE
        SET revision=desk_cases.revision+1,pending=desk_cases.pending+1,
            opened_at=least(desk_cases.opened_at,EXCLUDED.opened_at);
    ELSE
        UPDATE desk_cases
        SET pending=pending+delta,revision=revision+1,
            assigned_at=CASE WHEN k<>'appeal' OR reviewer IS NOT DISTINCT FROM assignee_id THEN assigned_at
                             WHEN reviewer IS NOT NULL THEN clock_timestamp() END,
            assignee_id=CASE WHEN k='appeal' THEN reviewer ELSE assignee_id END
        WHERE pending>0 AND kind=k AND target_id=target;
    END IF;
    RETURN NULL;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER desk_report AFTER INSERT OR DELETE OR UPDATE OF id ON post_reports
    FOR EACH ROW EXECUTE FUNCTION desk_sync();
CREATE TRIGGER desk_signal AFTER INSERT OR DELETE OR UPDATE OF status ON moderation_signals
    FOR EACH ROW EXECUTE FUNCTION desk_sync();
CREATE TRIGGER desk_appeal AFTER INSERT OR DELETE OR UPDATE ON appeals
    FOR EACH ROW EXECUTE FUNCTION desk_sync();

CREATE VIEW admin_desk_cases AS
WITH grouped AS (
    SELECT s.kind,s.target_id,min(s.author_id)::int AS author_id,min(s.title)::text AS title,
           min(s.category_id)::int AS category_id,
           count(*) FILTER (WHERE s.source='report')::int AS report_count,
           count(*) FILTER (WHERE s.source='signal')::int AS signal_count,
           count(*) FILTER (WHERE s.source='appeal')::int AS appeal_count,
           max(s.received_at) FILTER (WHERE s.source='report')::timestamptz AS latest_report_at,
           max(s.source_id) FILTER (WHERE s.source='report')::int AS latest_report_id,
           CASE WHEN min(s.urgency)=1 THEN 'critical' WHEN min(s.urgency)=2 OR count(*) FILTER (WHERE s.source='report')>=3 THEN 'high'
                WHEN min(s.urgency)=3 THEN 'medium' ELSE 'low' END AS recommended
    FROM admin_desk_sources s
    GROUP BY s.kind,s.target_id
)
SELECT c.id AS desk_id,(c.kind||':'||c.target_id||':'||c.id)::text AS case_key,
       (c.revision||':'||d.revision)::text AS revision,c.opened_at,c.kind,c.target_id,c.assignee_id,c.assigned_at,
       g.author_id,g.title,g.category_id,g.report_count,g.signal_count,g.appeal_count,g.latest_report_at,g.latest_report_id,
       g.recommended,COALESCE(c.manual_priority,g.recommended) AS priority,
       (c.opened_at + (CASE COALESCE(c.manual_priority,g.recommended)
           WHEN 'critical' THEN d.critical WHEN 'high' THEN d.high WHEN 'medium' THEN d.medium ELSE d.low END)
           * INTERVAL '1 hour')::timestamptz AS due_at
FROM desk_cases c JOIN grouped g ON g.kind=c.kind AND g.target_id=c.target_id
CROSS JOIN desk_deadlines d WHERE c.pending>0;
