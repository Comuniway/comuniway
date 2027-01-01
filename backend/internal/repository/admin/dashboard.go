// SPDX-License-Identifier: MIT

package admin

import (
	"context"
	"time"

	"github.com/comuniway/comuniway/backend/internal/repository/sqlc/db"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
)

type Dashboard struct {
	Window              db.DashboardTrendParams
	Current, Previous   db.DashboardTrendRow
	Series, Comparison  []db.DashboardTrendRow
	Open                db.DashboardOpenRow
	Latest              []db.DashboardLatestRow
	Sections            []db.DashboardCategoriesRow
	Rankings            []db.DashboardRankingsRow
	Traffic             Traffic
	Audience            Audience
	Moderation          ModerationStats
	Server              ServerStats
	Capacity, Available int64
}

// Compare exactly the elapsed part of the current UTC calendar period with
// the same part of the preceding period. At noon today, compare to noon yesterday.
func dashboardWindow(period string, now time.Time) (db.DashboardTrendParams, error) {
	days := map[string]int{"today": 1, "week": 7, "month": 30, "year": 365}[period]
	if days == 0 {
		return db.DashboardTrendParams{}, ErrInvalid
	}
	now = now.UTC().Truncate(time.Microsecond)
	start := now.Truncate(24*time.Hour).AddDate(0, 0, 1-days)
	step := 86400
	if days == 1 {
		step = 3600
	}
	return db.DashboardTrendParams{
		CurrentStart:  pgtype.Timestamptz{Time: start, Valid: true},
		EndTime:       pgtype.Timestamptz{Time: now, Valid: true},
		PreviousStart: pgtype.Timestamptz{Time: start.AddDate(0, 0, -days), Valid: true},
		PreviousEnd:   pgtype.Timestamptz{Time: now.AddDate(0, 0, -days), Valid: true},
		BucketSeconds: int32(step),
	}, nil
}

func (s *Store) Dashboard(ctx context.Context, session Session, period string) (out Dashboard, err error) {
	err = s.transaction(ctx, session, read, true, func(tx pgx.Tx, _ string) error {
		q := db.New(tx)
		window, e := dashboardWindow(period, time.Now())
		if e != nil {
			return e
		}
		rows, e := q.DashboardTrend(ctx, window)
		if e != nil {
			return e
		}
		out.Window = window
		step := time.Duration(window.BucketSeconds) * time.Second
		size := int(window.EndTime.Time.Sub(window.CurrentStart.Time)/step) + 1
		out.Series = make([]db.DashboardTrendRow, size)
		out.Comparison = make([]db.DashboardTrendRow, size)
		for _, row := range rows {
			data, total := out.Series, &out.Current
			if row.Previous {
				data, total = out.Comparison, &out.Previous
			}
			if row.Bucket < 0 {
				*total = row
			} else {
				data[row.Bucket] = row
			}
		}
		out.Latest, e = q.DashboardLatest(ctx)
		if e != nil {
			return e
		}
		out.Sections, e = q.DashboardCategories(ctx, db.DashboardCategoriesParams{StartTime: window.CurrentStart, EndTime: window.EndTime})
		if e != nil {
			return e
		}
		out.Rankings, e = q.DashboardRankings(ctx, db.DashboardRankingsParams{StartTime: window.CurrentStart, EndTime: window.EndTime})
		if e != nil {
			return e
		}
		out.Traffic, e = loadTraffic(ctx, tx, window)
		if e != nil {
			return e
		}
		out.Audience, e = loadAudience(ctx, q, window)
		if e != nil {
			return e
		}
		out.Moderation, e = loadModerationStats(ctx, tx, window)
		if e != nil {
			return e
		}
		out.Server, e = loadServerStats(ctx, tx, window)
		if e != nil {
			return e
		}
		out.Open, e = q.DashboardOpen(ctx)
		return e
	})
	if err == nil && s.files != nil {
		if total, available, e := s.files.Capacity(); e == nil {
			out.Capacity, out.Available = total, available
		}
	}
	return
}

func (s *Store) DashboardDetails(ctx context.Context, session Session, period string, p db.DashboardDetailsParams) (rows []db.DashboardDetailsRow, total int, err error) {
	err = s.authorized(ctx, session, read, func(q *db.Queries) error {
		window, e := dashboardWindow(period, time.Now())
		if e != nil {
			return e
		}
		p.StartTime, p.EndTime = window.CurrentStart, window.EndTime
		found, e := q.DashboardDetails(ctx, p)
		if e != nil {
			return e
		}
		rows = found
		if len(found) == 0 && p.PageOffset > 0 {
			p.PageOffset, p.PageSize = 0, 1
			found, e = q.DashboardDetails(ctx, p)
			if e != nil {
				return e
			}
		}
		if len(found) > 0 {
			total = int(found[0].Total)
		}
		return nil
	})
	return
}
