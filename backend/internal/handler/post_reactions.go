// SPDX-License-Identifier: MIT

package handler

import (
	"context"
	"errors"

	"github.com/comuniway/comuniway/backend/internal/apperror"
	api "github.com/comuniway/comuniway/backend/internal/handler/generated"
	"github.com/comuniway/comuniway/backend/internal/service/model"
)

// Public post responses also contain session-specific flags. Never share them between viewers.
func postViewer(ctx context.Context, required bool) (int, error) {
	global := GlobalContextFromContext(ctx)
	if global != nil {
		global.ResponseWriter.Header().Set("Cache-Control", "private, no-store")
		if global.UserIDIsSet && global.UserID > 0 {
			return global.UserID, nil
		}
	}
	if required {
		return 0, apperror.NewAuthenticationError("postViewer", nil, "session required")
	}
	return 0, nil
}

func apiPostStats(stats model.PostStats) api.PostStats {
	return api.PostStats{
		Liked: stats.Liked, Favorited: stats.Favorited,
		LikesCount: stats.LikesCount, CommentsCount: stats.CommentsCount, ViewsCount: stats.ViewsCount,
	}
}

func (h *PostsHandler) PostSetReaction(ctx context.Context, req *api.PostReactionRequest, params api.PostSetReactionParams) (api.PostSetReactionRes, error) {
	userID, err := postViewer(ctx, true)
	if err != nil {
		return nil, err
	}
	stats, err := h.postsService.SetReaction(ctx, params.PostId, userID, model.PostReaction(params.Reaction), req.Active)
	if errors.Is(err, apperror.NotFoundError) {
		return &api.PostSetReactionNotFound{
			Code: api.ErrorStringMessageCodeErrorStringMessage, Message: "Post not found",
		}, nil
	}
	if err != nil {
		return nil, err
	}
	response := apiPostStats(stats)
	return &response, nil
}

func (h *PostsHandler) TagsList(ctx context.Context, params api.TagsListParams) (api.TagsListRes, error) {
	viewerID, err := postViewer(ctx, params.Favorites.Value)
	if err != nil {
		return nil, err
	}
	counts, err := h.postsService.TagCounts(ctx, params.Category.Value, viewerID, params.Favorites.Value)
	if err != nil {
		return nil, err
	}
	tags := make(api.TagsListOKApplicationJSON, len(counts))
	for i, tag := range counts {
		tags[i] = api.PostTagCount{Name: tag.Name, PostCount: tag.PostCount}
	}
	return &tags, nil
}

func (h *PostsHandler) MyPostStats(ctx context.Context) (api.MyPostStatsRes, error) {
	userID, err := postViewer(ctx, true)
	if err != nil {
		return nil, err
	}
	stats, err := h.postsService.MyPostStats(ctx, userID)
	if err != nil {
		return nil, err
	}
	return &api.MyPostStatsResponse{
		PostsCount: stats.PostsCount, LikesGiven: stats.LikesGiven,
		LikesReceived: stats.LikesReceived, FavoritesCount: stats.FavoritesCount,
	}, nil
}
