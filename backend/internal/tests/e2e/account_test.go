// SPDX-License-Identifier: MIT

package e2e

import (
	"net/http"
	"strconv"
	"testing"

	"github.com/comuniway/comuniway/backend/internal/repository"
	"github.com/comuniway/comuniway/backend/internal/tests"
	"github.com/stretchr/testify/require"
)

func TestAccountDetails(t *testing.T) {
	guest := expectCreate(t, globalConfig.URL)
	const date = "2000-02-29"
	name := "case" + tests.RandomString(8)
	password := "p1" + tests.RandomString(16)
	registration := map[string]any{
		"name": name, "email": tests.RandomString(10) + "@example.com", "password": password, "policy": true,
	}
	for _, invalid := range []string{"1999-02-29", "2999-12-31", "wrong"} {
		registration["birthDate"] = invalid
		guest.POST(userCreatePath).WithJSON(registration).Expect().Status(http.StatusBadRequest)
	}
	registration["birthDate"] = date
	created := guest.POST(userCreatePath).WithJSON(registration).Expect().Status(http.StatusCreated).JSON().Object()
	created.Value("birthDate").IsEqual(date)
	id := int(created.Value("id").Number().Raw())
	pool, err := repository.PgPool(getTestDSN())
	require.NoError(t, err)
	var recorded bool
	err = pool.QueryRow(t.Context(), "SELECT policy_accepted_at IS NOT NULL FROM users WHERE id=$1", id).Scan(&recorded)
	require.NoError(t, err)
	require.True(t, recorded)
	profile := guest.GET(publicMemberPath, id).Expect().Status(http.StatusOK).JSON().Object()
	profile.NotContainsKey("email").NotContainsKey("birthDate").NotContainsKey("policyAcceptedAt")
	profile.Value("author").Object().NotContainsKey("email").NotContainsKey("birthDate")

	for _, remember := range []bool{false, true} {
		login := guest.POST(authLoginPath).WithJSON(map[string]any{
			"login": name, "password": password, "rememberMe": remember,
		}).Expect().Status(http.StatusOK)
		cookie := login.Cookie(sessionCookieName).Raw()
		require.Equal(t, remember, !cookie.Expires.IsZero())
		login.Header("Cache-Control").Contains("no-store")
		owner := forumSession(t, cookie)
		owner.GET(userMePath).Expect().Status(http.StatusOK).JSON().Object().Value("birthDate").IsEqual(date)
		body := map[string]string{"displayName": name, "description": "", "city": "", "country": "", "website": "", "avatarUrl": "", "bannerUrl": ""}
		owner.PUT(profilePath).WithJSON(body).Expect().Status(http.StatusOK)
		body["birthDate"] = "2024-02-30"
		owner.PUT(profilePath).WithJSON(body).Expect().Status(http.StatusBadRequest)
		owner.GET(userMePath).Expect().Status(http.StatusOK).JSON().Object().Value("birthDate").IsEqual(date)
		body["birthDate"] = ""
		owner.PUT(profilePath).WithJSON(body).Expect().Status(http.StatusOK)
		owner.GET(userMePath).Expect().Status(http.StatusOK).JSON().Object().NotContainsKey("birthDate")
		body["birthDate"] = date
		owner.PUT(profilePath).WithJSON(body).Expect().Status(http.StatusOK)
	}
}

func TestPostDraftIsolationAndConflicts(t *testing.T) {
	const path = "/api/user/me/post-draft"
	user, owner := memberSession(t)
	otherUser, other := memberSession(t)
	guest := expectCreate(t, globalConfig.URL)
	draft := map[string]any{
		"category": map[string]string{"id": "", "name": ""}, "type": "guide", "title": "", "description": "В работе",
		"tags": []string{"новости"},
	}
	state := map[string]any{"userId": user.ID, "revision": 0, "draft": draft}
	guest.GET(path).Expect().Status(http.StatusUnauthorized)
	guest.PUT(path).WithJSON(state).Expect().Status(http.StatusUnauthorized)
	initial := owner.GET(path).Expect().Status(http.StatusOK)
	initial.Header("Cache-Control").Contains("no-store")
	initial.JSON().Object().IsEqual(map[string]any{"userId": user.ID, "revision": 0})
	other.PUT(path).WithJSON(state).Expect().Status(http.StatusConflict)
	owner.PUT(path).WithJSON(state).Expect().Status(http.StatusOK).JSON().Object().Value("revision").IsEqual(1)
	other.GET(path).Expect().Status(http.StatusOK).JSON().Object().IsEqual(map[string]any{"userId": otherUser.ID, "revision": 0})
	owner.GET(path).Expect().Status(http.StatusOK).JSON().Object().Value("draft").IsEqual(draft)
	draft["title"] = "Обновление"
	owner.PUT(path).WithJSON(state).Expect().Status(http.StatusConflict)
	state["revision"] = 1
	owner.PUT(path).WithJSON(state).Expect().Status(http.StatusOK).JSON().Object().Value("revision").IsEqual(2)
	draft["description"] = "\x00"
	state["revision"] = 2
	owner.PUT(path).WithJSON(state).Expect().Status(http.StatusBadRequest)
	draft["description"] = "В работе"
	owner.PUT(path).WithJSON(map[string]any{"userId": user.ID, "revision": 2}).Expect().Status(http.StatusOK)
	owner.PUT(path).WithJSON(state).Expect().Status(http.StatusConflict)
	state["revision"] = 0
	owner.PUT(path).WithJSON(state).Expect().Status(http.StatusConflict)
	owner.GET(path).Expect().Status(http.StatusOK).JSON().Object().IsEqual(map[string]any{"userId": user.ID, "revision": 3})
}

func TestConcurrentPostDraftWrites(t *testing.T) {
	// All tabs start with the same revision. Just one insert or update may win.
	const path = "/api/user/me/post-draft"
	user := testUserCreateOk(t, globalConfig.URL)
	cookie := testAuthLoginOk(t, globalConfig.URL, user)
	owner := forumSession(t, cookie)
	for revision := range 2 {
		var statuses [6]int
		t.Run("revision-"+strconv.Itoa(revision), func(t *testing.T) {
			for index := range statuses {
				t.Run("tab-"+strconv.Itoa(index), func(t *testing.T) {
					t.Parallel()
					body := map[string]any{
						"userId": user.ID, "revision": revision,
						"draft": map[string]any{
							"category": map[string]string{"id": "", "name": ""}, "type": "question",
							"title": "Tab " + strconv.Itoa(index), "description": "Concurrent edit",
						},
					}
					statuses[index] = forumSession(t, cookie).PUT(path).WithJSON(body).Expect().Raw().StatusCode
				})
			}
		})
		winner := -1
		for index, status := range statuses {
			if status == http.StatusOK {
				require.Equal(t, -1, winner)
				winner = index
			} else {
				require.Equal(t, http.StatusConflict, status)
			}
		}
		require.NotEqual(t, -1, winner)
		state := owner.GET(path).Expect().Status(http.StatusOK).JSON().Object()
		state.Value("revision").IsEqual(revision + 1)
		state.Value("draft").Object().Value("title").IsEqual("Tab " + strconv.Itoa(winner))
	}
}
