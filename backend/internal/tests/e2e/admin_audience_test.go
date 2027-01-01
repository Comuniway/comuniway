// SPDX-License-Identifier: MIT

package e2e

import (
	"testing"
	"time"

	api "github.com/comuniway/comuniway/backend/internal/handler/generated"
	"github.com/stretchr/testify/require"
)

func TestAdminContentActionTime(t *testing.T) {
	_, _, a := administrator(t)
	author, c := memberSession(t)
	member, reader := memberSession(t)
	defer archiveTestActivity(t, author.ID)
	defer archiveTestActivity(t, member.ID)
	post := taggedPost(c, "default", "action-time")
	db := accountDB(t)
	_, err := db.Exec(t.Context(), "UPDATE posts SET created_at=now()-interval '45 days' WHERE id=$1", post)
	require.NoError(t, err)
	const views = "/api/posts/{id}/views"
	reader.POST(views, post).Expect().Status(200)
	_, err = db.Exec(t.Context(), "UPDATE analytics_post_minutes SET minute_at=minute_at-interval '192 hours' WHERE post_id=$1", post)
	require.NoError(t, err)

	before := loadDashboard(a, "week")
	require.True(t, before.Audience.Set)
	require.False(t, before.Audience.Value.Since.IsZero())
	// Ensure the post reaches the top five regardless of the shared test data.
	boost := 0
	for _, p := range before.Audience.Value.TopPosts {
		boost = max(boost, p.Views+p.Reactions+p.Favorites+p.Comments)
	}
	_, err = db.Exec(t.Context(), "UPDATE posts_extras SET views_count=views_count+$1 WHERE post_id=$2", boost, post)
	require.NoError(t, err)
	reader.POST(views, post).Expect().Status(200)
	for _, kind := range []string{"like", "favorite"} {
		setReaction(reader, post, kind, true)
		setReaction(reader, post, kind, true) // idempotent retry
		setReaction(reader, post, kind, false)
		setReaction(reader, post, kind, true) // another successful addition
		setReaction(reader, post, kind, false)
	}
	// Assign this post's aggregated actions to a completed minute. This also
	// avoids depending on whether the test is run in the first minute of a day.
	_, err = db.Exec(t.Context(), "UPDATE analytics_post_minutes SET minute_at=minute_at-interval '24 hours' WHERE post_id=$1 AND minute_at >= $2", post, before.Until.UTC().Truncate(24*time.Hour))
	require.NoError(t, err)
	addReply(reader, post, "Комментарий за текущую неделю")
	now := loadDashboard(a, "week")
	require.Equal(t, before.Current.Posts, now.Current.Posts)
	require.Equal(t, before.Current.Views.Value+boost+1, now.Current.Views.Value)
	require.Equal(t, before.Current.Reactions.Value+2, now.Current.Reactions.Value)
	require.Equal(t, before.Current.Favorites.Value+2, now.Current.Favorites.Value)
	require.Equal(t, before.Series[5].Views.Value+boost+1, now.Series[5].Views.Value)
	require.Equal(t, before.Series[5].Reactions.Value+2, now.Series[5].Reactions.Value)
	require.Equal(t, before.Series[5].Favorites.Value+2, now.Series[5].Favorites.Value)
	require.Equal(t, before.Audience.Value.Reactors+1, now.Audience.Value.Reactors)
	require.Equal(t, before.Audience.Value.CommentAuthors+1, now.Audience.Value.CommentAuthors)
	require.NotEmpty(t, now.Audience.Value.TopPosts)
	require.Equal(t, api.AdminPopularPost{ID: post, Title: "Подборка материалов", Views: boost + 1, Reactions: 2, Favorites: 2, Comments: 1}, now.Audience.Value.TopPosts[0])
	section := func(d api.AdminDashboard) api.AdminDashboardCategory {
		for _, row := range d.Sections {
			if row.ID == 0 {
				return row
			}
		}
		return api.AdminDashboardCategory{}
	}
	oldSection, newSection := section(before), section(now)
	require.Equal(t, oldSection.Views+boost+1, newSection.Views)
	require.Equal(t, oldSection.Reactions.Value+2, newSection.Reactions.Value)
	require.Equal(t, oldSection.Favorites.Value+2, newSection.Favorites.Value)
}

func TestAdminAudienceCohorts(t *testing.T) {
	_, _, a := administrator(t)
	writer, c := memberSession(t)
	reader, _ := memberSession(t)
	inactive, _ := memberSession(t)
	defer archiveTestActivity(t, writer.ID)
	data := loadDashboard(a, "year")
	before := data.Audience.Value
	day := data.Until.UTC().Truncate(24 * time.Hour)
	db := accountDB(t)
	for user, age := range map[int]int{writer.ID: 31, reader.ID: 30, inactive.ID: 31} {
		_, err := db.Exec(t.Context(), "UPDATE users SET created_at=$1 WHERE id=$2", day.AddDate(0, 0, -age), user)
		require.NoError(t, err)
	}
	visit := func(id int, instant time.Time) {
		t.Helper()
		_, err := db.Exec(t.Context(), `INSERT INTO analytics_visit_batches
            (user_id,client_batch_id,active_duration_ms,visible_duration_ms,is_mobile,batch_start_at,batch_end_at)
            VALUES ($1,uuidv7(),500,500,false,$2,$2)`, id, instant)
		require.NoError(t, err)
	}
	// Duplicate D1 and D30 activity counts each person only once. The reader's
	// D30 is still in progress, so they cannot yet enter either D30 count.
	for _, offset := range []int{-30, -30, -24, -1} {
		visit(writer.ID, day.AddDate(0, 0, offset))
	}
	visit(reader.ID, day)
	post := taggedPost(c, "default", "sample-cohort")
	_, err := db.Exec(t.Context(), "UPDATE posts SET created_at=$1 WHERE id=$2", day.AddDate(0, 0, -1), post)
	require.NoError(t, err)
	after := loadDashboard(a, "year").Audience.Value
	require.Equal(t, before.Dau+1, after.Dau)
	require.Equal(t, before.Wau+2, after.Wau)
	require.Equal(t, before.Mau+2, after.Mau)
	require.Equal(t, before.Writers+1, after.Writers)
	require.Equal(t, before.Readers+1, after.Readers)
	require.Equal(t, before.PostAuthors+1, after.PostAuthors)
	require.Equal(t, before.Converted+1, after.Converted)
	require.Equal(t, before.UnderYear+2, after.UnderYear)
	require.Equal(t, before.Eligible1+3, after.Eligible1)
	require.Equal(t, before.Eligible7+3, after.Eligible7)
	require.Equal(t, before.Eligible30+2, after.Eligible30)
	require.Equal(t, before.Returned1+1, after.Returned1)
	require.Equal(t, before.Returned7+1, after.Returned7)
	require.Equal(t, before.Returned30+1, after.Returned30)
	today := loadDashboard(a, "today").Audience.Value
	require.Zero(t, today.Eligible1)
	require.Zero(t, today.Eligible7)
	require.Zero(t, today.Eligible30)
	require.Equal(t, after.Dau, today.Dau)
	require.Equal(t, after.Wau, today.Wau)
	require.Equal(t, after.Mau, today.Mau)
}
