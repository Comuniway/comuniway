// SPDX-License-Identifier: MIT

package handler

import (
	"errors"
	"log"
	"math"
	"net/http"
	"net/netip"
	"strconv"
	"strings"
	"time"

	api "github.com/comuniway/comuniway/backend/internal/handler/generated"
	"github.com/comuniway/comuniway/backend/internal/lib/config"
	"github.com/comuniway/comuniway/backend/internal/lib/ratelimit"
	"github.com/comuniway/comuniway/backend/internal/repository/auth"
)

func clientIP(r *http.Request) string {
	peer, err := netip.ParseAddrPort(r.RemoteAddr)
	if err != nil {
		return "unknown"
	}
	addr := peer.Addr().Unmap()
	// The local nginx proxy overwrites X-Real-IP. Forwarded headers from
	// external peers must never influence the attempt budget.
	if addr.IsLoopback() {
		if real, err := netip.ParseAddr(r.Header.Get("X-Real-IP")); err == nil {
			addr = real.Unmap()
		}
	}
	return addr.String()
}

func writeRateLimit(w http.ResponseWriter, err error) bool {
	limited, ok := errors.AsType[*ratelimit.Limited](err)
	if !ok {
		return false
	}
	seconds := max(1, int(math.Ceil(limited.RetryAfter.Seconds())))
	body, _ := (&api.RateLimitError{Code: api.RateLimitErrorCodeRateLimited, RetryAfter: seconds}).MarshalJSON()
	w.Header().Set("Retry-After", strconv.Itoa(seconds))
	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusTooManyRequests)
	_, _ = w.Write(body)
	return true
}

func protectAccounts(cfg config.ServerConfig, next http.Handler, accounts ...*auth.AuthRepo) http.Handler {
	if cfg.LoginPerMinute <= 0 {
		cfg.LoginPerMinute = 30
	}
	if cfg.RegistrationsPerMinute <= 0 {
		cfg.RegistrationsPerMinute = 5
	}
	logins := ratelimit.New(cfg.LoginPerMinute, time.Minute)
	registrations := ratelimit.New(cfg.RegistrationsPerMinute, time.Minute)
	banAppeals := ratelimit.New(15, time.Minute)
	siteEvents := ratelimit.New(180, time.Minute)
	origins := http.NewCrossOriginProtection()
	if cfg.PermittedOrigin != "" {
		if err := origins.AddTrustedOrigin(strings.TrimSuffix(cfg.PermittedOrigin, "/")); err != nil {
			log.Print("Invalid permitted_origin. Cross-origin account changes are disabled.")
		}
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		limited := func(err error) bool {
			if !writeRateLimit(w, err) {
				return false
			}
			if len(accounts) > 0 && accounts[0] != nil {
				accounts[0].Count(r.Context(), "limited")
			}
			return true
		}
		path := strings.TrimSuffix(r.URL.Path, "/")
		adminRoute := strings.HasPrefix(path, "/api/admin/") || path == "/api/analytics/metrics"
		reportRoute := strings.HasSuffix(path, "/report")
		supportRoute := path == "/api/support" || strings.HasPrefix(path, "/api/support/")
		siteRoute := strings.HasPrefix(path, "/api/site/")
		if siteRoute || adminRoute || supportRoute || reportRoute || path == "/api/media" || strings.HasPrefix(path, "/api/auth/") || path == "/api/user" || strings.HasPrefix(path, "/api/user/") {
			w.Header().Set("Cache-Control", "private, no-store")
			if err := origins.Check(r); err != nil {
				sendErrorStringMessage(w, http.StatusForbidden, "Untrusted request origin")
				return
			}
			if siteRoute && r.Method != http.MethodGet && writeRateLimit(w, siteEvents.Take(clientIP(r))) {
				return
			}
			if path == "/api/admin/site/documents" {
				r.Body = http.MaxBytesReader(w, r.Body, 256<<10)
			} else if path == "/api/support/images" {
				r.Body = http.MaxBytesReader(w, r.Body, maxMediaSize+(1<<20))
			} else if siteRoute || adminRoute || reportRoute || supportRoute || path == "/api/auth/security/keys/finish" || path == "/api/auth/security/keys/login" || path == "/api/auth/security/keys/verify" {
				r.Body = http.MaxBytesReader(w, r.Body, 64<<10)
			} else if r.Method == http.MethodPost && path != "/api/media" {
				r.Body = http.MaxBytesReader(w, r.Body, 16<<10)
				switch path {
				case "/api/auth/ban-appeal":
					if writeRateLimit(w, banAppeals.Take(clientIP(r))) {
						return
					}
				case "/api/auth/login":
					if limited(logins.Take(clientIP(r))) {
						return
					}
				case "/api/user":
					if limited(registrations.Take(clientIP(r))) {
						return
					}
				}
			}
		}
		next.ServeHTTP(w, r)
	})
}
