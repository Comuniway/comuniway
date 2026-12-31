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
	"github.com/comuniway/comuniway/backend/internal/repository/media"
	"github.com/comuniway/comuniway/backend/internal/repository/sqlc/db"
)

var (
	ErrSession          = errors.New("invalid_session")
	ErrForbidden        = errors.New("admin_forbidden")
	ErrInvalid          = errors.New("invalid_admin_input")
	ErrConflict         = errors.New("admin_state_changed")
	ErrNotEmpty         = errors.New("category_not_empty")
	ErrDuplicate        = errors.New("category_name_taken")
	ErrProtected        = errors.New("default_category_protected")
	ErrNoAccount        = errors.New("admin_user_not_found")
	ErrSelf             = errors.New("admin_self_action")
	ErrProtectedAccount = errors.New("admin_protected_account")
	ErrRestrictedRole   = errors.New("admin_restricted_role")
	ErrPassword         = errors.New("admin_wrong_password")
	ErrTemplateName     = errors.New("template_name_taken")
	ErrAppealConflict   = errors.New("appeal_unavailable")
	ErrTerm             = errors.New("appeal_duration_invalid")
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
		if mode == writeCategories {
			// Serialize comparison of normalized names and full-list reorders.
			// Readers and the FK checks on newly created posts can still run.
			if _, err := tx.Exec(ctx, "LOCK TABLE categories IN SHARE ROW EXCLUSIVE MODE"); err != nil {
				return err
			}
		}
		return f(q)
	})
}

func (s *Store) Check(ctx context.Context, session Session) error {
	return s.authorized(ctx, session, read, func(*db.Queries) error { return nil })
}

func (s *Store) Overview(ctx context.Context, session Session) (categories []db.AdminCategoriesRow, counts db.AdminCountsRow, err error) {
	err = s.authorized(ctx, session, read, func(q *db.Queries) error {
		var e error
		categories, e = q.AdminCategories(ctx)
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
