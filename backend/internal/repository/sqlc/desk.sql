-- name: DeskDeadlines :one
SELECT * FROM desk_deadlines WHERE singleton;

-- name: DeskReviewers :many
SELECT id,name FROM users u WHERE role='superAdmin'
    AND NOT EXISTS (SELECT 1 FROM active_restrictions a WHERE a.user_id=u.id AND a.action='ban')
ORDER BY name,id;

-- name: DeskPage :many
SELECT c.desk_id::int AS desk_id,c.case_key::text AS case_key,c.revision::text AS revision,
       c.kind::text AS kind,c.target_id::int AS target_id,c.title::text AS title,
       c.author_id::int AS author_id,author.name AS author,COALESCE(c.category_id,-1)::int AS category_id,
       COALESCE(c.assignee_id,0)::int AS assignee_id,COALESCE(reviewer.name,'')::text AS assignee,
       c.priority::text AS priority,c.recommended::text AS recommended,
       c.opened_at::timestamptz AS opened_at,c.due_at::timestamptz AS due_at,
       (c.due_at<=statement_timestamp())::boolean AS overdue,count(*) OVER () AS total
FROM admin_desk_cases c JOIN users author ON author.id=c.author_id LEFT JOIN users reviewer ON reviewer.id=c.assignee_id
WHERE (sqlc.arg(exact_key)::text='' OR c.case_key=sqlc.arg(exact_key))
  AND (sqlc.arg(source_filter)::text='' OR (sqlc.arg(source_filter)='report' AND c.report_count>0)
       OR (sqlc.arg(source_filter)='media' AND c.kind='media')
       OR (sqlc.arg(source_filter)='signal' AND c.signal_count>0) OR (sqlc.arg(source_filter)='appeal' AND c.appeal_count>0))
  AND (sqlc.arg(category_filter)::int=-1 OR c.category_id=sqlc.arg(category_filter))
  AND (sqlc.arg(priority_filter)::text='' OR c.priority=sqlc.arg(priority_filter))
  AND (sqlc.arg(assignee_filter)::int=-2 OR COALESCE(c.assignee_id,0)=sqlc.arg(assignee_filter))
  AND (sqlc.arg(status_filter)::text='' OR (sqlc.arg(status_filter)='new' AND c.assignee_id IS NULL)
       OR (sqlc.arg(status_filter)='reviewing' AND c.assignee_id IS NOT NULL)
       OR (sqlc.arg(status_filter)='overdue' AND c.due_at<=statement_timestamp()))
  AND (sqlc.arg(search)::text='' OR author.id::text=ltrim(sqlc.arg(search),'#')
       OR strpos(lower(author.name COLLATE pg_unicode_fast),lower(sqlc.arg(search)::text COLLATE pg_unicode_fast))>0)
ORDER BY c.due_at,c.desk_id LIMIT sqlc.arg(page_size) OFFSET sqlc.arg(page_offset);

-- name: DeskSources :many
SELECT c.id AS desk_id,s.source::text AS source,s.source_id::int AS source_id,
       s.received_at::timestamptz AS received_at,COALESCE(s.detail,'')::text AS detail
FROM desk_cases c JOIN admin_desk_sources s ON s.kind=c.kind AND s.target_id=c.target_id
WHERE c.id=ANY(sqlc.arg(ids)::int[]) AND c.pending>0 ORDER BY s.received_at,s.source,s.source_id;

-- name: DeskHistory :many
WITH events AS (
    SELECT e.desk_id,e.actor_id,e.happened_at,e.action,e.note,e.id FROM desk_events e
    WHERE e.desk_id=ANY(sqlc.arg(ids)::int[])
    UNION ALL
    SELECT c.id,e.actor_id,e.happened_at,
           CASE WHEN e.action='review' THEN 'desk_assign' ELSE 'desk_note' END,
           CASE WHEN e.action='review' THEN 'Взято на рассмотрение' ELSE e.note END,e.id
    FROM review_events e JOIN desk_cases c ON c.kind='appeal' AND c.target_id=e.target_id
    WHERE c.id=ANY(sqlc.arg(ids)::int[]) AND e.subject='appeal' AND e.action IN ('review','note')
)
SELECT e.desk_id::int AS desk_id,u.name AS actor,e.happened_at,e.action::text AS action,e.note::text AS note
FROM events e JOIN users u ON u.id=e.actor_id ORDER BY e.happened_at DESC,e.id DESC;

-- The original appeal endpoint takes the appeal lock first. Preserve that
-- order, then serialize with all other writes through the desk_sync trigger.
-- name: DeskLockAppeal :exec
SELECT a.id FROM appeals a JOIN desk_cases c ON c.kind='appeal' AND c.target_id=a.id
WHERE c.pending>0 AND c.kind||':'||c.target_id||':'||c.id=sqlc.arg(exact_key)::text
FOR UPDATE OF a;

-- name: DeskLockCase :exec
SELECT id FROM desk_cases WHERE pending>0 AND kind||':'||target_id||':'||id=sqlc.arg(exact_key)::text FOR UPDATE;

-- name: DeskLockDeadlines :exec
SELECT revision FROM desk_deadlines WHERE singleton FOR SHARE;

-- name: DeskLockReviewer :one
SELECT name FROM users u WHERE u.id=$1 AND role='superAdmin'
    AND NOT EXISTS (SELECT 1 FROM active_restrictions a WHERE a.user_id=u.id AND a.action='ban')
FOR SHARE OF u;

-- Includes both the appeal and the case revision through the sync trigger.
-- name: DeskAssignAppeal :execrows
UPDATE appeals SET reviewer_id=NULLIF(sqlc.arg(reviewer)::int,0),revision=revision+1,
    status=CASE WHEN sqlc.arg(reviewer)=0 THEN 'new' ELSE 'reviewing' END
WHERE id=sqlc.arg(appeal_id)::int AND resolved_at IS NULL
  AND (sqlc.arg(reviewer)::int=0 OR admin_may_review_appeal(sqlc.arg(reviewer)::int,id));

-- name: DeskEdit :execrows
UPDATE desk_cases SET revision=revision+1,
    assignee_id=CASE WHEN sqlc.arg(reviewer)::int<0 THEN assignee_id ELSE NULLIF(sqlc.arg(reviewer),0) END,
    assigned_at=CASE WHEN sqlc.arg(reviewer)<0 THEN assigned_at WHEN sqlc.arg(reviewer)>0 THEN clock_timestamp() END,
    manual_priority=COALESCE(NULLIF(sqlc.arg(priority_value)::text,''),manual_priority)
WHERE id=sqlc.arg(desk_id)::int AND pending>0;

-- name: DeskRecord :exec
INSERT INTO desk_events(desk_id,actor_id,action,label,note)
VALUES(NULLIF(sqlc.arg(desk_id)::int,0),sqlc.arg(actor_id)::int,sqlc.arg(action)::text,sqlc.arg(label)::text,sqlc.arg(note)::text);

-- name: DeskSetDeadlines :execrows
UPDATE desk_deadlines SET critical=$1,high=$2,medium=$3,low=$4,revision=revision+1
WHERE singleton AND revision=$5;
