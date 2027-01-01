// SPDX-License-Identifier: MIT

package e2e

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"testing"

	api "github.com/comuniway/comuniway/backend/internal/handler/generated"
	"github.com/gavv/httpexpect/v2"
	"github.com/stretchr/testify/require"
)

const (
	userSearch    = "/api/admin/users/search"
	adminUserPath = "/api/admin/users/{id}"
	userActions   = adminUserPath + "/actions"
)

func adminDetails(a *httpexpect.Expect, id int) api.AdminUserDetails {
	var page api.AdminUserDetails
	a.GET(adminUserPath, id).Expect().Status(200).JSON().Object().Decode(&page)
	return page
}

func actionBody(account api.AdminUser, kind string, extra map[string]any) map[string]any {
	b := map[string]any{"action": kind, "reason": "  Причина решения  ", "revision": account.Revision, "expectedRole": account.Role}
	for k, v := range extra {
		b[k] = v
	}
	return b
}

func applyAction(a *httpexpect.Expect, account api.AdminUser, kind string, extra map[string]any) api.AdminUser {
	a.POST(userActions, account.ID).WithJSON(actionBody(account, kind, extra)).Expect().Status(204)
	return adminDetails(a, account.ID).Account
}

func searchAccounts(a *httpexpect.Expect, filter map[string]string) api.AdminUserPage {
	var page api.AdminUserPage
	r := a.POST(userSearch).WithJSON(filter).Expect().Status(200)
	r.Header("Cache-Control").Contains("no-store")
	r.JSON().Object().Decode(&page)
	return page
}

func TestAdminUserFilters(t *testing.T) {
	owner, _, a := administrator(t)
	first, _ := memberSession(t)
	second, _ := memberSession(t)
	setRole(t, second.ID, "rude")
	// Use a unique term so the test is independent of pre-existing users.
	term := "Group" + first.Name
	_, err := accountDB(t).Exec(t.Context(),
		"UPDATE users SET display_name = $1 WHERE id IN ($2, $3)", term, first.ID, second.ID)
	require.NoError(t, err)
	var page api.AdminUserPage
	a.POST(userSearch).WithQuery("limit", 1).
		WithJSON(map[string]any{"search": term, "order": "oldest", "scope": "online", "withCounts": true}).
		Expect().Status(http.StatusOK).JSON().Object().Decode(&page)
	require.Equal(t, 2, page.Total)
	require.Len(t, page.Items, 1)
	require.Equal(t, first.ID, page.Items[0].ID)
	require.True(t, page.Items[0].Online.Value)
	require.True(t, page.Counts.Set)
	require.GreaterOrEqual(t, page.Counts.Value.Online, 2)
	require.GreaterOrEqual(t, page.Counts.Value.Members, 1)
	require.GreaterOrEqual(t, page.Counts.Value.Rude, 1)
	names := searchAccounts(a, map[string]string{"search": term, "order": "name"})
	require.Len(t, names.Items, 2)
	require.Less(t, strings.ToLower(names.Items[0].Username), strings.ToLower(names.Items[1].Username))
	require.False(t, names.Counts.Set)
	require.Equal(t, 1, searchAccounts(a, map[string]string{"search": owner.Email, "scope": "team"}).Total)
	require.Zero(t, searchAccounts(a, map[string]string{"search": term, "scope": "team"}).Total)
	current := adminDetails(a, first.ID).Account
	require.True(t, current.Online.Value)
	current = applyAction(a, current, "mute", map[string]any{"durationMinutes": 15})
	current = applyAction(a, current, "ban", map[string]any{"durationMinutes": 15})
	require.False(t, current.Online.Value)
	require.Equal(t, 1, searchAccounts(a, map[string]string{"search": term, "scope": "online"}).Total)
	restricted := searchAccounts(a, map[string]string{"search": term, "scope": "restricted"})
	require.Equal(t, 1, restricted.Total)
	require.Equal(t, first.ID, restricted.Items[0].ID)
}

func TestAdminUserPermissions(t *testing.T) {
	owner, _, a := administrator(t)
	other, _, _ := administrator(t)
	target, client := memberSession(t)
	account := adminDetails(a, target.ID).Account
	warn := actionBody(account, "warn", nil)
	blocked := func(c *httpexpect.Expect, code int) {
		c.POST(userSearch).WithJSON(map[string]string{}).Expect().Status(code)
		c.GET(adminUserPath, target.ID).Expect().Status(code)
		c.POST(userActions, target.ID).WithJSON(warn).Expect().Status(code)
	}
	blocked(expectCreate(t, globalConfig.URL), 401)
	for _, role := range []string{"member", "moderator", "rude"} {
		setRole(t, target.ID, role)
		blocked(client, 403)
	}
	setRole(t, target.ID, "member")
	a.GET(adminUserPath, 2147483647).Expect().Status(404)
	a.POST(userActions, target.ID).WithHeader("Origin", "https://untrusted.invalid").WithJSON(warn).Expect().Status(403)
	for _, id := range []int{owner.ID, other.ID} {
		protected := adminDetails(a, id).Account
		for _, kind := range []string{"warn", "mute", "ban", "logout", "role"} {
			b := actionBody(protected, kind, nil)
			if kind == "role" {
				b["newRole"] = "member"
				b["currentPassword"] = owner.Password
			}
			if kind == "mute" || kind == "ban" {
				b["durationMinutes"] = 5
			}
			a.POST(userActions, id).WithJSON(b).Expect().Status(403)
		}
		// A forged expectedRole must not bypass the database role check.
		a.POST(userActions, id).WithJSON(warn).Expect().Status(403)
		require.Equal(t, 0, adminDetails(a, id).Total)
	}
	a.POST(userActions, target.ID).WithJSON(actionBody(account, "role", map[string]any{"newRole": "superAdmin", "currentPassword": owner.Password})).Expect().Status(400)
	a.POST(userActions, target.ID).WithJSON(actionBody(account, "role", map[string]any{"newRole": "moderator", "currentPassword": "incorrect"})).Expect().Status(403)
	require.Empty(t, adminDetails(a, target.ID).History)
	account = applyAction(a, account, "role", map[string]any{"newRole": "moderator", "currentPassword": owner.Password})
	require.Equal(t, "moderator", string(account.Role))
	client.GET(userMePath).Expect().Status(401)
	blocked(forumSession(t, testAuthLoginOk(t, globalConfig.URL, target)), 403)
	change := adminDetails(a, target.ID).History[0]
	require.Equal(t, "member", string(change.PreviousRole.Value))
	require.Equal(t, "moderator", string(change.NewRole.Value))
	require.Equal(t, 1, change.EndedSessions)
	require.Equal(t, owner.ID, change.ActorId)
	require.NotContains(t, a.GET(adminUserPath, target.ID).Expect().Body().Raw(), owner.Password)
	account = applyAction(a, account, "role", map[string]any{"newRole": "rude", "currentPassword": owner.Password})
	require.Equal(t, "rude", string(account.Role))
	taggedPost(forumSession(t, testAuthLoginOk(t, globalConfig.URL, target)), "default", "no-mute")
}

func TestAdminUserSearchAndWarnings(t *testing.T) {
	owner, _, a := administrator(t)
	target, client := memberSession(t)
	_, reader := memberSession(t)
	post := taggedPost(client, "default", "user-stats")
	client.POST(postCommentsPath, post).WithJSON(map[string]string{"contentMd": "Ответ"}).Expect().Status(201)
	reader.PUT(reportPost, post).WithJSON(map[string]string{"reason": "На проверку"}).Expect().Status(204)
	_, err := accountDB(t).Exec(t.Context(), "UPDATE users SET display_name = $1 WHERE id=$2", "Автор "+target.Name, target.ID)
	require.NoError(t, err)
	for _, q := range []string{"#" + fmt.Sprint(target.ID), strings.ToUpper(target.Email), target.Name, "автор " + strings.ToLower(target.Name)} {
		result := searchAccounts(a, map[string]string{"search": q, "role": "member", "status": "active"})
		require.Equal(t, 1, result.Total)
		require.Len(t, result.Items, 1)
		item := result.Items[0]
		require.Equal(t, target.ID, item.ID)
		require.Equal(t, target.Email, item.Email)
		require.Equal(t, 1, item.PostCount)
		require.Equal(t, 1, item.CommentCount)
		require.Equal(t, 1, item.PendingReports)
		require.Equal(t, 1, item.SessionCount)
		require.False(t, item.CreatedAt.IsZero())
		require.False(t, item.LastActivity.Before(item.CreatedAt))
	}
	require.Zero(t, searchAccounts(a, map[string]string{"search": target.Email, "role": "moderator"}).Total)
	require.Zero(t, searchAccounts(a, map[string]string{"search": "%_%%"}).Total)
	a.POST(userSearch).WithQuery("limit", 1).WithQuery("page", 2).WithJSON(map[string]string{}).Expect().Status(200).JSON().Object().Value("items").Array().Length().IsEqual(1)
	var reportID int
	require.NoError(t, accountDB(t).QueryRow(t.Context(), "SELECT id FROM post_reports WHERE post_id=$1", post).Scan(&reportID))
	a.PUT(decide, reportID).WithJSON(map[string]string{"action": "dismiss", "note": "Нарушений нет"}).Expect().Status(204)
	account := adminDetails(a, target.ID).Account
	require.Zero(t, account.PendingReports)
	require.Equal(t, 1, account.ReviewedReports)
	a.POST(userActions, target.ID).WithJSON(actionBody(account, "warn", map[string]any{"reason": "   "})).Expect().Status(400)
	warning := applyAction(a, account, "warn", nil)
	require.Greater(t, warning.Revision, account.Revision)
	a.POST(userActions, target.ID).WithJSON(actionBody(account, "warn", nil)).Expect().Status(409)
	history := adminDetails(a, target.ID)
	require.Equal(t, 1, history.Total)
	require.Equal(t, owner.Name, history.History[0].Actor)
	require.Equal(t, "Причина решения", history.History[0].Reason)
	require.False(t, history.History[0].CreatedAt.IsZero())
	var inbox api.NotificationPage
	client.GET(notificationsPath).Expect().Status(200).JSON().Object().Decode(&inbox)
	require.Equal(t, 1, inbox.Unread)
	require.Len(t, inbox.Notifications, 1)
	notice := inbox.Notifications[0]
	require.Equal(t, "warn", string(notice.Kind))
	require.False(t, notice.PostId.IsSet())
	require.Equal(t, "Причина решения", notice.Excerpt.Value)
	reader.PUT(readPath).WithJSON(map[string]int{"id": notice.ID}).Expect().Status(204)
	client.GET(unreadPath).Expect().Status(200).JSON().Object().Value("unread").IsEqual(1)
	client.PUT(readPath).WithJSON(map[string]int{"id": notice.ID}).Expect().Status(204)
	client.GET(unreadPath).Expect().Status(200).JSON().Object().Value("unread").IsEqual(0)
	public := reader.GET(publicMemberPath, target.ID).Expect().Status(200).Body().Raw()
	require.NotContains(t, public, target.Email)
	require.NotContains(t, public, "Причина решения")
	require.NotContains(t, reader.GET(notificationsPath).Expect().Body().Raw(), "Причина решения")
	taggedPost(client, "default", "after-warning")
}

func TestAdminAccountRestrictions(t *testing.T) {
	admin, _, a := administrator(t)
	target, client := memberSession(t)
	second := forumSession(t, testAuthLoginOk(t, globalConfig.URL, target))
	post := taggedPost(a, "default", "readable")
	account := adminDetails(a, target.ID).Account
	require.Equal(t, 2, account.SessionCount)
	for _, b := range []map[string]any{
		actionBody(account, "mute", nil),
		actionBody(account, "ban", nil),
		actionBody(account, "ban", map[string]any{"durationMinutes": 1, "permanent": true}),
		actionBody(account, "warn", map[string]any{"durationMinutes": 5}),
		actionBody(account, "mute", map[string]any{"durationMinutes": 0}),
		actionBody(account, "unban", nil),
	} {
		a.POST(userActions, target.ID).WithJSON(b).Expect().Status(400)
	}
	account = applyAction(a, account, "mute", map[string]any{"durationMinutes": 60})
	require.True(t, account.Mute.Value.ExpiresAt.IsSet())
	require.Equal(t, 1, searchAccounts(a, map[string]string{"search": target.Email, "status": "mute"}).Total)
	require.Zero(t, searchAccounts(a, map[string]string{"search": target.Email, "status": "active"}).Total)
	a.POST(userActions, target.ID).WithJSON(actionBody(account, "role", map[string]any{"newRole": "moderator", "currentPassword": admin.Password})).Expect().Status(409)
	for _, c := range []*httpexpect.Expect{client, second} {
		c.GET("/api/posts/{id}", post).Expect().Status(200)
		c.POST(postCreatePath).WithJSON(map[string]string{"category": "default", "type": "Обсуждение", "title": "Проверка", "contentMd": "Материал"}).Expect().Status(403).JSON().Object().Value("kind").IsEqual("mute")
		c.POST(postCommentsPath, post).WithJSON(map[string]string{"contentMd": "Ответ"}).Expect().Status(403).JSON().Object().Value("kind").IsEqual("mute")
	}
	a.POST(userActions, target.ID).WithJSON(actionBody(account, "unmute", map[string]any{"restrictionId": account.Mute.Value.ID + 1})).Expect().Status(409)
	account = applyAction(a, account, "ban", map[string]any{"durationMinutes": 1440})
	require.Equal(t, 0, account.SessionCount)
	require.True(t, account.Ban.Value.ExpiresAt.IsSet())
	require.Equal(t, 1, searchAccounts(a, map[string]string{"search": target.Email, "status": "ban"}).Total)
	for _, c := range []*httpexpect.Expect{client, second} {
		c.GET(userMePath).Expect().Status(401)
	}
	guest := expectCreate(t, globalConfig.URL)
	login := func(login, password string, code int) *httpexpect.Response {
		return guest.POST(authLoginPath).WithJSON(map[string]any{"login": login, "password": password}).Expect().Status(code)
	}
	require.NotContains(t, login(target.Name, "InvalidLogin26", 401).Body().Raw(), "Причина решения")
	for _, loginID := range []string{target.Name, target.Email} {
		r := login(loginID, target.Password, 403)
		r.Cookies().IsEmpty()
		r.JSON().Object().Value("reason").IsEqual("Причина решения")
		r.JSON().Object().ContainsKey("expiresAt")
	}
	account = applyAction(a, account, "unban", map[string]any{"restrictionId": account.Ban.Value.ID})
	require.False(t, account.Ban.IsSet())
	require.True(t, account.Mute.IsSet())
	client.GET(userMePath).Expect().Status(401)
	fresh := forumSession(t, testAuthLoginOk(t, globalConfig.URL, target))
	fresh.POST(postCommentsPath, post).WithJSON(map[string]string{"contentMd": "Ответ"}).Expect().Status(403)
	account = applyAction(a, account, "unmute", map[string]any{"restrictionId": account.Mute.Value.ID})
	taggedPost(fresh, "default", "after-unmute")
	account = applyAction(a, account, "logout", nil)
	fresh.GET(userMePath).Expect().Status(401)
	require.Equal(t, 1, adminDetails(a, target.ID).History[0].EndedSessions)
	testAuthLoginOk(t, globalConfig.URL, target)
	a.POST(userActions, account.ID).WithJSON(actionBody(account, "ban", map[string]any{"permanent": true})).Expect().Status(403)
	account = applyAction(a, account, "ban", map[string]any{"permanent": true, "currentPassword": admin.Password})
	require.False(t, account.Ban.Value.ExpiresAt.IsSet())
	login(target.Name, target.Password, 403).JSON().Object().NotContainsKey("expiresAt")
	account = applyAction(a, account, "unban", map[string]any{"restrictionId": account.Ban.Value.ID})
	fresh = forumSession(t, testAuthLoginOk(t, globalConfig.URL, target))
	var inbox api.NotificationPage
	fresh.GET(notificationsPath).Expect().Status(200).JSON().Object().Decode(&inbox)
	require.Equal(t, 6, inbox.Unread)
	require.Equal(t, "unban", string(inbox.Notifications[0].Kind))
	fresh.PUT(readPath).WithJSON(map[string]any{"id": inbox.Notifications[0].ID, "through": true}).Expect().Status(204)
	fresh.GET(unreadPath).Expect().Status(200).JSON().Object().Value("unread").IsEqual(0)
	var page api.AdminUserDetails
	a.GET(adminUserPath, target.ID).WithQuery("page", 2).WithQuery("limit", 2).Expect().Status(200).JSON().Object().Decode(&page)
	require.Len(t, page.History, 2)
	require.Equal(t, 7, page.Total)
	require.Equal(t, "logout", string(page.History[0].Action))
}

func TestAdminBanDuringLogin(t *testing.T) {
	admin, cookie, a := administrator(t)
	user := testUserCreateOk(t, globalConfig.URL)
	sid := testAuthLoginOk(t, globalConfig.URL, user)
	account := adminDetails(a, user.ID).Account
	path := fmt.Sprintf("/api/admin/users/%d/actions", user.ID)
	request := func(kind string, extra map[string]any) *http.Request {
		t.Helper()
		body, err := json.Marshal(actionBody(account, kind, extra))
		require.NoError(t, err)
		return adminRequest(t, cookie, http.MethodPost, path, string(body))
	}
	login, err := json.Marshal(map[string]string{"login": user.Name, "password": user.Password})
	require.NoError(t, err)
	signIn, err := http.NewRequestWithContext(t.Context(), http.MethodPost, globalConfig.URL+authLoginPath, strings.NewReader(string(login)))
	require.NoError(t, err)
	signIn.Header.Set("Content-Type", "application/json")
	results := concurrentRequests(t, []*http.Request{request("ban", map[string]any{"permanent": true, "currentPassword": admin.Password}), signIn})
	require.Equal(t, 204, results[0])
	require.Contains(t, []int{200, 403}, results[1])
	// Whichever transaction acquired the credential lock first, no session may survive.
	account = adminDetails(a, user.ID).Account
	require.True(t, account.Ban.IsSet())
	require.Zero(t, account.SessionCount)
	forumSession(t, sid).GET(userMePath).Expect().Status(401)
	lift := map[string]any{"restrictionId": account.Ban.Value.ID}
	results = concurrentRequests(t, []*http.Request{request("unban", lift), request("unban", lift)})
	require.ElementsMatch(t, []int{204, 409}, results)
	page := adminDetails(a, user.ID)
	require.False(t, page.Account.Ban.IsSet())
	require.Equal(t, 2, page.Total)
	require.Zero(t, page.Account.SessionCount)
	account = applyAction(a, page.Account, "ban", map[string]any{"durationMinutes": 1})
	a.POST(userActions, user.ID).WithJSON(actionBody(account, "unban", lift)).Expect().Status(409)
	require.True(t, adminDetails(a, user.ID).Account.Ban.IsSet())
}

func TestAdminConcurrentMuteAndExpiry(t *testing.T) {
	_, cookie, a := administrator(t)
	user := testUserCreateOk(t, globalConfig.URL)
	sid := testAuthLoginOk(t, globalConfig.URL, user)
	c := forumSession(t, sid)
	post := taggedPost(a, "default", "race-mute")
	db := accountDB(t)
	path := fmt.Sprintf("/api/admin/users/%d/actions", user.ID)
	comment := fmt.Sprintf("/api/posts/%d/comments", post)
	body := `{"expectedRole":"member","revision":0,"action":"mute","durationMinutes":60,"reason":"Нарушение"}`
	results := concurrentRequests(t, []*http.Request{
		adminRequest(t, cookie, "POST", path, body), adminRequest(t, cookie, "POST", path, body),
		adminRequest(t, sid, "POST", comment, `{"contentMd":"Ответ"}`),
	})
	require.ElementsMatch(t, []int{204, 409}, results[:2])
	require.Contains(t, []int{201, 403}, results[2])
	c.POST(postCommentsPath, post).WithJSON(map[string]string{"contentMd": "Второй ответ"}).Expect().Status(403)
	expire := func(id int) {
		result, err := db.Exec(t.Context(), "UPDATE account_actions SET created_at=now()-interval '2 hours', expires_at=now()-interval '1 hour' WHERE id=$1", id)
		require.NoError(t, err)
		require.EqualValues(t, 1, result.RowsAffected())
	}
	page := adminDetails(a, user.ID)
	require.Equal(t, 1, page.Total)
	expire(page.Account.Mute.Value.ID)
	c.POST(postCommentsPath, post).WithJSON(map[string]string{"contentMd": "Доступ возвращён"}).Expect().Status(201)
	account := adminDetails(a, user.ID).Account
	require.False(t, account.Mute.IsSet())
	account = applyAction(a, account, "ban", map[string]any{"durationMinutes": 12})
	expire(account.Ban.Value.ID)
	testAuthLoginOk(t, globalConfig.URL, user)
	require.False(t, adminDetails(a, user.ID).Account.Ban.IsSet())
}
