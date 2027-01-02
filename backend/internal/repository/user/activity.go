// SPDX-License-Identifier: MIT

package user

import (
	"context"

	"github.com/comuniway/comuniway/backend/internal/apperror"
	"github.com/comuniway/comuniway/backend/internal/repository"
	"github.com/comuniway/comuniway/backend/internal/repository/sqlc/db"
	"github.com/comuniway/comuniway/backend/internal/service/model"
	"github.com/jackc/pgx/v5/pgtype"
)

func member(row db.ForumMember) model.MemberProfile {
	return model.MemberProfile{
		Author:      repository.Author(row.ID, row.Name, row.DisplayName, row.AvatarUrl.String, row.Role, row.Rank),
		Description: row.Description, City: row.City, Country: row.Country, Website: row.Website,
		BannerURL: row.BannerUrl, CreatedAt: row.CreatedAt.Time, UpdatedAt: row.UpdatedAt.Time,
		LastActivity: row.LastActivity.Time, PostsCount: int(row.PostsCount), CommentsCount: int(row.CommentsCount),
		LikesReceived: int(row.LikesReceived), Contributions: int(row.Contributions),
	}
}

func (r *UserRepo) Member(ctx context.Context, userID int) (model.MemberProfile, error) {
	row, err := r.queries.MemberGet(ctx, int32(userID))
	if err != nil {
		return model.MemberProfile{}, apperror.AppErrorFromPgError(err)
	}
	return member(row), nil
}

func (r *UserRepo) Members(ctx context.Context, search string, active bool, offset, limit int) (model.Page[model.MemberProfile], error) {
	var result model.Page[model.MemberProfile]
	count, err := r.queries.MemberCount(ctx, search)
	if err != nil {
		return result, err
	}
	result.Total = int(count)
	if offset >= result.Total {
		return result, nil
	}
	rows, err := r.queries.MemberPage(ctx, db.MemberPageParams{
		Search: search, Active: active, PageSize: int32(limit), PageOffset: int32(offset),
	})
	if err != nil {
		return result, err
	}
	for _, row := range rows {
		result.Items = append(result.Items, member(row))
	}
	return result, nil
}

func (r *UserRepo) UpdateProfile(ctx context.Context, userID int, fields model.ProfileFields) error {
	n, err := r.queries.UpdateProfile(ctx, db.UpdateProfileParams{
		ChangeBirthDate: fields.ChangeBirthDate, BirthDate: pgtype.Date{Time: fields.BirthDate, Valid: !fields.BirthDate.IsZero()},
		UserID: int32(userID), DisplayName: fields.DisplayName, Description: fields.Description, City: fields.City,
		Country: fields.Country, Website: fields.Website, AvatarUrl: fields.AvatarURL, BannerUrl: fields.BannerURL,
	})
	if err != nil {
		return err
	}
	if n == 0 {
		return apperror.NotFoundError
	}
	return nil
}

func (r *UserRepo) MyComments(ctx context.Context, userID, offset, limit int) (model.Page[model.MyComment], error) {
	var result model.Page[model.MyComment]
	count, err := r.queries.MyCommentCount(ctx, int32(userID))
	if err != nil {
		return result, err
	}
	result.Total = int(count)
	if offset >= result.Total {
		return result, nil
	}
	rows, err := r.queries.MyCommentPage(ctx, db.MyCommentPageParams{
		UserID: int32(userID), PageSize: int32(limit), PageOffset: int32(offset),
	})
	if err != nil {
		return result, err
	}
	for _, row := range rows {
		result.Items = append(result.Items, model.MyComment{
			ID: int(row.ID), PostID: int(row.PostID), Title: row.Title, Category: row.Category,
			Content: row.Content, CreatedAt: row.CreatedAt.Time, ViewsCount: int(row.ViewsCount), CommentsCount: int(row.CommentsCount),
		})
	}
	return result, nil
}

func (r *UserRepo) Notifications(ctx context.Context, userID, offset, limit int) (model.NotificationPage, error) {
	var result model.NotificationPage
	totals, err := r.queries.NotificationTotals(ctx, int32(userID))
	if err != nil {
		return result, err
	}
	result.Total = int(totals.Total)
	result.Unread = int(totals.Unread)
	if offset >= result.Total {
		return result, nil
	}
	rows, err := r.queries.NotificationPage(ctx, db.NotificationPageParams{
		UserID: int32(userID), PageSize: int32(limit), PageOffset: int32(offset),
	})
	if err != nil {
		return result, err
	}
	for _, row := range rows {
		result.Items = append(result.Items, model.Notification{
			ExpiresAt: row.ExpiresAt.Time,
			ID:        int(row.ID), Kind: row.Kind, CreatedAt: row.CreatedAt.Time, Read: row.IsRead,
			Actor:  repository.Author(row.ActorID, row.Username, row.DisplayName, row.AvatarUrl.String, row.Role, row.Rank),
			PostID: int(row.PostID), Title: row.Title, CommentID: int(row.CommentID.Int32), Excerpt: row.Excerpt,
		})
	}
	return result, nil
}

func (r *UserRepo) Unread(ctx context.Context, userID int) (int, error) {
	count, err := r.queries.NotificationUnread(ctx, int32(userID))
	return int(count), err
}

func (r *UserRepo) ReadNotifications(ctx context.Context, userID, id int, through bool) error {
	return r.queries.ReadNotifications(ctx, db.ReadNotificationsParams{
		UserID: int32(userID), NotificationID: int32(id), Through: through,
	})
}
