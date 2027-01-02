package handler

import (
	"context"

	api "github.com/comuniway/comuniway/backend/internal/handler/generated"
	"github.com/comuniway/comuniway/backend/internal/service/model"
)

func (h *PostsHandler) ForumOverview(ctx context.Context) (api.ForumOverviewRes, error) {
	overview, err := h.postsService.Overview(ctx)
	if err != nil {
		return nil, err
	}
	result := &api.ForumOverview{
		UserCount:     overview.UserCount,
		PostCount:     overview.PostCount,
		CommentCount:  overview.CommentCount,
		PostsLastWeek: overview.PostsLastWeek,
		Categories:    make([]api.ForumCategory, len(overview.Categories)),
		NewUsers:      forumMembers(overview.NewUsers),
		ActiveUsers:   forumMembers(overview.ActiveUsers),
	}
	for i, category := range overview.Categories {
		result.Categories[i] = api.ForumCategory{
			ID: category.ID, Name: category.Name,
			PostCount: category.PostCount, CommentCount: category.CommentCount,
		}
		if category.Description != "" {
			result.Categories[i].Description.SetTo(category.Description)
		}
	}
	return result, nil
}

func forumMembers(users []model.ForumMember) []api.ForumMember {
	members := make([]api.ForumMember, len(users))
	for i, user := range users {
		members[i] = api.ForumMember{ID: user.ID, Name: user.Name}
		if user.AvatarURL != "" {
			members[i].AvatarUrl.SetTo(user.AvatarURL)
		}
		if user.Contributions > 0 {
			members[i].Contributions.SetTo(user.Contributions)
		}
	}
	return members
}
