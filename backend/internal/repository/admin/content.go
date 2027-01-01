// SPDX-License-Identifier: MIT

package admin

import (
	"context"
	"errors"
	"strings"

	"github.com/comuniway/comuniway/backend/internal/repository/sqlc/db"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
)

func recordChange(ctx context.Context, q *db.Queries, session Session, scope, action string, id int32, label, note string) error {
	return q.AdminRecordChange(ctx, db.AdminRecordChangeParams{
		ActorID: int32(session.UserID), Scope: scope, Action: action,
		TargetID: pgtype.Int4{Int32: id, Valid: id >= 0}, Label: label, Note: note,
	})
}

type MaterialCounts struct {
	Published, Review, Hidden int
}

func (c MaterialCounts) Total(visibility string) int {
	switch visibility {
	case "published":
		return c.Published
	case "review":
		return c.Review
	case "hidden":
		return c.Hidden
	case "all":
		return c.Published + c.Review + c.Hidden
	default:
		return c.Published + c.Review
	}
}

func (s *Store) Posts(ctx context.Context, session Session, p db.AdminPostsParams) (items []db.AdminPostsRow, counts MaterialCounts, err error) {
	err = s.authorized(ctx, session, read, func(q *db.Queries) error {
		p.Search = strings.TrimSpace(p.Search)
		if strings.ContainsRune(p.Search, 0) {
			return ErrInvalid
		}
		rows, e := q.AdminPosts(ctx, p)
		if e != nil {
			return e
		}
		items = rows
		// An empty filter still needs counts for its neighbouring tabs.
		// Never return the fallback row itself.
		if len(rows) == 0 && (p.PageOffset > 0 || p.Visibility != "all") {
			p.Visibility = "all"
			p.PageSize, p.PageOffset = 1, 0
			rows, e = q.AdminPosts(ctx, p)
			if e != nil {
				return e
			}
		}
		if len(rows) > 0 {
			counts = MaterialCounts{Published: int(rows[0].Published), Review: int(rows[0].Review), Hidden: int(rows[0].HiddenCount)}
		}
		return nil
	})
	return
}

func (s *Store) Journal(ctx context.Context, session Session, p db.AdminJournalPageParams) (items []db.AdminJournalPageRow, total int, err error) {
	err = s.authorized(ctx, session, read, func(q *db.Queries) error {
		p.Search = strings.TrimSpace(p.Search)
		if strings.ContainsRune(p.Search, 0) {
			return ErrInvalid
		}
		rows, e := q.AdminJournalPage(ctx, p)
		if e != nil {
			return e
		}
		items = rows
		if len(rows) == 0 && p.PageOffset > 0 {
			p.PageSize, p.PageOffset = 1, 0
			rows, e = q.AdminJournalPage(ctx, p)
			if e != nil {
				return e
			}
		}
		if len(rows) > 0 {
			total = int(rows[0].Total)
		}
		return nil
	})
	return
}

type PostEdit struct {
	PostID, Revision int32
	Action, Note     string
	CategoryID       pgtype.Int4
}

func (s *Store) EditPost(ctx context.Context, session Session, in PostEdit) error {
	return s.authorized(ctx, session, writeReport, func(q *db.Queries) error {
		in.Note = strings.TrimSpace(in.Note)
		if !validNote(in.Note) || (in.Action == "move") != in.CategoryID.Valid {
			return ErrInvalid
		}
		post, err := q.AdminLockPost(ctx, in.PostID)
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrConflict
		}
		if err != nil {
			return err
		}
		if post.Hidden || post.ModerationRevision != in.Revision {
			return ErrConflict
		}
		edit := db.AdminPostEditParams{
			PostID: post.ID, Revision: in.Revision, CategoryID: post.CategoryID,
			Pinned: post.Pinned, Locked: post.Locked,
		}
		label := post.Title
		switch in.Action {
		case "move":
			if in.CategoryID.Int32 == post.CategoryID {
				return ErrInvalid
			}
			// Retain the names as they were when the move was made.
			from, err := q.AdminLockCategory(ctx, post.CategoryID)
			if err != nil {
				return err
			}
			dest, err := q.AdminLockCategory(ctx, in.CategoryID.Int32)
			if errors.Is(err, pgx.ErrNoRows) {
				return ErrConflict
			}
			if err != nil {
				return err
			}
			label += " · " + from + " → " + dest
			edit.CategoryID = in.CategoryID.Int32
		case "pin", "unpin":
			edit.Pinned = in.Action == "pin"
			if edit.Pinned == post.Pinned {
				return ErrConflict
			}
		case "lock", "unlock":
			edit.Locked = in.Action == "lock"
			if edit.Locked == post.Locked {
				return ErrConflict
			}
		default:
			return ErrInvalid
		}
		if err := changed(q.AdminPostEdit(ctx, edit)); err != nil {
			return err
		}
		return recordChange(ctx, q, session, "posts", in.Action, post.ID, label, in.Note)
	})
}
