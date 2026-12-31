// SPDX-License-Identifier: MIT

package admin

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/comuniway/comuniway/backend/internal/repository/sqlc/db"
)

type PersonalDecision struct {
	Decision db.ModerationDecision
	Latest   db.Appeal
}

// Fetch the latest appeal in a single extra query for the entire page.
// Account and visibility decisions have independent sequences.
func (s *Store) MyDecisions(ctx context.Context, session Session, page, size int) (out []PersonalDecision, total int, err error) {
	err = s.withSession(ctx, session, read, false, func(q *db.Queries) error {
		p := db.MyDecisionsParams{UserID: int32(session.UserID), PageSize: int32(size), PageOffset: int32((page - 1) * size)}
		rows, e := q.MyDecisions(ctx, p)
		if e != nil {
			return e
		}
		if len(rows) == 0 {
			if page > 1 {
				p.PageSize, p.PageOffset = 1, 0
				first, e := q.MyDecisions(ctx, p)
				if e != nil {
					return e
				}
				if len(first) > 0 {
					total = int(first[0].Total)
				}
			}
			return nil
		}
		total = int(rows[0].Total)
		refs := db.LatestAppealsParams{}
		out = make([]PersonalDecision, len(rows))
		type ref struct {
			id   int32
			hide bool
		}
		positions := make(map[ref]int, len(rows))
		for i, row := range rows {
			d := row.ModerationDecision
			out[i].Decision = d
			positions[ref{d.ID, d.HideID.Valid}] = i
			if d.HideID.Valid {
				refs.HideIds = append(refs.HideIds, d.ID)
			} else {
				refs.ActionIds = append(refs.ActionIds, d.ID)
			}
		}
		latest, e := q.LatestAppeals(ctx, refs)
		if e != nil {
			return e
		}
		for _, a := range latest {
			id := a.AccountActionID.Int32
			if a.HideID.Valid {
				id = a.HideID.Int32
			}
			if i, ok := positions[ref{id, a.HideID.Valid}]; ok {
				out[i].Latest = a
			}
		}
		return nil
	})
	return
}

// Called only after login verified the password. Supplying the ID of an
// inactive ban cannot yield a ticket. Never issue or restore a session here.
func (s *Store) BanAppeal(ctx context.Context, actionID int32) (latest db.Appeal, ticket [16]byte, err error) {
	if s == nil {
		return latest, ticket, ErrForbidden
	}
	err = pgx.BeginTxFunc(ctx, s.pool, pgx.TxOptions{}, func(tx pgx.Tx) error {
		q := db.New(tx)
		rows, e := q.LatestAppeals(ctx, db.LatestAppealsParams{ActionIds: []int32{actionID}})
		if e != nil {
			return e
		}
		if len(rows) > 0 {
			latest = rows[0]
			if !latest.ResolvedAt.Valid {
				return nil
			}
		}
		t, e := q.IssueBanTicket(ctx, actionID)
		if errors.Is(e, pgx.ErrNoRows) {
			return nil
		}
		ticket = t.Bytes
		return e
	})
	return
}

func (s *Store) SubmitBanAppeal(ctx context.Context, token [16]byte, message string) (out db.Appeal, err error) {
	if s == nil {
		return out, ErrForbidden
	}
	err = pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		q := db.New(tx)
		id, e := q.ConsumeBanTicket(ctx, pgtype.UUID{Bytes: token, Valid: true})
		if errors.Is(e, pgx.ErrNoRows) {
			return ErrAppealConflict
		}
		if e != nil {
			return e
		}
		d, e := q.DecisionByID(ctx, db.DecisionByIDParams{DecisionID: id})
		if e != nil {
			return e
		}
		if d.Kind != "ban" {
			return ErrAppealConflict
		}
		if _, e = q.AuthLockCredentials(ctx, d.UserID); e != nil {
			return e
		}
		out, e = createAppeal(ctx, q, db.CreateAppealParams{Message: message, UserID: d.UserID, Kind: "ban", DecisionID: id})
		return e
	})
	return
}

func (s *Store) SubmitAppeal(ctx context.Context, session Session, kind string, id int32, message string) (out db.Appeal, err error) {
	err = s.withSession(ctx, session, writeReport, false, func(q *db.Queries) error {
		var e error
		out, e = createAppeal(ctx, q, db.CreateAppealParams{Message: message, UserID: int32(session.UserID), Kind: kind, DecisionID: id})
		return e
	})
	return
}

func createAppeal(ctx context.Context, q *db.Queries, in db.CreateAppealParams) (db.Appeal, error) {
	in.Message = strings.TrimSpace(in.Message)
	if !validNote(in.Message) {
		return db.Appeal{}, ErrInvalid
	}
	a, err := q.CreateAppeal(ctx, in)
	if errors.Is(err, pgx.ErrNoRows) {
		return db.Appeal{}, ErrAppealConflict
	}
	if err != nil {
		return db.Appeal{}, err
	}
	return a, recordAppeal(ctx, q, in.UserID, a.ID, in.Kind, in.DecisionID, "submit", "")
}

func recordAppeal(ctx context.Context, q *db.Queries, actor, id int32, kind string, decisionID int32, action, note string) error {
	labels := map[string]string{"warn": "Предупреждение", "mute": "Мут", "ban": "Блокировка", "post": "Скрытие поста", "comment": "Скрытие комментария", "media": "Скрытие изображения"}
	return q.RecordReviewEvent(ctx, db.RecordReviewEventParams{ActorID: actor, TargetID: id, Subject: "appeal", Action: action,
		Label: fmt.Sprintf("%s · решение №%d", labels[kind], decisionID), Note: note})
}

func (s *Store) Appeals(ctx context.Context, session Session, p db.AdminAppealsParams) (rows []db.AdminAppealsRow, total int, err error) {
	err = s.authorized(ctx, session, read, func(q *db.Queries) error {
		p.Search = strings.TrimSpace(p.Search)
		// Accept a name or decision number copied directly from the card.
		if query := strings.TrimSpace(strings.TrimLeft(p.Search, "@№")); query != "" {
			p.Search = query
		}
		if strings.ContainsRune(p.Search, 0) {
			return ErrInvalid
		}
		var e error
		rows, e = q.AdminAppeals(ctx, p)
		if e != nil {
			return e
		}
		first := rows
		if len(first) == 0 && p.PageOffset > 0 {
			p.PageSize, p.PageOffset = 1, 0
			first, e = q.AdminAppeals(ctx, p)
			if e != nil {
				return e
			}
		}
		if len(first) > 0 {
			total = int(first[0].Total)
		}
		return nil
	})
	return
}

type AppealReview struct {
	ID, Revision, Minutes int32
	Action, Note, Reply   string
}

func (in AppealReview) valid() bool {
	if in.ID <= 0 || in.Revision <= 0 || in.Minutes < 0 || in.Minutes > 5256000 || (in.Action == "shorten") != (in.Minutes > 0) {
		return false
	}
	switch in.Action {
	case "review":
		return in.Note == "" && in.Reply == ""
	case "note":
		return validNote(in.Note) && in.Reply == ""
	case "reverse", "shorten", "uphold":
		return validNote(in.Reply) && in.Note == ""
	}
	return false
}

func (s *Store) ReviewAppeal(ctx context.Context, session Session, in AppealReview) error {
	return s.withStaffSession(ctx, session, writeReport, false, func(tx pgx.Tx, role string) error {
		q := db.New(tx)
		if role != "superAdmin" {
			if err := permitted(tx.QueryRow(ctx, "SELECT admin_may_review_appeal($1,$2)", session.UserID, in.ID)); err != nil {
				return err
			}
		}
		in.Note, in.Reply = strings.TrimSpace(in.Note), strings.TrimSpace(in.Reply)
		if !in.valid() {
			return ErrInvalid
		}
		a, err := q.LockOpenAppeal(ctx, db.LockOpenAppealParams{ID: in.ID, Revision: in.Revision})
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrConflict
		}
		if err != nil {
			return err
		}
		id := a.AccountActionID.Int32
		if a.HideID.Valid {
			id = a.HideID.Int32
		}
		d, err := q.DecisionByID(ctx, db.DecisionByIDParams{DecisionID: id, IsHide: a.HideID.Valid})
		if err != nil {
			return err
		}
		actor := int32(session.UserID)
		if d.UserID == actor {
			return ErrSelf
		}
		if role != "superAdmin" {
			// A move to a different section changes who can review this case.
			// Lock the current post before the final scope check, including
			// for appeals of a sanction issued from a report on a comment.
			_, err = tx.Exec(ctx, `SELECT p.id FROM report_decisions h
				LEFT JOIN comments c ON c.id=h.comment_id
				JOIN posts p ON p.id=COALESCE(h.post_id,c.post_id)
				WHERE h.id=$1 OR h.account_action_id=$2 FOR UPDATE OF p`, a.HideID, a.AccountActionID)
			if err != nil {
				return err
			}
		}
		if err := permitted(tx.QueryRow(ctx, "SELECT admin_may_review_appeal($1,$2)", actor, a.ID)); err != nil {
			if errors.Is(err, ErrForbidden) && d.ActorID == actor {
				return ErrIndependentReview
			}
			return err
		}
		logNote := in.Note
		switch in.Action {
		case "review", "note":
			if in.Action == "review" && a.Status != "new" {
				return ErrConflict
			}
			if err = changed(q.UpdateAppeal(ctx, db.UpdateAppealParams{ID: a.ID, ActorID: actor,
				Note: pgtype.Text{String: in.Note, Valid: in.Action == "note"}})); err != nil {
				return err
			}
		default:
			if err = resolveAppeal(ctx, q, session, in, d); err != nil {
				return err
			}
			logNote = in.Reply
			if in.Action == "shorten" {
				logNote += fmt.Sprintf("\nНовый срок в минутах — %d", in.Minutes)
			}
		}
		return recordAppeal(ctx, q, actor, a.ID, d.Kind, d.ID, in.Action, logNote)
	})
}

// A reversal only affects the exact original sanction or hide. An appeal
// can also outlive a manually restored post, lifted ban or expired mute.
func resolveAppeal(ctx context.Context, q *db.Queries, session Session, in AppealReview, d db.ModerationDecision) error {
	if in.Action == "shorten" && (d.Kind != "mute" && d.Kind != "ban") {
		return ErrInvalid
	}
	if in.Action != "uphold" && !d.HideID.Valid {
		if _, err := q.AuthLockCredentials(ctx, d.UserID); err != nil {
			return err
		}
		if _, err := q.AdminLockTarget(ctx, d.UserID); err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return ErrProtectedAccount
			}
			return err
		}
	}
	if in.Action == "reverse" && d.State == "active" {
		switch d.Kind {
		case "post", "comment", "media":
			if err := restoreDecision(ctx, q, session, d.ID, in.Reply); err != nil {
				return err
			}
		case "ban", "mute":
			account, err := q.AdminAccount(ctx, d.UserID)
			if err != nil {
				return err
			}
			if _, err = applyAccountAction(ctx, q, session, AccountAction{UserID: d.UserID, Action: "un" + d.Kind, RestrictionID: d.ID,
				Reason: in.Reply, Revision: account.Revision, ExpectedRole: account.Role}); err != nil {
				return err
			}
		}
	}
	err := changed(q.ResolveAppeal(ctx, db.ResolveAppealParams{ID: in.ID, ActorID: int32(session.UserID),
		Resolution: in.Action, Reply: in.Reply, Minutes: pgtype.Int4{Int32: in.Minutes, Valid: in.Action == "shorten"}}))
	if in.Action == "shorten" && errors.Is(err, ErrConflict) {
		return ErrTerm
	}
	if err != nil {
		return err
	}
	outcome := map[string]string{"uphold": "решение оставлено в силе", "reverse": "решение отменено", "shorten": "срок сокращён"}
	return q.AppealNotice(ctx, db.AppealNoticeParams{UserID: d.UserID,
		Message: fmt.Sprintf("Апелляция №%d — %s. %s", in.ID, outcome[in.Action], in.Reply)})
}
