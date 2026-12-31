-- Rank checks use the protected account's assigned level even during a
-- suspension. Suspending a reviewer must not invite retaliation by peers.
CREATE FUNCTION admin_staff_level(p_user INTEGER)
RETURNS INTEGER LANGUAGE SQL STABLE AS $$
    SELECT CASE WHEN u.role='superAdmin' THEN 4 ELSE COALESCE(r.rank,0) END
    FROM users u LEFT JOIN admin_staff_grants g ON g.user_id=u.id
        AND (g.expires_at IS NULL OR g.expires_at>statement_timestamp())
    LEFT JOIN admin_staff_roles r ON r.id=g.role_id WHERE u.id=p_user;
$$;

CREATE FUNCTION admin_staff_outranks(p_actor INTEGER,p_target INTEGER)
RETURNS BOOLEAN LANGUAGE SQL STABLE AS $$
    SELECT COALESCE(p_actor<>p_target AND admin_staff_level(p_actor)>admin_staff_level(p_target),false);
$$;

-- Only appeals linked to an in-scope post or comment can be delegated.
-- A standalone ban, profile, image or escalated case stays with superAdmin.
CREATE INDEX report_sanction_idx ON report_decisions(account_action_id) WHERE account_action_id IS NOT NULL;
CREATE FUNCTION admin_may_review_appeal(p_actor INTEGER,p_appeal INTEGER)
RETURNS BOOLEAN LANGUAGE SQL STABLE AS $$
    WITH decision AS (
        SELECT d.user_id,d.actor_id,p.category_id,
               EXISTS(SELECT 1 FROM admin_escalations e WHERE e.kind='appeal' AND e.source_id=a.id) AS escalated
        FROM appeals a
        JOIN moderation_decisions d ON d.hide_id=a.hide_id OR (d.hide_id IS NULL AND d.account_action_id=a.account_action_id)
        LEFT JOIN report_decisions h ON h.id=a.hide_id OR h.account_action_id=a.account_action_id
        LEFT JOIN comments c ON c.id=h.comment_id
        LEFT JOIN posts p ON p.id=COALESCE(h.post_id,c.post_id)
        WHERE a.id=p_appeal AND a.resolved_at IS NULL
    ), eligible AS (
        SELECT u.id AS reviewer, d.actor_id FROM decision d
        JOIN users u ON u.role='superAdmin' AND u.id<>d.user_id
        WHERE NOT EXISTS (SELECT 1 FROM active_restrictions a WHERE a.user_id=u.id AND a.action='ban')
        UNION ALL
        SELECT s.user_id,d.actor_id FROM decision d JOIN admin_active_staff s ON
            NOT d.escalated AND d.category_id IS NOT NULL AND admin_staff_can(s.user_id,'appeals',d.category_id)
            AND admin_staff_outranks(s.user_id,d.user_id) AND s.rank>=admin_staff_level(d.actor_id)
    )
    SELECT EXISTS (SELECT 1 FROM eligible e WHERE e.reviewer=p_actor
        AND (e.actor_id<>p_actor OR NOT EXISTS (SELECT 1 FROM eligible alt WHERE alt.reviewer<>p_actor)));
$$;

-- Record the deadline while the report still belongs to the live queue.
-- Later policy edits must not change an employee's historical figures.
ALTER TABLE report_decisions ADD COLUMN review_due_at TIMESTAMPTZ;
CREATE FUNCTION admin_record_deadline() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
    SELECT d.due_at INTO NEW.review_due_at FROM admin_desk_sources s
    JOIN admin_desk_cases d ON d.kind=s.kind AND d.target_id=s.target_id
    WHERE s.source='report' AND s.source_id=NEW.id;
    RETURN NEW;
END;
$$;
CREATE TRIGGER record_deadline BEFORE INSERT ON report_decisions
    FOR EACH ROW WHEN (NEW.batch_id IS NULL) EXECUTE FUNCTION admin_record_deadline();

ALTER VIEW admin_events RENAME TO pre_staff_events;
CREATE VIEW admin_events AS
SELECT * FROM pre_staff_events
UNION ALL
SELECT 'staff-'||h.id,h.created_at,h.actor_id,'staff',
       CASE WHEN h.user_id IS NULL THEN 'staff_role' ELSE 'staff_grant' END,
       'staff',COALESCE(h.user_id,h.role_id),h.subject,h.detail||E'\n'||h.reason,NULL::int
FROM admin_staff_history h
UNION ALL
SELECT 'escalation-'||e.id,e.created_at,e.actor_id,'staff','staff_escalate','staff',e.source_id,
       CASE WHEN kind='report' THEN 'Жалоба №' ELSE 'Апелляция №' END||e.source_id,e.reason,NULL::int
FROM admin_escalations e;

-- Signals for human review only. These views never change privileges or content.
CREATE VIEW admin_staff_warnings AS
SELECT actor_id,'bans'::text AS kind,'Блокировки за 10 минут'::text AS label,
       count(*)::int AS amount,max(created_at) AS latest
FROM account_actions WHERE action='ban' AND created_at>=statement_timestamp()-interval '10 minutes'
GROUP BY actor_id HAVING count(*)>=5
UNION ALL
SELECT actor_id,'hides','Скрытия за 10 минут',count(*)::int,max(decided_at)
FROM report_decisions WHERE action='hide' AND decided_at>=statement_timestamp()-interval '10 minutes'
GROUP BY actor_id HAVING count(*)>=10
UNION ALL
SELECT d.actor_id,'reversals','Решения отменены по апелляциям за сутки',count(DISTINCT (d.kind,d.id))::int,max(a.resolved_at)
FROM appeals a JOIN moderation_decisions d ON d.hide_id=a.hide_id OR (d.hide_id IS NULL AND d.account_action_id=a.account_action_id)
WHERE a.resolution='reverse' AND a.resolved_at>=statement_timestamp()-interval '1 day'
GROUP BY d.actor_id HAVING count(DISTINCT (d.kind,d.id))>=3;
