// SPDX-License-Identifier: MIT

package handler

import (
	"context"
	"net/http"
	"strings"

	api "github.com/comuniway/comuniway/backend/internal/handler/generated"
	"github.com/comuniway/comuniway/backend/internal/repository/admin"
)

func (h *OgenHandler) SiteSettings(ctx context.Context) (api.SiteSettingsRes, error) {
	v, err := h.admin.SiteSettings(ctx)
	if err != nil {
		return nil, err
	}
	out := api.SiteSettings(v)
	return &out, nil
}

func (h *OgenHandler) AdminSiteSettings(ctx context.Context) (api.AdminSiteSettingsRes, error) {
	rows, err := h.admin.SiteHistory(ctx, adminSession(ctx))
	if err != nil {
		return nil, err
	}
	res := &api.SiteHistory{Items: make([]api.SiteRevision, len(rows))}
	for i, r := range rows {
		res.Items[i] = api.SiteRevision{Revision: r.Revision, Author: r.Author, Summary: r.Summary, CreatedAt: r.CreatedAt, Settings: api.SiteSettings(r.Settings)}
	}
	return res, nil
}

func (h *OgenHandler) AdminSiteSettingsSave(ctx context.Context, req *api.SiteSettingsChange) (api.AdminSiteSettingsSaveRes, error) {
	if req.Settings.Set == req.RestoreRevision.Set {
		return nil, admin.ErrInvalid
	}
	if err := h.admin.SaveSite(ctx, adminSession(ctx), req.Revision, req.RestoreRevision.Value, admin.SiteSettings(req.Settings.Value), req.Password); err != nil {
		return nil, err
	}
	return &api.AdminSiteSettingsSaveNoContent{}, nil
}

type uploadLimitKey struct{}

func siteUploadLimit(ctx context.Context) int64 {
	if limit, ok := ctx.Value(uploadLimitKey{}).(int64); ok {
		return limit
	}
	return maxMediaSize
}

// Only installed for dev and local development. Session lookup happens first.
// Keep sign-in, session discovery, public branding and service probes usable
// so an administrator can always end maintenance in a new browser session.
func (h *OgenHandler) siteGate(next http.Handler) http.Handler {
	if h.admin == nil {
		return next
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		p := strings.TrimRight(r.URL.Path, "/")
		if strings.HasPrefix(p, "/api/auth/security") || p == "/api/admin/access" {
			next.ServeHTTP(w, r)
			return
		}
		switch p {
		case "/api/version", "/api/site/settings", "/api/auth/login", "/api/auth/logout", "/api/auth/logout-all", "/api/user/me":
			next.ServeHTTP(w, r)
			return
		}
		ctx := r.Context()
		v, err := h.admin.SiteSettings(ctx)
		if err != nil {
			sendErrorStringMessage(w, http.StatusServiceUnavailable, "site_settings_unavailable")
			return
		}
		asset := strings.TrimPrefix(p, "/storage/media/")
		brand := asset != "" && (asset == v.Logo || asset == v.Icon)
		if v.Maintenance && !brand && h.admin.Check(ctx, adminSession(ctx)) != nil {
			w.Header().Set("Retry-After", "60")
			w.Header().Set("Cache-Control", "private, no-store")
			sendErrorStringMessage(w, http.StatusServiceUnavailable, "site_maintenance")
			return
		}
		write := r.Method != http.MethodGet && r.Method != http.MethodHead
		if write {
			disabled := ""
			switch {
			case p == "/api/user" && r.Method == http.MethodPost && !v.Registration:
				disabled = "registration"
			case p == "/api/posts" && r.Method == http.MethodPost && !v.Posts:
				disabled = "posts"
			case strings.HasPrefix(p, "/api/posts/") && strings.HasSuffix(p, "/comments") && !v.Comments:
				disabled = "comments"
			case strings.HasPrefix(p, "/api/posts/") && strings.HasSuffix(p, "/reactions/like") && !v.Likes:
				disabled = "likes"
			case (p == "/api/support" || strings.HasPrefix(p, "/api/support/")) && !v.Support:
				disabled = "support"
			case p == "/api/media" || p == "/api/support/images":
				if !v.Images {
					disabled = "images"
				} else {
					limit := int64(v.UploadLimitMiB) << 20
					r.Body = http.MaxBytesReader(w, r.Body, limit+(1<<20))
					r = r.WithContext(context.WithValue(ctx, uploadLimitKey{}, limit))
				}
			}
			if disabled != "" {
				w.Header().Set("Cache-Control", "private, no-store")
				sendErrorStringMessage(w, http.StatusForbidden, "site_disabled_"+disabled)
				return
			}
		}
		next.ServeHTTP(w, r)
	})
}
