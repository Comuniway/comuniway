// SPDX-License-Identifier: MIT

package e2e

import (
	"encoding/json"
	"net/http"
	"testing"

	api "github.com/comuniway/comuniway/backend/internal/handler/generated"
	"github.com/gavv/httpexpect/v2"
	"github.com/stretchr/testify/require"
)

const (
	policyPath    = "/api/admin/automod"
	signalsPath   = policyPath + "/signals"
	signalPath    = signalsPath + "/{id}"
	statsPath     = policyPath + "/stats"
	selectionPath = policyPath + "/items"
	previewPath   = policyPath + "/preview"
	batchPath     = policyPath + "/batch"
)

func policy(a *httpexpect.Expect) api.AdminPolicy {
	var p api.AdminPolicy
	a.GET(policyPath).Expect().Status(200).JSON().Object().Decode(&p)
	return p
}
func signals(a *httpexpect.Expect, status, rule string) api.AdminSignalPage {
	var result api.AdminSignalPage
	r := a.GET(signalsPath).WithQuery("status", status).WithQuery("limit", 100)
	if rule != "" {
		r.WithQuery("rule", rule)
	}
	r.Expect().Status(200).JSON().Object().Decode(&result)
	return result
}
func stats(a *httpexpect.Expect, period string) api.AdminStats {
	var result api.AdminStats
	a.GET(statsPath).WithQuery("period", period).Expect().Status(200).JSON().Object().Decode(&result)
	return result
}
func addReply(c *httpexpect.Expect, post int, text string) int {
	return int(c.POST(postCommentsPath, post).WithJSON(map[string]any{"contentMd": text}).Expect().Status(201).JSON().Object().Value("id").Number().Raw())
}

func TestAdminAutoPermissions(t *testing.T) {
	guest := expectCreate(t, globalConfig.URL)
	user, c := memberSession(t)
	_, _, a := administrator(t)
	p := policy(a)
	for _, test := range []struct {
		client *httpexpect.Expect
		status int
		role   string
	}{{guest, 401, ""}, {c, 403, "member"}, {c, 403, "moderator"}} {
		if test.role != "" {
			setRole(t, user.ID, test.role)
		}
		for _, r := range []*httpexpect.Request{test.client.GET(policyPath), test.client.GET(signalsPath).WithQuery("status", "pending"), test.client.GET(statsPath).WithQuery("period", "week"), test.client.GET(selectionPath).WithQuery("action", "hide")} {
			r.Expect().Status(test.status).Header("Cache-Control").Contains("no-store")
		}
		test.client.PUT(policyPath).WithJSON(&p).Expect().Status(test.status)
		test.client.PUT(signalPath, 1).WithJSON(map[string]string{"status": "confirmed", "note": "OK"}).Expect().Status(test.status)
		test.client.POST(previewPath).WithJSON(map[string]any{"action": "hide", "authorId": 1, "hours": 24}).Expect().Status(test.status)
		test.client.PUT(batchPath).WithJSON(map[string]string{"token": "00000000-0000-4000-8000-000000000001", "note": "OK"}).Expect().Status(test.status)
	}
	a.PUT(policyPath).WithHeader("Origin", "https://untrusted.invalid").WithJSON(&p).Expect().Status(403)
	a.GET(policyPath).Expect().Status(200).Header("Cache-Control").Contains("no-store")
	var raw map[string]any
	a.GET(policyPath).Expect().Status(200).JSON().Object().Decode(&raw)
	raw["mode"] = "enforce"
	a.PUT(policyPath).WithJSON(raw).Expect().Status(400)
	p.BlockedDomains = []string{"DEV.comuniway.com"}
	a.PUT(policyPath).WithJSON(&p).Expect().Status(400)
	p.BlockedDomains = []string{}
	p.Rules[1].Code = p.Rules[0].Code
	a.PUT(policyPath).WithJSON(&p).Expect().Status(400)
	require.Equal(t, p.Version, policy(a).Version)
}

// The forum tests share a database and rank only the four most active
// authors in the last month. Keep high-volume fixtures outside that window.
func archiveTestActivity(t *testing.T, userID int) {
	t.Helper()
	db := accountDB(t)
	_, err := db.Exec(t.Context(), "UPDATE posts SET created_at=now()-INTERVAL '40 days',pinned=false WHERE user_id=$1", userID)
	require.NoError(t, err)
	_, err = db.Exec(t.Context(), "UPDATE comments SET created_at=now()-INTERVAL '40 days' WHERE user_id=$1", userID)
	require.NoError(t, err)
}

func TestAdminAutoObservation(t *testing.T) {
	admin, _, a := administrator(t)
	user, c := memberSession(t)
	defer archiveTestActivity(t, user.ID)
	_, owner := memberSession(t)
	guest := expectCreate(t, globalConfig.URL)
	old := policy(a)
	require.Equal(t, "observe", string(old.Mode))
	require.Len(t, old.Rules, 9)
	next := policy(a)
	next.Phrases = []string{" Быстрый  доход "}
	next.BlockedDomains = []string{"Bad.Example"}
	for i, r := range next.Rules {
		next.Rules[i].Action = "block"
		switch r.Code {
		case "postInterval":
			require.Equal(t, 60, r.Threshold)
		case "commentInterval":
			require.Equal(t, 10, r.Threshold)
		case "newAccountLink":
			require.Equal(t, 24, r.Threshold)
		case "postsHour", "reportsHour":
			require.Equal(t, 10, r.Threshold)
			next.Rules[i].Threshold = 1
		}
	}
	a.PUT(policyPath).WithJSON(&next).Expect().Status(200)
	defer func() { old.Version = policy(a).Version; a.PUT(policyPath).WithJSON(&old).Expect().Status(200) }()
	a.PUT(policyPath).WithJSON(&next).Expect().Status(409)
	saved := policy(a)
	require.Equal(t, next.Version+1, saved.Version)
	require.Equal(t, []string{"быстрый доход"}, saved.Phrases)
	require.Equal(t, []string{"bad.example"}, saved.BlockedDomains)
	start := stats(a, "today")
	pending := overview(a).AutomodPending.Value
	first := taggedPost(c, "default", "first")
	second := taggedPost(c, "default", "second")
	guest.GET("/api/posts/{id}", second).Expect().Status(200)
	posts := signals(a, "pending", "postsHour")
	require.NotEmpty(t, posts.Items)
	require.Equal(t, second, posts.Items[0].Item.ID)
	require.Len(t, posts.Items[0].Matches, 3)
	text := "БЫСТРЫЙ доход https://sub.bad.example/offer https://bit.ly/test"
	reply := addReply(c, first, text)
	addReply(c, first, "быстрый   доход https://sub.bad.example/offer https://bit.ly/test")
	guest.GET("/api/posts/{id}", first).Expect().Status(200).Body().Contains(text).NotContains("blockedDomain")
	require.Empty(t, adminDetails(a, user.ID).History)
	page := signals(a, "pending", "blockedDomain")
	require.GreaterOrEqual(t, len(page.Items), 2)
	require.Len(t, page.Items[0].Matches, 6)
	require.Len(t, page.Items[1].Matches, 4)
	require.Equal(t, reply, page.Items[1].Item.ID)
	require.Equal(t, saved.Version, page.Items[1].PolicyVersion)
	for _, m := range page.Items[0].Matches {
		require.Equal(t, "block", string(m.Action))
		require.NotEmpty(t, m.Detail)
	}
	require.Equal(t, pending+3, overview(a).AutomodPending.Value)
	id := page.Items[0].ID
	a.PUT(signalPath, id).WithJSON(map[string]string{"status": "falsePositive", "note": " "}).Expect().Status(400)
	verdict := map[string]string{"status": "falsePositive", "note": "Пример в учебной теме"}
	a.PUT(signalPath, id).WithJSON(verdict).Expect().Status(204)
	a.PUT(signalPath, id).WithJSON(verdict).Expect().Status(409)
	a.PUT(signalPath, page.Items[1].ID).WithJSON(map[string]string{"status": "confirmed", "note": "Спам"}).Expect().Status(204)
	require.Equal(t, admin.Name, signals(a, "falsePositive", "phrase").Items[0].Review.Value.Actor)
	guest.GET("/api/posts/{id}", first).Expect().Status(200).Body().Contains(text).NotContains(verdict["note"])
	current := stats(a, "today")
	require.Equal(t, start.Signals+3, current.Signals)
	require.Equal(t, start.Matches+13, current.Matches)
	require.Equal(t, start.Confirmed+1, current.Confirmed)
	require.Equal(t, start.FalsePositives+1, current.FalsePositives)
	require.Equal(t, start.Hidden, current.Hidden)
	require.Equal(t, start.Bans, current.Bans)
	require.NotEmpty(t, current.Rules)
	require.GreaterOrEqual(t, stats(a, "week").Signals, current.Signals)
	require.GreaterOrEqual(t, stats(a, "month").Signals, current.Signals)
	year := stats(a, "year")
	require.GreaterOrEqual(t, year.Signals, current.Signals)
	require.True(t, year.Since.Equal(current.Since.AddDate(0, 0, -364)))
	require.Equal(t, 3, journalFor(a, "automod", admin.Name).Total)

	// Only the reporter can trigger the complaint frequency rule.
	reason := map[string]string{"reason": "Спам"}
	owner.PUT(reportPost, first).WithJSON(reason).Expect().Status(204)
	owner.PUT(reportComment, reply).WithJSON(reason).Expect().Status(204)
	owner.PUT(reportComment, reply).WithJSON(reason).Expect().Status(204)
	owner.PUT(reportProfile, user.ID).WithJSON(reason).Expect().Status(204)
	owner.PUT(reportPost, second).WithJSON(reason).Expect().Status(204)
	reports := signals(a, "pending", "reportsHour")
	require.GreaterOrEqual(t, len(reports.Items), 3)
	for _, r := range reports.Items[:3] {
		require.Equal(t, "report", string(r.Item.Kind))
		require.NotEqual(t, user.ID, r.Item.AuthorId)
		require.Equal(t, "Спам", r.Item.Excerpt)
		require.Len(t, r.Matches, 1)
	}
	require.Equal(t, current.Signals+3, stats(a, "today").Signals)
	require.Equal(t, current.Reports+4, stats(a, "today").Reports)
	for i := range saved.Rules {
		saved.Rules[i].Enabled = false
	}
	a.PUT(policyPath).WithJSON(&saved).Expect().Status(200)
	addReply(c, first, text)
	require.Equal(t, current.Signals+3, stats(a, "today").Signals)
}

func TestAdminAutoFailureDoesNotReject(t *testing.T) {
	_, _, a := administrator(t)
	_, writer := memberSession(t)
	db := accountDB(t)
	_, err := db.Exec(t.Context(), "UPDATE moderation_policy SET settings='{}'")
	require.NoError(t, err)
	defer func() {
		_, e := db.Exec(t.Context(), "UPDATE moderation_policy SET settings=NULL")
		require.NoError(t, e)
	}()
	before := overview(a).AutomodPending.Value
	post := taggedPost(writer, "default", "outage")
	addReply(writer, post, "bit.ly/link")
	require.Equal(t, before, overview(a).AutomodPending.Value)
	expectCreate(t, globalConfig.URL).GET("/api/posts/{id}", post).Expect().Status(200).Body().Contains("bit.ly/link")
}

func previewBatch(a *httpexpect.Expect, body any) api.AdminPreview {
	var out api.AdminPreview
	a.POST(previewPath).WithJSON(body).Expect().Status(200).JSON().Object().Decode(&out)
	return out
}
func selectItem(kind string, id int) map[string]any {
	return map[string]any{"kind": kind, "id": id, "revision": 1}
}
func applyBatch(a *httpexpect.Expect, preview api.AdminPreview) api.AdminBatchResult {
	var out api.AdminBatchResult
	a.PUT(batchPath).WithJSON(map[string]any{"token": preview.Token, "note": "Ручная проверка"}).Expect().Status(200).JSON().Object().Decode(&out)
	return out
}

func TestAdminBulkHideAndUndo(t *testing.T) {
	who, _, a := administrator(t)
	_, _, another := administrator(t)
	user, c := memberSession(t)
	defer archiveTestActivity(t, user.ID)
	_, other := memberSession(t)
	guest := expectCreate(t, globalConfig.URL)
	old := overview(a)
	start := stats(a, "today")
	post := taggedPost(c, "default", "bulk")
	parent := taggedPost(other, "default", "parent")
	comment := addReply(c, parent, "Ответ автора")
	addReply(other, post, "Ответ собеседника")
	other.PUT(reportPost, post).WithJSON(map[string]string{"reason": "Жалоба на публикацию"}).Expect().Status(204)
	selection := map[string]any{"action": "hide", "authorId": user.ID, "hours": 24}
	preview := previewBatch(a, selection)
	require.Len(t, preview.Items, 2)
	require.Equal(t, user.ID, preview.BanAuthorId.Value)
	require.Equal(t, comment, preview.Items[0].ID)
	require.Equal(t, post, preview.Items[1].ID)
	require.Equal(t, 1, preview.Items[1].Reports.Value)
	require.Equal(t, 1, preview.Items[1].Comments.Value)
	a.GET(selectionPath).WithQuery("action", "hide").WithQuery("kind", "comment").WithQuery("q", user.Name).Expect().Status(200).JSON().Object().Value("total").IsEqual(1)
	guest.GET("/api/posts/{id}", post).Expect().Status(200)
	body := map[string]any{"token": preview.Token, "note": "Проверка спама"}
	another.PUT(batchPath).WithJSON(body).Expect().Status(409)
	a.PUT(batchPath).WithJSON(map[string]any{"token": preview.Token, "note": "  "}).Expect().Status(400)
	a.PUT(batchPath).WithJSON(map[string]any{"token": preview.Token, "note": "OK", "targets": []int{parent}}).Expect().Status(400)
	// An unseen post is never added to an already approved selection.
	later := taggedPost(c, "default", "later")
	result := applyBatch(a, preview)
	require.Equal(t, 2, result.Count)
	a.PUT(batchPath).WithJSON(body).Expect().Status(409)
	guest.GET("/api/posts/{id}", post).Expect().Status(404)
	guest.GET("/api/posts/{id}", parent).Expect().Status(200).Body().NotContains("Ответ автора")
	guest.GET("/api/posts/{id}", later).Expect().Status(200)
	counts := overview(a)
	require.Equal(t, old.Pending, counts.Pending)
	require.Equal(t, old.History+1, counts.History)
	require.Equal(t, old.Hidden+2, counts.Hidden)
	require.Equal(t, 1, adminDetails(a, user.ID).Account.ReviewedReports)
	hidden := queuePage(a, "hidden", 1, 100)
	require.GreaterOrEqual(t, len(hidden.Items), 2)
	for _, r := range hidden.Items[:2] {
		require.Equal(t, result.BatchId, r.BatchId.Value)
		require.Empty(t, r.Reporter)
	}
	// Individual and batch restore share the same exact hide IDs.
	a.PUT(restore, hidden.Items[0].DecisionId.Value).WithJSON(map[string]string{"note": "Восстановить одну запись"}).Expect().Status(204)
	undo := previewBatch(a, map[string]any{"action": "restore", "batchId": result.BatchId})
	require.Len(t, undo.Items, 1)
	require.False(t, undo.BanAuthorId.Set)
	require.Equal(t, 1, applyBatch(a, undo).Count)
	require.Equal(t, old.Hidden, overview(a).Hidden)
	guest.GET("/api/posts/{id}", post).Expect().Status(200).Body().Contains("Ответ собеседника")
	resp := guest.GET("/api/posts/{id}", parent).Expect().Status(200)
	resp.Body().Contains("Ответ автора")
	resp.JSON().Object().Value("postStats").Object().Value("commentsCount").IsEqual(1)
	require.Equal(t, 2, journalFor(a, "automod", who.Name).Total)
	current := stats(a, "today")
	require.Equal(t, start.Hidden+2, current.Hidden)
	require.Equal(t, start.Restored+2, current.Restored)
	require.Equal(t, start.Reports+1, current.Reports)
	require.Equal(t, start.Bans, current.Bans)
	a.POST(previewPath).WithJSON(map[string]any{"action": "restore", "batchId": result.BatchId}).Expect().Status(409)
}

func TestAdminBulkBanAndRace(t *testing.T) {
	_, cookie, a := administrator(t)
	user, c := memberSession(t)
	defer archiveTestActivity(t, user.ID)
	other, writer := memberSession(t)
	guest := expectCreate(t, globalConfig.URL)
	post := taggedPost(c, "default", "moderation")
	comment := addReply(c, post, "Сомнительная ссылка https://bit.ly/one")
	signalsBefore := signals(a, "pending", "suspiciousLink")
	require.NotEmpty(t, signalsBefore.Items)
	signal := signalsBefore.Items[0]
	require.Equal(t, comment, signal.Item.ID)
	request := map[string]any{"action": "hide", "targets": []any{selectItem("comment", comment)}, "signalId": signal.ID}
	preview := previewBatch(a, request)
	account := adminDetails(a, user.ID).Account
	ban := issueWithReport(account, "ban")
	body := map[string]any{"token": preview.Token, "note": "Внутреннее решение", "sanction": ban}
	// An intervening complaint invalidates both the hide and the ban.
	writer.PUT(reportComment, comment).WithJSON(map[string]string{"reason": "Проверить"}).Expect().Status(204)
	a.PUT(batchPath).WithJSON(body).Expect().Status(409)
	require.Equal(t, account.SessionCount, adminDetails(a, user.ID).Account.SessionCount)
	require.Empty(t, adminDetails(a, user.ID).History)
	require.Equal(t, signalsBefore.Total, signals(a, "pending", "suspiciousLink").Total)
	guest.GET("/api/posts/{id}", post).Expect().Status(200).Body().Contains("Сомнительная ссылка")
	preview = previewBatch(a, request)
	body["token"] = preview.Token
	body["sanction"] = issueWithReport(adminDetails(a, other.ID).Account, "ban")
	a.PUT(batchPath).WithJSON(body).Expect().Status(400)
	body["sanction"] = issueWithReport(account, "warn")
	a.PUT(batchPath).WithJSON(body).Expect().Status(400)
	body["sanction"] = ban
	payload, err := json.Marshal(body)
	require.NoError(t, err)
	var requests []*http.Request
	for range 2 {
		requests = append(requests, adminRequest(t, cookie, "PUT", batchPath, string(payload)))
	}
	require.ElementsMatch(t, []int{200, 409}, concurrentRequests(t, requests))
	require.Equal(t, signalsBefore.Total-1, signals(a, "pending", "suspiciousLink").Total)
	require.Equal(t, signal.ID, signals(a, "confirmed", "suspiciousLink").Items[0].ID)
	guest.GET("/api/posts/{id}", post).Expect().Status(200).Body().NotContains("Сомнительная ссылка")
	current := adminDetails(a, user.ID)
	require.True(t, current.Account.Ban.Set)
	require.Equal(t, 0, current.Account.SessionCount)
	require.Len(t, current.History, 1)
	require.Empty(t, adminDetails(a, other.ID).History)
	r := queuePage(a, "hidden", 1, 1).Items[0]
	undo := previewBatch(a, map[string]any{"action": "restore", "batchId": r.BatchId.Value})
	applyBatch(a, undo)
	require.True(t, adminDetails(a, user.ID).Account.Ban.Set)
	guest.GET("/api/posts/{id}", post).Expect().Status(200).Body().Contains("Сомнительная ссылка")
}

func TestAdminBulkDismiss(t *testing.T) {
	_, _, a := administrator(t)
	owner, c := memberSession(t)
	_, writer := memberSession(t)
	post := taggedPost(c, "default", "dismiss")
	start := overview(a)
	reason := map[string]string{"reason": "Нужна проверка"}
	writer.PUT(reportPost, post).WithJSON(reason).Expect().Status(204)
	writer.PUT(reportProfile, owner.ID).WithJSON(reason).Expect().Status(204)
	selectReports := func() map[string]any {
		var items api.AdminItemPage
		a.GET(selectionPath).WithQuery("action", "dismiss").WithQuery("limit", 2).Expect().Status(200).JSON().Object().Decode(&items)
		require.Len(t, items.Items, 2)
		targets := []any{}
		for _, r := range items.Items {
			targets = append(targets, map[string]any{"kind": "report", "id": r.ID, "revision": r.Revision})
		}
		return map[string]any{"action": "dismiss", "targets": targets}
	}
	first := previewBatch(a, selectReports())
	writer.PUT(reportPost, post).WithJSON(map[string]string{"reason": "Обновлено"}).Expect().Status(204)
	a.PUT(batchPath).WithJSON(map[string]any{"token": first.Token, "note": "OK"}).Expect().Status(409)
	require.Equal(t, start.Pending+2, overview(a).Pending)
	second := previewBatch(a, selectReports())
	require.False(t, second.BanAuthorId.Set)
	result := applyBatch(a, second)
	require.Equal(t, 2, result.Count)
	require.Equal(t, start.Pending, overview(a).Pending)
	require.Equal(t, start.History+2, overview(a).History)
	require.Equal(t, start.Hidden, overview(a).Hidden)
	require.Empty(t, adminDetails(a, owner.ID).History)
}

func TestAdminBulkBoundaries(t *testing.T) {
	me, _, a := administrator(t)
	_, _, another := administrator(t)
	user, c := memberSession(t)
	defer archiveTestActivity(t, user.ID)
	guest := expectCreate(t, globalConfig.URL)
	post := taggedPost(c, "default", "single")
	db := accountDB(t)
	for _, body := range []map[string]any{
		{"action": "hide"}, {"action": "hide", "authorId": user.ID},
		{"action": "hide", "authorId": user.ID, "hours": 1, "targets": []any{selectItem("post", post)}},
		{"action": "dismiss", "targets": []any{selectItem("post", post)}},
		{"action": "hide", "batchId": 1}, {"action": "restore", "signalId": 1, "batchId": 1},
	} {
		a.POST(previewPath).WithJSON(body).Expect().Status(400)
	}
	selection := map[string]any{"action": "hide", "targets": []any{selectItem("post", post)}}
	preview := previewBatch(a, selection)
	_, err := db.Exec(t.Context(), "UPDATE moderation_previews SET expires_at=now() WHERE actor_id=$1", me.ID)
	require.NoError(t, err)
	a.PUT(batchPath).WithJSON(map[string]any{"token": preview.Token, "note": "Просрочено"}).Expect().Status(409)
	preview = previewBatch(a, selection)
	a.PUT(editPost, post).WithJSON(map[string]any{"action": "pin", "revision": 1, "note": "Закрепить"}).Expect().Status(204)
	a.PUT(batchPath).WithJSON(map[string]any{"token": preview.Token, "note": "Изменено"}).Expect().Status(409)
	a.POST(previewPath).WithJSON(selection).Expect().Status(409)
	guest.GET("/api/posts/{id}", post).Expect().Status(200)
	for _, author := range []*httpexpect.Expect{a, another} {
		id := taggedPost(author, "default", "protected")
		preview = previewBatch(a, map[string]any{"action": "hide", "targets": []any{selectItem("post", id)}})
		require.False(t, preview.BanAuthorId.Set)
		a.PUT(batchPath).WithJSON(map[string]any{"token": preview.Token, "note": "Защита", "sanction": issueWithReport(adminDetails(a, preview.Items[0].AuthorId).Account, "ban")}).Expect().Status(400)
		guest.GET("/api/posts/{id}", id).Expect().Status(200)
	}
	_, err = db.Exec(t.Context(), "INSERT INTO posts(user_id,title,content) SELECT $1,'Условный пример','Текст' FROM generate_series(1,100)", user.ID)
	require.NoError(t, err)
	a.POST(previewPath).WithJSON(map[string]any{"action": "hide", "authorId": user.ID, "hours": 1}).Expect().Status(409).Body().Contains("admin_batch_too_large")
	_, err = db.Exec(t.Context(), "DELETE FROM posts WHERE user_id=$1 AND id<>$2", user.ID, post)
	require.NoError(t, err)
}
