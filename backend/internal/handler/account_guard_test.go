// SPDX-License-Identifier: MIT

package handler

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"
	"time"

	api "github.com/comuniway/comuniway/backend/internal/handler/generated"
	"github.com/comuniway/comuniway/backend/internal/lib/config"
	"github.com/comuniway/comuniway/backend/internal/service/model"
	"github.com/google/uuid"
	"github.com/stretchr/testify/require"
)

func TestSecureSessionCookies(t *testing.T) {
	secure, sameSite := config.SessionCookieOpts("https://api.example.test")
	handler := NewAuthHandler(nil, secure, sameSite)
	session := model.Session{ID: uuid.New(), ExpiresAt: time.Now().Add(24 * time.Hour)}
	for _, remember := range []bool{false, true} {
		w := httptest.NewRecorder()
		session.RememberMe = remember
		handler.setSessionCookie(w, session)
		handler.clearSessionCookie(w)
		cookies := w.Result().Cookies()
		require.Len(t, cookies, 2)
		for _, cookie := range cookies {
			require.Equal(t, "sid", cookie.Name)
			require.True(t, cookie.HttpOnly)
			require.True(t, cookie.Secure)
			require.Equal(t, http.SameSiteNoneMode, cookie.SameSite)
			require.Equal(t, "/", cookie.Path)
			require.Empty(t, cookie.Domain)
		}
		require.Equal(t, remember, !cookies[0].Expires.IsZero())
		require.Empty(t, cookies[1].Value)
		require.Negative(t, cookies[1].MaxAge)
	}
}

func TestAccountGuard(t *testing.T) {
	next := http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusNoContent) })
	guard := protectAccounts(config.ServerConfig{PermittedOrigin: "https://forum.example.test"}, next)
	request := func(path, ip, origin string) *httptest.ResponseRecorder {
		r := httptest.NewRequest(http.MethodPost, "https://api.example.test"+path, nil)
		r.RemoteAddr = "127.0.0.1:1234"
		r.Header.Set("X-Real-IP", ip)
		if origin != "" {
			r.Header.Set("Origin", origin)
			r.Header.Set("Sec-Fetch-Site", "same-site")
		}
		w := httptest.NewRecorder()
		guard.ServeHTTP(w, r)
		return w
	}
	for _, path := range []string{"/api/user", "/api/auth/login", "/api/auth/logout", "/api/auth/logout-all", "/api/auth/change-password", "/api/user/5"} {
		require.Equal(t, http.StatusForbidden, request(path, "192.0.2.1", "https://other.example.test").Code)
		require.Equal(t, http.StatusNoContent, request(path, "192.0.2.2", "https://forum.example.test").Code)
	}
	for path, quota := range map[string]int{"/api/user": 5, "/api/auth/login": 30} {
		for range quota {
			require.Equal(t, http.StatusNoContent, request(path, "192.0.2.1", "").Code)
		}
		denied := request(path, "192.0.2.1", "")
		require.Equal(t, http.StatusTooManyRequests, denied.Code)
		var data api.RateLimitError
		require.NoError(t, json.Unmarshal(denied.Body.Bytes(), &data))
		require.Equal(t, api.RateLimitErrorCodeRateLimited, data.Code)
		require.Positive(t, data.RetryAfter)
		require.Equal(t, strconv.Itoa(data.RetryAfter), denied.Header().Get("Retry-After"))
		require.Equal(t, http.StatusNoContent, request(path, "192.0.2.3", "").Code)
	}
	require.Equal(t, http.StatusNoContent, request("/api/auth/logout-all", "192.0.2.1", "").Code)
}

func TestTrustedClientIP(t *testing.T) {
	req := httptest.NewRequest(http.MethodPost, "/", nil)
	req.Header.Set("X-Real-IP", "192.0.2.4")
	req.Header.Set("X-Forwarded-For", "192.0.2.5")
	req.RemoteAddr = "[::ffff:192.0.2.6]:8443"
	require.Equal(t, "192.0.2.6", clientIP(req))
	req.RemoteAddr = "[::1]:8080"
	require.Equal(t, "192.0.2.4", clientIP(req))
	req.Header.Set("X-Real-IP", "invalid")
	require.Equal(t, "::1", clientIP(req))
}
