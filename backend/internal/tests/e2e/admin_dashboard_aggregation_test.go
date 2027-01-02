// SPDX-License-Identifier: MIT

package e2e

import (
	"testing"
	"time"

	"github.com/comuniway/comuniway/backend/internal/repository/sqlc/db"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/stretchr/testify/require"
)

func TestAdminDashboardPostLeaders(t *testing.T) {
	member, _ := memberSession(t)
	pool := accountDB(t)
	ctx := t.Context()
	tx, err := pool.Begin(ctx)
	require.NoError(t, err)
	defer tx.Rollback(ctx)
	// Ten sections have more total activity than the leader by post count.
	start := pgtype.Timestamptz{Time: time.Date(2051, 2, 1, 0, 0, 0, 0, time.UTC), Valid: true}
	end := pgtype.Timestamptz{Time: start.Time.Add(24 * time.Hour), Valid: true}
	var leader int32
	err = tx.QueryRow(ctx, "INSERT INTO categories(name) VALUES ('Post leader') RETURNING id").Scan(&leader)
	require.NoError(t, err)
	_, err = tx.Exec(ctx, `INSERT INTO posts(category_id,user_id,title,content,created_at)
 SELECT $1,$2,'Leader title','Text body',$3 FROM generate_series(1,5)`, leader, member.ID, start)
	require.NoError(t, err)
	_, err = tx.Exec(ctx, `WITH c AS (INSERT INTO categories(name)
 SELECT 'Activity '||n FROM generate_series(1,10)n RETURNING id),
 p AS (INSERT INTO posts(category_id,user_id,title,content,created_at)
 SELECT id,$1,'Other title','Text body',$2 FROM c RETURNING id)
 INSERT INTO comments(post_id,user_id,content,created_at)
 SELECT p.id,$1,'Comment',$2 FROM p CROSS JOIN generate_series(1,5)`, member.ID, start)
	require.NoError(t, err)
	rows, err := db.New(tx).DashboardCategories(ctx, db.DashboardCategoriesParams{StartTime: start, EndTime: end})
	require.NoError(t, err)
	require.Len(t, rows, 11)
	for _, row := range rows[:10] {
		require.EqualValues(t, 1, row.Posts)
		require.EqualValues(t, 5, row.Comments)
	}
	require.Equal(t, leader, rows[10].ID)
	require.EqualValues(t, 5, rows[10].Posts)
}

func TestAdminDashboardCompleteMinutes(t *testing.T) {
	member, _ := memberSession(t)
	pool := accountDB(t)
	ctx := t.Context()
	tx, err := pool.Begin(ctx)
	require.NoError(t, err)
	defer tx.Rollback(ctx)
	ts := func(day, hour, min, sec int) pgtype.Timestamptz {
		return pgtype.Timestamptz{Time: time.Date(2051, 2, day, hour, min, sec, 0, time.UTC), Valid: true}
	}
	for day := 1; day <= 2; day++ {
		var post int
		err = tx.QueryRow(ctx, "INSERT INTO posts(user_id,title,content,created_at) VALUES ($1,'Test title','Post text',$2) RETURNING id", member.ID, ts(day, 9, 0, 5)).Scan(&post)
		require.NoError(t, err)
		_, err = tx.Exec(ctx, `INSERT INTO analytics_post_minutes(minute_at,post_id,views,reactions,favorites)
   VALUES (date_trunc('minute',$1::timestamptz,'UTC'),$2,3,2,1)`, ts(day, 9, 0, 50), post)
		require.NoError(t, err)
	}
	q := db.New(tx)
	for _, tc := range []struct {
		name           string
		minute, second int
		complete       bool
	}{
		{"partial", 0, 10, false}, {"boundary", 1, 0, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			start, end := ts(2, 0, 0, 0), ts(2, 9, tc.minute, tc.second)
			rows, err := q.DashboardTrend(ctx, db.DashboardTrendParams{
				PreviousStart: ts(1, 0, 0, 0), PreviousEnd: ts(1, 9, tc.minute, tc.second), CurrentStart: start, EndTime: end, BucketSeconds: 3600,
			})
			require.NoError(t, err)
			var want [3]int64
			if tc.complete {
				want = [3]int64{3, 2, 1}
			}
			// Publication timestamps have full precision, including the first 10 seconds.
			require.Len(t, rows, 4)
			for _, row := range rows {
				require.EqualValues(t, 1, row.Posts)
				require.Equal(t, want, [3]int64{row.Views, row.Reactions, row.Favorites})
			}
			categories, err := q.DashboardCategories(ctx, db.DashboardCategoriesParams{StartTime: start, EndTime: end})
			require.NoError(t, err)
			require.Len(t, categories, 1)
			c := categories[0]
			require.Equal(t, want, [3]int64{c.Views, c.Reactions, c.Favorites})
			popular, err := q.DashboardPopular(ctx, db.DashboardPopularParams{StartTime: start, EndTime: end})
			require.NoError(t, err)
			if tc.complete {
				require.Len(t, popular, 1)
				p := popular[0]
				require.Equal(t, want, [3]int64{p.Views, p.Reactions, p.Favorites})
			} else {
				require.Empty(t, popular)
			}
			authors, err := q.DashboardRankings(ctx, db.DashboardRankingsParams{StartTime: start, EndTime: end})
			require.NoError(t, err)
			require.Len(t, authors, 1)
			require.Equal(t, want[1], authors[0].Reactions)
		})
	}
}
