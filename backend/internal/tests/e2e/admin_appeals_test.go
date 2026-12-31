// SPDX-License-Identifier: MIT

package e2e

import (
	"fmt"
	"net/http"
	"testing"
	"time"

	api "github.com/comuniway/comuniway/backend/internal/handler/generated"
	"github.com/gavv/httpexpect/v2"
	"github.com/stretchr/testify/require"
)

const (
	decisionsPath  = "/api/user/me/moderation"
	myAppealsPath  = "/api/user/me/appeals"
	banAppealsPath = "/api/auth/ban-appeal"
	appealsPath    = "/api/admin/appeals"
	reviewPath     = appealsPath + "/{id}"
	templatesPath  = "/api/admin/templates"
	templatePath   = templatesPath + "/{id}"
)

func personal(c *httpexpect.Expect) []api.ModerationDecision {
	var page api.ModerationPage
	r := c.GET(decisionsPath).Expect().Status(200)
	r.Header("Cache-Control").Contains("no-store")
	r.JSON().Object().Decode(&page)
	return page.Items
}

func appealPage(c *httpexpect.Expect, name, status string) api.AdminAppealPage {
	var page api.AdminAppealPage
	c.GET(appealsPath).WithQuery("q", name).WithQuery("status", status).Expect().Status(200).JSON().Object().Decode(&page)
	return page
}

func appealBody(d api.ModerationDecision, message string) map[string]any {
	return map[string]any{"kind": d.Kind, "decisionId": d.ID, "message": message}
}

func submitAppeal(c *httpexpect.Expect, d api.ModerationDecision, text string) api.Appeal {
	var result api.Appeal
	c.POST(myAppealsPath).WithJSON(appealBody(d, text)).Expect().Status(200).JSON().Object().Decode(&result)
	return result
}

func reviewAppeal(c *httpexpect.Expect, id, rev int, act, reply string, status int) {
	c.PUT(reviewPath, id).WithJSON(map[string]any{"action": act, "revision": rev, "reply": reply}).Expect().Status(status)
}

func TestAdminAppealPermissionsAndTemplates(t *testing.T) {
	_, _, a := administrator(t)
	user, c := memberSession(t)
	guest := expectCreate(t, globalConfig.URL)
	input := map[string]any{"name": " Тестовые   правила ", "body": " Сообщение участнику "}
	check := func(client *httpexpect.Expect, status int) {
		client.GET(appealsPath).Expect().Status(status).Header("Cache-Control").Contains("no-store")
		client.PUT(reviewPath, 1).WithJSON(map[string]any{"action": "review", "revision": 1}).Expect().Status(status)
		client.GET(templatesPath).Expect().Status(status)
		client.POST(templatesPath).WithJSON(input).Expect().Status(status)
		client.PUT(templatePath, 1).WithQuery("revision", 1).WithJSON(input).Expect().Status(status)
		client.DELETE(templatePath, 1).WithQuery("revision", 1).Expect().Status(status)
	}
	check(guest, 401)
	guest.GET(decisionsPath).Expect().Status(401)
	guest.POST(myAppealsPath).WithJSON(map[string]any{"kind": "warn", "decisionId": 1, "message": "Обращение"}).Expect().Status(401)
	for _, role := range []string{"member", "moderator", "rude"} {
		setRole(t, user.ID, role)
		check(c, 403)
	}
	a.POST(templatesPath).WithHeader("Origin", "https://untrusted.invalid").WithJSON(input).Expect().Status(403)
	a.POST(templatesPath).WithJSON(input).Expect().Status(204)
	a.POST(templatesPath).WithJSON(map[string]string{"name": "тестовые правила", "body": "Другое"}).Expect().Status(409)
	var templates api.AdminTemplates
	a.GET(templatesPath).Expect().Status(200).JSON().Object().Decode(&templates)
	require.GreaterOrEqual(t, len(templates.Items), 6)
	item := templates.Items[len(templates.Items)-1]
	require.Equal(t, "Тестовые правила", item.Name)
	require.Equal(t, "Сообщение участнику", item.Body)
	input["body"] = "Обновлённое сообщение"
	a.PUT(templatePath, item.ID).WithQuery("revision", 1).WithJSON(input).Expect().Status(204)
	a.PUT(templatePath, item.ID).WithQuery("revision", 1).WithJSON(input).Expect().Status(409)
	a.DELETE(templatePath, item.ID).WithQuery("revision", 1).Expect().Status(409)
	a.DELETE(templatePath, item.ID).WithQuery("revision", 2).Expect().Status(204)
	a.GET(templatesPath).Expect().Status(200).Body().NotContains(item.Name)
	a.GET(journalPath).WithQuery("scope", "appeals").WithQuery("q", item.Name).Expect().Status(200).JSON().Object().Value("total").IsEqual(3)
}

func TestAdminAppealReviewAndPrivacy(t *testing.T) {
	_, cookie, a := administrator(t)
	_, otherCookie, _ := administrator(t)
	_, _, issuer := administrator(t)
	user := testUserCreateOk(t, globalConfig.URL)
	sid := testAuthLoginOk(t, globalConfig.URL, user)
	c := forumSession(t, sid)
	_, other := memberSession(t)
	before := stats(a, "today").Appeals.Value
	count := overview(a).AppealsPending.Value
	account := applyAction(issuer, adminDetails(a, user.ID).Account, "warn", nil)
	d := personal(c)[0]
	require.Equal(t, "warn", string(d.Kind))
	body := appealBody(d, "Проверьте, пожалуйста")
	other.POST(myAppealsPath).WithJSON(body).Expect().Status(409)
	c.POST(myAppealsPath).WithHeader("Origin", "https://untrusted.invalid").WithJSON(body).Expect().Status(403)
	c.POST(myAppealsPath).WithJSON(appealBody(d, "   ")).Expect().Status(400)
	request := func() *http.Request {
		return adminRequest(t, sid, "POST", myAppealsPath, fmt.Sprintf(`{"kind":"warn","decisionId":%d,"message":"Объяснение"}`, d.ID))
	}
	require.ElementsMatch(t, []int{200, 409}, concurrentRequests(t, []*http.Request{request(), request()}))
	require.Equal(t, count+1, overview(a).AppealsPending.Value)
	require.Empty(t, personal(other))
	list := appealPage(a, user.Name, "new")
	require.Equal(t, 1, list.Total)
	item := list.Items[0]
	id := item.Appeal.ID
	require.Equal(t, list, appealPage(a, "@"+user.Name, "new"))
	require.Contains(t, appealPage(a, fmt.Sprintf("№ %d", id), "new").Items, item)
	require.Equal(t, id, personal(c)[0].LatestAppeal.Value.ID)
	require.Equal(t, user.ID, item.AuthorId)
	reviewAppeal(issuer, id, 1, "uphold", "Нужен независимый пересмотр", 403)
	a.PUT(reviewPath, id).WithJSON(map[string]any{"action": "review", "revision": 1}).Expect().Status(204)
	reviewAppeal(a, id, 1, "reverse", "Устаревший ответ", 409)
	a.PUT(reviewPath, id).WithJSON(map[string]any{"action": "note", "revision": 2, "note": "Служебная заметка"}).Expect().Status(204)
	item = appealPage(a, user.Name, "reviewing").Items[0]
	require.Equal(t, "Служебная заметка", item.InternalNote)
	c.GET(decisionsPath).Expect().Status(200).Body().NotContains("Служебная заметка").NotContains("reviewer")
	a.PUT(reviewPath, id).WithJSON(map[string]any{"action": "reverse", "revision": 3, "note": "Нельзя показать"}).Expect().Status(400)
	reviewAppeal(a, id, 3, "uphold", "Оставлено в силе", 204)
	require.Equal(t, "rejected", string(personal(c)[0].LatestAppeal.Value.Status))
	require.Equal(t, count, overview(a).AppealsPending.Value)
	c.GET(notificationsPath).Expect().Status(200).Body().Contains("Оставлено в силе").NotContains("Служебная заметка")
	c.POST(myAppealsPath).WithJSON(appealBody(d, "Объяснение")).Expect().Status(409)
	second := submitAppeal(c, d, "Дополнительное обоснование")
	path := fmt.Sprintf("%s/%d", appealsPath, second.ID)
	undo := `{"action":"reverse","revision":1,"reply":"Предупреждение отменено"}`
	require.ElementsMatch(t, []int{204, 409}, concurrentRequests(t, []*http.Request{
		adminRequest(t, cookie, "PUT", path, undo), adminRequest(t, otherCookie, "PUT", path, undo),
	}))
	require.Equal(t, "reversed", string(personal(c)[0].State))
	history := adminDetails(a, user.ID).History[0]
	require.Equal(t, second.ID, history.AppealId.Value)
	require.Equal(t, "reverse", string(history.AppealResolution.Value))
	require.Equal(t, "Предупреждение отменено", history.AppealReply.Value)
	c.POST(myAppealsPath).WithJSON(body).Expect().Status(409)
	require.Equal(t, 1, appealPage(a, user.Name, "approved").Total)
	require.Equal(t, 1, appealPage(a, user.Name, "rejected").Total)
	a.GET(journalPath).WithQuery("scope", "appeals").WithQuery("q", fmt.Sprint(id)).Expect().Status(200).Body().Contains("Служебная заметка")
	after := stats(a, "today").Appeals.Value
	require.Equal(t, before.Submitted+2, after.Submitted)
	require.Equal(t, before.Reviewed+2, after.Reviewed)
	require.Equal(t, before.Approved+1, after.Approved)
	require.Equal(t, before.ReviewedSanctions+1, after.ReviewedSanctions)
	require.Equal(t, before.ReversedSanctions+1, after.ReversedSanctions)
	applyAction(a, account, "mute", map[string]any{"durationMinutes": 60})
	require.Equal(t, before.RepeatViolations, stats(a, "today").Appeals.Value.RepeatViolations)
}

func TestAdminAppealShortenAndLift(t *testing.T) {
	_, _, a := administrator(t)
	user, c := memberSession(t)
	before := stats(a, "today").Appeals.Value
	account := applyAction(a, adminDetails(a, user.ID).Account, "warn", nil)
	account = applyAction(a, account, "mute", map[string]any{"durationMinutes": 120})
	require.Equal(t, before.RepeatViolations+1, stats(a, "today").Appeals.Value.RepeatViolations)
	d := personal(c)[0]
	require.Equal(t, "mute", string(d.Kind))
	first := submitAppeal(c, d, "Прошу сократить")
	shorten := func(minutes, code int) {
		a.PUT(reviewPath, first.ID).WithJSON(map[string]any{"action": "shorten", "revision": 1, "reply": "Новый срок", "durationMinutes": minutes}).Expect().Status(code)
	}
	shorten(130, 400)
	shorten(30, 204)
	effective := adminDetails(a, user.ID).Account
	require.Equal(t, account.Mute.Value.ID, effective.Mute.Value.ID)
	require.True(t, effective.Mute.Value.ExpiresAt.Value.Before(account.Mute.Value.ExpiresAt.Value))
	require.WithinDuration(t, time.Now().Add(time.Minute*30), effective.Mute.Value.ExpiresAt.Value, time.Minute)
	d = personal(c)[0]
	require.True(t, d.OriginalExpiry.Value.After(d.ExpiresAt.Value))
	require.True(t, d.ExpiresAt.Value.Equal(d.LatestAppeal.Value.ShortenedUntil.Value))
	c.POST(postCreatePath).WithJSON(map[string]string{"category": "default", "type": "Обсуждение", "title": "Проверка", "contentMd": "Материал"}).Expect().Status(403)
	second := submitAppeal(c, d, "Дополнительные факты")
	reviewAppeal(a, second.ID, 1, "reverse", "Мут отменён", 204)
	require.False(t, adminDetails(a, user.ID).Account.Mute.IsSet())
	taggedPost(c, "default", "after-appeal")
}

func TestAdminAppealBanTicket(t *testing.T) {
	admin, _, a := administrator(t)
	user, c := memberSession(t)
	guest := expectCreate(t, globalConfig.URL)
	account := applyAction(a, adminDetails(a, user.ID).Account, "ban", map[string]any{"permanent": true, "currentPassword": admin.Password})
	require.True(t, account.Ban.IsSet())
	c.GET(decisionsPath).Expect().Status(401)
	guest.POST(authLoginPath).WithJSON(map[string]string{"login": user.Name, "password": "InvalidPassword1"}).Expect().Status(401).Body().NotContains("appeal")
	restricted := func() api.AccountRestriction {
		var res api.AccountRestriction
		r := guest.POST(authLoginPath).WithJSON(map[string]string{"login": user.Email, "password": user.Password}).Expect().Status(403)
		r.Cookies().IsEmpty()
		r.JSON().Object().Decode(&res)
		return res
	}
	ban := restricted()
	require.True(t, ban.AppealToken.IsSet())
	body := map[string]any{"token": ban.AppealToken.Value, "message": "Пересмотрите блокировку"}
	guest.POST(banAppealsPath).WithHeader("Origin", "https://untrusted.invalid").WithJSON(body).Expect().Status(403)
	var appeal api.Appeal
	result := guest.POST(banAppealsPath).WithJSON(body).Expect().Status(200)
	result.Cookies().IsEmpty()
	result.JSON().Object().Decode(&appeal)
	guest.POST(banAppealsPath).WithJSON(body).Expect().Status(409)
	guest.GET(userMePath).Expect().Status(401)
	current := restricted()
	require.False(t, current.AppealToken.IsSet())
	require.Equal(t, appeal.ID, current.Appeal.Value.ID)
	a.PUT(reviewPath, appeal.ID).WithJSON(map[string]any{"action": "shorten", "revision": 1, "reply": "Срок пересмотрен", "durationMinutes": 60}).Expect().Status(204)
	current = restricted()
	require.Equal(t, "Срок пересмотрен", current.Appeal.Value.Reply.Value)
	require.True(t, current.ExpiresAt.IsSet())
	require.True(t, current.AppealToken.IsSet())
	body = map[string]any{"token": current.AppealToken.Value, "message": "Дополнительные факты"}
	var next api.Appeal
	guest.POST(banAppealsPath).WithJSON(body).Expect().Status(200).JSON().Object().Decode(&next)
	reviewAppeal(a, next.ID, 1, "reverse", "Блокировка снята", 204)
	require.False(t, adminDetails(a, user.ID).Account.Ban.IsSet())
	c.GET(userMePath).Expect().Status(401)
	fresh := forumSession(t, testAuthLoginOk(t, globalConfig.URL, user))
	require.Equal(t, "reversed", string(personal(fresh)[0].State))
}

func TestAdminAppealReportFeedback(t *testing.T) {
	_, _, a := administrator(t)
	author, writer := memberSession(t)
	defer archiveTestActivity(t, author.ID)
	reporter, c := memberSession(t)
	_, other := memberSession(t)
	before := overview(a)
	post := taggedPost(writer, "default", "feedback")
	send := func(client *httpexpect.Expect) {
		client.PUT(reportPost, post).WithJSON(map[string]string{"reason": "Персональная жалоба"}).Expect().Status(204)
	}
	send(c)
	send(c)
	send(other)
	c.GET(unreadPath).Expect().Status(200).JSON().Object().Value("unread").IsEqual(1)
	item := nextReport(t, a, before.Pending+1)
	body := map[string]any{"action": "hide", "note": "Закрытая заметка", "publicReason": "Правило раздела", "sanction": issueWithReport(adminDetails(a, author.ID).Account, "warn")}
	a.PUT(decide, item.ID).WithJSON(body).Expect().Status(204)
	for _, client := range []*httpexpect.Expect{c, other} {
		var notices api.NotificationPage
		response := client.GET(notificationsPath).Expect().Status(200)
		response.Body().NotContains("Персональная жалоба").NotContains("Закрытая заметка").NotContains("Правило раздела").NotContains("Причина решения")
		response.JSON().Object().Decode(&notices)
		require.Equal(t, 2, notices.Unread)
		require.Equal(t, "report_received", string(notices.Notifications[1].Kind))
		require.Equal(t, "report_accepted", string(notices.Notifications[0].Kind))
		client.PUT(readPath).WithJSON(map[string]any{"id": notices.Notifications[0].ID, "through": true}).Expect().Status(204)
		client.GET(unreadPath).Expect().Status(200).JSON().Object().Value("unread").IsEqual(0)
	}
	writer.GET(decisionsPath).Expect().Status(200).Body().NotContains(reporter.Name).NotContains("Персональная жалоба").NotContains("Закрытая заметка")
	decisions := personal(writer)
	require.Len(t, decisions, 2)
	require.Equal(t, "post", string(decisions[0].Kind))
	require.Equal(t, "Правило раздела", decisions[0].Reason)
	appeal := submitAppeal(writer, decisions[0], "Не согласен со скрытием")
	adminList := appealPage(a, author.Name, "open")
	require.Equal(t, "Закрытая заметка", adminList.Items[0].PrivateReason.Value)
	reviewAppeal(a, appeal.ID, 1, "reverse", "Публикация возвращена", 204)
	c.GET("/api/posts/{id}", post).Expect().Status(200)
	require.Equal(t, "warn", string(personal(writer)[0].Kind))
	require.Equal(t, "active", string(personal(writer)[0].State))
	send(c)
	latest := nextReport(t, a, before.Pending+1)
	a.PUT(decide, latest.ID).WithJSON(map[string]string{"action": "dismiss", "note": "Внутреннее решение"}).Expect().Status(204)
	c.GET(notificationsPath).Expect().Status(200).Body().Contains("report_dismissed").NotContains("Внутреннее решение")
}

func TestAdminAppealRestoreSingleComment(t *testing.T) {
	_, _, a := administrator(t)
	user, c := memberSession(t)
	defer archiveTestActivity(t, user.ID)
	_, other := memberSession(t)
	post := taggedPost(other, "default", "parent-feedback")
	first := addReply(c, post, "Первый комментарий")
	second := addReply(c, post, "Второй комментарий")
	preview := previewBatch(a, map[string]any{"action": "hide", "targets": []any{selectItem("comment", first), selectItem("comment", second)}})
	a.PUT(batchPath).WithJSON(map[string]any{"token": preview.Token, "note": "Личное обсуждение", "publicReason": "Проверка комментариев"}).Expect().Status(200)
	cases := personal(c)
	require.Len(t, cases, 2)
	require.Empty(t, personal(other))
	decision := cases[0]
	require.Equal(t, "Проверка комментариев", decision.Reason)
	require.Equal(t, "comment", string(decision.Kind))
	appeal := submitAppeal(c, decision, "Мой ответ соответствует правилам")
	reviewAppeal(a, appeal.ID, 1, "reverse", "Восстановлено", 204)
	response := other.GET("/api/posts/{id}", post).Expect().Status(200)
	response.Body().Contains(decision.Excerpt.Value).NotContains(cases[1].Excerpt.Value)
	require.Equal(t, "active", string(personal(c)[0].State))
	require.Equal(t, "reversed", string(personal(c)[1].State))
	c.GET(notificationsPath).Expect().Status(200).Body().Contains("content_restored").NotContains("Личное обсуждение")
}

func TestAdminAppealStaleDecision(t *testing.T) {
	_, _, a := administrator(t)
	user, c := memberSession(t)
	original := applyAction(a, adminDetails(a, user.ID).Account, "mute", map[string]any{"durationMinutes": 60})
	first := submitAppeal(c, personal(c)[0], "Старое решение")
	lifted := applyAction(a, original, "unmute", map[string]any{"restrictionId": original.Mute.Value.ID})
	current := applyAction(a, lifted, "mute", map[string]any{"durationMinutes": 180})
	a.PUT(reviewPath, first.ID).WithJSON(map[string]any{"action": "shorten", "revision": 1, "durationMinutes": 15, "reply": "Сокращено"}).Expect().Status(400)
	reviewAppeal(a, first.ID, 1, "reverse", "Первое решение отменено", 204)
	require.Equal(t, current.Mute.Value.ID, adminDetails(a, user.ID).Account.Mute.Value.ID)
	require.True(t, current.Mute.Value.ExpiresAt.Value.Equal(adminDetails(a, user.ID).Account.Mute.Value.ExpiresAt.Value))
}

func TestAdminAppealTicketExpiryAndReplacement(t *testing.T) {
	admin, _, a := administrator(t)
	user, _ := memberSession(t)
	guest := expectCreate(t, globalConfig.URL)
	account := applyAction(a, adminDetails(a, user.ID).Account, "ban", map[string]any{"durationMinutes": 180})
	issue := func() map[string]any {
		var ban api.AccountRestriction
		guest.POST(authLoginPath).WithJSON(map[string]string{"login": user.Name, "password": user.Password}).Expect().Status(403).JSON().Object().Decode(&ban)
		require.True(t, ban.AppealToken.IsSet())
		return map[string]any{"token": ban.AppealToken.Value, "message": "Прошу проверить"}
	}
	expired := issue()
	_, err := accountDB(t).Exec(t.Context(), "UPDATE ban_appeal_tickets SET expires_at=now()-INTERVAL '1 minute' WHERE action_id=$1", account.Ban.Value.ID)
	require.NoError(t, err)
	guest.POST(banAppealsPath).WithJSON(expired).Expect().Status(409)
	previous := issue()
	latest := issue()
	guest.POST(banAppealsPath).WithJSON(previous).Expect().Status(409)
	lifted := applyAction(a, account, "unban", map[string]any{"restrictionId": account.Ban.Value.ID})
	applyAction(a, lifted, "ban", map[string]any{"permanent": true, "currentPassword": admin.Password})
	guest.POST(banAppealsPath).WithJSON(latest).Expect().Status(409)
	require.Zero(t, appealPage(a, user.Name, "open").Total)
	require.Zero(t, adminDetails(a, user.ID).Account.SessionCount)
}

func TestAdminAppealFeedbackForBatchDismiss(t *testing.T) {
	_, _, a := administrator(t)
	_, owner := memberSession(t)
	_, reporter := memberSession(t)
	_, other := memberSession(t)
	before := overview(a).Pending
	post := taggedPost(owner, "default", "batch-feedback")
	reporter.PUT(reportPost, post).WithJSON(map[string]string{"reason": "Первая жалоба"}).Expect().Status(204)
	other.PUT(reportPost, post).WithJSON(map[string]string{"reason": "Вторая жалоба"}).Expect().Status(204)
	r1 := nextReport(t, a, before+1)
	r2 := nextReport(t, a, before+2)
	preview := previewBatch(a, map[string]any{"action": "dismiss", "targets": []any{
		map[string]any{"kind": "report", "id": r1.ID, "revision": r1.ID},
		map[string]any{"kind": "report", "id": r2.ID, "revision": r2.ID},
	}})
	applyBatch(a, preview)
	for _, c := range []*httpexpect.Expect{reporter, other} {
		var inbox api.NotificationPage
		r := c.GET(notificationsPath).Expect().Status(200)
		r.Body().NotContains("Ручная проверка").NotContains("Первая жалоба").NotContains("Вторая жалоба")
		r.JSON().Object().Decode(&inbox)
		require.Len(t, inbox.Notifications, 2)
		require.Equal(t, "report_dismissed", string(inbox.Notifications[0].Kind))
		require.Equal(t, 0, inbox.Notifications[0].Actor.ID)
		require.False(t, inbox.Notifications[0].PostId.Set)
	}
	require.Empty(t, personal(owner))
}

func TestAdminAppealNoSelfReview(t *testing.T) {
	_, _, a := administrator(t)
	owner, _, writer := administrator(t)
	_, c := memberSession(t)
	before := overview(a)
	post := taggedPost(writer, "default", "staff-feedback")
	defer archiveTestActivity(t, owner.ID)
	c.PUT(reportPost, post).WithJSON(map[string]string{"reason": "Проверить публикацию"}).Expect().Status(204)
	pending := nextReport(t, a, before.Pending+1)
	a.PUT(decide, pending.ID).WithJSON(map[string]string{"action": "hide", "note": "Проверено", "publicReason": "Правило раздела"}).Expect().Status(204)
	appeal := submitAppeal(writer, personal(writer)[0], "Повторная проверка")
	reviewAppeal(writer, appeal.ID, 1, "reverse", "Своя апелляция", 403)
	reviewAppeal(a, appeal.ID, 1, "reverse", "Запись восстановлена", 204)
	c.GET("/api/posts/{id}", post).Expect().Status(200)
}
