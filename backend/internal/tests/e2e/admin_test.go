// SPDX-License-Identifier: MIT

package e2e

import (
	"context"
	"fmt"
	"net/http"
	"strings"
	"testing"

	api "github.com/comuniway/comuniway/backend/internal/handler/generated"
	"github.com/gavv/httpexpect/v2"
	"github.com/stretchr/testify/require"
)

const (
	adminOverview = "/api/admin/overview"
	sections      = "/api/admin/categories"
	section       = sections + "/{id}"
	reports       = "/api/admin/reports"
	decide        = reports + "/{id}/decision"
	restore       = reports + "/{id}/restore"
	reportPost    = "/api/posts/{id}/report"
)

func setRole(t *testing.T, id int, role string) {
	t.Helper()
	n, err := accountDB(t).Exec(t.Context(), "UPDATE users SET role=$1 WHERE id=$2", role, id)
	require.NoError(t, err)
	require.EqualValues(t, 1, n.RowsAffected())
	// Fixtures predate migration 24. New appointments are tested separately
	// without this row and must present an invitation.
	if role == "superAdmin" {
		_, err = accountDB(t).Exec(t.Context(), "INSERT INTO security_admin_admissions(user_id) VALUES($1) ON CONFLICT DO NOTHING", id)
		require.NoError(t, err)
	}
}

func administrator(t *testing.T) (ForumUser, *http.Cookie, *httpexpect.Expect) {
	t.Helper()
	user := testUserCreateOk(t, globalConfig.URL)
	cookie := testAuthLoginOk(t, globalConfig.URL, user)
	setRole(t, user.ID, "superAdmin")
	active, _, codes := enrollAuthenticator(t, user, cookie)
	cookie = active
	forumSession(t, cookie).POST(securityURL + "/confirm").WithJSON(map[string]string{"password": user.Password, "code": codes[0]}).Expect().Status(204)
	// Other tests must not inherit eligible reviewers from this fixture.
	db := accountDB(t)
	t.Cleanup(func() {
		_, err := db.Exec(context.WithoutCancel(t.Context()), "UPDATE users SET role='member' WHERE id=$1 AND role='superAdmin'", user.ID)
		require.NoError(t, err)
	})
	return user, cookie, confirmedSession(t, cookie)
}

func overview(client *httpexpect.Expect) api.AdminOverview {
	var data api.AdminOverview
	res := client.GET(adminOverview).Expect().Status(http.StatusOK)
	res.Header("Cache-Control").Contains("no-store")
	res.JSON().Object().Decode(&data)
	return data
}

func queuePage(client *httpexpect.Expect, queue string, page, limit int) api.AdminReportPage {
	var result api.AdminReportPage
	client.GET(reports).WithQuery("queue", queue).WithQuery("limit", limit).WithQuery("page", page).
		Expect().Status(http.StatusOK).JSON().Object().Decode(&result)
	return result
}

func adminRequest(t *testing.T, cookie *http.Cookie, method, path, body string) *http.Request {
	t.Helper()
	req, err := http.NewRequestWithContext(t.Context(), method, globalConfig.URL+path, strings.NewReader(body))
	require.NoError(t, err)
	req.AddCookie(cookie)
	req.Header.Set("Content-Type", "application/json")
	fixturePermit(t, req, cookie)
	return req
}

func TestAdminAccess(t *testing.T) {
	guest := expectCreate(t, globalConfig.URL)
	user, _, client := administrator(t)
	input := api.AdminCategoryInput{Name: "Новый раздел"}
	blocked := func(c *httpexpect.Expect, code int) {
		t.Helper()
		c.GET(adminOverview).Expect().Status(code).Header("Cache-Control").Contains("no-store")
		c.GET("/api/analytics/metrics").Expect().Status(code).Header("Cache-Control").Contains("no-store")
		for _, q := range []string{"pending", "hidden", "history"} {
			c.GET(reports).WithQuery("queue", q).Expect().Status(code)
		}
		c.POST(sections).WithJSON(input).Expect().Status(code)
		c.PUT(section, 1).WithQuery("revision", 1).WithJSON(input).Expect().Status(code)
		c.DELETE(section, 1).WithQuery("revision", 1).Expect().Status(code)
		c.PUT(sections + "/order").WithJSON(api.AdminOrder{Previous: []int{0, 1}, Ids: []int{0, 1}}).Expect().Status(code)
		c.PUT(decide, 1).WithJSON(map[string]string{"action": "hide", "note": "spam"}).Expect().Status(code)
		c.PUT(restore, 1).WithJSON(map[string]string{"note": "review"}).Expect().Status(code)
	}
	blocked(guest, http.StatusUnauthorized)
	before := overview(client)
	client.GET("/api/analytics/metrics").Expect().Status(http.StatusOK)
	client.POST(sections).WithHeader("Origin", "https://untrusted.invalid").WithJSON(input).Expect().Status(http.StatusForbidden)
	for _, role := range []string{"moderator", "member", "rude"} {
		setRole(t, user.ID, role)
		blocked(client, http.StatusForbidden)
	}
	setRole(t, user.ID, "superAdmin")
	require.Equal(t, before, overview(client))
	_, err := accountDB(t).Exec(t.Context(), "UPDATE sessions SET expires_at=now() WHERE user_id=$1", user.ID)
	require.NoError(t, err)
	blocked(client, http.StatusUnauthorized)
}

func TestAdminCategories(t *testing.T) {
	_, _, a := administrator(t)
	guest := expectCreate(t, globalConfig.URL)
	input := api.AdminCategoryInput{Name: "  Новости   сообщества  ", Description: "   Про форум  "}
	a.POST(sections).WithJSON(input).Expect().Status(http.StatusNoContent)
	for _, name := range []string{"новости сообщества", "DEFAULT", " ОБЩЕЕ   обсуждение "} {
		a.POST(sections).WithJSON(api.AdminCategoryInput{Name: name}).Expect().Status(http.StatusConflict)
	}
	for _, name := range []string{"  ", strings.Repeat("я", 81), "\u200b"} {
		a.POST(sections).WithJSON(api.AdminCategoryInput{Name: name}).Expect().Status(http.StatusBadRequest)
	}
	a.POST(sections).WithJSON(api.AdminCategoryInput{Name: "Архив", Description: strings.Repeat("а", 301)}).Expect().Status(http.StatusBadRequest)
	a.PUT(section, 0).WithQuery("revision", 1).WithJSON(input).Expect().Status(http.StatusConflict)
	a.DELETE(section, 0).WithQuery("revision", 1).Expect().Status(http.StatusConflict)
	rows := overview(a).Categories
	c := rows[len(rows)-1]
	require.Equal(t, "Новости сообщества", c.Name)
	require.Equal(t, "Про форум", c.Description)
	input = api.AdminCategoryInput{Name: "Анонсы", Description: "Обновления"}
	a.PUT(section, c.ID).WithQuery("revision", c.Revision).WithJSON(input).Expect().Status(http.StatusNoContent)
	a.PUT(section, c.ID).WithQuery("revision", c.Revision).WithJSON(input).Expect().Status(http.StatusConflict)
	a.DELETE(section, c.ID).WithQuery("revision", c.Revision).Expect().Status(http.StatusConflict)
	order := make([]int, len(rows))
	for i, r := range rows {
		order[i] = r.ID
	}
	move := func(i, j int, code int) {
		next := append([]int(nil), order...)
		next[i], next[j] = next[j], next[i]
		a.PUT(sections + "/order").WithJSON(api.AdminOrder{Previous: order, Ids: next}).Expect().Status(code)
	}
	move(0, 1, http.StatusConflict)
	duplicate := append([]int(nil), order...)
	duplicate[1] = 0
	a.PUT(sections + "/order").WithJSON(api.AdminOrder{Previous: order, Ids: duplicate}).Expect().Status(http.StatusBadRequest)
	move(1, len(rows)-1, http.StatusNoContent)
	move(1, len(rows)-1, http.StatusConflict)
	categories := guest.GET(categoriesList).Expect().Status(http.StatusOK).JSON().Array()
	categories.Value(0).Object().Value("name").IsEqual("default")
	categories.Value(1).Object().Value("name").IsEqual("Анонсы")
	categories.Value(1).Object().Value("description").IsEqual("Обновления")
	a.DELETE(section, c.ID).WithQuery("revision", c.Revision+1).Expect().Status(http.StatusNoContent)
	guest.GET(categoriesList).Expect().Status(http.StatusOK).JSON().Array().Length().IsEqual(len(rows) - 1)
	// Re-using the name must not publish an old draft to a different section.
	a.POST(sections).WithJSON(api.AdminCategoryInput{Name: input.Name}).Expect().Status(http.StatusNoContent)
	a.POST(postCreatePath).WithJSON(map[string]any{
		"categoryId": c.ID, "category": input.Name, "title": "Черновик", "type": "Обсуждение", "contentMd": "Текст поста",
	}).Expect().Status(http.StatusBadRequest)
}

func TestAdminPublicationDuringDelete(t *testing.T) {
	user, cookie, a := administrator(t)
	for i := range 5 {
		name := fmt.Sprintf("Race section %d %d", user.ID, i)
		a.POST(sections).WithJSON(api.AdminCategoryInput{Name: name}).Expect().Status(http.StatusNoContent)
		rows := overview(a).Categories
		id := rows[len(rows)-1].ID
		result := concurrentRequests(t, []*http.Request{
			adminRequest(t, cookie, "DELETE", fmt.Sprintf("%s/%d?revision=1", sections, id), ""),
			adminRequest(t, cookie, "POST", postCreatePath, fmt.Sprintf(`{"category":%q,"title":"Test post","type":"Обсуждение","contentMd":"Test content"}`, name)),
		})
		require.Contains(t, [][]int{{204, 400}, {409, 201}}, result)
	}
}

func TestAdminModeration(t *testing.T) {
	user, cookie, a := administrator(t)
	author, owner := memberSession(t)
	reporter, reader := memberSession(t)
	_, other := memberSession(t)
	guest := expectCreate(t, globalConfig.URL)
	name := "Модерация " + user.Name
	a.POST(sections).WithJSON(api.AdminCategoryInput{Name: name}).Expect().Status(http.StatusNoContent)
	initial := overview(a)
	c := initial.Categories[len(initial.Categories)-1]
	post := taggedPost(owner, name, "moderated")
	setReaction(reader, post, "favorite", true)
	setReaction(reader, post, "like", true)
	reader.POST(postCommentsPath, post).WithJSON(map[string]string{"contentMd": "Ответ"}).Expect().Status(http.StatusCreated)
	submit := func(client *httpexpect.Expect, reason string) {
		client.PUT(reportPost, post).WithJSON(map[string]string{"reason": reason}).Expect().Status(http.StatusNoContent)
	}
	pending := func(page int) api.AdminReport {
		r := queuePage(a, "pending", page+initial.Pending, 1)
		require.Len(t, r.Items, 1)
		require.Equal(t, post, r.Items[0].PostId.Value)
		return r.Items[0]
	}
	submit(reader, "Спам")
	first := pending(1)
	submit(reader, "Спам")
	require.Equal(t, first, pending(1))
	submit(reader, "Уточнение")
	updated := pending(1)
	require.NotEqual(t, first.ID, updated.ID)
	require.Equal(t, reporter.Name, updated.Reporter)
	require.Equal(t, author.Name, updated.Author)
	require.Equal(t, "Уточнение", updated.Reason)
	require.False(t, updated.Decision.Set)
	dismiss := map[string]string{"action": "dismiss", "note": "Нарушений нет"}
	a.PUT(decide, first.ID).WithJSON(dismiss).Expect().Status(http.StatusConflict)
	a.PUT(decide, updated.ID).WithJSON(map[string]string{"action": "hide", "note": "   "}).Expect().Status(http.StatusBadRequest)
	submit(other, "Подозрительная ссылка")
	second := pending(2)
	a.PUT(decide, updated.ID).WithJSON(dismiss).Expect().Status(http.StatusNoContent)
	a.PUT(decide, updated.ID).WithJSON(dismiss).Expect().Status(http.StatusConflict)
	a.PUT(restore, updated.ID).WithJSON(map[string]string{"note": "no"}).Expect().Status(http.StatusConflict)
	guest.GET("/api/posts/{id}", post).Expect().Status(http.StatusOK)
	require.Equal(t, second.ID, pending(1).ID)
	history := queuePage(a, "history", 1, 1)
	require.Len(t, history.Items, 1)
	require.Equal(t, updated.ID, history.Items[0].ID)
	require.Equal(t, api.AdminReportActionDismiss, history.Items[0].Action.Value)
	require.Equal(t, "Нарушений нет", history.Items[0].Decision.Value.Note)
	submit(reader, "Новая жалоба")
	require.NotEqual(t, updated.ID, pending(2).ID)
	concurrent := func(path, body string) {
		requests := []*http.Request{}
		for range 2 {
			requests = append(requests, adminRequest(t, cookie, "PUT", path, body))
		}
		require.ElementsMatch(t, []int{204, 409}, concurrentRequests(t, requests))
	}
	concurrent(fmt.Sprintf("%s/%d/decision", reports, second.ID), `{"action":"hide","note":"Реклама"}`)
	after := overview(a)
	require.Equal(t, initial.Pending, after.Pending)
	require.Equal(t, initial.Hidden+1, after.Hidden)
	require.Equal(t, initial.History+3, after.History)
	require.Equal(t, 1, after.Categories[len(after.Categories)-1].PostCount)
	require.Empty(t, queuePage(a, "pending", initial.Pending+1, 1).Items)
	hidden := queuePage(a, "hidden", 1, 1)
	require.Len(t, hidden.Items, 1)
	item := hidden.Items[0]
	require.Equal(t, author.ID, item.AuthorId)
	require.Equal(t, second.ID, item.ID)
	require.True(t, item.Hidden)
	require.Equal(t, "Реклама", item.Decision.Value.Note)
	require.Equal(t, user.Name, item.Decision.Value.Actor)
	require.False(t, item.Decision.Value.At.IsZero())
	require.Equal(t, "Ссылки на материалы", item.ContentMd)
	a.DELETE(section, c.ID).WithQuery("revision", 1).Expect().Status(http.StatusConflict).JSON().Object().Value("message").IsEqual("category_not_empty")
	for _, client := range []*httpexpect.Expect{guest, owner, reader, a} {
		client.GET("/api/posts/{id}", post).Expect().Status(http.StatusNotFound)
		client.GET(postCreatePath).WithQuery("category", name).WithQuery("q", "материалы").Expect().Status(http.StatusOK).JSON().Object().Value("totalCountEstimated").IsEqual(0)
	}
	reader.GET(postCreatePath).WithQuery("favorites", true).Expect().Status(http.StatusOK).JSON().Object().Value("posts").Array().IsEmpty()
	reader.GET("/api/tags").WithQuery("category", name).Expect().Status(http.StatusOK).JSON().Array().IsEmpty()
	var stats api.MyPostStatsResponse
	reader.GET("/api/user/me/post-stats").Expect().Status(http.StatusOK).JSON().Object().Decode(&stats)
	require.Equal(t, api.MyPostStatsResponse{}, stats)
	guest.GET(publicMemberPath, author.ID).Expect().Status(http.StatusOK).JSON().Object().Value("postsCount").IsEqual(0)
	guest.GET(publicMemberPath, reporter.ID).Expect().Status(http.StatusOK).JSON().Object().Value("commentsCount").IsEqual(0)
	reader.GET(commentsPath).Expect().Status(http.StatusOK).JSON().Object().Value("total").IsEqual(0)
	// Likes and replies disappear while the post is hidden. Only the private
	// notice about the hide itself remains; the staff note must not leak.
	var inbox api.NotificationPage
	owner.GET(notificationsPath).Expect().Status(http.StatusOK).JSON().Object().Decode(&inbox)
	require.Equal(t, 1, inbox.Total)
	require.Len(t, inbox.Notifications, 1)
	require.Equal(t, "content_hidden", string(inbox.Notifications[0].Kind))
	require.NotContains(t, inbox.Notifications[0].Excerpt.Value, "Реклама")
	owner.GET(unreadPath).Expect().Status(http.StatusOK).JSON().Object().Value("unread").IsEqual(1)
	reader.POST(postCommentsPath, post).WithJSON(map[string]string{"contentMd": "Недоступно"}).Expect().Status(http.StatusNotFound)
	reader.POST("/api/posts/{id}/views", post).Expect().Status(http.StatusNotFound)
	reader.PUT(reactionPath, post, "like").WithJSON(map[string]bool{"active": false}).Expect().Status(http.StatusNotFound)
	reader.PUT(reportPost, post).WithJSON(map[string]string{"reason": "report"}).Expect().Status(http.StatusNotFound)
	a.PUT(restore, second.ID).WithJSON(map[string]string{"note": " "}).Expect().Status(http.StatusBadRequest)
	concurrent(fmt.Sprintf("%s/%d/restore", reports, second.ID), `{"note":"Ошибка модерации"}`)
	require.Equal(t, initial.Hidden, overview(a).Hidden)
	for _, r := range queuePage(a, "history", 1, 2).Items {
		require.False(t, r.Hidden)
		require.Equal(t, second.ID, r.DecisionId.Value)
		require.Equal(t, api.AdminReportActionHide, r.Action.Value)
		require.Equal(t, "Ошибка модерации", r.Restore.Value.Note)
		require.Equal(t, user.Name, r.Restore.Value.Actor)
		require.False(t, r.Restore.Value.At.Before(r.Decision.Value.At))
	}
	var restored api.PostStats
	reader.GET("/api/posts/{id}", post).Expect().Status(http.StatusOK).JSON().Object().Value("postStats").Object().Decode(&restored)
	require.Equal(t, api.PostStats{CommentsCount: 1, LikesCount: 1, Favorited: true, Liked: true}, restored)
	owner.GET(notificationsPath).Expect().Status(http.StatusOK).JSON().Object().Value("total").IsEqual(4)
	submit(reader, "Новое нарушение")
	latest := pending(1)
	a.PUT(decide, latest.ID).WithJSON(map[string]string{"action": "hide", "note": "Новое решение"}).Expect().Status(http.StatusNoContent)
	a.PUT(restore, second.ID).WithJSON(map[string]string{"note": "Старый запрос"}).Expect().Status(http.StatusConflict)
	a.PUT(restore, latest.ID).WithJSON(map[string]string{"note": "Всё в порядке"}).Expect().Status(http.StatusNoContent)
}
