// SPDX-License-Identifier: MIT

package e2e

import (
	"encoding/json"
	"fmt"
	"net/http"
	"testing"
	"time"

	api "github.com/comuniway/comuniway/backend/internal/handler/generated"
	"github.com/gavv/httpexpect/v2"
	"github.com/stretchr/testify/require"
)

const (
	deskPath          = "/api/admin/desk"
	deskActionPath    = deskPath + "/action"
	deskDeadlinesPath = deskPath + "/deadlines"
)

func deskRead(a *httpexpect.Expect, filters map[string]any) api.AdminDeskPage {
	var page api.AdminDeskPage
	r := a.GET(deskPath)
	for k, v := range filters {
		r.WithQuery(k, v)
	}
	res := r.Expect().Status(200)
	res.Header("Cache-Control").Contains("no-store")
	res.JSON().Object().Decode(&page)
	return page
}

func deskItem(t *testing.T, a *httpexpect.Expect, filters map[string]any) api.DeskCase {
	t.Helper()
	page := deskRead(a, filters)
	require.Equal(t, 1, page.Total)
	require.Len(t, page.Items, 1)
	return page.Items[0]
}

func deskChange(item api.DeskCase, action, key string, value any) map[string]any {
	return map[string]any{"caseKey": item.CaseKey, "revision": item.Revision, "action": action, key: value}
}

func TestAdminDeskAccessAndDeadlines(t *testing.T) {
	_, _, a := administrator(t)
	user, c := memberSession(t)
	guest := expectCreate(t, globalConfig.URL)
	cfg := deskRead(a, nil).Deadlines
	action := map[string]any{"caseKey": "post:1:1", "revision": "1:1", "action": "note", "note": "Проверка"}
	denied := func(client *httpexpect.Expect, status int) {
		client.GET(deskPath).Expect().Status(status).Header("Cache-Control").Contains("no-store")
		client.PUT(deskDeadlinesPath).WithJSON(&cfg).Expect().Status(status)
		client.POST(deskActionPath).WithJSON(action).Expect().Status(status)
	}
	denied(guest, 401)
	for _, role := range []string{"member", "moderator", "rude"} {
		setRole(t, user.ID, role)
		denied(c, 403)
	}
	a.POST(deskActionPath).WithJSON(action).WithHeader("Origin", "https://untrusted.invalid").Expect().Status(403)
	a.PUT(deskDeadlinesPath).WithJSON(&cfg).WithHeader("Origin", "https://untrusted.invalid").Expect().Status(403)
	require.Equal(t, []int{1, 6, 24, 72}, []int{cfg.Critical, cfg.High, cfg.Medium, cfg.Low})
	_, reporter := memberSession(t)
	reporter.PUT(reportProfile, user.ID).WithJSON(map[string]string{"reason": "Персональные данные опубликованы без согласия"}).Expect().Status(204)
	query := map[string]any{"q": user.Name}
	item := deskItem(t, a, query)
	require.Equal(t, "critical", string(item.Priority))
	require.Equal(t, time.Hour, item.DueAt.Sub(item.OpenedAt))
	cfg.High = 25
	a.PUT(deskDeadlinesPath).WithJSON(&cfg).Expect().Status(400)
	cfg.High = 6
	next := cfg
	next.Critical = 2
	a.PUT(deskDeadlinesPath).WithJSON(&next).Expect().Status(204)
	defer func() {
		cfg.Revision = deskRead(a, query).Deadlines.Revision
		a.PUT(deskDeadlinesPath).WithJSON(&cfg).Expect().Status(204)
	}()
	a.PUT(deskDeadlinesPath).WithJSON(&next).Expect().Status(409)
	a.POST(deskActionPath).WithJSON(deskChange(item, "note", "note", "Устаревший срок")).Expect().Status(409)
	require.Equal(t, 2*time.Hour, deskItem(t, a, query).DueAt.Sub(item.OpenedAt))
	_, err := accountDB(t).Exec(t.Context(), "UPDATE desk_cases SET opened_at=now()-interval '3 hours' WHERE kind='profile' AND target_id=$1", user.ID)
	require.NoError(t, err)
	query["status"] = "overdue"
	item = deskItem(t, a, query)
	require.True(t, item.Overdue)
	a.PUT(decide, item.Sources[0].ID).WithJSON(map[string]string{"action": "dismiss", "note": "Проверено"}).Expect().Status(204)
}

func TestAdminDeskGroupsReportsAndObservation(t *testing.T) {
	admin, cookie, a := administrator(t)
	second, otherCookie, b := administrator(t)
	user, c := memberSession(t)
	id := taggedPost(c, "default", "desk")
	_, err := accountDB(t).Exec(t.Context(), `INSERT INTO moderation_signals(kind,subject_id,author_id,policy_version,matches)
        VALUES ('post',$1,$2,1,'[{"code":"example","detail":"Совпадение","action":"block"}]')`, id, user.ID)
	require.NoError(t, err)
	var reporter *httpexpect.Expect
	for range 5 {
		_, reporter = memberSession(t)
		reporter.PUT(reportPost, id).WithJSON(map[string]string{"reason": "Нарушение"}).Expect().Status(204)
	}
	query := map[string]any{"q": "@" + user.Name, "source": "signal", "status": "new", "categoryId": 0, "priority": "high", "assigneeId": 0}
	first := deskItem(t, a, query)
	require.Equal(t, id, first.TargetId)
	require.Len(t, first.Sources, 6)
	require.Equal(t, "high", string(first.Recommended))
	require.Equal(t, 6*time.Hour, first.DueAt.Sub(first.OpenedAt))
	require.Equal(t, "observe", string(policy(a).Mode))
	expectCreate(t, globalConfig.URL).GET("/api/posts/{id}", id).Expect().Status(200)
	exact := map[string]any{"caseKey": first.CaseKey}
	a.POST(deskActionPath).WithJSON(deskChange(first, "assign", "assigneeId", user.ID)).Expect().Status(403)
	ordinary, member := memberSession(t)
	a.POST(deskActionPath).WithJSON(deskChange(first, "assign", "assigneeId", ordinary.ID)).Expect().Status(400)
	a.POST(deskActionPath).WithJSON(deskChange(first, "note", "note", " ")).Expect().Status(400)
	a.POST(deskActionPath).WithJSON(deskChange(first, "assign", "assigneeId", 2147483647)).Expect().Status(400)
	body := func(who int) string {
		raw, err := json.Marshal(deskChange(first, "assign", "assigneeId", who))
		require.NoError(t, err)
		return string(raw)
	}
	require.ElementsMatch(t, []int{204, 409}, concurrentRequests(t, []*http.Request{
		adminRequest(t, cookie, "POST", deskActionPath, body(admin.ID)), adminRequest(t, otherCookie, "POST", deskActionPath, body(second.ID)),
	}))
	item := deskItem(t, a, exact)
	require.True(t, item.AssigneeId.IsSet())
	require.Equal(t, 0, deskRead(a, query).Total)
	next, mine := second.ID, b
	if item.AssigneeId.Value == second.ID {
		next, mine = admin.ID, a
	}
	a.POST(deskActionPath).WithJSON(deskChange(item, "assign", "assigneeId", next)).Expect().Status(204)
	item = deskItem(t, mine, map[string]any{"q": fmt.Sprint(user.ID), "assigneeId": -1, "source": "report", "status": "reviewing"})
	require.Equal(t, next, item.AssigneeId.Value)
	b.POST(deskActionPath).WithJSON(deskChange(item, "note", "note", "Внутренняя запись очереди")).Expect().Status(204)
	item = deskItem(t, a, exact)
	require.Len(t, item.History, 3)
	require.Equal(t, "Внутренняя запись очереди", item.History[0].Note)
	a.GET(journalPath).WithQuery("scope", "desk").WithQuery("q", first.CaseKey).Expect().Status(200).Body().Contains(item.History[0].Note)
	a.POST(deskActionPath).WithJSON(deskChange(item, "priority", "priority", "low")).Expect().Status(204)
	item = deskItem(t, a, exact)
	require.Equal(t, "low", string(item.Priority))
	require.Equal(t, "high", string(item.Recommended))
	require.Equal(t, 72*time.Hour, item.DueAt.Sub(item.OpenedAt))
	reporter.PUT(reportPost, id).WithJSON(map[string]string{"reason": "Уточнение"}).Expect().Status(204)
	a.POST(deskActionPath).WithJSON(deskChange(item, "assign", "assigneeId", 0)).Expect().Status(409)
	for _, s := range deskItem(t, a, exact).Sources {
		switch s.Source {
		case "report":
			a.GET(reports).WithQuery("queue", "pending").WithQuery("sourceId", s.ID).Expect().Status(200).JSON().Object().Value("total").IsEqual(1)
			a.PUT(decide, s.ID).WithJSON(map[string]string{"action": "dismiss", "note": "Проверено"}).Expect().Status(204)
		case "signal":
			a.PUT(signalPath, s.ID).WithJSON(map[string]string{"status": "falsePositive", "note": "Проверено"}).Expect().Status(204)
		}
	}
	require.Zero(t, deskRead(a, exact).Total)
	member.PUT(reportPost, id).WithJSON(map[string]string{"reason": "Офтоп"}).Expect().Status(204)
	fresh := deskItem(t, a, map[string]any{"q": user.Name})
	require.NotEqual(t, first.CaseKey, fresh.CaseKey)
	require.False(t, fresh.AssigneeId.IsSet())
	require.Empty(t, fresh.History)
	require.Equal(t, "low", string(fresh.Recommended))
	c.GET(notificationsPath).Expect().Status(200).Body().NotContains("Внутренняя запись очереди")
	reporter.GET(notificationsPath).Expect().Status(200).Body().NotContains("Внутренняя запись очереди")
	a.PUT(decide, fresh.Sources[0].ID).WithJSON(map[string]string{"action": "dismiss", "note": "Проверено"}).Expect().Status(204)
}

func TestAdminDeskKeepsPlacementsAndReporterSignalsSeparate(t *testing.T) {
	_, _, a := administrator(t)
	author, c := memberSession(t)
	reporter, r := memberSession(t)
	url := sendPNG(c, samplePNG(t))
	c.PUT(profilePath).WithJSON(profileMedia(author.Name, url, url)).Expect().Status(200)
	asset := findMedia(t, a, url)
	for _, placement := range []string{"avatar", "banner"} {
		r.PUT(reportImage).WithJSON(map[string]any{"kind": placement, "subjectId": author.ID, "fileName": asset.FileName, "reason": "Проверка"}).Expect().Status(204)
	}
	query := map[string]any{"q": author.Name}
	require.Equal(t, 2, deskRead(a, map[string]any{"q": author.Name, "source": "media"}).Total)
	page := deskRead(a, query)
	require.Len(t, page.Items, 2)
	require.NotEqual(t, page.Items[0].CaseKey, page.Items[1].CaseKey)
	require.NotEqual(t, page.Items[0].TargetId, page.Items[1].TargetId)
	for _, item := range page.Items {
		require.Equal(t, "media", string(item.Kind))
		require.Len(t, item.Sources, 1)
	}
	report := page.Items[0].Sources[0]
	_, err := accountDB(t).Exec(t.Context(), `INSERT INTO moderation_signals(kind,subject_id,author_id,policy_version,matches)
        VALUES ('report',$1,$2,1,'[{"code":"reportsHour","detail":"Частые жалобы","action":"review"}]')`, report.ID, reporter.ID)
	require.NoError(t, err)
	signal := deskItem(t, a, map[string]any{"q": reporter.Name, "source": "signal"})
	require.Equal(t, "report", string(signal.Kind))
	require.Equal(t, report.ID, signal.TargetId)
	require.Equal(t, reporter.ID, signal.AuthorId)
	require.Len(t, signal.Sources, 1)
	require.Zero(t, deskRead(a, map[string]any{"q": author.Name, "source": "signal"}).Total)
	a.PUT(decide, report.ID).WithJSON(map[string]string{"action": "hide", "note": "Проверено", "publicReason": "Правило форума"}).Expect().Status(204)
	a.POST(deskActionPath).WithJSON(deskChange(page.Items[0], "note", "note", "Уже скрыто")).Expect().Status(409)
	remaining := deskItem(t, a, query)
	require.Equal(t, page.Items[1].CaseKey, remaining.CaseKey)
	a.PUT(decide, remaining.Sources[0].ID).WithJSON(map[string]string{"action": "dismiss", "note": "Проверено"}).Expect().Status(204)
	a.PUT(restore, report.ID).WithJSON(map[string]string{"note": "Восстановление"}).Expect().Status(204)
	require.Zero(t, deskRead(a, query).Total)
	require.Equal(t, 1, deskRead(a, map[string]any{"caseKey": signal.CaseKey}).Total)
	a.PUT(signalPath, signal.Sources[0].ID).WithJSON(map[string]string{"status": "falsePositive", "note": "Проверено"}).Expect().Status(204)
	require.Zero(t, deskRead(a, map[string]any{"caseKey": signal.CaseKey}).Total)
}

func TestAdminDeskAppealOwnership(t *testing.T) {
	_, _, a := administrator(t)
	other, _, b := administrator(t)
	user, c := memberSession(t)
	issuer, _, issuing := administrator(t)
	applyAction(issuing, adminDetails(a, user.ID).Account, "warn", nil)
	appeal := submitAppeal(c, personal(c)[0], "Прошу пересмотреть")
	query := map[string]any{"q": user.Name, "source": "appeal"}
	item := deskItem(t, a, query)
	require.Equal(t, appeal.ID, item.Sources[0].ID)
	a.POST(deskActionPath).WithJSON(deskChange(item, "assign", "assigneeId", issuer.ID)).Expect().Status(409)
	a.POST(deskActionPath).WithJSON(deskChange(item, "assign", "assigneeId", other.ID)).Expect().Status(204)
	reviewAppeal(a, appeal.ID, 1, "uphold", "Устаревшее решение", 409)
	current := appealPage(b, user.Name, "reviewing").Items[0]
	require.Equal(t, other.Name, current.Reviewer.Value)
	item = deskItem(t, a, query)
	a.PUT(reviewPath, appeal.ID).WithJSON(map[string]any{"action": "note", "revision": current.Revision, "note": "Служебное уточнение"}).Expect().Status(204)
	b.POST(deskActionPath).WithJSON(deskChange(item, "assign", "assigneeId", 0)).Expect().Status(409)
	item = deskItem(t, b, query)
	require.Equal(t, other.ID, item.AssigneeId.Value)
	require.Equal(t, "Служебное уточнение", item.History[0].Note)
	b.POST(deskActionPath).WithJSON(deskChange(item, "assign", "assigneeId", 0)).Expect().Status(204)
	require.Equal(t, 1, appealPage(a, user.Name, "new").Total)
	a.PUT(reviewPath, appeal.ID).WithJSON(map[string]any{"action": "review", "revision": 4}).Expect().Status(204)
	item = deskItem(t, a, query)
	require.Equal(t, deskRead(a, query).ViewerId, item.AssigneeId.Value)
	reviewAppeal(a, appeal.ID, 5, "uphold", "Проверено", 204)
	b.POST(deskActionPath).WithJSON(deskChange(item, "note", "note", "Устаревшая заметка")).Expect().Status(409)
	require.Zero(t, deskRead(a, query).Total)
	c.GET(decisionsPath).Expect().Status(200).Body().NotContains("Служебное уточнение")
}
