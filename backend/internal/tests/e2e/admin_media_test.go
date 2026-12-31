// SPDX-License-Identifier: MIT

package e2e

import (
	"bytes"
	"crypto/rand"
	"image"
	"image/png"
	"path"
	"testing"
	"time"

	api "github.com/comuniway/comuniway/backend/internal/handler/generated"
	"github.com/gavv/httpexpect/v2"
	"github.com/stretchr/testify/require"
)

const (
	mediaPage         = "/api/admin/media"
	mediaStatsPath    = mediaPage + "/stats"
	mediaPlanPath     = mediaPage + "/preview"
	mediaApplyPath    = mediaPage + "/apply"
	mediaPrivateImage = mediaPage + "/{id}/image"
	reportImage       = "/api/media/report"
)

func samplePNG(t *testing.T) []byte {
	t.Helper()
	picture := image.NewNRGBA(image.Rect(0, 0, 8, 8))
	_, err := rand.Read(picture.Pix)
	require.NoError(t, err)
	var data bytes.Buffer
	require.NoError(t, png.Encode(&data, picture))
	return data.Bytes()
}

func sendPNG(c *httpexpect.Expect, data []byte) string {
	return c.POST("/api/media").WithMultipart().WithFileBytes("content", "photo.png", data).
		Expect().Status(200).JSON().Object().Value("url").String().Raw()
}

func findMedia(t *testing.T, a *httpexpect.Expect, url string) api.AdminMediaItem {
	t.Helper()
	var result api.AdminMediaPage
	a.GET(mediaPage).WithQuery("q", path.Base(url)).Expect().Status(200).JSON().Object().Decode(&result)
	require.Len(t, result.Items, 1)
	return result.Items[0]
}

func storageSummary(a *httpexpect.Expect) api.AdminMediaStatsResult {
	var stats api.AdminMediaStatsResult
	a.GET(mediaStatsPath).Expect().Status(200).JSON().Object().Decode(&stats)
	return stats
}

func mediaSelection(action string, ids ...int) map[string]any {
	return map[string]any{"action": action, "ids": ids}
}

func planMedia(a *httpexpect.Expect, input map[string]any) api.AdminMediaPlan {
	var result api.AdminMediaPlan
	a.POST(mediaPlanPath).WithJSON(input).Expect().Status(200).JSON().Object().Decode(&result)
	return result
}

func confirmMedia(a *httpexpect.Expect, plan api.AdminMediaPlan, password string, status int) {
	body := map[string]any{"token": plan.Token, "note": "Внутренняя заметка"}
	if plan.Action == "hide" || plan.Action == "block" {
		body["publicReason"] = "Изображение нарушает правила"
	}
	if password != "" {
		body["password"] = password
	}
	a.POST(mediaApplyPath).WithJSON(body).Expect().Status(status)
}

func TestAdminMediaPermissionsAndCatalog(t *testing.T) {
	_, _, a := administrator(t)
	user, c := memberSession(t)
	_, other := memberSession(t)
	guest := expectCreate(t, globalConfig.URL)
	before := storageSummary(a)
	data := samplePNG(t)
	url := sendPNG(c, data)
	require.Equal(t, url, sendPNG(other, data))
	item := findMedia(t, a, url)
	require.Equal(t, int64(2), item.Uploads)
	require.Len(t, item.Uploaders, 2)
	require.Equal(t, user.ID, item.Uploaders[0].UserId)
	require.Equal(t, "png", string(item.Format))
	require.Equal(t, "unused", string(item.State))
	require.False(t, item.CanQuarantine)
	require.Equal(t, int64(len(data)), item.Bytes)
	after := storageSummary(a)
	require.Equal(t, before.Duplicates+1, after.Duplicates)
	require.Equal(t, before.Files+1, after.Files)
	require.Equal(t, before.Images+1, after.Images)
	require.Equal(t, before.Bytes+item.Bytes, after.Bytes)
	require.Equal(t, before.Uploads+2, after.Uploads)
	require.NotEmpty(t, after.Trend)
	require.NotEmpty(t, after.Top)
	a.GET(mediaPage).WithQuery("q", "@"+user.Name).WithQuery("format", "png").WithQuery("state", "duplicates").
		WithQuery("minBytes", len(data)).WithQuery("maxBytes", len(data)).WithQuery("since", time.Now().UTC().Add(-time.Hour).Format(time.RFC3339)).
		WithQuery("largest", true).Expect().Status(200).JSON().Object().Value("total").IsEqual(1)
	a.GET(mediaPage).WithQuery("q", item.FileName).WithQuery("maxBytes", 1).Expect().Status(200).JSON().Object().Value("total").IsEqual(0)
	a.GET(mediaPage).WithQuery("minBytes", 5).WithQuery("maxBytes", 1).Expect().Status(400)
	a.GET(mediaPrivateImage, item.ID).Expect().Status(200).Header("Cache-Control").Contains("no-store")
	guest.GET("/storage/media/" + item.FileName).Expect().Status(200).Header("Cache-Control").Contains("no-store")
	selection := mediaSelection("quarantine", item.ID)
	a.POST(mediaPlanPath).WithJSON(selection).Expect().Status(409)
	a.POST(mediaPlanPath).WithHeader("Origin", "https://untrusted.invalid").WithJSON(selection).Expect().Status(403)
	check := func(client *httpexpect.Expect, status int) {
		client.GET(mediaPage).Expect().Status(status).Header("Cache-Control").Contains("no-store")
		client.GET(mediaStatsPath).Expect().Status(status)
		client.GET(mediaPrivateImage, item.ID).Expect().Status(status)
		client.POST(mediaPlanPath).WithJSON(selection).Expect().Status(status)
		client.POST(mediaApplyPath).WithJSON(map[string]string{"token": "7cb20bc2-7b11-4bf8-ac47-2d7de3ca7388", "note": "Проверка"}).Expect().Status(status)
	}
	check(guest, 401)
	for _, role := range []string{"member", "moderator", "rude"} {
		setRole(t, user.ID, role)
		check(c, 403)
	}
}

func profileMedia(name, avatar, banner string) map[string]string {
	return map[string]string{"displayName": name, "avatarUrl": avatar, "bannerUrl": banner,
		"description": "", "city": "", "country": "", "website": ""}
}

func TestAdminMediaReportAndProfileAppeal(t *testing.T) {
	_, _, a := administrator(t)
	author, c := memberSession(t)
	_, r := memberSession(t)
	guest := expectCreate(t, globalConfig.URL)
	before := overview(a)
	url := sendPNG(c, samplePNG(t))
	profile := profileMedia(author.Name, url, url)
	c.PUT(profilePath).WithJSON(profile).Expect().Status(200)
	asset := findMedia(t, a, url)
	require.Len(t, asset.Uses, 2)
	body := map[string]any{"kind": "avatar", "subjectId": author.ID, "fileName": asset.FileName, "reason": "Проверьте аватар"}
	guest.PUT(reportImage).WithJSON(body).Expect().Status(401)
	c.PUT(reportImage).WithJSON(body).Expect().Status(409)
	r.PUT(reportImage).WithHeader("Origin", "https://untrusted.invalid").WithJSON(body).Expect().Status(403)
	for range 2 {
		r.PUT(reportImage).WithJSON(body).Expect().Status(204)
	}
	require.Equal(t, before.Pending+1, overview(a).Pending)
	report := nextReport(t, a, before.Pending+1)
	require.Equal(t, "media", string(report.Kind))
	require.Equal(t, asset.ID, report.MediaId.Value)
	require.Equal(t, author.ID, report.AuthorId)
	require.False(t, report.MediaChanged.Value)
	require.True(t, findMedia(t, a, url).Uses[0].Pending)
	a.PUT(decide, report.ID).WithJSON(map[string]any{"action": "hide", "note": "Внутренняя заметка", "publicReason": "Правило аватаров"}).Expect().Status(204)
	require.Equal(t, before.Pending, overview(a).Pending)
	record := findMedia(t, a, url)
	require.True(t, record.Uses[0].HideId.Set)
	require.False(t, record.Uses[0].Visible)
	require.True(t, record.Uses[1].Visible)
	guest.GET("/storage/media/" + asset.FileName).Expect().Status(200)
	c.PUT(profilePath).WithJSON(profile).Expect().Status(409)
	r.PUT(reportImage).WithJSON(body).Expect().Status(409)
	c.GET(notificationsPath).Expect().Status(200).Body().Contains("Правило аватаров").NotContains("Внутренняя заметка")
	actions := personal(c)
	require.Len(t, actions, 1)
	require.Equal(t, "media", string(actions[0].Kind))
	require.Equal(t, "Правило аватаров", actions[0].Reason)
	require.Empty(t, personal(r))
	appeal := submitAppeal(c, actions[0], "Проверьте исходное фото")
	list := appealPage(a, author.Name, "open")
	require.Len(t, list.Items, 1)
	require.Equal(t, asset.ID, list.Items[0].MediaId.Value)
	c.GET(decisionsPath).Expect().Status(200).Body().NotContains("mediaId").NotContains(asset.FileName)
	newPhoto := sendPNG(c, samplePNG(t))
	profile["avatarUrl"] = newPhoto
	c.PUT(profilePath).WithJSON(profile).Expect().Status(200)
	reviewAppeal(a, appeal.ID, 1, "reverse", "Отменяем скрытие", 204)
	guest.GET(publicMemberPath, author.ID).Expect().Status(200).Body().Contains(newPhoto).Contains(url)
	require.Len(t, findMedia(t, a, url).Uses, 1)
	require.Equal(t, "reversed", string(personal(c)[0].State))
	a.GET(journalPath).WithQuery("scope", "media").WithQuery("q", asset.FileName).Expect().Status(200).JSON().Object().Value("total").IsEqual(2)
}

func postImage(c *httpexpect.Expect, url, second string) int {
	return int(c.POST(postCreatePath).WithJSON(map[string]any{"category": "default", "title": "Пост с изображениями", "type": "Обсуждение",
		"contentMd": "Исходный текст ![план](" + url + ")", "files": []string{url, second}}).Expect().Status(201).JSON().Object().Value("id").Number().Raw())
}

func TestAdminMediaSharedImageAndBlock(t *testing.T) {
	_, _, a := administrator(t)
	user, c := memberSession(t)
	author, writer := memberSession(t)
	defer archiveTestActivity(t, author.ID)
	guest := expectCreate(t, globalConfig.URL)
	data := samplePNG(t)
	url := sendPNG(c, data)
	c.PUT(profilePath).WithJSON(profileMedia(user.Name, url, "")).Expect().Status(200)
	second := sendPNG(writer, samplePNG(t))
	id := postImage(writer, url, second)
	item := findMedia(t, a, url)
	require.Len(t, item.Uses, 2)
	require.Equal(t, id, item.Uses[1].SubjectId)
	require.Equal(t, "post", string(item.Uses[1].Kind))
	post := func() *httpexpect.String {
		return guest.GET("/api/posts/{id}", id).Expect().Status(200).Body()
	}
	post().Contains(url).Contains(second)
	selection := mediaSelection("hide", item.ID)
	selection["linkId"] = item.Uses[1].ID
	plan := planMedia(a, selection)
	require.Len(t, plan.Items, 1)
	require.Equal(t, item.Uses[1].ID, plan.LinkId.Value)
	a.POST(mediaApplyPath).WithJSON(map[string]any{"token": plan.Token, "note": "Скрытие"}).Expect().Status(400)
	confirmMedia(a, plan, "", 204)
	confirmMedia(a, plan, "", 409)
	post().NotContains(item.FileName).Contains("/media-hidden.svg").Contains("Исходный текст").Contains(second)
	guest.GET(publicMemberPath, user.ID).Expect().Status(200).Body().Contains(url)
	guest.GET("/storage/media/" + item.FileName).Expect().Status(200)
	require.Empty(t, personal(c))
	require.Len(t, personal(writer), 1)
	restoreLink := func(hide int) {
		a.PUT(restore, hide).WithJSON(map[string]string{"note": "Повторная проверка"}).Expect().Status(204)
	}
	restoreLink(findMedia(t, a, url).Uses[1].HideId.Value)
	post().Contains(url).Contains(second)

	block := planMedia(a, mediaSelection("block", item.ID))
	confirmMedia(a, block, "", 204)
	blocked := findMedia(t, a, url)
	require.Equal(t, "blocked", string(blocked.State))
	require.False(t, blocked.CanQuarantine)
	guest.GET("/storage/media/" + item.FileName).Expect().Status(404)
	a.GET(mediaPrivateImage, item.ID).Expect().Status(200)
	guest.GET(publicMemberPath, user.ID).Expect().Status(200).Body().NotContains(url)
	post().NotContains(item.FileName).Contains(second)
	c.POST("/api/media").WithMultipart().WithFileBytes("content", "copy.png", data).Expect().Status(409)
	a.POST(mediaPlanPath).WithJSON(mediaSelection("quarantine", item.ID)).Expect().Status(409)
	restoreLink(blocked.Uses[0].HideId.Value)
	guest.GET(publicMemberPath, user.ID).Expect().Status(200).Body().Contains(url)
	post().NotContains(item.FileName)
	restoreLink(blocked.Uses[1].HideId.Value)
	post().Contains(url).Contains(second)
	require.Equal(t, "active", string(findMedia(t, a, url).State))
}

func TestAdminMediaQuarantineRequiresFreshConfirmation(t *testing.T) {
	actor, _, a := administrator(t)
	_, _, other := administrator(t)
	user, c := memberSession(t)
	guest := expectCreate(t, globalConfig.URL)
	data := samplePNG(t)
	url := sendPNG(c, data)
	item := findMedia(t, a, url)
	second := sendPNG(c, samplePNG(t))
	next := findMedia(t, a, second)
	pool := accountDB(t)
	sql := func(q string, args ...any) {
		t.Helper()
		_, err := pool.Exec(t.Context(), q, args...)
		require.NoError(t, err)
	}
	age := func() {
		sql("UPDATE media_assets SET last_used_at=now()-INTERVAL '2 days' WHERE id IN ($1,$2)", item.ID, next.ID)
	}
	age()
	batch := mediaSelection("quarantine", item.ID, next.ID)
	plan := planMedia(a, batch)
	require.Len(t, plan.Items, 2)
	confirmMedia(other, plan, "", 409)
	sql("INSERT INTO post_drafts(user_id,revision,draft) VALUES($1,1,jsonb_build_object('content',$2::text))", user.ID, "Приватный черновик ![фото]("+url+")")
	confirmMedia(a, plan, "", 409)
	require.Equal(t, "unused", string(findMedia(t, a, second).State))
	draft := findMedia(t, a, url)
	require.Equal(t, int64(1), draft.Drafts)
	require.Empty(t, draft.Uses)
	age()
	a.GET(mediaPage).WithQuery("kind", "draft").WithQuery("q", item.FileName).Expect().Status(200).Body().NotContains("Приватный черновик")
	a.POST(mediaPlanPath).WithJSON(batch).Expect().Status(409)
	sql("DELETE FROM post_drafts WHERE user_id=$1", user.ID)
	require.False(t, findMedia(t, a, url).CanQuarantine)
	age()
	stale := planMedia(a, batch)
	require.Equal(t, url, sendPNG(c, data))
	age()
	confirmMedia(a, stale, "", 409)
	expired := planMedia(a, batch)
	sql("UPDATE media_previews SET expires_at=now() WHERE actor_id=$1", actor.ID)
	confirmMedia(a, expired, "", 409)
	before := storageSummary(a)
	confirmMedia(a, planMedia(a, batch), "", 204)
	after := storageSummary(a)
	require.Equal(t, before.Bytes, after.Bytes)
	require.Equal(t, before.Quarantined+2, after.Quarantined)
	require.Equal(t, before.QuarantineBytes+item.Bytes+next.Bytes, after.QuarantineBytes)
	guest.GET("/storage/media/" + item.FileName).Expect().Status(404)
	c.PUT(profilePath).WithJSON(profileMedia(user.Name, url, "")).Expect().Status(409)
	c.POST("/api/media").WithMultipart().WithFileBytes("content", "copy.png", data).Expect().Status(409)
	purge := mediaSelection("purge", item.ID)
	a.POST(mediaPlanPath).WithJSON(purge).Expect().Status(409)
	a.POST(mediaPlanPath).WithJSON(mediaSelection("purge", item.ID, next.ID)).Expect().Status(400)
	confirmMedia(a, planMedia(a, mediaSelection("release", next.ID)), "", 204)
	guest.GET("/storage/media/" + next.FileName).Expect().Status(200)
	sql("UPDATE media_assets SET quarantined_at=now()-INTERVAL '31 days' WHERE id=$1", item.ID)
	ready := findMedia(t, a, url)
	require.True(t, ready.CanPurge)
	require.True(t, ready.PurgeAfter.Set)
	a.GET(mediaPrivateImage, item.ID).Expect().Status(200)
	removal := planMedia(a, purge)
	confirmMedia(a, removal, "", 403)
	confirmMedia(a, removal, "bad-password", 403)
	a.GET(mediaPrivateImage, item.ID).Expect().Status(200)
	confirmMedia(a, removal, actor.Password, 204)
	a.GET(mediaPrivateImage, item.ID).Expect().Status(404)
	a.GET(mediaPage).WithQuery("q", item.FileName).Expect().Status(200).JSON().Object().Value("total").IsEqual(0)
	require.Equal(t, before.Bytes-item.Bytes, storageSummary(a).Bytes)
	a.GET(journalPath).WithQuery("scope", "media").WithQuery("q", item.FileName).Expect().Status(200).JSON().Object().Value("total").IsEqual(2)
}

func TestAdminMediaObservationAndReplacedBanner(t *testing.T) {
	_, _, a := administrator(t)
	user, c := memberSession(t)
	reporter, r := memberSession(t)
	guest := expectCreate(t, globalConfig.URL)
	old := policy(a)
	next := policy(a)
	for i, rule := range next.Rules {
		if rule.Code == "reportsHour" {
			next.Rules[i].Threshold = 1
			next.Rules[i].Enabled = true
			next.Rules[i].Action = "block"
		}
	}
	a.PUT(policyPath).WithJSON(&next).Expect().Status(200)
	defer func() { old.Version = policy(a).Version; a.PUT(policyPath).WithJSON(&old).Expect().Status(200) }()
	url := sendPNG(c, samplePNG(t))
	c.PUT(profilePath).WithJSON(profileMedia(user.Name, "", url)).Expect().Status(200)
	before := overview(a)
	r.PUT(reportProfile, user.ID).WithJSON(map[string]string{"reason": "Первая жалоба"}).Expect().Status(204)
	body := map[string]any{"kind": "banner", "subjectId": user.ID, "fileName": path.Base(url), "reason": "Вторая жалоба"}
	r.PUT(reportImage).WithJSON(body).Expect().Status(204)
	require.Equal(t, "observe", string(policy(a).Mode))
	events := signals(a, "pending", "reportsHour")
	require.NotEmpty(t, events.Items)
	require.Equal(t, reporter.ID, events.Items[0].Item.AuthorId)
	require.Equal(t, "report", string(events.Items[0].Item.Kind))
	require.Equal(t, "Вторая жалоба", events.Items[0].Item.Excerpt)
	require.Empty(t, personal(r))
	require.Empty(t, personal(c))
	require.Equal(t, "active", string(findMedia(t, a, url).State))
	guest.GET("/storage/media/" + path.Base(url)).Expect().Status(200)
	guest.GET(publicMemberPath, user.ID).Expect().Status(200).Body().Contains(url)

	current := sendPNG(c, samplePNG(t))
	c.PUT(profilePath).WithJSON(profileMedia(user.Name, "", current)).Expect().Status(200)
	r.PUT(reportImage).WithJSON(body).Expect().Status(409)
	report := nextReport(t, a, before.Pending+2)
	require.True(t, report.MediaChanged.Value)
	require.Equal(t, "media", string(report.Kind))
	a.PUT(decide, report.ID).WithJSON(map[string]string{"action": "hide", "note": "Проверка", "publicReason": "Правило"}).Expect().Status(409)
	guest.GET(publicMemberPath, user.ID).Expect().Status(200).Body().Contains(current).NotContains(url)
	asset := findMedia(t, a, url)
	require.True(t, asset.Uses[0].Detached)
	require.True(t, asset.Uses[0].Pending)
	_, err := accountDB(t).Exec(t.Context(), "UPDATE media_assets SET last_used_at=now()-INTERVAL '2 days' WHERE id=$1", asset.ID)
	require.NoError(t, err)
	a.POST(mediaPlanPath).WithJSON(mediaSelection("quarantine", asset.ID)).Expect().Status(409)
	a.PUT(decide, report.ID).WithJSON(map[string]string{"action": "dismiss", "note": "Обложка обновлена"}).Expect().Status(204)
	require.Empty(t, findMedia(t, a, url).Uses)
	first := nextReport(t, a, before.Pending+1)
	a.PUT(decide, first.ID).WithJSON(map[string]string{"action": "dismiss", "note": "Проверено"}).Expect().Status(204)
	require.Equal(t, before.Pending, overview(a).Pending)
}
