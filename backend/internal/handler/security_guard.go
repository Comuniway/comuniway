// SPDX-License-Identifier: MIT

package handler

import (
	"bytes"
	"context"
	"crypto/sha256"
	"errors"
	"github.com/felixge/httpsnoop"
	"io"
	"net/http"
	"net/netip"
	"strings"

	"github.com/comuniway/comuniway/backend/internal/apperror"
	api "github.com/comuniway/comuniway/backend/internal/handler/generated"
	"github.com/comuniway/comuniway/backend/internal/repository/admin"
	auth "github.com/comuniway/comuniway/backend/internal/repository/auth"
)

const deviceCookie = "cw_device"

func deviceName(agent string) string {
	pick := func(fallback string, pairs ...string) string {
		for i := 0; i < len(pairs); i += 2 {
			if strings.Contains(agent, pairs[i]) {
				return pairs[i+1]
			}
		}
		return fallback
	}
	browser := pick("Браузер", "Edg/", "Edge", "OPR/", "Opera", "YaBrowser/", "Яндекс", "Firefox/", "Firefox", "FxiOS/", "Firefox", "Chrome/", "Chrome", "CriOS/", "Chrome", "Safari/", "Safari")
	os := pick("Другое", "Android", "Android", "iPhone", "iPhone", "iPad", "iPad", "Windows", "Windows", "Mac OS", "macOS", "Linux", "Linux")
	return os + " · " + browser
}

func networkLabel(ip string) string {
	addr, err := netip.ParseAddr(ip)
	if err != nil || !addr.IsValid() {
		return ""
	}
	if addr.IsLoopback() || addr.IsPrivate() {
		return "Локальная сеть"
	}
	bits := 48
	if addr.Is4() {
		bits = 24
	}
	return netip.PrefixFrom(addr, bits).Masked().String()
}

func attachClient(accounts *auth.AuthRepo, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/api/auth/") || strings.HasPrefix(r.URL.Path, "/api/user") ||
			strings.HasPrefix(r.URL.Path, "/api/admin/") || strings.HasPrefix(r.URL.Path, "/api/analytics/metrics") {
			w.Header().Set("Cache-Control", "private, no-store")
		}
		c := &auth.Client{Device: deviceName(r.UserAgent()), Network: networkLabel(clientIP(r))}
		if v, e := r.Cookie(deviceCookie); e == nil && len(v.Value) == 26 {
			c.Marker = v.Value
		}
		r = r.WithContext(auth.WithClient(r.Context(), c))
		if strings.HasPrefix(r.URL.Path, "/api/admin/") || r.URL.Path == "/api/analytics/metrics" {
			metrics := httpsnoop.CaptureMetrics(next, w, r)
			if metrics.Code == http.StatusForbidden || metrics.Code == http.StatusUnauthorized {
				accounts.Denied(r.Context(), c)
			}
			return
		}
		next.ServeHTTP(w, r)
	})
}

// Called inside protectAccounts, after the route-specific body limit. Hash
// the very same bytes ogen will decode. Never store the body in the journal.
func captureAction(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		token := r.Header.Get("X-Action-Proof")
		if len(token) == 26 && (strings.HasPrefix(r.URL.Path, "/api/admin/") || strings.TrimSuffix(r.URL.Path, "/") == "/api/auth/security/setup") {
			body, err := io.ReadAll(r.Body)
			if err != nil {
				sendErrorStringMessage(w, http.StatusRequestEntityTooLarge, "Invalid action body")
				return
			}
			r.Body = io.NopCloser(bytes.NewReader(body))
			c := auth.CurrentClient(r.Context())
			c.Token = token
			c.Fingerprint = sha256.Sum256(append([]byte(r.Method+"\n"+r.URL.RequestURI()+"\n"), body...))
		}
		next.ServeHTTP(w, r)
	})
}

func securityScope(ctx context.Context, accounts *auth.AuthRepo, op api.OperationName) (context.Context, error) {
	c := auth.CurrentClient(ctx)
	if c == nil {
		return ctx, nil
	}
	if c.SetupOnly {
		switch op {
		case api.UserMeOperation, api.AuthLogoutOperation, api.AuthLogoutAllOperation, api.AuthSecurityGetOperation, api.AuthSecurityNoticeOperation,
			api.AuthSecuritySetupOperation, api.AuthSecurityActivateOperation, api.StaffAccessGetOperation:
		default:
			return ctx, auth.ErrMandatory
		}
	}
	if c.Token != "" {
		if err := accounts.Consume(ctx, securityOwner(ctx)); err != nil {
			return ctx, err
		}
	}
	switch op {
	case api.StaffAccessGetOperation:
		// Only the viewer's own grant summary, for rendering the unlock screen.
		return ctx, nil
	case api.AdminCategoryDeleteOperation, api.AdminUserActOperation:
		return admin.PanelRequest(ctx, true), nil
	case api.AdminBatchApplyOperation, api.AdminMediaApplyOperation,
		api.AdminPolicySaveOperation, api.AdminSiteAnnouncementSaveOperation, api.AdminSiteDocumentSaveOperation,
		api.AdminSiteSettingsSaveOperation, api.AdminSiteHelpCategorySaveOperation,
		api.StaffGrantPutOperation, api.StaffRolePutOperation:
		if err := auth.RequireApproval(ctx); err != nil {
			return ctx, err
		}
		return admin.PanelRequest(ctx, true), nil
	case api.AnalyticsMetricsGetOperation, api.GetStaffQualityOperation, api.SupportStatsOperation,
		api.SupportTemplatesOperation, api.SupportTemplateSaveOperation:
		return admin.PanelRequest(ctx, false), nil
	}
	if strings.HasPrefix(op, "Admin") || strings.HasPrefix(op, "Staff") {
		return admin.PanelRequest(ctx, false), nil
	}
	return ctx, nil
}

func writeSecurityError(w http.ResponseWriter, err error) bool {
	for _, e := range []error{admin.ErrStaffFactor, auth.ErrPermit, auth.ErrInvite, auth.ErrKey, auth.ErrCodeRequired, auth.ErrCode, auth.ErrExpired, auth.ErrMandatory, auth.ErrRepeatMail, auth.ErrRecovery, auth.ErrRevoked, auth.ErrLocked, auth.ErrWeak, admin.ErrStep, apperror.IncorrectPasswordError} {
		if !errors.Is(err, e) {
			continue
		}
		status := http.StatusForbidden
		message := e.Error()
		if e == auth.ErrRepeatMail || e == auth.ErrWeak {
			status = http.StatusBadRequest
		}
		if e == apperror.IncorrectPasswordError {
			message = "Incorrect current password"
		}
		w.Header().Set("Cache-Control", "private, no-store")
		sendErrorStringMessage(w, status, message)
		return true
	}
	return false
}
