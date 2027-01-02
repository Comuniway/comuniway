// SPDX-License-Identifier: MIT

package e2e

import (
	"net/http"
	"strings"
	"testing"

	api "github.com/comuniway/comuniway/backend/internal/handler/generated"
	"github.com/comuniway/comuniway/backend/internal/repository"
	"github.com/gavv/httpexpect/v2"
	"github.com/stretchr/testify/require"
)

const (
	publicMemberPath  = "/api/members/{id}"
	profilePath       = "/api/user/me/profile"
	commentsPath      = "/api/user/me/comments"
	notificationsPath = "/api/user/me/notifications"
	readPath          = notificationsPath + "/read"
	unreadPath        = notificationsPath + "/unread"
)

func memberSession(t *testing.T) (ForumUser, *httpexpect.Expect) {
	t.Helper()
	user := testUserCreateOk(t, globalConfig.URL)
	cookie := testAuthLoginOk(t, globalConfig.URL, user)
	return user, forumSession(t, cookie)
}

func TestForumProfile(t *testing.T) {
	guest := expectCreate(t, globalConfig.URL)
	user, owner := memberSession(t)
	_, other := memberSession(t)
	guest.GET(publicMemberPath, 2147483647).Expect().Status(http.StatusNotFound)
	guest.GET(publicMemberPath, 0).Expect().Status(http.StatusBadRequest)
	before := guest.GET(publicMemberPath, user.ID).Expect().Status(http.StatusOK).JSON().Object()
	before.NotContainsKey("email").NotContainsKey("lastActivity").NotContainsKey("favoritesCount")
	before.Value("author").Object().NotContainsKey("email").Value("role").IsEqual("member")
	before.Value("postsCount").IsEqual(0)
	before.Value("commentsCount").IsEqual(0)

	other.GET("/api/user/{id}", user.ID).Expect().Status(http.StatusForbidden)
	other.POST("/api/user/{id}", user.ID).WithJSON(map[string]string{
		"name": "other", "email": "other@example.com", "password": "other-test-password",
	}).Expect().Status(http.StatusForbidden)
	owner.GET("/api/user/me").Expect().Status(http.StatusOK).JSON().Object().Value("email").IsEqual(user.Email)

	photo := owner.POST("/api/media").WithMultipart().WithFile("content", "./img/cat_and_snake.png").
		Expect().Status(http.StatusOK).JSON().Object().Value("url").String().Raw()
	display := "Автор " + user.Name
	body := map[string]string{
		"displayName": "  " + display + "  ", "description": "  О себе  ", "website": "https://example.com/", "city": "Город",
		"country": "Страна", "avatarUrl": photo, "bannerUrl": photo,
	}
	guest.PUT(profilePath).WithJSON(body).Expect().Status(http.StatusUnauthorized)
	for key, value := range map[string]string{"displayName": "  ", "description": strings.Repeat("я", 501), "website": "data:,text", "avatarUrl": "https://example.com/photo.png", "bannerUrl": photo + ".gif"} {
		saved := body[key]
		body[key] = value
		owner.PUT(profilePath).WithJSON(body).Expect().Status(http.StatusBadRequest)
		body[key] = saved
	}
	owner.PUT(profilePath).WithJSON(body).Expect().Status(http.StatusOK).JSON().Object().Value("description").IsEqual("О себе")
	owner.GET("/api/user/me").Expect().Status(http.StatusOK).JSON().Object().Value("displayName").IsEqual(display)
	profile := guest.GET(publicMemberPath, user.ID).Expect().Status(http.StatusOK).JSON().Object()
	profile.Value("author").Object().Value("avatarUrl").IsEqual(photo)
	profile.Value("author").Object().Value("username").IsEqual(user.Name)
	profile.Value("bannerUrl").IsEqual(photo)
	profile.Value("website").IsEqual(body["website"])
	profile.Value("city").IsEqual(body["city"])
	profile.Value("country").IsEqual(body["country"])
	profile.ContainsKey("updatedAt")
	page := guest.GET("/api/members").WithQuery("q", strings.ToLower(display)).WithQuery("sortBy", "active").
		WithQuery("limit", 1).Expect().Status(http.StatusOK).JSON().Object()
	page.Value("total").IsEqual(1)
	page.Value("members").Array().Value(0).Object().NotContainsKey("email").Value("author").Object().Value("id").IsEqual(user.ID)
	guest.GET("/api/members").WithQuery("q", user.Email).Expect().Status(http.StatusOK).JSON().Object().Value("total").IsEqual(0)

	postID := taggedPost(owner, "default", "profile")
	setReaction(other, postID, "like", true)
	owner.POST(postCommentsPath, postID).WithJSON(map[string]string{"contentMd": "Комментарий"}).Expect().Status(http.StatusCreated)
	var member api.MemberProfile
	guest.GET(publicMemberPath, user.ID).Expect().Status(http.StatusOK).JSON().Object().Decode(&member)
	require.Equal(t, 1, member.PostsCount)
	require.Equal(t, 1, member.CommentsCount)
	require.Equal(t, 1, member.LikesReceived)
	require.Equal(t, 2, member.Contributions)
	require.True(t, member.LastActivity.IsSet())
	require.Len(t, member.Achievements, 3)
	for _, badge := range member.Achievements {
		require.True(t, badge.Earned)
	}
	for _, key := range []string{"description", "website", "country", "city", "avatarUrl", "bannerUrl"} {
		body[key] = ""
	}
	owner.PUT(profilePath).WithJSON(body).Expect().Status(http.StatusOK).JSON().Object().Value("author").Object().NotContainsKey("avatarUrl")
}

func TestActivityAndReadState(t *testing.T) {
	guest := expectCreate(t, globalConfig.URL)
	_, owner := memberSession(t)
	_, reader := memberSession(t)
	_, another := memberSession(t)
	for _, path := range []string{commentsPath, notificationsPath, unreadPath} {
		guest.GET(path).Expect().Status(http.StatusUnauthorized)
	}
	for _, path := range []string{commentsPath, notificationsPath, "/api/members"} {
		owner.GET(path).WithQuery("limit", 101).Expect().Status(http.StatusBadRequest)
		owner.GET(path).WithQuery("page", 0).Expect().Status(http.StatusBadRequest)
	}
	guest.PUT(readPath).WithJSON(map[string]int{"id": 1}).Expect().Status(http.StatusUnauthorized)
	postID := taggedPost(owner, "default", "notify")
	otherPost := taggedPost(another, "default", "other")
	unread := func(client *httpexpect.Expect, count int) {
		t.Helper()
		res := client.GET(unreadPath).Expect().Status(http.StatusOK)
		res.Header("Cache-Control").Contains("no-store")
		res.JSON().Object().Value("unread").IsEqual(count)
	}
	notifications := func(client *httpexpect.Expect) api.NotificationPage {
		t.Helper()
		var page api.NotificationPage
		res := client.GET(notificationsPath).Expect().Status(http.StatusOK)
		res.Header("Cache-Control").Contains("no-store")
		res.JSON().Object().Decode(&page)
		return page
	}
	comment := func(client *httpexpect.Expect, postID, parentID int, content string) int {
		t.Helper()
		return int(client.POST(postCommentsPath, postID).WithJSON(map[string]any{
			"contentMd": content, "parentCommentId": parentID,
		}).Expect().Status(http.StatusCreated).JSON().Object().Value("id").Number().Raw())
	}
	unread(owner, 0)
	setReaction(owner, postID, "like", true)
	setReaction(reader, postID, "favorite", true)
	original := comment(owner, postID, 0, "Свой комментарий")
	unread(owner, 0)
	for range 2 {
		setReaction(reader, postID, "like", true)
	}
	unread(owner, 1)
	first := notifications(owner)
	require.Len(t, first.Notifications, 1)
	require.Equal(t, "like", string(first.Notifications[0].Kind))
	unread(reader, 0)
	reader.PUT(readPath).WithJSON(map[string]int{"id": first.Notifications[0].ID}).Expect().Status(http.StatusNoContent)
	unread(owner, 1)
	setReaction(reader, postID, "like", false)
	unread(owner, 0)
	require.Empty(t, notifications(owner).Notifications)
	reader.POST(postCommentsPath, otherPost).WithJSON(map[string]any{
		"contentMd": "Не из этой темы", "parentCommentId": original,
	}).Expect().Status(http.StatusNotFound)
	reader.POST(postCommentsPath, 2147483647).WithJSON(map[string]any{"contentMd": "Несуществующий пост"}).Expect().Status(http.StatusNotFound)
	reader.POST(postCommentsPath, postID).WithJSON(map[string]string{"contentMd": "  "}).Expect().Status(http.StatusBadRequest)
	answer := comment(reader, postID, original, "Первый ответ")
	unread(owner, 1)
	reply := notifications(owner).Notifications[0]
	require.Equal(t, "reply", string(reply.Kind))
	require.Equal(t, answer, reply.CommentId.Value)
	require.Equal(t, postID, reply.PostId.Or(0))
	comment(another, postID, answer, "Ещё ответ")
	unread(owner, 2)
	unread(reader, 1)
	unread(another, 0)
	require.Equal(t, "reply", string(notifications(reader).Notifications[0].Kind))
	require.Equal(t, "comment", string(notifications(owner).Notifications[0].Kind))
	owner.PUT(readPath).WithJSON(map[string]any{"id": reply.ID, "through": true}).Expect().Status(http.StatusNoContent)
	unread(owner, 1)
	items := notifications(owner)
	require.True(t, items.Notifications[1].Read)
	require.False(t, items.Notifications[0].Read)
	for range 2 {
		owner.PUT(readPath).WithJSON(map[string]int{"id": items.Notifications[0].ID}).Expect().Status(http.StatusNoContent)
	}
	unread(owner, 0)
	unread(reader, 1)
	owner.GET(notificationsPath).WithQuery("page", 2).WithQuery("limit", 1).Expect().Status(http.StatusOK).
		JSON().Object().Value("notifications").Array().Value(0).Object().Value("id").IsEqual(reply.ID)

	latest := comment(reader, postID, 0, "Второй комментарий")
	for number, expected := range []int{latest, answer} {
		res := reader.GET(commentsPath).WithQuery("limit", 1).WithQuery("page", number+1).Expect().Status(http.StatusOK)
		res.Header("Cache-Control").Contains("no-store")
		page := res.JSON().Object()
		page.Value("total").IsEqual(2)
		item := page.Value("comments").Array().Value(0).Object()
		item.Value("id").IsEqual(expected)
		item.Value("postId").IsEqual(postID)
		item.Value("commentsCount").IsEqual(4)
	}
	reader.GET(commentsPath).WithQuery("page", 3).WithQuery("limit", 1).Expect().Status(http.StatusOK).
		JSON().Object().Value("comments").Array().IsEmpty()
	owner.GET(commentsPath).Expect().Status(http.StatusOK).JSON().Object().Value("total").IsEqual(1)
}

func TestAuthorSearchViewsReports(t *testing.T) {
	guest := expectCreate(t, globalConfig.URL)
	author, owner := memberSession(t)
	user, reader := memberSession(t)
	pool, err := repository.PgPool(getTestDSN())
	require.NoError(t, err)
	_, err = pool.Exec(t.Context(), "UPDATE users SET role='moderator' WHERE id=$1", author.ID)
	require.NoError(t, err)
	postID := taggedPost(owner, "default", "scoped-tag")
	taggedPost(reader, "default", "scoped-tag")
	owner.POST(postCreatePath).WithJSON(map[string]any{
		"category": "Программирование", "title": "Текст по Go", "contentMd": "Пример кода", "type": "Гайд", "tags": []string{"guide-tag"},
	}).Expect().Status(http.StatusCreated)
	for _, q := range []string{"Подборка", "ссылки НА", "ScOpEd-TaG"} {
		page := guest.GET(postCreatePath).WithQuery("q", q).WithQuery("authorId", author.ID).
			Expect().Status(http.StatusOK).JSON().Object()
		page.Value("totalCountEstimated").IsEqual(1)
		post := page.Value("posts").Array().Value(0).Object()
		post.Value("id").IsEqual(postID)
		post.Value("author").Object().Value("role").IsEqual("moderator")
	}
	guest.GET(postCreatePath).WithQuery("q", "%").WithQuery("authorId", author.ID).
		Expect().Status(http.StatusOK).JSON().Object().Value("posts").Array().IsEmpty()
	guest.GET("/api/tags").WithQuery("type", "Гайд").WithQuery("q", "код").WithQuery("authorId", author.ID).
		Expect().Status(http.StatusOK).JSON().Array().ContainsOnly(map[string]any{"name": "guide-tag", "postCount": 1})
	guest.GET(postCreatePath).WithQuery("authorId", 0).Expect().Status(http.StatusBadRequest)
	guest.GET(postCreatePath).WithQuery("q", strings.Repeat("x", 101)).Expect().Status(http.StatusBadRequest)
	guest.GET("/api/posts/{id}", 2147483647).Expect().Status(http.StatusNotFound)
	const views = "/api/posts/{id}/views"
	const report = "/api/posts/{id}/report"
	guest.POST(views, 2147483647).Expect().Status(http.StatusNotFound)
	for range 2 {
		guest.GET("/api/posts/{id}", postID).Expect().Status(http.StatusOK).JSON().Object().
			Value("postStats").Object().Value("viewsCount").IsEqual(0)
	}
	setReaction(reader, postID, "like", true)
	guest.POST(views, postID).Expect().Status(http.StatusOK).JSON().Object().Value("viewsCount").IsEqual(1)
	reader.POST(views, postID).Expect().Status(http.StatusOK).JSON().Object().Value("viewsCount").IsEqual(2)
	detail := reader.GET("/api/posts/{id}", postID).Expect().Status(http.StatusOK).JSON().Object()
	stats := detail.Value("postStats").Object()
	stats.Value("liked").IsEqual(true)
	stats.Value("viewsCount").IsEqual(2)
	detail.Value("author").Object().Value("role").IsEqual("moderator")
	guest.PUT(report, postID).WithJSON(map[string]string{"reason": "Спам"}).Expect().Status(http.StatusUnauthorized)
	reader.PUT(report, postID).WithJSON(map[string]string{"reason": " "}).Expect().Status(http.StatusBadRequest)
	reader.PUT(report, 2147483647).WithJSON(map[string]string{"reason": "Спам"}).Expect().Status(http.StatusNotFound)
	for _, reason := range []string{"Спам", "Реклама"} {
		reader.PUT(report, postID).WithJSON(map[string]string{"reason": reason}).Expect().Status(http.StatusNoContent)
	}
	var reason string
	err = pool.QueryRow(t.Context(), "SELECT reason FROM post_reports WHERE post_id=$1 AND user_id=$2", postID, user.ID).Scan(&reason)
	require.NoError(t, err)
	require.Equal(t, "Реклама", reason)
}
