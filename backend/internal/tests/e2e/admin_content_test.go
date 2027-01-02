// SPDX-License-Identifier: MIT

package e2e

import (
	"encoding/json"
	"fmt"
	"net/http"
	"testing"

	api "github.com/comuniway/comuniway/backend/internal/handler/generated"
	"github.com/gavv/httpexpect/v2"
	"github.com/stretchr/testify/require"
)

const (
	reportComment = "/api/comments/{id}/report"
	reportProfile = publicMemberPath + "/report"
	managePosts   = "/api/admin/posts"
	editPost      = managePosts + "/{id}"
	journalPath   = "/api/admin/journal"
)

func nextReport(t *testing.T, a *httpexpect.Expect, position int) api.AdminReport {
	t.Helper()
	r := queuePage(a, "pending", position, 1)
	require.Len(t, r.Items, 1)
	return r.Items[0]
}

func issueWithReport(u api.AdminUser, kind string) map[string]any {
	b := actionBody(u, kind, map[string]any{"authorId": u.ID})
	if kind == "mute" || kind == "ban" {
		b["durationMinutes"] = 60
	}
	return b
}

func journalFor(a *httpexpect.Expect, scope, query string) api.AdminJournalPage {
	var entries api.AdminJournalPage
	a.GET(journalPath).WithQuery("scope", scope).WithQuery("q", query).Expect().Status(200).JSON().Object().Decode(&entries)
	return entries
}

func TestAdminContentAccess(t *testing.T) {
	guest := expectCreate(t, globalConfig.URL)
	user, m := memberSession(t)
	_, _, a := administrator(t)
	b := map[string]any{"action": "pin", "revision": 1, "note": "Тема недели"}
	reason := map[string]string{"reason": "Спам"}
	for _, path := range []string{reportComment, reportProfile} {
		guest.PUT(path, 1).WithJSON(reason).Expect().Status(401)
		m.PUT(path, 1).WithHeader("Origin", "https://untrusted.invalid").WithJSON(reason).Expect().Status(403)
		m.PUT(path, 2147483647).WithJSON(reason).Expect().Status(404)
		m.PUT(path, 1).WithJSON(map[string]string{"reason": "   "}).Expect().Status(400)
	}
	m.PUT(reportProfile, user.ID).WithJSON(reason).Expect().Status(400)
	for _, test := range []struct {
		client *httpexpect.Expect
		status int
		role   string
	}{{guest, 401, ""}, {m, 403, "member"}, {m, 403, "moderator"}} {
		if test.role != "" {
			setRole(t, user.ID, test.role)
		}
		for _, path := range []string{managePosts, journalPath} {
			test.client.GET(path).Expect().Status(test.status).Header("Cache-Control").Contains("no-store")
		}
		test.client.PUT(editPost, 1).WithJSON(b).Expect().Status(test.status).Header("Cache-Control").Contains("no-store")
	}
	a.PUT(editPost, 1).WithHeader("Origin", "https://untrusted.invalid").WithJSON(b).Expect().Status(403)
	a.GET(journalPath).Expect().Status(200).Header("Cache-Control").Contains("no-store")
	a.GET(managePosts).Expect().Status(200).Header("Cache-Control").Contains("no-store")
}

func TestAdminContentComment(t *testing.T) {
	admin, cookie, a := administrator(t)
	owner, writer := memberSession(t)
	author, client := memberSession(t)
	_, other := memberSession(t)
	guest := expectCreate(t, globalConfig.URL)
	post := taggedPost(writer, "default", "comment-review")
	comment := func(c *httpexpect.Expect, parent int, body string) int {
		return int(c.POST(postCommentsPath, post).WithJSON(map[string]any{"parentCommentId": parent, "contentMd": body}).Expect().Status(201).JSON().Object().Value("id").Number().Raw())
	}
	first := comment(writer, 0, "Первый вопрос")
	id := comment(client, first, "Текст скрытого комментария")
	comment(other, id, "Ответ останется")
	old := overview(a)
	submit := func(c *httpexpect.Expect, msg string, code int) {
		c.PUT(reportComment, id).WithJSON(map[string]string{"reason": msg}).Expect().Status(code)
	}
	submit(client, "Своё", 404)
	submit(writer, "Спам", 204)
	r := nextReport(t, a, old.Pending+1)
	require.Equal(t, "comment", string(r.Kind))
	require.Equal(t, id, r.CommentId.Value)
	require.Equal(t, post, r.PostId.Value)
	require.Equal(t, "Первый вопрос", r.ParentContent.Value)
	require.Equal(t, author.ID, r.AuthorId)
	comments := func(visibility string) api.AdminPostPage {
		var page api.AdminPostPage
		a.GET(managePosts).WithQuery("kind", "comment").WithQuery("visibility", visibility).
			WithQuery("q", author.Name).Expect().Status(200).JSON().Object().Decode(&page)
		return page
	}
	review := comments("review")
	require.Len(t, review.Items, 1)
	require.Equal(t, 1, review.Review.Value)
	require.Equal(t, post, review.Items[0].ID)
	require.Equal(t, id, review.Items[0].CommentId.Value)
	require.Equal(t, r.ID, review.Items[0].ReportId.Value)
	require.Equal(t, "Спам", review.Items[0].ReportReason.Value)
	require.Equal(t, "Текст скрытого комментария", review.Items[0].Excerpt.Value)
	submit(writer, "Спам", 204)
	require.Equal(t, r, nextReport(t, a, old.Pending+1))
	submit(writer, "Другое", 204)
	submit(other, "Подтверждаю", 204)
	r2 := nextReport(t, a, old.Pending+1)
	r3 := nextReport(t, a, old.Pending+2)
	require.NotEqual(t, r.ID, r2.ID)
	require.Equal(t, 0, adminDetails(a, owner.ID).Account.PendingReports)
	account := adminDetails(a, author.ID).Account
	require.Equal(t, 2, account.PendingReports)
	body := map[string]any{"action": "hide", "note": "Внутреннее обсуждение", "sanction": issueWithReport(account, "warn")}
	a.PUT(decide, r.ID).WithJSON(body).Expect().Status(409)
	require.Empty(t, adminDetails(a, author.ID).History)
	payload, err := json.Marshal(body)
	require.NoError(t, err)
	var requests []*http.Request
	for _, rid := range []int{r2.ID, r3.ID} {
		requests = append(requests, adminRequest(t, cookie, "PUT", fmt.Sprintf("%s/%d/decision", reports, rid), string(payload)))
	}
	require.ElementsMatch(t, []int{204, 409}, concurrentRequests(t, requests))
	now := overview(a)
	require.Equal(t, old.Pending, now.Pending)
	require.Equal(t, old.Hidden+1, now.Hidden)
	require.Equal(t, old.History+2, now.History)
	details := adminDetails(a, author.ID)
	require.Len(t, details.History, 1)
	require.Equal(t, 2, details.Account.ReviewedReports)
	hidden := queuePage(a, "hidden", 1, 1).Items[0]
	require.Equal(t, id, hidden.CommentId.Value)
	require.Equal(t, api.AdminReportSanctionWarn, hidden.Sanction.Value)
	require.True(t, hidden.Hidden)
	require.Contains(t, []int{r2.ID, r3.ID}, hidden.ID)
	entries := journalFor(a, "reports", admin.Name)
	require.Equal(t, 1, entries.Total)
	require.Equal(t, id, entries.Items[0].TargetId.Value)
	require.Equal(t, "Внутреннее обсуждение", entries.Items[0].Note)
	actions := journalFor(a, "accounts", admin.Name)
	require.Equal(t, 1, actions.Total)
	require.Equal(t, hidden.ID, actions.Items[0].ReportId.Value)
	for _, c := range []*httpexpect.Expect{guest, client, writer, other, a} {
		resp := c.GET("/api/posts/{id}", post).Expect().Status(200)
		resp.Body().NotContains("Текст скрытого комментария").Contains("Ответ останется")
		resp.JSON().Object().Value("postStats").Object().Value("commentsCount").IsEqual(2)
	}
	guest.GET(publicMemberPath, author.ID).Expect().Status(200).JSON().Object().Value("commentsCount").IsEqual(0)
	client.GET(commentsPath).Expect().Status(200).JSON().Object().Value("total").IsEqual(0)
	writer.GET(notificationsPath).Expect().Status(200).Body().NotContains("Текст скрытого комментария")
	client.GET(notificationsPath).Expect().Status(200).Body().Contains("Причина решения").NotContains("Внутреннее обсуждение")
	other.POST(postCommentsPath, post).WithJSON(map[string]any{"contentMd": "Ответ на скрытое", "parentCommentId": id}).Expect().Status(404)
	submit(other, "Снова", 404)
	require.Equal(t, 1, comments("hidden").Total)
	empty := comments("review")
	require.Empty(t, empty.Items)
	require.Zero(t, empty.Total)
	require.Equal(t, 1, empty.Hidden.Value)
	restoreNote := map[string]string{"note": "Восстановлено"}
	a.PUT(restore, hidden.ID).WithJSON(restoreNote).Expect().Status(204)
	a.PUT(restore, hidden.ID).WithJSON(restoreNote).Expect().Status(409)
	guest.GET("/api/posts/{id}", post).Expect().Status(200).JSON().Object().Value("postStats").Object().Value("commentsCount").IsEqual(3)
	require.Equal(t, 2, journalFor(a, "reports", admin.Name).Total)
	require.Equal(t, 1, adminDetails(a, author.ID).Total)
	submit(other, "Новая жалоба", 204)
	newer := nextReport(t, a, old.Pending+1)
	other.PUT(reportPost, post).WithJSON(map[string]string{"reason": "Нарушение"}).Expect().Status(204)
	parent := nextReport(t, a, old.Pending+2)
	for _, rid := range []int{parent.ID, newer.ID} {
		a.PUT(decide, rid).WithJSON(map[string]string{"action": "hide", "note": "Повторно"}).Expect().Status(204)
	}
	a.PUT(restore, hidden.ID).WithJSON(restoreNote).Expect().Status(409)
	a.PUT(restore, newer.ID).WithJSON(restoreNote).Expect().Status(204)
	guest.GET("/api/posts/{id}", post).Expect().Status(404)
	a.PUT(restore, parent.ID).WithJSON(restoreNote).Expect().Status(204)
	guest.GET("/api/posts/{id}", post).Expect().Status(200).Body().Contains("Текст скрытого комментария")
	// Restoring a post first must leave a separately hidden comment hidden.
	submit(writer, "Ещё одна жалоба", 204)
	commentOnly := nextReport(t, a, old.Pending+1)
	a.PUT(decide, commentOnly.ID).WithJSON(map[string]string{"action": "hide", "note": "Комментарий"}).Expect().Status(204)
	other.PUT(reportPost, post).WithJSON(map[string]string{"reason": "На пост"}).Expect().Status(204)
	postOnly := nextReport(t, a, old.Pending+1)
	a.PUT(decide, postOnly.ID).WithJSON(map[string]string{"action": "hide", "note": "Пост"}).Expect().Status(204)
	a.PUT(restore, postOnly.ID).WithJSON(restoreNote).Expect().Status(204)
	guest.GET("/api/posts/{id}", post).Expect().Status(200).Body().NotContains("Текст скрытого комментария").Contains("Ответ останется")
	a.PUT(restore, commentOnly.ID).WithJSON(restoreNote).Expect().Status(204)
}

func TestAdminContentProfile(t *testing.T) {
	admin, _, a := administrator(t)
	user, c := memberSession(t)
	reporter, r := memberSession(t)
	update := func(description string) {
		c.PUT(profilePath).WithJSON(&api.ProfileUpdateRequest{DisplayName: "Автор профиля", Description: description, Website: "https://example.com/"}).Expect().Status(200)
	}
	submit := func(id int) api.AdminReport {
		position := overview(a).Pending + 1
		r.PUT(reportProfile, id).WithJSON(map[string]string{"reason": "Ссылка на спам"}).Expect().Status(204)
		return nextReport(t, a, position)
	}
	update("Старое описание")
	first := submit(user.ID)
	require.Equal(t, "profile", string(first.Kind))
	require.False(t, first.CommentId.Set || first.PostId.Set)
	require.Contains(t, first.ContentMd, "Старое описание")
	require.NotContains(t, first.ContentMd, user.Email)
	update("Новое описание")
	index := overview(a).Pending
	require.Equal(t, first, nextReport(t, a, index))
	r.PUT(reportProfile, user.ID).WithJSON(map[string]string{"reason": "Ссылка на спам"}).Expect().Status(204)
	current := nextReport(t, a, index)
	require.NotEqual(t, first.ID, current.ID)
	require.Contains(t, current.ContentMd, "Новое описание")
	account := adminDetails(a, user.ID).Account
	act := func(reportID int, action string, subject api.AdminUser, kind string, code int) {
		b := map[string]any{"action": action, "note": "Заметка проверяющего", "sanction": issueWithReport(subject, kind)}
		a.PUT(decide, reportID).WithJSON(b).Expect().Status(code)
	}
	act(first.ID, "resolve", account, "ban", 409)
	act(current.ID, "dismiss", account, "ban", 400)
	act(current.ID, "hide", account, "ban", 400)
	act(current.ID, "resolve", adminDetails(a, reporter.ID).Account, "ban", 409)
	c.GET(userMePath).Expect().Status(200)
	require.Zero(t, adminDetails(a, user.ID).Total)
	require.Zero(t, adminDetails(a, reporter.ID).Total)
	newer := applyAction(a, account, "warn", nil)
	act(current.ID, "resolve", account, "ban", 409)
	require.Equal(t, current, nextReport(t, a, index))
	act(current.ID, "resolve", newer, "mute", 204)
	c.POST(postCreatePath).WithJSON(map[string]string{"category": "default", "type": "Вопрос", "title": "Вопрос", "contentMd": "Текст"}).Expect().Status(403)
	history := queuePage(a, "history", 1, 1).Items[0]
	require.Equal(t, current.ID, history.ID)
	require.Equal(t, "resolve", string(history.Action.Value))
	require.Equal(t, "mute", string(history.Sanction.Value))
	require.False(t, history.Hidden)
	c.GET(notificationsPath).Expect().Status(200).Body().NotContains("Заметка проверяющего")
	last := submit(user.ID)
	act(last.ID, "resolve", adminDetails(a, user.ID).Account, "ban", 204)
	c.GET(userMePath).Expect().Status(401)
	require.Zero(t, adminDetails(a, user.ID).Account.SessionCount)
	protected, _, _ := administrator(t)
	for _, id := range []int{admin.ID, protected.ID} {
		item := submit(id)
		target := adminDetails(a, id).Account
		target.Role = "member"
		act(item.ID, "resolve", target, "warn", 403)
		require.Empty(t, adminDetails(a, id).History)
		a.PUT(decide, item.ID).WithJSON(map[string]string{"action": "dismiss", "note": "Отклонено"}).Expect().Status(204)
	}
}

func TestAdminContentPosts(t *testing.T) {
	admin, cookie, a := administrator(t)
	user, c := memberSession(t)
	_, r := memberSession(t)
	name := "Перенос " + admin.Name
	a.POST(sections).WithJSON(api.AdminCategoryInput{Name: name}).Expect().Status(204)
	list := overview(a).Categories
	sectionID := list[len(list)-1].ID
	tag := fmt.Sprintf("pinned-%d", user.ID)
	older := taggedPost(c, "default", tag)
	newer := taggedPost(c, "default", tag)
	filter := func(category int, state string) api.AdminPostPage {
		var page api.AdminPostPage
		q := a.GET(managePosts).WithQuery("q", user.Name).WithQuery("categoryId", category)
		if state != "" {
			q = q.WithQuery("state", state)
		}
		q.Expect().Status(200).JSON().Object().Decode(&page)
		return page
	}
	initial := filter(0, "")
	require.Equal(t, 2, initial.Total)
	require.Equal(t, newer, initial.Items[0].ID)
	require.Equal(t, older, initial.Items[1].ID)
	var sorted api.AdminPostPage
	a.GET(managePosts).WithQuery("q", tag).WithQuery("oldest", true).WithQuery("limit", 1).
		WithQuery("visibility", "published").Expect().Status(200).JSON().Object().Decode(&sorted)
	require.Equal(t, 2, sorted.Published.Value)
	require.Len(t, sorted.Items, 1)
	require.Equal(t, older, sorted.Items[0].ID)
	require.Contains(t, sorted.Items[0].Tags, tag)
	revision := initial.Items[1].Revision
	edit := func(action string, rev, category, status int) {
		b := map[string]any{"action": action, "note": "Согласно правилам", "revision": rev}
		if category >= 0 {
			b["categoryId"] = category
		}
		a.PUT(editPost, older).WithJSON(b).Expect().Status(status)
	}
	edit("move", revision, -1, 400)
	edit("move", revision, 0, 400)
	edit("move", revision, 2147483647, 409)
	edit("lock", revision, 0, 400)
	data, err := json.Marshal(map[string]any{"action": "pin", "note": "Важное", "revision": revision})
	require.NoError(t, err)
	requests := []*http.Request{}
	for range 2 {
		requests = append(requests, adminRequest(t, cookie, "PUT", fmt.Sprintf("%s/%d", managePosts, older), string(data)))
	}
	require.ElementsMatch(t, []int{204, 409}, concurrentRequests(t, requests))
	edit("lock", revision, -1, 409)
	revision++
	edit("pin", revision, -1, 409)
	pinned := filter(0, "pinned")
	require.Equal(t, 1, pinned.Total)
	require.Equal(t, older, pinned.Items[0].ID)
	require.True(t, pinned.Items[0].Pinned)
	feed := func(filter string, value any) api.PostListResponse {
		q := r.GET(postCreatePath).WithQuery("tags", tag).WithQuery("limit", 1)
		if filter != "" {
			q = q.WithQuery(filter, value)
		}
		var data api.PostListResponse
		q.Expect().Status(200).JSON().Object().Decode(&data)
		return data
	}
	start := feed("", 0)
	require.Len(t, start.Posts, 1)
	require.Equal(t, older, start.Posts[0].ID)
	require.True(t, start.Posts[0].Pinned.Value)
	require.True(t, start.HaveNext && !start.HavePrev)
	more := feed("before", older)
	require.Len(t, more.Posts, 1)
	require.Equal(t, newer, more.Posts[0].ID)
	require.True(t, more.HavePrev && !more.HaveNext)
	require.Equal(t, start, feed("after", newer))
	require.Equal(t, more, feed("page", 2))
	// Pinning only changes the public newest-first order.
	require.Equal(t, older, feed("sortBy", "newest").Posts[0].ID)
	require.Equal(t, older, feed("category", "default").Posts[0].ID)
	require.Equal(t, newer, feed("authorId", user.ID).Posts[0].ID)
	setReaction(r, older, "favorite", true)
	setReaction(r, newer, "favorite", true)
	setReaction(r, newer, "like", true)
	require.Equal(t, newer, feed("favorites", true).Posts[0].ID)
	require.Equal(t, newer, feed("sortBy", "popular").Posts[0].ID)
	edit("move", revision, sectionID, 204)
	revision++
	require.Equal(t, 0, filter(0, "pinned").Total)
	require.Equal(t, 1, filter(sectionID, "pinned").Total)
	require.Equal(t, older, feed("category", name).Posts[0].ID)
	require.Equal(t, newer, feed("category", "default").Posts[0].ID)
	a.DELETE(section, sectionID).WithQuery("revision", 1).Expect().Status(409)
	edit("lock", revision, -1, 204)
	revision++
	require.Equal(t, 1, filter(sectionID, "locked").Total)
	for _, client := range []*httpexpect.Expect{c, r, a} {
		client.GET("/api/posts/{id}", older).Expect().Status(200).JSON().Object().Value("locked").IsEqual(true)
		client.POST(postCommentsPath, older).WithJSON(map[string]string{"contentMd": "Попытка"}).Expect().Status(409).JSON().Object().Value("message").IsEqual("discussion_closed")
	}
	first := overview(a).Pending + 1
	r.PUT(reportPost, older).WithJSON(map[string]string{"reason": "Обращение"}).Expect().Status(204)
	item := nextReport(t, a, first)
	a.PUT(decide, item.ID).WithJSON(map[string]any{"action": "resolve", "note": "Обращение рассмотрено", "sanction": issueWithReport(adminDetails(a, user.ID).Account, "warn")}).Expect().Status(204)
	require.Equal(t, 1, adminDetails(a, user.ID).Total)
	edit("unlock", revision, -1, 204)
	revision++
	r.POST(postCommentsPath, older).WithJSON(map[string]string{"contentMd": "Обсуждение продолжается"}).Expect().Status(201)
	edit("move", revision, 0, 204)
	revision++
	a.DELETE(section, sectionID).WithQuery("revision", 1).Expect().Status(204)
	edit("unpin", revision, -1, 204)
	require.Equal(t, newer, feed("", 0).Posts[0].ID)
	require.Equal(t, 0, filter(0, "pinned").Total)
	entries := journalFor(a, "posts", admin.Name)
	require.Equal(t, 6, entries.Total)
	require.Equal(t, "unpin", string(entries.Items[0].Action))
	require.Equal(t, "move", string(entries.Items[1].Action))
	require.Contains(t, entries.Items[1].Label, name)
	require.Equal(t, 2, journalFor(a, "categories", admin.Name).Total)
	a.GET(journalPath).WithQuery("scope", "posts").WithQuery("q", admin.Name).WithQuery("page", 100).Expect().Status(200).JSON().Object().Value("total").IsEqual(6)
	a.GET(managePosts).WithQuery("q", user.Name).WithQuery("page", 100).Expect().Status(200).JSON().Object().Value("total").IsEqual(2)
}
