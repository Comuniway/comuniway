// SPDX-License-Identifier: MIT

package posts_repo

import (
	"context"
	"strings"

	"github.com/comuniway/comuniway/backend/internal/apperror"
	"github.com/comuniway/comuniway/backend/internal/repository/sqlc/db"
	"github.com/comuniway/comuniway/backend/internal/service/model"
	"github.com/jackc/pgx/v5"
)

func (r *PostsRepo) SetReaction(ctx context.Context, postID, userID int, reaction model.PostReaction, active bool) (model.PostStats, error) {
	var stats model.PostStats
	err := pgx.BeginFunc(ctx, r.dbpool, func(tx pgx.Tx) error {
		q := r.queries.WithTx(tx)
		// Keep the post alive until its updated counters have been read.
		if _, err := q.PostLockForReaction(ctx, int32(postID)); err != nil {
			return apperror.AppErrorFromPgError(err)
		}

		var err error
		switch reaction {
		case model.PostLike:
			if active {
				err = q.PostLikeAdd(ctx, db.PostLikeAddParams{PostID: int32(postID), UserID: int32(userID)})
			} else {
				err = q.PostLikeRemove(ctx, db.PostLikeRemoveParams{PostID: int32(postID), UserID: int32(userID)})
			}
		case model.PostFavorite:
			if active {
				err = q.PostFavoriteAdd(ctx, db.PostFavoriteAddParams{PostID: int32(postID), UserID: int32(userID)})
			} else {
				err = q.PostFavoriteRemove(ctx, db.PostFavoriteRemoveParams{PostID: int32(postID), UserID: int32(userID)})
			}
		default:
			return apperror.IncorrectParametersError
		}
		if err != nil {
			return err
		}
		stats, err = readPostStats(ctx, q, postID, userID)
		return err
	})
	return stats, err
}

func (r *PostsRepo) TagCounts(ctx context.Context, params model.PostListParams) ([]model.PostTagCount, error) {
	rows, err := r.queries.PostTagCounts(ctx, db.PostTagCountsParams{
		Category: params.Category, ViewerID: int32(params.ViewerID), Favorites: params.Favorites,
		AuthorID: int32(params.AuthorID), Search: strings.TrimSpace(params.Search), PostType: params.Type,
	})
	if err != nil {
		return nil, err
	}
	result := make([]model.PostTagCount, len(rows))
	for i, row := range rows {
		result[i] = model.PostTagCount{Name: row.Tag, PostCount: int(row.PostCount)}
	}
	return result, nil
}

func (r *PostsRepo) MyPostStats(ctx context.Context, userID int) (model.MyPostStats, error) {
	row, err := r.queries.MyPostStats(ctx, int32(userID))
	if err != nil {
		return model.MyPostStats{}, err
	}
	return model.MyPostStats{PostsCount: int(row.PostsCount), LikesGiven: int(row.LikesGiven),
		LikesReceived: int(row.LikesReceived), FavoritesCount: int(row.FavoritesCount)}, nil
}

func (r *PostsRepo) View(ctx context.Context, postID int) (int, error) {
	count, err := r.queries.ViewPost(ctx, int32(postID))
	if err != nil {
		return 0, apperror.AppErrorFromPgError(err)
	}
	return int(count), nil
}

func (r *PostsRepo) Report(ctx context.Context, postID, userID int, reason string) error {
	_, err := r.queries.ReportPost(ctx, db.ReportPostParams{PostID: int32(postID), UserID: int32(userID), Reason: reason})
	if err != nil {
		return apperror.AppErrorFromPgError(err)
	}
	return nil
}
