// SPDX-License-Identifier: MIT

package e2e

import (
	"bytes"
	"encoding/json"
	"net/http"
	"strconv"
	"sync"
	"testing"
	"time"

	"github.com/comuniway/comuniway/backend/internal/tests"
	"github.com/stretchr/testify/require"
)

func TestPasswordChange(t *testing.T) {
	ctx := t.Context()
	pool := accountDB(t)
	_, other := memberSession(t)
	for _, remember := range []bool{false, true} {
		t.Run("remember="+strconv.FormatBool(remember), func(t *testing.T) {
			user := testUserCreateOk(t, globalConfig.URL)
			otherDevice := testAuthLoginOk(t, globalConfig.URL, user)
			original := expectCreate(t, globalConfig.URL).POST(authLoginPath).WithJSON(map[string]any{
				"login": user.Name, "password": user.Password, "rememberMe": remember,
			}).Expect().Status(http.StatusOK).Cookie(sessionCookieName).Raw()
			var expires time.Time
			require.NoError(t, pool.QueryRow(ctx, "SELECT expires_at FROM sessions WHERE session_id=$1", cookieID(t, original)).Scan(&expires))
			current := forumSession(t, original)
			const next = "test-new-password-2"
			body := map[string]string{"currentPassword": user.Password, "newPassword": next}
			expectCreate(t, globalConfig.URL).POST(changePasswordPath).WithJSON(body).Expect().Status(http.StatusUnauthorized)
			for _, invalid := range []string{"short1", user.Password, "withoutdigits"} {
				current.POST(changePasswordPath).WithJSON(map[string]string{"currentPassword": user.Password, "newPassword": invalid}).
					Expect().Status(http.StatusBadRequest)
			}
			denied := current.POST(changePasswordPath).WithJSON(map[string]string{"currentPassword": "incorrect", "newPassword": next}).
				Expect().Status(http.StatusForbidden)
			denied.Cookies().IsEmpty()
			denied.JSON().Object().Keys().ContainsOnly("message", "code")
			forumSession(t, otherDevice).GET(userMePath).Expect().Status(http.StatusOK)
			response := current.POST(changePasswordPath).WithJSON(body).Expect().Status(http.StatusNoContent)
			response.Body().IsEmpty()
			rotated := response.Cookie(sessionCookieName).Raw()
			require.True(t, rotated.HttpOnly)
			require.NotEqual(t, original.Value, rotated.Value)
			require.Equal(t, remember, !rotated.Expires.IsZero())
			require.True(t, rotated.Expires.Equal(original.Expires))
			var unchanged, hashed bool
			require.NoError(t, pool.QueryRow(ctx,
				"SELECT expires_at=$2, password_hash LIKE '$argon2id$%' FROM sessions JOIN auth_passwords USING(user_id) WHERE session_id=$1",
				cookieID(t, rotated), expires).Scan(&unchanged, &hashed))
			require.True(t, unchanged)
			require.True(t, hashed)
			for _, c := range []*http.Cookie{original, otherDevice} {
				forumSession(t, c).GET(userMePath).Expect().Status(http.StatusUnauthorized)
			}
			forumSession(t, rotated).GET(userMePath).Expect().Status(http.StatusOK)
			other.GET(userMePath).Expect().Status(http.StatusOK)
			expectCreate(t, globalConfig.URL).POST(authLoginPath).WithJSON(map[string]string{
				"login": user.Email, "password": user.Password,
			}).Expect().Status(http.StatusUnauthorized)
			user.Password = next
			testAuthLoginOk(t, globalConfig.URL, user)
		})
	}
}

func TestRegistrationRollback(t *testing.T) {
	pool := accountDB(t)
	ctx := t.Context()
	owner := testUserCreateOk(t, globalConfig.URL)
	// Model a legacy login which differs from users.email. Only the second
	// INSERT in the registration transaction will encounter a conflict.
	email := tests.RandomString(12) + "@example.test"
	_, err := pool.Exec(ctx, "UPDATE auth_passwords SET login=$1 WHERE user_id=$2", email, owner.ID)
	require.NoError(t, err)
	name := tests.RandomString(12)
	body := map[string]string{"email": email, "name": name, "password": "unique-example-123"}
	result := expectCreate(t, globalConfig.URL).POST(userCreatePath).WithJSON(body).Expect().Status(http.StatusBadRequest)
	result.JSON().Object().Value("data").Array().ContainsOnly("email")
	var users, credentials int
	require.NoError(t, pool.QueryRow(ctx, "SELECT (SELECT count(*) FROM users WHERE name=$1 OR email=$2),(SELECT count(*) FROM auth_passwords WHERE login=$2)", name, email).Scan(&users, &credentials))
	require.Zero(t, users)
	require.Equal(t, 1, credentials)
	_, err = pool.Exec(ctx, "UPDATE auth_passwords SET login=$1 WHERE user_id=$2", owner.Email, owner.ID)
	require.NoError(t, err)
	expectCreate(t, globalConfig.URL).POST(userCreatePath).WithJSON(body).Expect().Status(http.StatusCreated)
}

func TestLoginAttemptsSharedByEmailAndUsername(t *testing.T) {
	user := testUserCreateOk(t, globalConfig.URL)
	guest := expectCreate(t, globalConfig.URL)
	for i := range 5 {
		alias := []string{user.Name, user.Email}[i%2]
		guest.POST(authLoginPath).WithHeader("X-Real-IP", "192.0.2."+strconv.Itoa(i+1)).
			WithJSON(map[string]string{"login": alias, "password": "incorrect"}).Expect().Status(http.StatusUnauthorized)
	}
	blocked := guest.POST(authLoginPath).WithJSON(map[string]string{"login": user.Email, "password": user.Password}).
		Expect().Status(http.StatusTooManyRequests)
	blocked.Cookies().IsEmpty()
	blocked.Header("Retry-After").NotEmpty()
	blocked.JSON().Object().Value("code").IsEqual("RateLimited")
	blocked.JSON().Object().Value("retryAfter").Number().Gt(0)
	_, other := memberSession(t)
	other.GET(userMePath).Expect().Status(http.StatusOK)
}

func TestReauthenticationLimit(t *testing.T) {
	user, owner := memberSession(t)
	for range 5 {
		owner.POST(userUpdatePath, user.ID).WithJSON(map[string]string{
			"name": user.Name, "email": "unused@example.test", "password": "wrong",
		}).Expect().Status(http.StatusForbidden)
	}
	owner.POST(changePasswordPath).WithJSON(map[string]string{
		"currentPassword": user.Password, "newPassword": "another-password-1",
	}).Expect().Status(http.StatusTooManyRequests).Header("Retry-After").NotEmpty()
	owner.GET(userMePath).Expect().Status(http.StatusOK).JSON().Object().Value("email").IsEqual(user.Email)
	owner.POST(logoutAllPath).Expect().Status(http.StatusNoContent)
}

func TestConcurrentPasswordChanges(t *testing.T) {
	user := testUserCreateOk(t, globalConfig.URL)
	var requests []*http.Request
	for _, next := range []string{"secret-password-a-1", "secret-password-b-2"} {
		cookie := testAuthLoginOk(t, globalConfig.URL, user)
		payload, err := json.Marshal(map[string]string{"currentPassword": user.Password, "newPassword": next})
		require.NoError(t, err)
		req, err := http.NewRequestWithContext(t.Context(), http.MethodPost, globalConfig.URL+changePasswordPath, bytes.NewReader(payload))
		require.NoError(t, err)
		req.Header.Set("Content-Type", "application/json")
		req.AddCookie(cookie)
		requests = append(requests, req)
	}
	statuses := concurrentRequests(t, requests)
	require.Contains(t, statuses, http.StatusNoContent)
	require.NotEqual(t, statuses[0], statuses[1])
	for _, status := range statuses {
		require.Contains(t, []int{http.StatusNoContent, http.StatusUnauthorized, http.StatusForbidden}, status)
	}
	var count int
	require.NoError(t, accountDB(t).QueryRow(t.Context(), "SELECT count(*) FROM sessions WHERE user_id=$1", user.ID).Scan(&count))
	require.Equal(t, 1, count)
}

func TestConcurrentRegistration(t *testing.T) {
	name := tests.RandomString(12)
	email := name + "@example.test"
	payload, err := json.Marshal(map[string]string{"name": name, "email": email, "password": "signup-example-test-4"})
	require.NoError(t, err)
	var requests []*http.Request
	for range 2 {
		req, err := http.NewRequestWithContext(t.Context(), http.MethodPost, globalConfig.URL+userCreatePath, bytes.NewReader(payload))
		require.NoError(t, err)
		req.Header.Set("Content-Type", "application/json")
		requests = append(requests, req)
	}
	require.ElementsMatch(t, []int{http.StatusCreated, http.StatusBadRequest}, concurrentRequests(t, requests))
	var count int
	err = accountDB(t).QueryRow(t.Context(), "SELECT count(*) FROM users u JOIN auth_passwords a ON u.id=a.user_id WHERE u.email=$1 AND a.login=$1", email).Scan(&count)
	require.NoError(t, err)
	require.Equal(t, 1, count)
}

func concurrentRequests(t *testing.T, requests []*http.Request) []int {
	t.Helper()
	var group sync.WaitGroup
	start := make(chan struct{})
	statuses := make([]int, len(requests))
	for i, req := range requests {
		group.Go(func() {
			<-start
			resp, err := http.DefaultClient.Do(req)
			if err != nil {
				t.Error(err)
				return
			}
			defer resp.Body.Close()
			statuses[i] = resp.StatusCode
		})
	}
	close(start)
	group.Wait()
	return statuses
}
