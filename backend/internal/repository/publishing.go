// SPDX-License-Identifier: MIT

package repository

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/comuniway/comuniway/backend/internal/apperror"
	"github.com/comuniway/comuniway/backend/internal/repository/sqlc/db"
)

func CheckRestriction(ctx context.Context, q *db.Queries, userID int32, publishing bool) error {
	r, err := q.AccountRestriction(ctx, db.AccountRestrictionParams{UserID: userID, Publishing: publishing})
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	return &apperror.AccountRestriction{ActionID: r.ID, Kind: r.Action, Reason: r.Reason, ExpiresAt: r.ExpiresAt.Time}
}

// Check after the author lock has been acquired, using a fresh read-committed
// snapshot. A concurrent mute or ban cannot commit between check and insert.
func Publish[T any](ctx context.Context, pool *pgxpool.Pool, author int32, insert func(*db.Queries) (T, error)) (T, error) {
	var row T
	err := pgx.BeginFunc(ctx, pool, func(tx pgx.Tx) error {
		q := db.New(tx)
		if _, err := q.LockPublisher(ctx, author); err != nil {
			return err
		}
		if err := CheckRestriction(ctx, q, author, true); err != nil {
			return err
		}
		var err error
		row, err = insert(q)
		// Only translate database errors. Publication rules also return domain errors.
		var pgErr *pgconn.PgError
		if errors.Is(err, pgx.ErrNoRows) || errors.As(err, &pgErr) {
			return apperror.AppErrorFromPgError(err)
		}
		return err
	})
	return row, err
}
