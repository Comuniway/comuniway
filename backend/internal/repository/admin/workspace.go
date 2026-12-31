// SPDX-License-Identifier: MIT

package admin

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

// WorkspaceItem deliberately omits reporter identities, account details,
// internal notes, moderation history and unrelated reports about the author.
type WorkspaceItem struct {
	Kind                                               string
	ID, Revision                                       int
	CreatedAt                                          time.Time
	Subject, Title, Category, Content, Message, Author string
	AuthorID                                           int
	AuthorRole                                         string
	CanModerate                                        bool
	DecisionReason                                     string
	DecisionActive                                     bool
	EscalatedBy, EscalationReason                      string
	Total                                              int
}

// Page only visible IDs before loading content. The same permission predicates
// are used when escalating. Never expose global totals to delegated users.
const workspaceSQL = `
WITH visible AS (
    SELECT 'report' AS kind,r.id,r.created_at
    FROM admin_report_items r
    JOIN posts p ON p.id=r.post_id
    WHERE r.decision_id IS NULL AND ($2::boolean OR r.author_id<>$1)
      AND admin_staff_can($1,'reports',p.category_id)
      AND (($2::boolean AND EXISTS (
           SELECT 1 FROM admin_escalations WHERE kind='report' AND open_report_id=r.id))
        OR (NOT $2 AND NOT EXISTS (
           SELECT 1 FROM admin_escalated_reports WHERE report_id=r.id)))
    UNION ALL
    SELECT 'appeal',a.id,a.created_at
    FROM appeals a
    WHERE a.resolved_at IS NULL AND admin_may_review_appeal($1,a.id)
      AND $2 = EXISTS (SELECT 1 FROM admin_escalations WHERE kind='appeal' AND source_id=a.id)
), page AS (
    SELECT kind,id,created_at,count(*) OVER () AS total FROM visible
    ORDER BY created_at,kind,id LIMIT $3 OFFSET $4
)
SELECT v.kind,v.id,COALESCE(a.revision,author.revision),v.created_at,
       COALESCE(d.kind,CASE WHEN r.comment_id IS NULL THEN 'post' ELSE 'comment' END),
       COALESCE(p.title,''),COALESCE(cat.name,''),COALESCE(c.content,p.content,''),
       COALESCE(r.reason,a.message),author.name,author.id,author.role,
       (r.id IS NOT NULL AND admin_staff_outranks($1,author.id)),COALESCE(d.reason,''),
       COALESCE(d.state='active',false),COALESCE(sender.name,''),COALESCE(e.reason,''),v.total
FROM page v
LEFT JOIN admin_report_items r ON v.kind='report' AND r.id=v.id AND r.decision_id IS NULL
LEFT JOIN appeals a ON v.kind='appeal' AND a.id=v.id
LEFT JOIN moderation_decisions d ON d.hide_id=a.hide_id OR d.account_action_id=a.account_action_id
LEFT JOIN report_decisions h ON h.id=a.hide_id OR h.account_action_id=a.account_action_id
LEFT JOIN comments c ON c.id=COALESCE(r.comment_id,h.comment_id)
LEFT JOIN posts p ON p.id=COALESCE(r.post_id,h.post_id,c.post_id)
LEFT JOIN categories cat ON cat.id=p.category_id
JOIN admin_accounts author ON author.id=COALESCE(r.author_id,d.user_id)
LEFT JOIN admin_escalations e ON e.kind=v.kind AND
    CASE WHEN v.kind='report' THEN e.open_report_id ELSE e.source_id END=v.id
LEFT JOIN users sender ON sender.id=e.actor_id
ORDER BY v.created_at,v.kind,v.id`

func (s *Store) Workspace(ctx context.Context, session Session, page, size int) (out []WorkspaceItem, total int, err error) {
	err = s.withStaffSession(ctx, session, read, false, func(tx pgx.Tx, role string) error {
		if role != "superAdmin" {
			if e := permitted(tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM admin_active_staff WHERE user_id=$1 AND 'reports'=ANY(permissions))`, session.UserID)); e != nil {
				return e
			}
		}
		fetch := func(limit, offset int) ([]WorkspaceItem, error) {
			rows, e := tx.Query(ctx, workspaceSQL, session.UserID, role == "superAdmin", limit, offset)
			if e != nil {
				return nil, e
			}
			return pgx.CollectRows(rows, pgx.RowToStructByPos[WorkspaceItem])
		}
		var e error
		out, e = fetch(size, (page-1)*size)
		if e != nil {
			return e
		}
		first := out
		if len(out) == 0 && page > 1 {
			first, e = fetch(1, 0)
			if e != nil {
				return e
			}
		}
		if len(first) > 0 {
			total = first[0].Total
		}
		return nil
	})
	return
}

func (s *Store) Escalate(ctx context.Context, session Session, kind string, id, revision int, reason string) error {
	return s.withStaffSession(ctx, session, writeReport, false, func(tx pgx.Tx, role string) error {
		if role == "superAdmin" {
			return ErrForbidden
		}
		reason = strings.TrimSpace(reason)
		if !validNote(reason) {
			return ErrInvalid
		}
		actor := session.UserID
		// Take the same locks as a decision, then recheck scope and open state.
		// In particular a category move or another escalation may have raced us.
		var locked int
		var err error
		switch kind {
		case "report":
			err = tx.QueryRow(ctx, `
                SELECT p.id FROM admin_report_items r JOIN posts p ON p.id=r.post_id
                WHERE r.id=$2 AND r.author_id<>$1 AND r.decision_id IS NULL AND admin_staff_can($1,'reports',p.category_id)
                FOR UPDATE OF p`, actor, id).Scan(&locked)
		case "appeal":
			err = tx.QueryRow(ctx, `
                SELECT id FROM appeals WHERE id=$2 AND revision=$3 AND resolved_at IS NULL
                  AND admin_may_review_appeal($1,id) FOR UPDATE`, actor, id, revision).Scan(&locked)
		default:
			return ErrInvalid
		}
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrForbidden
		}
		if err != nil {
			return err
		}
		tag, err := tx.Exec(ctx, `
           INSERT INTO admin_escalations (actor_id,kind,source_id,reason,open_report_id)
           SELECT $1::integer,$2::text,$3::integer,$4::text,CASE WHEN $2='report' THEN $3::integer END WHERE
             ($2='report' AND EXISTS (
                SELECT 1 FROM admin_report_items r JOIN posts p ON p.id=r.post_id
                WHERE r.id=$3 AND r.decision_id IS NULL AND admin_staff_can($1,'reports',p.category_id)
                  AND NOT EXISTS (SELECT 1 FROM admin_escalated_reports WHERE report_id=r.id)))
             OR ($2='appeal' AND admin_may_review_appeal($1,$3))
           ON CONFLICT (kind,source_id) DO NOTHING`, actor, kind, id, reason)
		return changed(tag.RowsAffected(), err)
	})
}
