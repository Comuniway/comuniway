// SPDX-License-Identifier: MIT

package admin

import (
	"context"
	"errors"
	"strings"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/comuniway/comuniway/backend/internal/repository/sqlc/db"
)

func (s *Store) Reports(ctx context.Context, session Session, queue string, page, limit, sourceID int) (items []db.AdminReportPageRow, total int, err error) {
	err = s.authorized(ctx, session, read, func(q *db.Queries) error {
		counts, e := q.AdminCounts(ctx)
		if e != nil {
			return e
		}
		switch queue {
		case "pending":
			total = int(counts.Pending)
		case "hidden":
			total = int(counts.Hidden)
		case "history":
			total = int(counts.History)
		default:
			return ErrInvalid
		}
		if sourceID != 0 {
			page = 1
		}
		items, e = q.AdminReportPage(ctx, db.AdminReportPageParams{Queue: queue, PageSize: int32(limit), PageOffset: int32((page - 1) * limit), SourceID: int32(sourceID)})
		if sourceID != 0 {
			total = len(items)
		}
		return e
	})
	return
}

func validNote(note string) bool {
	return note != "" && utf8.RuneCountInString(note) <= 1000 && !strings.ContainsRune(note, 0)
}

// SubmitSubjectReport is available to signed-in members of this preview.
// No admin data is returned and the reporter is taken from the session.
func (s *Store) SubmitSubjectReport(ctx context.Context, userID, subjectID int, profile bool, reason string) error {
	if s == nil {
		return ErrForbidden
	}
	reason = strings.TrimSpace(reason)
	if !validNote(reason) || (profile && userID == subjectID) {
		return ErrInvalid
	}
	q := db.New(s.pool)
	var err error
	if profile {
		_, err = q.ReportProfile(ctx, db.ReportProfileParams{ProfileID: int32(subjectID), UserID: int32(userID), Reason: reason})
	} else {
		_, err = q.ReportComment(ctx, db.ReportCommentParams{CommentID: int32(subjectID), UserID: int32(userID), Reason: reason})
	}
	return err
}

type Decision struct {
	ReportID     int32
	Action, Note string
	PublicReason string
	Password     string
	Sanction     *AccountAction
}

func authorReason(action, text string) (pgtype.Text, error) {
	if text == "" {
		return pgtype.Text{}, nil
	}
	text = strings.TrimSpace(text)
	if action != "hide" || !validNote(text) {
		return pgtype.Text{}, ErrInvalid
	}
	return pgtype.Text{String: text, Valid: true}, nil
}

func (s *Store) Decide(ctx context.Context, session Session, in Decision) error {
	// A permanent ban has the same proof requirement regardless of entry point.
	if in.Sanction != nil && in.Sanction.Permanent {
		ctx = PanelRequest(ctx, true)
	}
	verified, err := s.verifyBan(ctx, session, in.Sanction, in.Password)
	if err != nil {
		return err
	}
	return s.withStaffSession(ctx, session, writeReport, false, func(tx pgx.Tx, role string) error {
		q := db.New(tx)
		if err := checkVerified(ctx, q, session, verified); err != nil {
			return err
		}
		if role != "superAdmin" {
			if err := checkReport(ctx, tx, session, in); err != nil {
				return err
			}
		}
		in.Note = strings.TrimSpace(in.Note)
		if !validNote(in.Note) || (in.Action != "hide" && in.Action != "dismiss" && in.Action != "resolve") {
			return ErrInvalid
		}
		id := in.ReportID
		subject, err := q.AdminReportTarget(ctx, pgtype.Int4{Int32: id, Valid: true})
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrConflict
		}
		if err != nil {
			return err
		}
		if in.Action == "hide" && subject.PostID == 0 && subject.MediaLinkID == 0 {
			return ErrInvalid
		}
		var place db.MediaPlace
		if subject.MediaLinkID != 0 {
			if _, err = q.MediaLockLink(ctx, subject.MediaLinkID); err != nil {
				return mediaConflict(err)
			}
			place, err = q.MediaLink(ctx, subject.MediaLinkID)
			if err != nil {
				return mediaConflict(err)
			}
			if in.Action == "hide" && !place.Visible {
				return ErrConflict
			}
			if in.Action == "hide" && !validNote(strings.TrimSpace(in.PublicReason)) {
				return ErrInvalid
			}
		}
		decision := db.AdminDecideReportParams{ReportID: id, Action: in.Action, ActorID: int32(session.UserID), Note: in.Note}
		decision.PublicReason, err = authorReason(in.Action, in.PublicReason)
		if err != nil {
			return err
		}
		if sanction := in.Sanction; sanction != nil {
			// A report may only affect its own author. Role changes and session
			// management are never available through the report endpoint.
			if in.Action == "dismiss" || (sanction.Action != "warn" && sanction.Action != "mute" && sanction.Action != "ban") {
				return ErrInvalid
			}
			if sanction.UserID != subject.AuthorID {
				return ErrConflict
			}
			sanction.Reason = strings.TrimSpace(sanction.Reason)
			actionID, err := applyAccountAction(ctx, q, session, *sanction)
			if err != nil {
				return err
			}
			decision.AccountActionID = pgtype.Int4{Int32: actionID, Valid: true}
		}
		if role != "superAdmin" && (in.Action == "hide" || in.Sanction != nil) {
			// Assignments also lock the target user. A promotion that wins
			// the race must be visible to the hierarchy check below.
			if _, err := tx.Exec(ctx, "SELECT id FROM users WHERE id=$1 FOR SHARE", subject.AuthorID); err != nil {
				return err
			}
			if _, err := tx.Exec(ctx, `SELECT r.id FROM admin_staff_roles r JOIN admin_staff_grants g ON g.role_id=r.id
				WHERE g.user_id=$1 FOR SHARE OF r`, subject.AuthorID); err != nil {
				return err
			}
		}
		if subject.PostID != 0 {
			post, err := q.AdminLockPost(ctx, subject.PostID)
			if errors.Is(err, pgx.ErrNoRows) {
				return ErrConflict
			}
			if err != nil {
				return err
			}
			if post.Hidden && subject.CommentID == 0 {
				return ErrConflict
			}
		}
		if role != "superAdmin" {
			// A move or escalation may have raced the initial scope check.
			if err := checkReport(ctx, tx, session, in); err != nil {
				return err
			}
		}
		// Re-check the exact pending revision after locking the author and
		// post. A stale report rolls back the sanction and session revocation.
		if err := changed(q.AdminDecideReport(ctx, decision)); err != nil {
			return err
		}
		if err := changed(q.AdminArchiveReports(ctx, id)); err != nil {
			return err
		}
		if in.Action != "hide" {
			return nil
		}
		if subject.MediaLinkID != 0 {
			return applyMediaHide(ctx, q, place)
		}
		return hideMaterial(ctx, q, id, subject.PostID, subject.CommentID)
	})
}

func (s *Store) Restore(ctx context.Context, session Session, reportID int, note string) error {
	return s.authorized(ctx, session, writeReport, func(q *db.Queries) error {
		note = strings.TrimSpace(note)
		if !validNote(note) {
			return ErrInvalid
		}
		return restoreDecision(ctx, q, session, int32(reportID), note)
	})
}

func restoreDecision(ctx context.Context, q *db.Queries, session Session, id int32, note string) error {
	target, err := q.AdminRestoreTarget(ctx, id)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrConflict
	}
	if err != nil {
		return err
	}
	if target.MediaLinkID > 0 {
		return restoreMedia(ctx, q, target.MediaLinkID, db.AdminRecordRestoreParams{ID: id, RestoredBy: int32(session.UserID), RestoreNote: note})
	}
	if _, err = q.AdminLockPost(ctx, target.PostID); err != nil {
		return err
	}
	return restoreMaterial(ctx, q, session, id, target.PostID, target.IsComment, note)
}

func hideMaterial(ctx context.Context, q *db.Queries, id, postID, commentID int32) error {
	if commentID != 0 {
		if err := changed(q.AdminHideComment(ctx, db.AdminHideCommentParams{CommentID: commentID, ReportID: id})); err != nil {
			return err
		}
		return q.AdminRefreshCommentCount(ctx, postID)
	}
	return changed(q.AdminHidePost(ctx, db.AdminHidePostParams{PostID: postID, ReportID: id}))
}

func restoreMaterial(ctx context.Context, q *db.Queries, session Session, id, postID int32, isComment bool, note string) error {
	ref := pgtype.Int4{Int32: id, Valid: true}
	if isComment {
		if err := changed(q.AdminRestoreComment(ctx, ref)); err != nil {
			return err
		}
		if err := q.AdminRefreshCommentCount(ctx, postID); err != nil {
			return err
		}
	} else if err := changed(q.AdminRestorePost(ctx, ref)); err != nil {
		return err
	}
	return changed(q.AdminRecordRestore(ctx, db.AdminRecordRestoreParams{
		ID: id, RestoredBy: int32(session.UserID), RestoreNote: note,
	}))
}
