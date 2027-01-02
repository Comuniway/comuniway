// SPDX-License-Identifier: MIT

package e2e

import (
	"testing"
	"time"

	api "github.com/comuniway/comuniway/backend/internal/handler/generated"
	"github.com/gavv/httpexpect/v2"
	"github.com/google/uuid"
	"github.com/stretchr/testify/require"
)

const siteNoticesPath = "/api/site/announcements"
const siteNoticeAdminPath = "/api/admin/site/announcements"

func siteNotices(c *httpexpect.Expect, home bool) *httpexpect.String {
	result := c.GET(siteNoticesPath).WithQuery("home", home).Expect().Status(200)
	result.Header("Cache-Control").Contains("no-store")
	return result.Body()
}

func siteNotice(t *testing.T, c *httpexpect.Expect, title string) api.AdminSiteAnnouncement {
	t.Helper()
	var page api.AdminSiteAnnouncementPage
	c.GET(siteNoticeAdminPath).Expect().Status(200).JSON().Object().Decode(&page)
	for _, item := range page.Items {
		if item.Title == title {
			return item
		}
	}
	t.Fatal("missing announcement")
	return api.AdminSiteAnnouncement{}
}

func TestSiteAnnouncements(t *testing.T) {
	chief, _, admin := administrator(t)
	user, member := memberSession(t)
	guest := expectCreate(t, globalConfig.URL)
	now := time.Now().UTC()
	title := "Баннер " + chief.Name
	item := map[string]any{"id": 0, "revision": 0, "placement": "home", "title": title, "body": "Текст",
		"startsAt": now.Add(-time.Hour), "endsAt": now.Add(time.Hour), "published": false, "audience": []string{"guest"}}
	guest.GET(siteNoticeAdminPath).Expect().Status(401)
	guest.PUT(siteNoticeAdminPath).WithJSON(item).Expect().Status(401)
	setRole(t, user.ID, "moderator")
	member.GET(siteNoticeAdminPath).Expect().Status(403)
	member.PUT(siteNoticeAdminPath).WithJSON(item).Expect().Status(403)
	admin.PUT(siteNoticeAdminPath).WithJSON(item).Expect().Status(204)
	draft := siteNotice(t, admin, title)
	require.False(t, draft.Published)
	siteNotices(guest, true).NotContains(title)
	item["id"], item["revision"], item["published"] = draft.ID, draft.Revision, true
	admin.PUT(siteNoticeAdminPath).WithJSON(item).Expect().Status(403)
	item["password"] = "wrong"
	admin.PUT(siteNoticeAdminPath).WithJSON(item).Expect().Status(403)
	item["password"] = chief.Password
	admin.PUT(siteNoticeAdminPath).WithJSON(item).Expect().Status(204)
	current := siteNotice(t, admin, title)
	require.Equal(t, draft.Revision+1, current.Revision)
	siteNotices(guest, true).Contains(title).NotContains("audience").NotContains("views").NotContains("password")
	siteNotices(guest, false).NotContains(title)
	siteNotices(member, true).NotContains(title)
	siteNotices(admin, true).NotContains(title)

	// Late, repeated and out-of-scope events cannot inflate the counts.
	event := func(c *httpexpect.Expect, revision int, visitor, action string, status int) {
		c.POST(siteNoticesPath + "/events").WithJSON(map[string]any{
			"id": current.ID, "revision": revision, "visitorId": visitor, "action": action,
		}).Expect().Status(status)
	}
	event(guest, current.Revision, uuid.Nil.String(), "view", 400)
	event(guest, draft.Revision, uuid.NewString(), "view", 204)
	event(member, current.Revision, uuid.NewString(), "dismiss", 204)
	visitor := uuid.NewString()
	for _, action := range []string{"view", "view", "dismiss", "view", "dismiss"} {
		event(guest, current.Revision, visitor, action, 204)
	}
	event(guest, current.Revision, uuid.NewString(), "view", 204)
	counts := siteNotice(t, admin, title)
	require.Equal(t, 2, counts.Views)
	require.Equal(t, 1, counts.Dismissals)
	delete(item, "password")
	item["published"] = false
	admin.PUT(siteNoticeAdminPath).WithJSON(item).Expect().Status(409)
	item["revision"] = current.Revision
	admin.PUT(siteNoticeAdminPath).WithJSON(item).Expect().Status(403)
	item["password"] = chief.Password
	admin.PUT(siteNoticeAdminPath).WithJSON(item).Expect().Status(204)
	siteNotices(guest, true).NotContains(title)
	event(guest, current.Revision, uuid.NewString(), "dismiss", 204)
	require.Equal(t, 2, siteNotice(t, admin, title).Views)

	var writes int
	require.NoError(t, accountDB(t).QueryRow(t.Context(), `SELECT count(*) FROM site_audit
        WHERE actor_id=$1 AND entity_id=$2 AND action='site_announcement'`, chief.ID, current.ID).Scan(&writes))
	require.Equal(t, 3, writes)
}

func TestSiteAnnouncementSchedule(t *testing.T) {
	chief, _, admin := administrator(t)
	user, member := memberSession(t)
	now := time.Now().UTC()
	title := "Оповещение " + chief.Name
	item := map[string]any{"id": 0, "revision": 0, "placement": "global", "title": title, "body": "Обновление",
		"startsAt": now.Add(2 * time.Hour), "endsAt": now.Add(time.Hour), "published": false, "audience": []string{"member"}}
	admin.PUT(siteNoticeAdminPath).WithJSON(item).Expect().Status(400)
	item["endsAt"] = now.Add(3 * time.Hour)
	item["audience"] = []string{"member", "member"}
	admin.PUT(siteNoticeAdminPath).WithJSON(item).Expect().Status(400)
	item["audience"] = []string{"member"}
	item["password"], item["published"] = chief.Password, true
	admin.PUT(siteNoticeAdminPath).WithJSON(item).Expect().Status(204)
	scheduled := siteNotice(t, admin, title)
	siteNotices(member, false).NotContains(title)
	item["id"], item["revision"] = scheduled.ID, scheduled.Revision
	item["startsAt"] = now.Add(-time.Hour)
	admin.PUT(siteNoticeAdminPath).WithJSON(item).Expect().Status(204)
	siteNotices(member, false).Contains(title)
	siteNotices(member, true).Contains(title)
	setRole(t, user.ID, "moderator")
	siteNotices(member, false).NotContains(title)
	setRole(t, user.ID, "member")
	_, err := accountDB(t).Exec(t.Context(), `UPDATE site_announcements SET ends_at=now() WHERE id=$1`, scheduled.ID)
	require.NoError(t, err)
	siteNotices(member, true).NotContains(title)
}
