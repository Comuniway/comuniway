// SPDX-License-Identifier: MIT

package e2e

import (
	"testing"
	"time"

	api "github.com/comuniway/comuniway/backend/internal/handler/generated"
	"github.com/gavv/httpexpect/v2"
	"github.com/stretchr/testify/require"
)

const dashboardPath = "/api/admin/dashboard"
const dashboardDetailsPath = dashboardPath + "/details"

func loadDashboard(a *httpexpect.Expect, period string) api.AdminDashboard {
	var result api.AdminDashboard
	res := a.GET(dashboardPath).WithQuery("period", period).Expect().Status(200)
	res.Header("Cache-Control").Contains("no-store")
	res.JSON().Object().Decode(&result)
	return result
}

func TestAdminDashboardAccess(t *testing.T) {
	member, client := memberSession(t)
	guest := expectCreate(t, globalConfig.URL)
	_, _, a := administrator(t)
	check := func(c *httpexpect.Expect, code int) {
		c.GET(dashboardPath).WithQuery("period", "week").Expect().Status(code).Header("Cache-Control").Contains("no-store")
		c.GET(dashboardDetailsPath).WithQuery("period", "week").WithQuery("metric", "active").Expect().Status(code).Header("Cache-Control").Contains("no-store")
	}
	check(guest, 401)
	for _, role := range []string{"member", "moderator", "rude"} {
		setRole(t, member.ID, role)
		check(client, 403)
	}
	a.GET(dashboardPath).WithQuery("period", "year").Expect().Status(400)
	a.GET(dashboardDetailsPath).WithQuery("period", "week").WithQuery("metric", "private").Expect().Status(400)
}

func TestAdminDashboardMetrics(t *testing.T) {
	_, _, a := administrator(t)
	before := loadDashboard(a, "week")
	member, c := memberSession(t)
	defer archiveTestActivity(t, member.ID)
	post := taggedPost(c, "default", "dashboard")
	reply := addReply(c, post, "Обсуждение публикации")
	// Count the author only once even when the post and comment are on different days.
	db := accountDB(t)
	_, err := db.Exec(t.Context(), "UPDATE posts SET created_at=now()-INTERVAL '1 day' WHERE id=$1", post)
	require.NoError(t, err)
	overviewCounts := overview(a)
	now := loadDashboard(a, "week")
	require.Len(t, now.Series, 7)
	require.Len(t, now.Comparison, 7)
	require.Equal(t, now.Until.Sub(now.Since), now.PreviousUntil.Sub(now.PreviousSince))
	require.Equal(t, 7*24*time.Hour, now.Since.Sub(now.PreviousSince))
	require.Equal(t, before.Current.Registrations+1, now.Current.Registrations)
	require.Equal(t, before.Current.Posts+1, now.Current.Posts)
	require.Equal(t, before.Current.Comments+1, now.Current.Comments)
	require.Equal(t, before.Current.Active+1, now.Current.Active)
	require.Equal(t, before.Series[5].Active+1, now.Series[5].Active)
	require.Equal(t, before.Series[6].Active+1, now.Series[6].Active)
	require.Equal(t, stats(a, "week").Signals, now.Current.Signals)
	require.True(t, now.Current.MobileVisits.Set && now.Current.Visits.Set && now.Current.Reports.Set)
	require.LessOrEqual(t, now.Current.MobileVisits.Value, now.Current.Visits.Value)
	require.True(t, now.OpenTickets.Set)
	require.NotEmpty(t, now.Sections)
	require.Equal(t, overviewCounts.Pending, now.PendingReports)
	require.Equal(t, overviewCounts.AppealsPending.Value, now.PendingAppeals)
	for key, n := range map[string]int{
		"registrations": now.Current.Registrations, "active": now.Current.Active, "posts": now.Current.Posts, "comments": now.Current.Comments, "signals": now.Current.Signals,
	} {
		var detail api.AdminDashboardDetailsPage
		a.GET(dashboardDetailsPath).WithQuery("metric", key).WithQuery("period", "week").WithQuery("limit", 1).
			Expect().Status(200).JSON().Object().Decode(&detail)
		require.Equal(t, n, detail.Total, key)
		if key == "comments" || key == "active" {
			require.Len(t, detail.Items, 1)
			require.Equal(t, member.Name, detail.Items[0].Author)
			if key == "comments" {
				require.Equal(t, reply, detail.Items[0].ID)
			}
		}
	}
	var empty api.AdminDashboardDetailsPage
	a.GET(dashboardDetailsPath).WithQuery("metric", "active").WithQuery("period", "week").WithQuery("page", now.Current.Active+1).WithQuery("limit", 1).Expect().Status(200).JSON().Object().Decode(&empty)
	require.Empty(t, empty.Items)
	require.Equal(t, now.Current.Active, empty.Total)
	_, err = db.Exec(t.Context(), "UPDATE posts SET created_at=now()-INTERVAL '8 days' WHERE id=$1", post)
	require.NoError(t, err)
	after := loadDashboard(a, "week")
	require.Equal(t, before.Previous.Posts+1, after.Previous.Posts)
	require.Equal(t, before.Current.Posts, after.Current.Posts)
	require.Equal(t, now.Current.Active, after.Current.Active)
	require.Len(t, loadDashboard(a, "month").Series, 30)
	today := loadDashboard(a, "today")
	require.Len(t, today.Series, today.Until.UTC().Hour()+1)
	require.Len(t, today.Comparison, len(today.Series))
}

func TestAdminDashboardVisitsAndRecentEvents(t *testing.T) {
	actor, _, a := administrator(t)
	reader, _ := memberSession(t)
	before := loadDashboard(a, "week")
	// Two active visits from one signed-in reader, an inactive browser and an
	// anonymous visit add exactly one active member, even without any posts.
	_, err := accountDB(t).Exec(t.Context(), `
		INSERT INTO analytics_visit_batches
			(user_id,client_batch_id,active_duration_ms,visible_duration_ms,is_mobile,batch_start_at,batch_end_at)
		SELECT uid,uuidv7(),duration,1000,false,now()-interval '1 second',now()
		FROM (VALUES ($1::int,300),($1::int,800),($2::int,0),(NULL::int,900)) AS samples(uid,duration)`, reader.ID, actor.ID)
	require.NoError(t, err)
	applyAction(a, adminDetails(a, reader.ID).Account, "warn", nil)
	res := a.GET(dashboardPath).WithQuery("period", "week").Expect().Status(200)
	res.Body().NotContains("Причина решения").NotContains(reader.Email)
	var now api.AdminDashboard
	res.JSON().Object().Decode(&now)
	require.Equal(t, before.Current.Active+1, now.Current.Active)
	require.NotEmpty(t, now.Latest)
	require.LessOrEqual(t, len(now.Latest), 5)
	require.Equal(t, "warn", now.Latest[0].Action)
	require.Equal(t, actor.Name, now.Latest[0].Actor)
	require.Equal(t, reader.Name, now.Latest[0].Label)
	var records api.AdminDashboardDetailsPage
	a.GET(dashboardDetailsPath).WithQuery("metric", "active").WithQuery("period", "week").
		Expect().Status(200).JSON().Object().Decode(&records)
	require.Equal(t, now.Current.Active, records.Total)
}
