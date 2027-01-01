// SPDX-License-Identifier: MIT

package admin

import (
	"context"
	"time"

	"github.com/comuniway/comuniway/backend/internal/repository/sqlc/db"
)

// Since marks the start of action counters. Registration, visit, publication
// and comment timestamps can also provide activity before that date.
type Audience struct {
	Since                           time.Time
	DAU, WAU, MAU                   int
	Readers, Writers, Reactors      int
	PostAuthors, CommentAuthors     int
	Converted                       int
	Eligible1, Returned1            int
	Eligible7, Returned7            int
	Eligible30, Returned30          int
	UnderMonth, UnderYear, OverYear int
	TopPosts                        []db.DashboardPopularRow
}

func loadAudience(ctx context.Context, q *db.Queries, window db.DashboardTrendParams) (Audience, error) {
	counts, err := q.DashboardAudience(ctx, db.DashboardAudienceParams{StartTime: window.CurrentStart, EndTime: window.EndTime})
	if err != nil {
		return Audience{}, err
	}
	posts, err := q.DashboardPopular(ctx, db.DashboardPopularParams{StartTime: window.CurrentStart, EndTime: window.EndTime})
	if err != nil {
		return Audience{}, err
	}
	return Audience{
		Since: counts.Since.Time,
		DAU:   int(counts.Dau), WAU: int(counts.Wau), MAU: int(counts.Mau),
		Readers: int(counts.Readers), Writers: int(counts.Writers), Reactors: int(counts.Reactors),
		PostAuthors: int(counts.PostAuthors), CommentAuthors: int(counts.CommentAuthors),
		Converted: int(counts.Converted),
		Eligible1: int(counts.Eligible1), Returned1: int(counts.Returned1),
		Eligible7: int(counts.Eligible7), Returned7: int(counts.Returned7),
		Eligible30: int(counts.Eligible30), Returned30: int(counts.Returned30),
		UnderMonth: int(counts.UnderMonth), UnderYear: int(counts.UnderYear), OverYear: int(counts.OverYear),
		TopPosts: posts,
	}, nil
}
