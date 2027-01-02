// SPDX-License-Identifier: MIT
// Copyright 2026 Alex Syrnikov <alex19srv@gmail.com>

package comments

import (
	"context"
	"github.com/comuniway/comuniway/backend/internal/apperror"

	"github.com/comuniway/comuniway/backend/internal/repository"
	commentsDb "github.com/comuniway/comuniway/backend/internal/repository/sqlc/db"
	"github.com/comuniway/comuniway/backend/internal/service/model"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
)

type CommentsRepo struct {
	pool    *pgxpool.Pool
	queries *commentsDb.Queries
}

func NewCommentsRepo(dsn string) (*CommentsRepo, error) {
	pool, err := repository.PgPool(dsn)
	if err != nil {
		return nil, err
	}
	return &CommentsRepo{pool: pool, queries: commentsDb.New(pool)}, nil
}

// create comment in post
func (r *CommentsRepo) Create(ctx context.Context, comment model.CommentCreate) (model.Comment, error) {
	params := commentsDb.CommentCreateParams{
		PostID:  int32(comment.PostID),
		UserID:  int32(comment.UserID),
		Content: comment.Content,
	}
	if comment.ParentCommentID != 0 {
		params.ParentID = pgtype.Int4{Int32: int32(comment.ParentCommentID), Valid: true}
	}
	row, err := repository.Publish(ctx, r.pool, params.UserID, func(q *commentsDb.Queries) (commentsDb.CommentCreateRow, error) {
		locked, err := q.CommentThread(ctx, params.PostID)
		if err != nil {
			return commentsDb.CommentCreateRow{}, err
		}
		if locked {
			return commentsDb.CommentCreateRow{}, apperror.ErrDiscussionClosed
		}
		return q.CommentCreate(ctx, params)
	})
	if err != nil {
		return model.Comment{}, err
	}
	commentRes := model.Comment{
		ID:        int(row.ID),
		ParentID:  int(comment.ParentCommentID),
		PostID:    int(row.PostID),
		UserID:    int(row.UserID),
		Content:   row.Content,
		CreatedAt: row.CreatedAt.Time,
	}
	if row.UpdatedAt.Valid {
		commentRes.UpdatedAt = row.UpdatedAt.Time
	}
	return commentRes, nil
}

// list comments by post id
func (r *CommentsRepo) List(ctx context.Context, postId int) ([]model.CommentListItem, error) {
	rows, err := r.queries.CommentListByPostId(ctx, int32(postId))
	if err != nil {
		return nil, err
	}
	comments := make([]model.CommentListItem, len(rows))
	for i, row := range rows {
		comments[i] = model.CommentListItem{
			ID: int(row.ID), ParentID: int(row.ParentID.Int32),
			Author:  repository.Author(row.UserID, row.Username, row.DisplayName, row.AvatarUrl.String, row.Role, row.Rank),
			Content: row.Content, CreatedAt: row.CreatedAt.Time, UpdatedAt: row.UpdatedAt.Time,
		}
	}
	return comments, nil
}
