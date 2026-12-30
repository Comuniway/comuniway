package posts_repo

import (
	"context"

	"github.com/comuniway/comuniway/backend/internal/service/model"
	"github.com/jackc/pgx/v5"
)

// Read all counters and rankings from the same snapshot. Only public member
// fields are selected; the home page does not need profiles or raw visits.
func (r *PostsRepo) Overview(ctx context.Context) (model.ForumOverview, error) {
	var overview model.ForumOverview
	opts := pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly}
	err := pgx.BeginTxFunc(ctx, r.dbpool, opts, func(tx pgx.Tx) error {
		q := r.queries.WithTx(tx)
		totals, err := q.ForumTotals(ctx)
		if err != nil {
			return err
		}
		overview.UserCount = int(totals.UserCount)
		overview.PostCount = int(totals.PostCount)
		overview.CommentCount = int(totals.CommentCount)
		overview.PostsLastWeek = int(totals.PostsLastWeek)

		categories, err := q.ForumCategories(ctx)
		if err != nil {
			return err
		}
		for _, category := range categories {
			overview.Categories = append(overview.Categories, model.ForumCategory{
				ID: int(category.ID), Name: category.Name, Description: category.Description,
				PostCount: int(category.PostCount), CommentCount: int(category.CommentCount),
			})
		}
		newUsers, err := q.ForumNewUsers(ctx)
		if err != nil {
			return err
		}
		for _, user := range newUsers {
			overview.NewUsers = append(overview.NewUsers, publicMember(user.ID, user.Name, user.DisplayName, user.AvatarUrl.String))
		}
		activeUsers, err := q.ForumActiveUsers(ctx)
		if err != nil {
			return err
		}
		for _, user := range activeUsers {
			member := publicMember(user.ID, user.Name, user.DisplayName, user.AvatarUrl.String)
			member.Contributions = int(user.ContributionCount)
			overview.ActiveUsers = append(overview.ActiveUsers, member)
		}
		return nil
	})
	return overview, err
}

func publicMember(id int32, name, displayName, avatarURL string) model.ForumMember {
	if displayName != "" {
		name = displayName
	}
	return model.ForumMember{ID: int(id), Name: name, AvatarURL: avatarURL}
}
