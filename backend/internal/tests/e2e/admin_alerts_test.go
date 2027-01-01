// SPDX-License-Identifier: MIT

package e2e

import (
	"testing"

	api "github.com/comuniway/comuniway/backend/internal/handler/generated"
	"github.com/comuniway/comuniway/backend/internal/repository/sqlc/db"
	"github.com/gavv/httpexpect/v2"
	"github.com/stretchr/testify/require"
)

const alertsURL = "/api/admin/alerts"

func TestAdminAlertDiskThresholds(t *testing.T) {
	actor, _, _ := administrator(t)
	q := db.New(accountDB(t))
	p := db.AlertFeedParams{ActorID: int32(actor.ID), Enabled: []string{"disk"}, PageSize: 5}
	for _, percent := range []int32{79, 80, 89, 90, 91} {
		p.UsedPercent = percent
		rows, err := q.AlertFeed(t.Context(), p)
		require.NoError(t, err)
		if percent < 80 {
			require.Empty(t, rows)
			continue
		}
		require.Len(t, rows, 1)
		require.Equal(t, percent, rows[0].ItemCount)
		if percent < 90 {
			require.Regexp(t, ":80$", rows[0].Version)
		} else {
			require.Regexp(t, ":90$", rows[0].Version)
		}
	}
}

func readAlerts(a *httpexpect.Expect) api.AdminAlertPage {
	var page api.AdminAlertPage
	res := a.GET(alertsURL).WithQuery("limit", 100).Expect().Status(200)
	res.Header("Cache-Control").Contains("no-store")
	res.JSON().Object().Decode(&page)
	return page
}

func caseAlerts(a *httpexpect.Expect, key string) map[string]api.AdminAlert {
	out := map[string]api.AdminAlert{}
	for _, v := range readAlerts(a).Items {
		if v.CaseKey.Value == key {
			out[string(v.Kind)] = v
		}
	}
	return out
}

func TestAdminAlertPreferencesAndAccess(t *testing.T) {
	_, _, a := administrator(t)
	_, _, b := administrator(t)
	user, c := memberSession(t)
	defaults := readAlerts(a).Settings
	require.True(t, defaults.Disk && defaults.Spike && defaults.Assignment && defaults.Urgent && defaults.Appeal && defaults.Overdue)
	require.Zero(t, defaults.Revision)
	stale := map[string]any{"key": "test", "version": "42"}
	deny := func(who *httpexpect.Expect, status int) {
		who.GET(alertsURL).Expect().Status(status)
		who.POST(alertsURL + "/read").WithJSON(stale).Expect().Status(status)
		who.PUT(alertsURL + "/preferences").WithJSON(&defaults).Expect().Status(status)
	}
	deny(expectCreate(t, globalConfig.URL), 401)
	for _, role := range []string{"member", "moderator", "rude"} {
		setRole(t, user.ID, role)
		deny(c, 403)
	}
	a.POST(alertsURL + "/read").WithJSON(stale).Expect().Status(409)
	a.PUT(alertsURL+"/preferences").WithHeader("Origin", "https://untrusted.invalid").WithJSON(&defaults).Expect().Status(403)
	disabled := api.AdminAlertSettings{}
	a.PUT(alertsURL + "/preferences").WithJSON(&disabled).Expect().Status(204)
	a.PUT(alertsURL + "/preferences").WithJSON(&defaults).Expect().Status(409)
	page := readAlerts(a)
	// Staff safety warnings are mandatory, even if all optional alerts are off.
	// Other cases in the shared test database may have generated such warnings.
	var mandatory int
	require.NoError(t, accountDB(t).QueryRow(t.Context(), "SELECT count(*) FROM admin_staff_warnings").Scan(&mandatory))
	require.Len(t, page.Items, min(100, mandatory))
	require.Equal(t, mandatory, page.Total)
	require.Equal(t, mandatory, page.Unread)
	for _, item := range page.Items {
		require.Equal(t, "staff", string(item.Kind))
	}
	require.Equal(t, 1, page.Settings.Revision)
	require.Equal(t, defaults, readAlerts(b).Settings)
	defaults.Revision = 1
	a.PUT(alertsURL + "/preferences").WithJSON(&defaults).Expect().Status(204)
	require.Equal(t, 2, readAlerts(a).Settings.Revision)
}

func TestAdminAlertGroupingAndReceipts(t *testing.T) {
	_, _, a := administrator(t)
	other, _, b := administrator(t)
	author, c := memberSession(t)
	post := taggedPost(c, "default", "alert")
	_, reporter := memberSession(t)
	report := func(who *httpexpect.Expect) {
		who.PUT(reportPost, post).WithJSON(map[string]string{"reason": "Спам"}).Expect().Status(204)
	}
	report(reporter)
	item := deskItem(t, a, map[string]any{"q": author.Name})
	key := item.CaseKey
	first := caseAlerts(a, key)["urgent"]
	require.Equal(t, 1, first.Count)
	require.False(t, first.Read)
	a.POST(alertsURL + "/read").WithJSON(&first.Receipt).Expect().Status(204)
	report(reporter)
	require.True(t, caseAlerts(a, key)["urgent"].Read)
	require.False(t, caseAlerts(b, key)["urgent"].Read)
	_, second := memberSession(t)
	report(second)
	summary := caseAlerts(a, key)
	require.Len(t, summary, 1)
	require.Equal(t, 2, summary["urgent"].Count)
	require.False(t, summary["urgent"].Read)
	a.POST(alertsURL + "/read").WithJSON(&first.Receipt).Expect().Status(409)
	item = deskItem(t, a, map[string]any{"caseKey": key})
	a.POST(deskActionPath).WithJSON(deskChange(item, "assign", "assigneeId", other.ID)).Expect().Status(204)
	require.NotContains(t, caseAlerts(a, key), "assignment")
	require.Contains(t, caseAlerts(b, key), "assignment")
	_, err := accountDB(t).Exec(t.Context(), "UPDATE desk_cases SET opened_at=now()-interval '7 hours' WHERE kind='post' AND target_id=$1", post)
	require.NoError(t, err)
	require.Contains(t, caseAlerts(b, key), "overdue")
	for _, source := range item.Sources {
		var page api.AdminReportPage
		a.GET(reports).WithQuery("queue", "pending").WithQuery("sourceId", source.ID).Expect().Status(200).JSON().Object().Decode(&page)
		require.Equal(t, 1, page.Total)
		require.Equal(t, source.ID, page.Items[0].ID)
		a.PUT(decide, source.ID).WithJSON(map[string]string{"action": "dismiss", "note": "Проверено"}).Expect().Status(204)
	}
	require.Empty(t, caseAlerts(b, key))
	c.GET("/api/posts/{id}", post).Expect().Status(200)
}

func TestAdminAlertAppeal(t *testing.T) {
	_, _, a := administrator(t)
	user, c := memberSession(t)
	applyAction(a, adminDetails(a, user.ID).Account, "warn", nil)
	appeal := submitAppeal(c, personal(c)[0], "Проверьте решение")
	item := deskItem(t, a, map[string]any{"q": user.Name, "source": "appeal"})
	require.Contains(t, caseAlerts(a, item.CaseKey), "appeal")
	var page api.AdminAppealPage
	a.GET(appealsPath).WithQuery("sourceId", appeal.ID).Expect().Status(200).JSON().Object().Decode(&page)
	require.Equal(t, 1, page.Total)
	require.Equal(t, appeal.ID, page.Items[0].Appeal.ID)
	reviewAppeal(a, appeal.ID, 1, "uphold", "Проверено", 204)
	require.Empty(t, caseAlerts(a, item.CaseKey))
}

func TestAdminAlertSpikeIsObservationOnly(t *testing.T) {
	_, _, a := administrator(t)
	who, c := memberSession(t)
	id := taggedPost(c, "default", "activity")
	pool := accountDB(t)
	_, err := pool.Exec(t.Context(), `INSERT INTO moderation_signals(kind,subject_id,author_id,policy_version,matches)
 SELECT 'report',2000000000+i,$1,1,'[{"code":"reportsHour","detail":"Проверка","action":"block"}]' FROM generate_series(1,12) AS i`, who.ID)
	require.NoError(t, err)
	defer func() {
		_, e := pool.Exec(t.Context(), "DELETE FROM moderation_signals WHERE author_id=$1 AND kind='report'", who.ID)
		require.NoError(t, e)
	}()
	alert := caseAlerts(a, "")["spike"]
	require.GreaterOrEqual(t, alert.Count, 12)
	a.POST(alertsURL + "/read").WithJSON(&alert.Receipt).Expect().Status(204)
	require.True(t, caseAlerts(a, "")["spike"].Read)
	var feed api.AdminSignalPage
	sample := deskRead(a, map[string]any{"q": who.Name, "source": "signal"}).Items[0].Sources[0]
	a.GET(signalsPath).WithQuery("sourceId", sample.ID).WithQuery("status", "pending").Expect().Status(200).JSON().Object().Decode(&feed)
	require.Equal(t, 1, feed.Total)
	require.Equal(t, sample.ID, feed.Items[0].ID)
	c.GET(userMePath).Expect().Status(200)
	expectCreate(t, globalConfig.URL).GET("/api/posts/{id}", id).Expect().Status(200)
	require.Equal(t, "observe", string(policy(a).Mode))
}
