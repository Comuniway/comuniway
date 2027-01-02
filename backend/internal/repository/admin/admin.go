// SPDX-License-Identifier: MIT

// Package admin keeps permission checks and the data they guard in one
// transaction. Never trust a role supplied by the client or a cached profile.
package admin

import (
	"context"
	"errors"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/comuniway/comuniway/backend/internal/repository"
	"github.com/comuniway/comuniway/backend/internal/repository/auth"
	"github.com/comuniway/comuniway/backend/internal/repository/media"
	"github.com/comuniway/comuniway/backend/internal/repository/sqlc/db"
)

var (
	ErrSession           = errors.New("invalid_session")
	ErrForbidden         = errors.New("admin_forbidden")
	ErrInvalid           = errors.New("invalid_admin_input")
	ErrConflict          = errors.New("admin_state_changed")
	ErrNotEmpty          = errors.New("category_not_empty")
	ErrDuplicate         = errors.New("category_name_taken")
	ErrProtected         = errors.New("default_category_protected")
	ErrNoAccount         = errors.New("admin_user_not_found")
	ErrIndependentReview = errors.New("admin_independent_review")
	ErrSelf              = errors.New("admin_self_action")
	ErrProtectedAccount  = errors.New("admin_protected_account")
	ErrRestrictedRole    = errors.New("admin_restricted_role")
	ErrPassword          = errors.New("admin_wrong_password")
	ErrTemplateName      = errors.New("template_name_taken")
	ErrAppealConflict    = errors.New("appeal_unavailable")
	ErrTerm              = errors.New("appeal_duration_invalid")
)

type Session struct {
	UserID int
	ID     uuid.UUID
}

type Store struct {
	pool  *pgxpool.Pool
	files *media.MediaRepo
}

func New(dsn string) (*Store, error) {
	pool, err := repository.PgPool(dsn)
	if err != nil {
		return nil, err
	}
	return &Store{pool: pool}, nil
}

type access int

const (
	read access = iota
	writeReport
	writeCategories
	writeAccounts
)

func (s *Store) authorized(ctx context.Context, session Session, mode access, f func(*db.Queries) error) error {
	return s.withSession(ctx, session, mode, true, f)
}

func (s *Store) withSession(ctx context.Context, session Session, mode access, adminOnly bool, f func(*db.Queries) error) error {
	return s.transaction(ctx, session, mode, adminOnly, func(tx pgx.Tx, _ string) error {
		return f(db.New(tx))
	})
}

// Staff authority is separate from the public forum role. Only endpoints that
// explicitly opt into delegation reach this path. Hold both the assignment
// and its role until the protected operation commits.
func (s *Store) withStaffSession(ctx context.Context, session Session, mode access, adminOnly bool, f func(pgx.Tx, string) error) error {
	return s.transaction(ctx, session, mode, adminOnly, func(tx pgx.Tx, role string) error {
		if role != "superAdmin" {
			var active bool
			err := tx.QueryRow(ctx, `SELECT true FROM admin_staff_grants g
				JOIN admin_staff_roles r ON r.id=g.role_id
				WHERE g.user_id=$1 FOR SHARE OF g,r`, session.UserID).Scan(&active)
			if errors.Is(err, pgx.ErrNoRows) {
				return ErrForbidden
			}
			if err != nil {
				return err
			}
			// A concurrent suspension may have finished while waiting for the lock.
			if err = tx.QueryRow(ctx, "SELECT EXISTS(SELECT FROM admin_active_staff WHERE user_id=$1) AND EXISTS(SELECT FROM security_sessions WHERE session_id=$2 AND verified)", session.UserID, session.ID).Scan(&active); err != nil {
				return err
			}
			if !active {
				return ErrForbidden
			}
		}
		return f(tx, role)
	})
}

func (s *Store) transaction(ctx context.Context, session Session, mode access, adminOnly bool, f func(pgx.Tx, string) error) error {
	if s == nil {
		return ErrForbidden
	}
	opts := pgx.TxOptions{}
	if mode == read {
		opts.IsoLevel = pgx.RepeatableRead
	}
	return pgx.BeginTxFunc(ctx, s.pool, opts, func(tx pgx.Tx) error {
		q := db.New(tx)
		role, err := q.AdminAuthorize(ctx, db.AdminAuthorizeParams{
			UserID: int32(session.UserID), SessionID: pgtype.UUID{Bytes: session.ID, Valid: true},
		})
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrSession
		}
		if err != nil {
			return err
		}
		if adminOnly && role != "superAdmin" {
			return ErrForbidden
		}
		if err := requireWindow(ctx, tx, session, role, adminOnly); err != nil {
			return err
		}
		if mode != read {
			if _, err := tx.Exec(ctx, "SELECT set_config('forum.security_actor',$1::int::text,true)", session.UserID); err != nil {
				return err
			}
		}
		if err := f(tx, role); err != nil {
			return err
		}
		// Only a committed change should have a success entry. The separate
		// approval event means the operator confirmed an intent, not its outcome.
		if c := auth.CurrentClient(ctx); mode != read && c != nil && c.Approved {
			_, err = tx.Exec(ctx, `INSERT INTO security_events(actor_id,kind,operation,device,network)
   VALUES($1,'admin_action',$2,$3,$4)`, session.UserID, c.Operation, c.Device, c.Network)
			return err
		}
		return nil
	})
}

func (s *Store) Check(ctx context.Context, session Session) error {
	return s.authorized(ctx, session, read, func(*db.Queries) error { return nil })
}

func (s *Store) Overview(ctx context.Context, session Session) (categories []db.AdminCategoriesRow, counts db.AdminCountsRow, err error) {
	err = s.withStaffSession(ctx, session, read, false, func(tx pgx.Tx, role string) error {
		if role != "superAdmin" {
			if e := requireGlobal(ctx, tx, session, "categories"); e != nil {
				return e
			}
		}
		q := db.New(tx)
		var e error
		categories, e = q.AdminCategories(ctx)
		if role != "superAdmin" {
			return e
		}
		if e != nil {
			return e
		}
		counts, e = q.AdminCounts(ctx)
		return e
	})
	return
}

func changed(n int64, err error) error {
	if err != nil {
		return err
	}
	if n == 0 {
		return ErrConflict
	}
	return nil
}
