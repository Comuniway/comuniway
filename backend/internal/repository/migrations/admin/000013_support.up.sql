CREATE TABLE support_tickets (
    id SERIAL PRIMARY KEY,
    requester_id INTEGER NOT NULL REFERENCES users(id),
    target_id INTEGER REFERENCES users(id),
    category TEXT NOT NULL CHECK (category IN ('technical','account','staff','idea','other')),
    subject TEXT NOT NULL CHECK (char_length(btrim(subject)) BETWEEN 3 AND 150),
    status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','working','waiting','resolved','closed')),
    priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('low','normal','high','urgent')),
    assignee_id INTEGER REFERENCES users(id),
    escalated BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp(),
    public_updated_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp(),
    due_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp() + INTERVAL '24 hours',
    first_reply_at TIMESTAMPTZ,
    resolved_at TIMESTAMPTZ,
    resolved_by INTEGER REFERENCES users(id),
    rating INTEGER CHECK (rating BETWEEN 1 AND 5),
    rated_at TIMESTAMPTZ,
    revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
    public_revision INTEGER NOT NULL DEFAULT 1 CHECK (public_revision > 0),
    CHECK ((target_id IS NOT NULL) = (category='staff')),
    CHECK (requester_id <> target_id AND requester_id <> assignee_id AND assignee_id <> target_id),
    CHECK ((status IN ('resolved','closed')) = (resolved_at IS NOT NULL)),
    CHECK ((resolved_at IS NOT NULL) = (resolved_by IS NOT NULL)),
    CHECK ((rating IS NOT NULL) = (rated_at IS NOT NULL)),
    CHECK (rating IS NULL OR resolved_at IS NOT NULL)
);
CREATE INDEX support_requester ON support_tickets(requester_id, public_updated_at DESC, id DESC);
CREATE INDEX support_queue ON support_tickets(category,status,due_at);
CREATE INDEX support_assignee ON support_tickets(assignee_id,status);
CREATE TABLE support_messages (
    id SERIAL PRIMARY KEY,
    ticket_id INTEGER NOT NULL REFERENCES support_tickets(id),
    actor_id INTEGER NOT NULL REFERENCES users(id),
    body TEXT NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 4000),
    private BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX support_thread ON support_messages(ticket_id,id);
CREATE TABLE support_events (
    id SERIAL PRIMARY KEY,
    ticket_id INTEGER NOT NULL REFERENCES support_tickets(id),
    actor_id INTEGER NOT NULL REFERENCES users(id),
    action TEXT NOT NULL CHECK (action IN ('create','reply','note','assign','priority','status','rate','escalate','reopen')),
    detail TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX support_history ON support_events(ticket_id,id);
CREATE INDEX support_event_budget ON support_events(actor_id,created_at);

-- Staff-only visibility. Public member reads always use requester_id instead.
-- A privileged account may be the subject of a complaint too.
CREATE FUNCTION support_can_view(p_actor INTEGER,p_ticket INTEGER)
RETURNS BOOLEAN LANGUAGE SQL STABLE AS $$
    SELECT EXISTS (
        SELECT 1 FROM support_tickets t JOIN users u ON u.id=p_actor
        WHERE t.id=p_ticket AND t.requester_id<>u.id AND t.target_id IS DISTINCT FROM u.id
          AND admin_support_can(u.id,t.category)
          AND (u.role='superAdmin' OR (NOT t.escalated AND t.category<>'staff'))
          AND NOT EXISTS (SELECT 1 FROM active_restrictions a WHERE a.user_id=u.id AND a.action='ban')
    );
$$;

ALTER TABLE moderation_notices DROP CONSTRAINT moderation_notices_kind_check;
ALTER TABLE moderation_notices ADD CONSTRAINT moderation_notices_kind_check CHECK (
    kind IN ('report_received','report_accepted','report_dismissed','appeal_result','content_hidden',
             'content_restored','support_update','support_staff')
);

-- This shared journal never contains message text, internal notes, or
-- complaints against employees. Full events follow the ticket's own ACL.
ALTER VIEW admin_events RENAME TO pre_support_events;
CREATE VIEW admin_events AS
SELECT * FROM pre_support_events
UNION ALL
SELECT 'support-'||e.id,e.created_at,e.actor_id,'support','support_update','support',
       t.id,'Обращение №'||t.id,e.action,NULL::int
FROM support_events e JOIN support_tickets t ON t.id=e.ticket_id
WHERE t.category<>'staff' AND e.actor_id<>t.requester_id AND e.action<>'note';
