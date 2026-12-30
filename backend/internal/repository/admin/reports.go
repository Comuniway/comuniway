// SPDX-License-Identifier: MIT

package admin

import (
	"context"
	"errors"
	"strings"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"

	"github.com/comuniway/comuniway/backend/internal/repository/sqlc/db"
)

func (s *Store) Reports(ctx context.Context, session Session, queue string, page, limit int) (items []db.AdminReportPageRow, total int, err error) {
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
		items, e = q.AdminReportPage(ctx, db.AdminReportPageParams{Queue: queue, PageSize: int32(limit), PageOffset: int32((page - 1) * limit)})
		return e
	})
	return
}

func validNote(note string) bool {
	return note != "" && utf8.RuneCountInString(note) <= 1000 && !strings.ContainsRune(note, 0)
}

func (s *Store) Decide(ctx context.Context, session Session, reportID int, action, note string) error {
	return s.authorized(ctx, session, writeReport, func(q *db.Queries) error {
		note = strings.TrimSpace(note)
		if (action != "hide" && action != "dismiss") || !validNote(note) {
			return ErrInvalid
		}
		id := int32(reportID)
		postID, err := q.AdminLockReportedPost(ctx, id)
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrConflict
		}
		if err != nil {
			return err
		}

		// A report may have been updated or resolved while we waited for the
		// post lock. Insert only if this exact pending revision still exists.
		if err := changed(q.AdminDecideReport(ctx, db.AdminDecideReportParams{
			ReportID: id, PostID: postID, Action: action, ActorID: int32(session.UserID), Note: note,
		})); err != nil {
			return err
		}
		hide := action == "hide"
		if err := changed(q.AdminArchiveReports(ctx, db.AdminArchiveReportsParams{
			ReportID: id, PostID: postID, Hide: hide,
		})); err != nil {
			return err
		}
		if hide {
			return changed(q.AdminHidePost(ctx, db.AdminHidePostParams{PostID: postID, ReportID: id}))
		}
		return nil
	})
}

func (s *Store) Restore(ctx context.Context, session Session, reportID int, note string) error {
	return s.authorized(ctx, session, writeReport, func(q *db.Queries) error {
		note = strings.TrimSpace(note)
		if !validNote(note) {
			return ErrInvalid
		}
		if err := changed(q.AdminRestorePost(ctx, int32(reportID))); err != nil {
			return err
		}
		return changed(q.AdminRecordRestore(ctx, db.AdminRecordRestoreParams{
			ID: int32(reportID), RestoredBy: int32(session.UserID), RestoreNote: note,
		}))
	})
}
