// SPDX-License-Identifier: MIT

package user

import (
	"context"
	"errors"

	"github.com/comuniway/comuniway/backend/internal/apperror"
	"github.com/comuniway/comuniway/backend/internal/repository/sqlc/db"
	"github.com/jackc/pgx/v5"
)

func (r *UserRepo) Draft(ctx context.Context, userID int) (int, []byte, error) {
	row, err := r.queries.GetPostDraft(ctx, int32(userID))
	if errors.Is(err, pgx.ErrNoRows) {
		return 0, nil, nil
	}
	return int(row.Revision), row.Draft, err
}

func (r *UserRepo) SaveDraft(ctx context.Context, userID, revision int, draft []byte) (int, error) {
	next, err := r.queries.SavePostDraft(ctx, db.SavePostDraftParams{
		UserID: int32(userID), ExpectedRevision: int32(revision), Draft: draft,
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return 0, apperror.DraftConflictError
	}
	return int(next), err
}
