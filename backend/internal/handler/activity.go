// SPDX-License-Identifier: MIT

package handler

import (
	"context"
	"errors"

	"github.com/comuniway/comuniway/backend/internal/apperror"
	api "github.com/comuniway/comuniway/backend/internal/handler/generated"
	"github.com/comuniway/comuniway/backend/internal/service/model"
)

func apiAuthor(author model.MessageAuthor) api.MessageAuthor {
	res := api.MessageAuthor{ID: author.ID, Username: author.Username, DisplayName: author.DisplayName,
		Rank: float64(author.Rank), Role: api.UserRole(author.Role)}
	if author.AvatarUrl != nil {
		res.AvatarUrl.SetTo(*author.AvatarUrl)
	}
	return res
}

func apiMember(member model.MemberProfile) *api.MemberProfile {
	res := &api.MemberProfile{
		Author: apiAuthor(member.Author), Description: member.Description,
		City: member.City, Country: member.Country, Website: member.Website, BannerUrl: member.BannerURL,
		PostsCount: member.PostsCount, CommentsCount: member.CommentsCount, LikesReceived: member.LikesReceived,
		Contributions: member.Contributions,
	}
	if !member.CreatedAt.IsZero() {
		res.CreatedAt.SetTo(member.CreatedAt)
	}
	if !member.UpdatedAt.IsZero() {
		res.UpdatedAt.SetTo(member.UpdatedAt)
	}
	if !member.LastActivity.IsZero() {
		res.LastActivity.SetTo(member.LastActivity)
	}
	for _, a := range member.Achievements() {
		res.Achievements = append(res.Achievements, api.Achievement{ID: a.ID, Name: a.Name, Description: a.Description, Earned: a.Earned})
	}
	return res
}

func (h *UserHandler) MemberGet(ctx context.Context, params api.MemberGetParams) (api.MemberGetRes, error) {
	member, err := h.userService.Member(ctx, params.UserId)
	if errors.Is(err, apperror.NotFoundError) {
		return apiError("Member not found"), nil
	}
	if err != nil {
		return nil, err
	}
	return apiMember(member), nil
}

func (h *UserHandler) MembersList(ctx context.Context, params api.MembersListParams) (*api.MemberPage, error) {
	page, err := h.userService.Members(ctx, params.Q.Value, params.SortBy.Value == api.MembersListSortByActive, params.Page.Or(1), params.Limit.Or(20))
	if err != nil {
		return nil, err
	}
	res := &api.MemberPage{Total: page.Total, Members: make([]api.MemberProfile, len(page.Items))}
	for i, member := range page.Items {
		res.Members[i] = *apiMember(member)
	}
	return res, nil
}

func (h *UserHandler) ProfileUpdate(ctx context.Context, req *api.ProfileUpdateRequest) (api.ProfileUpdateRes, error) {
	userID, err := postViewer(ctx, true)
	if err != nil {
		return nil, err
	}
	birthDate, err := privateBirthDate(req.BirthDate.Value)
	if err != nil {
		return (*api.ProfileUpdateBadRequest)(apiError("Invalid birth date")), nil
	}
	member, err := h.userService.UpdateProfile(ctx, userID, model.ProfileFields{
		ChangeBirthDate: req.BirthDate.Set, BirthDate: birthDate,
		DisplayName: req.DisplayName, Description: req.Description, City: req.City, Country: req.Country,
		Website: req.Website, AvatarURL: req.AvatarUrl, BannerURL: req.BannerUrl,
	})
	if errors.Is(err, apperror.IncorrectParametersError) {
		return (*api.ProfileUpdateBadRequest)(apiError("Invalid profile text, website or uploaded image")), nil
	}
	if err != nil {
		return nil, err
	}
	return apiMember(member), nil
}

func (h *UserHandler) MyComments(ctx context.Context, params api.MyCommentsParams) (api.MyCommentsRes, error) {
	userID, err := postViewer(ctx, true)
	if err != nil {
		return nil, err
	}
	page, err := h.userService.MyComments(ctx, userID, params.Page.Or(1), params.Limit.Or(20))
	if err != nil {
		return nil, err
	}
	res := &api.MyCommentsPage{Comments: make([]api.MyComment, len(page.Items)), Total: page.Total}
	for i, c := range page.Items {
		res.Comments[i] = api.MyComment{ID: c.ID, PostId: c.PostID, Title: c.Title, Category: c.Category, ContentMd: c.Content, CreatedAt: c.CreatedAt, ViewsCount: c.ViewsCount, CommentsCount: c.CommentsCount}
	}
	return res, nil
}

func (h *UserHandler) MyNotifications(ctx context.Context, params api.MyNotificationsParams) (api.MyNotificationsRes, error) {
	userID, err := postViewer(ctx, true)
	if err != nil {
		return nil, err
	}
	page, err := h.userService.Notifications(ctx, userID, params.Page.Or(1), params.Limit.Or(20))
	if err != nil {
		return nil, err
	}
	res := &api.NotificationPage{Notifications: make([]api.ForumNotification, len(page.Items)), Total: page.Total, Unread: page.Unread}
	for i, n := range page.Items {
		item := api.ForumNotification{
			ID: n.ID, Kind: api.ForumNotificationKind(n.Kind), Actor: apiAuthor(n.Actor),
			Title: n.Title, Read: n.Read, CreatedAt: n.CreatedAt,
		}
		switch n.Kind {
		case "report_received", "report_accepted", "report_dismissed", "appeal_result", "content_hidden", "content_restored":
			item.Actor = api.MessageAuthor{Username: "forum", DisplayName: "Модерация", Role: "member"}
		}
		if n.PostID > 0 {
			item.PostId.SetTo(n.PostID)
		}
		if !n.ExpiresAt.IsZero() {
			item.ExpiresAt.SetTo(n.ExpiresAt)
		}
		if n.CommentID > 0 {
			item.CommentId.SetTo(n.CommentID)
		}
		if n.Excerpt != "" {
			item.Excerpt.SetTo(n.Excerpt)
		}
		res.Notifications[i] = item
	}
	return res, nil
}

func (h *UserHandler) UnreadNotifications(ctx context.Context) (api.UnreadNotificationsRes, error) {
	userID, err := postViewer(ctx, true)
	if err != nil {
		return nil, err
	}
	count, err := h.userService.Unread(ctx, userID)
	if err != nil {
		return nil, err
	}
	return &api.UnreadCount{Unread: count}, nil
}

func (h *UserHandler) ReadNotifications(ctx context.Context, req *api.ReadNotificationsRequest) (api.ReadNotificationsRes, error) {
	userID, err := postViewer(ctx, true)
	if err != nil {
		return nil, err
	}
	if err := h.userService.ReadNotifications(ctx, userID, req.ID, req.Through.Value); err != nil {
		return nil, err
	}
	return &api.ReadNotificationsNoContent{}, nil
}
