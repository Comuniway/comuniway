// SPDX-License-Identifier: MIT

package e2e

import (
	"strings"
	"testing"

	api "github.com/comuniway/comuniway/backend/internal/handler/generated"
	"github.com/gavv/httpexpect/v2"
	"github.com/stretchr/testify/require"
)

const siteConfigPath = "/api/admin/site/settings"

func currentSite(t *testing.T, a *httpexpect.Expect) api.SiteRevision {
	t.Helper()
	var history api.SiteHistory
	a.GET(siteConfigPath).Expect().Status(200).JSON().Object().Decode(&history)
	require.NotEmpty(t, history.Items)
	return history.Items[0]
}

func TestSiteSettingsPermissionsAndGates(t *testing.T) {
	chief, _, a := administrator(t)
	_, c := memberSession(t)
	guest := expectCreate(t, globalConfig.URL)
	guest.GET(siteConfigPath).Expect().Status(401)
	c.GET(siteConfigPath).Expect().Status(403)
	guest.GET("/api/site/settings").Expect().Status(200).Header("Cache-Control").Contains("no-store")
	base := currentSite(t, a)
	v := base.Settings
	require.True(t, v.Registration && v.Posts && v.Comments && v.Likes && v.Support && v.Images && !v.Maintenance)
	v.Registration = false
	v.Posts = false
	v.Comments = false
	v.Likes = false
	v.Support = false
	v.Images = false
	change := map[string]any{"revision": base.Revision, "settings": v, "password": "wrong"}
	c.PUT(siteConfigPath).WithJSON(change).Expect().Status(403)
	a.PUT(siteConfigPath).WithJSON(change).Expect().Status(403)
	change["password"] = chief.Password
	a.PUT(siteConfigPath).WithHeader("Origin", "https://other.invalid").WithJSON(change).Expect().Status(403)
	a.PUT(siteConfigPath).WithJSON(change).Expect().Status(204)
	a.PUT(siteConfigPath).WithJSON(change).Expect().Status(409)
	guest.POST("/api/user").WithJSON(map[string]string{}).Expect().Status(403).Body().Contains("site_disabled_registration")
	c.POST("/api/posts").Expect().Status(403)
	c.POST("/api/posts/1/comments").Expect().Status(403)
	c.PUT("/api/posts/1/reactions/like").Expect().Status(403)
	c.PUT("/api/posts/2147483647/reactions/favorite").WithJSON(map[string]bool{"active": true}).Expect().Status(404)
	c.POST("/api/media").Expect().Status(403)
	c.POST("/api/support").Expect().Status(403)
	c.GET("/api/support").Expect().Status(200)
	c.GET("/api/posts").Expect().Status(200)
	now := currentSite(t, a)
	require.Equal(t, v, now.Settings)
	require.Equal(t, chief.Name, now.Author)
	require.Equal(t, base.Revision+1, now.Revision)
	a.PUT(siteConfigPath).WithJSON(map[string]any{"revision": now.Revision, "restoreRevision": base.Revision, "password": chief.Password}).Expect().Status(204)
	require.Equal(t, base.Settings, currentSite(t, a).Settings)
	a.GET("/api/admin/journal").WithQuery("scope", "site").Expect().Status(200).Body().Contains("site_settings").NotContains(chief.Password)
}

func TestSiteSettingsMaintenance(t *testing.T) {
	chief, _, a := administrator(t)
	_, c := memberSession(t)
	guest := expectCreate(t, globalConfig.URL)
	base := currentSite(t, a)
	v := base.Settings
	v.Maintenance = true
	v.MaintenanceMessage = "Технические работы"
	a.PUT(siteConfigPath).WithJSON(map[string]any{"revision": base.Revision, "settings": v, "password": chief.Password}).Expect().Status(204)
	guest.GET("/api/forum/overview").Expect().Status(503).Header("Retry-After").Equal("60")
	c.GET("/api/posts").Expect().Status(503)
	guest.GET("/api/version").Expect().Status(200)
	guest.GET("/api/site/settings").Expect().Status(200).JSON().Object().Value("maintenance").Boolean().IsTrue()
	guest.POST("/api/auth/login").WithJSON(map[string]string{}).Expect().Status(400)
	a.GET("/api/admin/access").Expect().Status(200)
	a.GET("/api/posts").Expect().Status(200)
	a.PUT(siteConfigPath).WithJSON(map[string]any{"revision": currentSite(t, a).Revision, "restoreRevision": base.Revision, "password": chief.Password}).Expect().Status(204)
	c.GET("/api/posts").Expect().Status(200)
}

func TestSiteSettingsBranding(t *testing.T) {
	chief, _, a := administrator(t)
	_, c := memberSession(t)
	base := currentSite(t, a)
	v := base.Settings
	v.UploadLimitMiB = 1
	v.Logo = "https://invalid.example/a.png"
	save := func(code int) {
		a.PUT(siteConfigPath).WithJSON(map[string]any{"revision": base.Revision, "settings": v, "password": chief.Password}).Expect().Status(code)
	}
	save(400)
	var upload api.MediaUploadResponse
	a.POST("/api/media").WithMultipart().WithFileBytes("content", "brand.png", samplePNG(t)).Expect().Status(200).JSON().Object().Decode(&upload)
	_, v.Logo, _ = strings.Cut(upload.URL.Path, "/storage/media/")
	require.NotEmpty(t, v.Logo)
	v.Icon = v.Logo
	save(204)
	c.POST("/api/media").WithMultipart().WithFileBytes("content", "big.png", make([]byte, 1<<20+1)).Expect().Status(413)
	c.POST("/api/support/images").WithMultipart().WithFileBytes("content", "large.png", make([]byte, 1<<20+1)).Expect().Status(413)
	db := accountDB(t)
	var n int
	require.NoError(t, db.QueryRow(t.Context(), "SELECT references_count FROM media_catalog WHERE file_name=$1 AND NOT can_quarantine", v.Logo).Scan(&n))
	require.GreaterOrEqual(t, n, 2)
	a.PUT(siteConfigPath).WithJSON(map[string]any{"revision": currentSite(t, a).Revision, "restoreRevision": base.Revision, "password": chief.Password}).Expect().Status(204)
}
