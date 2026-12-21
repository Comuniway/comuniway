// SPDX-License-Identifier: MIT

package e2e

import (
	"net/http"
	"testing"
	"time"

	urlencode "github.com/comuniway/comuniway/backend/internal/lib/urlEncode"
	"github.com/comuniway/comuniway/backend/internal/repository"
	"github.com/comuniway/comuniway/backend/internal/repository/sqlc/db"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/stretchr/testify/require"
)

const (
	changePasswordPath = "/api/auth/change-password"
	logoutAllPath      = "/api/auth/logout-all"
)

func accountDB(t *testing.T) *pgxpool.Pool {
	t.Helper()
	pool, err := repository.PgPool(getTestDSN())
	require.NoError(t, err)
	return pool
}

func cookieID(t *testing.T, cookie *http.Cookie) string {
	t.Helper()
	bytes, err := urlencode.Decode(cookie.Value)
	require.NoError(t, err)
	id, err := uuid.FromBytes(bytes)
	require.NoError(t, err)
	return id.String()
}

func TestSessionLifetimeAndCleanup(t *testing.T) {
	pool := accountDB(t)
	ctx := t.Context()
	user := testUserCreateOk(t, globalConfig.URL)
	ordinary := expectCreate(t, globalConfig.URL).POST(authLoginPath).WithJSON(map[string]string{
		"login": user.Name, "password": user.Password,
	}).Expect().Status(http.StatusOK).Cookie(sessionCookieName).Raw()
	remembered := testAuthLoginOk(t, globalConfig.URL, user)
	for _, c := range []*http.Cookie{ordinary, remembered} {
		var created, expires time.Time
		var persistent bool
		err := pool.QueryRow(ctx, "SELECT created_at,expires_at,remember_me FROM sessions WHERE session_id=$1", cookieID(t, c)).
			Scan(&created, &expires, &persistent)
		require.NoError(t, err)
		require.Equal(t, c == remembered, persistent)
		require.True(t, c.HttpOnly)
		require.Equal(t, "/", c.Path)
		if persistent {
			require.Equal(t, 30*24*time.Hour, expires.Sub(created))
			require.Equal(t, expires.Unix(), c.Expires.Unix())
		} else {
			require.Equal(t, 24*time.Hour, expires.Sub(created))
			require.True(t, c.Expires.IsZero())
			require.Zero(t, c.MaxAge)
		}
	}

	viewer := forumSession(t, ordinary)
	post := taggedPost(viewer, "default", "expiration")
	setReaction(viewer, post, "like", true)
	_, err := pool.Exec(ctx, "UPDATE sessions SET expires_at = statement_timestamp() WHERE session_id=$1", cookieID(t, ordinary))
	require.NoError(t, err)
	for _, sid := range []string{"bad", "", urlencode.Encode(make([]byte, 16)), ordinary.Value} {
		guest := forumSession(t, &http.Cookie{Name: sessionCookieName, Value: sid})
		guest.GET(userMePath).Expect().Status(http.StatusUnauthorized)
		guest.POST(logoutAllPath).Expect().Status(http.StatusUnauthorized)
		guest.GET("/api/posts/{id}", post).Expect().Status(http.StatusOK).JSON().Object().Value("postStats").Object().Value("liked").IsEqual(false)
	}

	queries := db.New(pool)
	deleted, err := queries.AuthCleanupExpired(ctx)
	require.NoError(t, err)
	require.EqualValues(t, 1, deleted)
	deleted, err = queries.AuthCleanupExpired(ctx)
	require.NoError(t, err)
	require.Zero(t, deleted)
	forumSession(t, remembered).GET(userMePath).Expect().Status(http.StatusOK)
}

func TestLogoutScope(t *testing.T) {
	user := testUserCreateOk(t, globalConfig.URL)
	first, second, third := testAuthLoginOk(t, globalConfig.URL, user), testAuthLoginOk(t, globalConfig.URL, user), testAuthLoginOk(t, globalConfig.URL, user)
	_, other := memberSession(t)
	expectCreate(t, globalConfig.URL).POST(logoutAllPath).Expect().Status(http.StatusUnauthorized)
	cleared := forumSession(t, first).POST(authLogoutPath).Expect().Status(http.StatusNoContent).Cookie(sessionCookieName).Raw()
	require.Equal(t, "/", cleared.Path)
	require.Negative(t, cleared.MaxAge)
	forumSession(t, first).GET(userMePath).Expect().Status(http.StatusUnauthorized)
	forumSession(t, second).GET(userMePath).Expect().Status(http.StatusOK)
	res := forumSession(t, second).POST(logoutAllPath).Expect().Status(http.StatusNoContent)
	res.Header("Cache-Control").Contains("no-store")
	removed := res.Cookie(sessionCookieName).Raw()
	require.True(t, removed.HttpOnly)
	require.Equal(t, "/", removed.Path)
	require.Negative(t, removed.MaxAge)
	for _, old := range []*http.Cookie{second, third} {
		forumSession(t, old).GET(userMePath).Expect().Status(http.StatusUnauthorized)
	}
	other.GET(userMePath).Expect().Status(http.StatusOK)
}

func TestSessionAndPasswordForeignKeys(t *testing.T) {
	ctx := t.Context()
	pool := accountDB(t)
	user := testUserCreateOk(t, globalConfig.URL)
	cookie := testAuthLoginOk(t, globalConfig.URL, user)
	_, err := pool.Exec(ctx, "DELETE FROM users WHERE id=$1", user.ID)
	require.NoError(t, err)
	var sessions, credentials int
	err = pool.QueryRow(ctx, "SELECT (SELECT count(*) FROM sessions WHERE user_id=$1), (SELECT count(*) FROM auth_passwords WHERE user_id=$1)", user.ID).Scan(&sessions, &credentials)
	require.NoError(t, err)
	require.Zero(t, sessions)
	require.Zero(t, credentials)
	forumSession(t, cookie).GET(userMePath).Expect().Status(http.StatusUnauthorized)
	_, err = pool.Exec(ctx, "INSERT INTO sessions(session_id,user_id,expires_at) VALUES(gen_random_uuid(), $1,now())", user.ID)
	require.ErrorContains(t, err, "23503")
	_, err = pool.Exec(ctx, "INSERT INTO auth_passwords VALUES($1,'unused@example.test','unused')", user.ID)
	require.ErrorContains(t, err, "23503")
}
