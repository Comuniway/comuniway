// SPDX-License-Identifier: MIT

package admin

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"

	"github.com/comuniway/comuniway/backend/internal/lib/ratelimit"
)

type SupportCreate struct {
	Subject, Category, Body, Target string
	ImageIDs                        []int
}
type SupportChange struct {
	Revision, AssigneeID, Rating   int
	Action, Body, Status, Priority string
	ImageIDs                       []int
}

func supportText(body string, min, max int) bool {
	n := utf8.RuneCountInString(body)
	return n >= min && n <= max && !strings.ContainsRune(body, 0)
}

// Keep the budget shared across sessions and server instances. A cancelled
// transaction never spends a message or sends an inbox notification.
func supportBudget(ctx context.Context, tx pgx.Tx, actor int, staff, create bool) error {
	if _, err := tx.Exec(ctx, "SELECT pg_advisory_xact_lock(9136,$1::integer)", actor); err != nil {
		return err
	}
	var starts, requests int
	if err := tx.QueryRow(ctx, `SELECT count(*) FILTER (WHERE action='create'), count(*)
        FROM support_events WHERE actor_id=$1 AND created_at>=statement_timestamp()-interval '1 minute'`,
		actor).Scan(&starts, &requests); err != nil {
		return err
	}
	if create && starts >= 5 || !staff && requests >= 20 || requests >= 60 {
		return &ratelimit.Limited{RetryAfter: time.Minute}
	}
	return nil
}

func supportMessage(ctx context.Context, tx pgx.Tx, id, actor int, body string, private bool, images []int) error {
	body = strings.TrimSpace(body)
	if !supportText(body, 1, 4000) || len(images) > 3 {
		return ErrInvalid
	}
	var message int
	err := tx.QueryRow(ctx, `INSERT INTO support_messages(ticket_id,actor_id,body,private)
    VALUES($1,$2,$3,$4) RETURNING id`, id, actor, body, private).Scan(&message)
	if err != nil || len(images) == 0 {
		return err
	}
	return bindSupportImages(ctx, tx, actor, message, images)
}

// Only a generic ticket number goes into the persistent inbox. All content
// (including a private note) stays behind a fresh ticket access check.
func supportRecord(ctx context.Context, tx pgx.Tx, id, actor int, staff bool, action, detail string) error {
	// Refuse confidential work for which there is no independent reviewer.
	// This is in the same transaction as the ticket, messages and image claims.
	if !staff && action != "rate" || action == "escalate" {
		var unavailable bool
		err := tx.QueryRow(ctx, `SELECT (t.category='staff' OR t.escalated) AND NOT EXISTS (
			SELECT 1`+supportCandidates+`) FROM support_tickets t WHERE t.id=$1`, id).Scan(&unavailable)
		if err != nil {
			return err
		}
		if unavailable {
			return ErrIndependentReview
		}
	}
	_, err := tx.Exec(ctx, `INSERT INTO support_events(ticket_id,actor_id,action,detail) VALUES($1,$2,$3,$4)`, id, actor, action, detail)
	if err != nil {
		return err
	}
	if staff && (action == "reply" || action == "status") {
		_, err = tx.Exec(ctx, `INSERT INTO moderation_notices(user_id,kind,message)
    SELECT requester_id,'support_update',$2 FROM support_tickets WHERE id=$1`, id, fmt.Sprintf("Обращение №%d. %s", id, detail))
		return err
	}
	if action == "priority" || action == "rate" {
		return nil
	}
	_, err = tx.Exec(ctx, `WITH eligible AS MATERIALIZED (SELECT u.id`+supportCandidates+`)
   INSERT INTO moderation_notices(user_id,kind,message)
   SELECT e.id,'support_staff',$3 FROM eligible e JOIN support_tickets t ON t.id=$1
   WHERE e.id<>$2 AND (e.id=t.assignee_id OR NOT EXISTS(SELECT 1 FROM eligible a WHERE a.id=t.assignee_id))`,
		id, actor, fmt.Sprintf("Обращение №%d. Есть обновления в поддержке.", id))
	return err
}

func (s *Store) CreateSupport(ctx context.Context, session Session, in SupportCreate) (id int, err error) {
	err = s.transaction(ctx, session, writeReport, false, func(tx pgx.Tx, _ string) error {
		subject := strings.TrimSpace(in.Subject)
		target := strings.TrimPrefix(strings.TrimSpace(in.Target), "@")
		if !supportText(subject, 3, 150) || (in.Category == "staff") != (target != "") {
			return ErrInvalid
		}
		if err := supportBudget(ctx, tx, session.UserID, false, true); err != nil {
			return err
		}
		var targetID int
		if in.Category == "staff" {
			if !supportText(target, 1, 64) {
				return ErrInvalid
			}
			e := tx.QueryRow(ctx, `SELECT id FROM users WHERE lower(name)=lower($1) AND id<>$2
     AND (role IN ('superAdmin','moderator') OR EXISTS (
       SELECT 1 FROM admin_staff_grants g WHERE g.user_id=users.id AND g.role_id IS NOT NULL))`, target, session.UserID).Scan(&targetID)
			if errors.Is(e, pgx.ErrNoRows) {
				return ErrInvalid
			}
			if e != nil {
				return e
			}
		}
		e := tx.QueryRow(ctx, `INSERT INTO support_tickets(requester_id,target_id,category,subject)
   VALUES($1,nullif($2::integer,0),$3,$4) RETURNING id`, session.UserID, targetID, in.Category, subject).Scan(&id)
		if e != nil {
			return e
		}
		if e = supportMessage(ctx, tx, id, session.UserID, in.Body, false, in.ImageIDs); e != nil {
			return e
		}
		return supportRecord(ctx, tx, id, session.UserID, false, "create", "Обращение создано")
	})
	return
}

var supportStatuses = map[string]string{"working": "В работе", "waiting": "Ждём ответа пользователя", "resolved": "Решено", "closed": "Закрыто"}
var supportPriorities = map[string]string{"low": "Низкий", "normal": "Обычный", "high": "Высокий", "urgent": "Срочный"}

func (s *Store) UpdateSupport(ctx context.Context, session Session, id int, staff bool, in SupportChange) error {
	return s.supportSession(ctx, session, staff, writeReport, func(tx pgx.Tx, role string) error {
		actor := session.UserID
		if err := supportBudget(ctx, tx, actor, staff, false); err != nil {
			return err
		}
		ticket, err := supportRead(ctx, tx, actor, id, staff, true)
		if err != nil {
			return err
		}
		if in.Revision != ticket.Revision {
			return ErrConflict
		}
		done := ticket.Status == "resolved" || ticket.Status == "closed"
		if !staff && in.Action != "reply" && in.Action != "rate" && in.Action != "reopen" {
			return ErrForbidden
		}
		if staff && (in.Action == "rate" || in.Action == "reopen") {
			return ErrForbidden
		}
		if staff && (ticket.Status == "closed" || done && in.Action != "status" && in.Action != "note") {
			return ErrConflict
		}
		if len(in.ImageIDs) > 0 && in.Action != "reply" && in.Action != "note" && in.Action != "reopen" {
			return ErrInvalid
		}
		status, priority := ticket.Status, ticket.Priority
		detail := ""
		resetDeadline := false
		switch in.Action {
		case "reply":
			if done {
				return ErrConflict
			}
			if staff {
				status = "waiting"
				detail = "Получен ответ поддержки."
			} else {
				status = "working"
				detail = "Пользователь ответил"
				resetDeadline = ticket.Status == "waiting"
			}
		case "note":
			detail = "Внутренняя заметка"
		case "assign":
			if in.AssigneeID < 0 || in.AssigneeID == ticket.AssigneeID {
				return ErrInvalid
			}
			detail = "Назначение снято"
			if in.AssigneeID != 0 {
				var name string
				err = tx.QueryRow(ctx, "SELECT u.name"+supportCandidates+" AND u.id=$2", id, in.AssigneeID).Scan(&name)
				if errors.Is(err, pgx.ErrNoRows) {
					return ErrForbidden
				}
				if err != nil {
					return err
				}
				detail = "Ответственный — " + name
			}
		case "priority":
			if supportPriorities[in.Priority] == "" || in.Priority == priority {
				return ErrInvalid
			}
			priority, resetDeadline = in.Priority, true
			detail = supportPriorities[priority]
		case "escalate":
			if role == "superAdmin" || ticket.Escalated {
				return ErrForbidden
			}
			detail = strings.TrimSpace(in.Body)
			if !supportText(detail, 1, 4000) {
				return ErrInvalid
			}
			status = "new"
		case "status":
			if supportStatuses[in.Status] == "" || in.Status == status {
				return ErrInvalid
			}
			// A reviewer cannot erase the requester's rating by changing
			// a completed ticket back to working. Only its owner may reopen it.
			if done && in.Status != "closed" && (in.Status != "working" || ticket.Rating != 0) {
				return ErrConflict
			}
			status = in.Status
			detail = "Статус — " + supportStatuses[status] + "."
			resetDeadline = status == "working" && (done || ticket.Status == "waiting")
		case "rate":
			if !done || ticket.Rating != 0 {
				return ErrConflict
			}
			if in.Rating < 1 || in.Rating > 5 {
				return ErrInvalid
			}
			detail = fmt.Sprintf("%d из 5", in.Rating)
		case "reopen":
			if !done {
				return ErrConflict
			}
			status, resetDeadline = "working", true
			detail = "Пользователь возобновил обращение"
		default:
			return ErrInvalid
		}
		if in.Action == "reply" || in.Action == "note" || in.Action == "reopen" {
			if err = supportMessage(ctx, tx, id, actor, in.Body, in.Action == "note", in.ImageIDs); err != nil {
				return err
			}
		}
		// Internal notes and reassignment must not change the member's revision
		// or displace their visible conversation in the list.
		public := in.Action != "note" && in.Action != "assign" && (in.Action != "escalate" || ticket.Status != status)
		_, err = tx.Exec(ctx, `UPDATE support_tickets SET
   revision=revision+1,updated_at=statement_timestamp(),
   public_revision=public_revision+CASE WHEN $2 THEN 1 ELSE 0 END,
   public_updated_at=CASE WHEN $2 THEN statement_timestamp() ELSE public_updated_at END,
   status=$3,priority=$4,escalated=escalated OR $5='escalate',
   assignee_id=CASE WHEN $5='assign' THEN nullif($6::integer,0) WHEN $5='escalate' THEN NULL ELSE assignee_id END,
   due_at=CASE WHEN $7 THEN
      CASE WHEN $5='priority' THEN due_at-CASE priority
        WHEN 'urgent' THEN interval '2 hours' WHEN 'high' THEN interval '8 hours'
        WHEN 'low' THEN interval '72 hours' ELSE interval '24 hours' END
      ELSE statement_timestamp() END + CASE $4
      WHEN 'urgent' THEN interval '2 hours' WHEN 'high' THEN interval '8 hours'
      WHEN 'low' THEN interval '72 hours' ELSE interval '24 hours' END ELSE due_at END,
   first_reply_at=CASE WHEN $5='reply' AND requester_id<>$8 THEN coalesce(first_reply_at,statement_timestamp()) ELSE first_reply_at END,
   resolved_at=CASE WHEN $3 IN ('resolved','closed') THEN coalesce(resolved_at,statement_timestamp()) END,
   resolved_by=CASE WHEN $3 IN ('resolved','closed') THEN coalesce(resolved_by,$8) END,
   rating=CASE WHEN $5='rate' THEN $9::int WHEN $3 IN ('resolved','closed') THEN rating END,
   rated_at=CASE WHEN $5='rate' THEN statement_timestamp() WHEN $3 IN ('resolved','closed') THEN rated_at END
   WHERE id=$1`, id, public, status, priority, in.Action, in.AssigneeID, resetDeadline, actor, in.Rating)
		if err != nil {
			return err
		}
		return supportRecord(ctx, tx, id, actor, staff, in.Action, detail)
	})
}
