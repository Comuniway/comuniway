// SPDX-License-Identifier: MIT

package admin

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

type SupportTicket struct {
	ID                                  int
	Subject, Category, Status, Priority string
	Revision, RequesterID               int
	Requester, Target                   string
	AssigneeID                          int
	Assignee                            string
	Escalated                           bool
	CreatedAt, UpdatedAt, DueAt         time.Time
	Overdue                             bool
	Rating                              int
}
type SupportMessage struct {
	ID             int
	Body, Author   string
	Staff, Private bool
	CreatedAt      time.Time
	ImageIDs       []int
}
type SupportEvent struct {
	ID                    int
	Actor, Action, Detail string
	CreatedAt             time.Time
}
type SupportReviewer struct {
	ID   int
	Name string
}
type SupportThread struct {
	Ticket    SupportTicket
	Messages  []SupportMessage
	Events    []SupportEvent
	Reviewers []SupportReviewer
}
type SupportFilter struct {
	Search, Category, Status, Priority string
	AssigneeID                         int
	Overdue, Escalated                 *bool
	Offset, Limit                      int
}

func (s *Store) supportSession(ctx context.Context, session Session, staff bool, mode access, f func(pgx.Tx, string) error) error {
	if staff {
		return s.withStaffSession(ctx, session, mode, false, f)
	}
	return s.transaction(ctx, session, mode, false, f)
}

const supportSelect = `SELECT t.id,t.subject,t.category,t.status,t.priority,
 CASE WHEN $2 THEN t.revision ELSE t.public_revision END,t.requester_id,r.name,coalesce(target.name,''),
 CASE WHEN $2 THEN coalesce(t.assignee_id,0) ELSE 0 END,
 CASE WHEN $2 THEN coalesce(agent.name,'') ELSE '' END,$2 AND t.escalated,
 t.created_at,CASE WHEN $2 THEN t.updated_at ELSE t.public_updated_at END,
 t.due_at,t.status IN ('new','working') AND t.due_at<statement_timestamp(),coalesce(t.rating,0)`

const supportVisible = ` FROM support_tickets t JOIN users r ON r.id=t.requester_id
 LEFT JOIN users target ON target.id=t.target_id
 LEFT JOIN users agent ON agent.id=t.assignee_id
 WHERE CASE WHEN $2::boolean THEN support_can_view($1,t.id) ELSE t.requester_id=$1 END`

const supportSearch = `
 AND ($3::text='' OR strpos(lower(t.subject),lower($3))>0 OR strpos(lower(r.name),lower($3))>0
     OR t.id::text=ltrim($3,'#№') OR EXISTS (
        SELECT 1 FROM support_messages m WHERE m.ticket_id=t.id AND NOT m.private AND strpos(lower(m.body),lower($3))>0))
 AND ($4::text='' OR t.category=$4) AND ($5::text='' OR t.status=$5) AND ($6::text='' OR t.priority=$6)
 AND ($7::int=-2 OR coalesce(t.assignee_id,0)=CASE WHEN $7=-1 THEN $1 ELSE $7 END)
 AND ($8::boolean IS NULL OR (t.status IN ('new','working') AND t.due_at<statement_timestamp())=$8)
 AND ($9::boolean IS NULL OR t.escalated=$9)`

func (s *Store) SupportTickets(ctx context.Context, session Session, staff bool, p SupportFilter) (items []SupportTicket, total int, err error) {
	err = s.supportSession(ctx, session, staff, read, func(tx pgx.Tx, _ string) error {
		if staff {
			if err := requireSupport(ctx, tx, session.UserID); err != nil {
				return err
			}
		} else {
			p = SupportFilter{AssigneeID: -2, Offset: p.Offset, Limit: p.Limit}
		}
		if strings.ContainsRune(p.Search, 0) {
			return ErrInvalid
		}
		args := []any{session.UserID, staff, strings.TrimSpace(p.Search), p.Category, p.Status, p.Priority, p.AssigneeID, p.Overdue, p.Escalated}
		if err := tx.QueryRow(ctx, "SELECT count(*)"+supportVisible+supportSearch, args...).Scan(&total); err != nil {
			return err
		}
		rows, e := tx.Query(ctx, supportSelect+supportVisible+supportSearch+`
   ORDER BY CASE WHEN $2 AND t.status IN ('new','working') THEN t.due_at END ASC NULLS LAST,
     CASE WHEN $2 THEN t.updated_at ELSE t.public_updated_at END DESC,t.id DESC LIMIT $10 OFFSET $11`, append(args, p.Limit, p.Offset)...)
		if e != nil {
			return e
		}
		items, e = pgx.CollectRows(rows, pgx.RowToStructByPos[SupportTicket])
		return e
	})
	return
}

func supportRead(ctx context.Context, tx pgx.Tx, actor, id int, staff, lock bool) (SupportTicket, error) {
	sql := supportSelect + supportVisible + " AND t.id=$3"
	if lock {
		sql += " FOR UPDATE OF t"
	}
	rows, err := tx.Query(ctx, sql, actor, staff, id)
	if err != nil {
		return SupportTicket{}, err
	}
	ticket, err := pgx.CollectExactlyOneRow(rows, pgx.RowToStructByPos[SupportTicket])
	if errors.Is(err, pgx.ErrNoRows) {
		return ticket, ErrForbidden
	}
	// A concurrent escalation can finish while FOR UPDATE waits for the
	// ticket. Recheck using a fresh statement snapshot under the row lock.
	if err == nil && staff && lock {
		err = permitted(tx.QueryRow(ctx, "SELECT support_can_view($1,$2)", actor, id))
	}
	return ticket, err
}

const supportCandidates = ` FROM users u WHERE (u.role='superAdmin' OR EXISTS(
 SELECT 1 FROM admin_active_staff a WHERE a.user_id=u.id)) AND support_can_view(u.id,$1)`

func (s *Store) SupportConversation(ctx context.Context, session Session, staff bool, id int) (out SupportThread, err error) {
	err = s.supportSession(ctx, session, staff, read, func(tx pgx.Tx, _ string) error {
		var e error
		out.Ticket, e = supportRead(ctx, tx, session.UserID, id, staff, false)
		if e != nil {
			return e
		}
		rows, e := tx.Query(ctx, `SELECT m.id,m.body,u.name,m.actor_id<>$2,m.private,m.created_at,
   ARRAY(SELECT id FROM support_images WHERE message_id=m.id ORDER BY id)
   FROM support_messages m JOIN users u ON u.id=m.actor_id
   WHERE m.ticket_id=$1 AND ($3::boolean OR NOT m.private) ORDER BY m.id`, id, out.Ticket.RequesterID, staff)
		if e != nil {
			return e
		}
		out.Messages, e = pgx.CollectRows(rows, pgx.RowToStructByPos[SupportMessage])
		if e != nil || !staff {
			return e
		}
		rows, e = tx.Query(ctx, `SELECT e.id,u.name,e.action,e.detail,e.created_at FROM support_events e
   JOIN users u ON u.id=e.actor_id WHERE e.ticket_id=$1 ORDER BY e.id DESC`, id)
		if e != nil {
			return e
		}
		out.Events, e = pgx.CollectRows(rows, pgx.RowToStructByPos[SupportEvent])
		if e != nil {
			return e
		}
		rows, e = tx.Query(ctx, "SELECT u.id,u.name"+supportCandidates+" ORDER BY u.name,u.id", id)
		if e != nil {
			return e
		}
		out.Reviewers, e = pgx.CollectRows(rows, pgx.RowToStructByPos[SupportReviewer])
		return e
	})
	return
}
