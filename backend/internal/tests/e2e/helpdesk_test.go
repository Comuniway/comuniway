// SPDX-License-Identifier: MIT

package e2e

import (
	"slices"
	"testing"

	api "github.com/comuniway/comuniway/backend/internal/handler/generated"
	"github.com/gavv/httpexpect/v2"
	"github.com/stretchr/testify/require"
)

const (
	attachmentPath = helpPath + "/images"
	attachmentFile = attachmentPath + "/{id}"
	replyLibrary   = helpDesk + "/templates"
	supportSummary = helpDesk + "/stats"
)

func privatePNG(t *testing.T, c *httpexpect.Expect) int {
	t.Helper()
	var result api.SupportImageId
	c.POST(attachmentPath).WithMultipart().WithFileBytes("content", "private.png", samplePNG(t)).Expect().Status(200).JSON().Object().Decode(&result)
	require.Positive(t, result.ID)
	return result.ID
}

func TestHelpDeskAttachments(t *testing.T) {
	owner, _, a := administrator(t)
	worker, m := supportAgent(t, owner.ID)
	_, c := memberSession(t)
	_, other := memberSession(t)
	guest := expectCreate(t, globalConfig.URL)
	guest.POST(attachmentPath).WithMultipart().WithFileBytes("content", "image.png", samplePNG(t)).Expect().Status(401)
	c.POST(attachmentPath).WithMultipart().WithFileBytes("content", "fake.png", []byte("<svg/>")).Expect().Status(400)
	c.POST(attachmentPath).WithHeader("Origin", "https://untrusted.invalid").WithMultipart().WithFileBytes("content", "photo.png", samplePNG(t)).Expect().Status(403)
	c.POST(attachmentPath).WithMultipart().WithFileBytes("content", "oversize.jpg", make([]byte, 5<<20+1)).Expect().Status(413)
	id := privatePNG(t, c)
	otherID := privatePNG(t, other)
	guest.GET(attachmentFile, id).Expect().Status(401)
	c.GET(attachmentFile, id).Expect().Status(200).Header("Cache-Control").Contains("no-store")
	a.GET(attachmentFile, id).Expect().Status(403)
	create := map[string]any{"subject": "Закрытая заявка", "body": "Снимок", "category": "technical", "imageIds": []int{id, otherID}}
	c.POST(helpPath).WithJSON(create).Expect().Status(403)
	create["imageIds"] = []int{id, id}
	c.POST(helpPath).WithJSON(create).Expect().Status(403)
	create["imageIds"] = []int{id}
	var made api.SupportCreated
	c.POST(helpPath).WithJSON(create).Expect().Status(201).JSON().Object().Decode(&made)
	c.POST(helpPath).WithJSON(create).Expect().Status(403)
	require.Equal(t, []int{id}, getHelpTicket(m, helpDeskTicket, made.ID).Messages[0].ImageIds)
	other.GET(attachmentFile, id).Expect().Status(403)
	m.GET(attachmentFile, id).Expect().Status(200).Header("X-Content-Type-Options").IsEqual("nosniff")
	note := privatePNG(t, m)
	m.POST(helpDeskTicket, made.ID).WithJSON(map[string]any{"revision": 1, "action": "note", "body": "Служебное", "imageIds": []int{note}}).Expect().Status(204)
	a.GET(attachmentFile, note).Expect().Status(200)
	c.GET(attachmentFile, note).Expect().Status(403)
	var key string
	db := accountDB(t)
	require.NoError(t, db.QueryRow(t.Context(), "SELECT storage_key::text FROM support_images WHERE id=$1", note).Scan(&key))
	guest.GET("/storage/media/{name}", key).Expect().Status(404)
	// Unconfirmed staff sessions cannot use the shared attachment route.
	setVerified := func(uid int, verified bool) {
		t.Helper()
		_, e := db.Exec(t.Context(), "UPDATE security_sessions SET verified=$2 WHERE session_id IN (SELECT session_id FROM sessions WHERE user_id=$1)", uid, verified)
		require.NoError(t, e)
	}
	setVerified(worker.ID, false)
	m.GET(attachmentFile, id).Expect().Status(403)
	m.GET(attachmentFile, note).Expect().Status(403)
	c.GET(attachmentFile, id).Expect().Status(200)
	setVerified(worker.ID, true)
	m.GET(attachmentFile, id).Expect().Status(200)
	setVerified(owner.ID, false)
	a.GET(attachmentFile, note).Expect().Status(403)
	setVerified(owner.ID, true)
	a.GET(attachmentFile, note).Expect().Status(200)
	_, err := db.Exec(t.Context(), "UPDATE admin_staff_grants SET suspended=true WHERE user_id=$1", worker.ID)
	require.NoError(t, err)
	m.GET(attachmentFile, id).Expect().Status(403)
	m.GET(attachmentFile, note).Expect().Status(403)
	c.GET(attachmentFile, id).Expect().Status(200)
}

func TestHelpDeskRolesTemplates(t *testing.T) {
	chief, _, a := administrator(t)
	person, m := protectedStaffSession(t)
	var role api.StaffRole
	for _, r := range readStaffTeam(a).Roles {
		if r.Preset && slices.Contains(r.Permissions, "supportTechnical") {
			role = r
			break
		}
	}
	require.Positive(t, role.ID)
	change := api.StaffGrantChange{UserId: person.ID, RoleId: role.ID, RoleRevision: role.Revision,
		Password: chief.Password, Reason: "Обращения", CategoryIds: []int{}}
	a.PUT(staffGrantsPath).WithJSON(&change).Expect().Status(204)
	require.NotContains(t, readStaffAccess(m).Permissions, "reports")
	m.GET(workspacePath).Expect().Status(403)
	m.GET(adminOverview).Expect().Status(403)
	m.GET(helpDesk).Expect().Status(200)
	m.GET(supportSummary).WithQuery("days", 7).Expect().Status(403)
	in := api.StaffRoleChange{ID: role.ID, Revision: role.Revision, Name: role.Name, Rank: 1,
		Permissions: []string{"reports"}, Password: chief.Password, Reason: "Проверка изменения назначенной роли"}
	a.PUT(staffRolesPath).WithJSON(&in).Expect().Status(409)
	title := "Техническая помощь " + chief.Name
	body := map[string]any{"title": title, "id": 0, "revision": 0, "body": "Проверьте размер файла."}
	m.PUT(replyLibrary).WithJSON(body).Expect().Status(403)
	a.PUT(replyLibrary).WithJSON(body).Expect().Status(204)
	a.PUT(replyLibrary).WithJSON(body).Expect().Status(409)
	var templates api.SupportTemplateList
	m.GET(replyLibrary).Expect().Status(200).JSON().Object().Decode(&templates)
	for _, item := range templates.Items {
		if item.Title == title {
			body["id"] = item.ID
			body["revision"] = item.Revision
			break
		}
	}
	require.NotEqual(t, 0, body["id"])
	body["body"] = "Попробуйте ещё раз."
	a.PUT(replyLibrary).WithJSON(body).Expect().Status(204)
	body["remove"] = true
	a.PUT(replyLibrary).WithJSON(body).Expect().Status(409)
	body["revision"] = 2
	a.PUT(replyLibrary).WithJSON(body).Expect().Status(204)
	m.GET(replyLibrary).Expect().Status(200).Body().NotContains(title)
	require.Equal(t, 3, journalFor(a, "support", title).Total)
}

func TestHelpDeskStats(t *testing.T) {
	chief, _, a := administrator(t)
	worker, m := supportAgent(t, chief.ID)
	_, c := memberSession(t)
	get := func() api.SupportStats {
		var stats api.SupportStats
		a.GET(supportSummary).WithQuery("days", 30).Expect().Status(200).JSON().Object().Decode(&stats)
		return stats
	}
	before := get()
	id := newHelpTicket(c, "technical", "")
	m.POST(helpDeskTicket, id).WithJSON(map[string]any{"action": "reply", "revision": 1, "body": "Получили сообщение"}).Expect().Status(204)
	m.POST(helpDeskTicket, id).WithJSON(map[string]any{"action": "status", "status": "resolved", "revision": 2}).Expect().Status(204)
	c.POST(helpTicket, id).WithJSON(map[string]any{"action": "rate", "revision": 3, "rating": 4}).Expect().Status(204)
	late := newHelpTicket(c, "technical", "")
	m.POST(helpDeskTicket, late).WithJSON(map[string]any{"action": "assign", "revision": 1, "assigneeId": worker.ID}).Expect().Status(204)
	_, err := accountDB(t).Exec(t.Context(), "UPDATE support_tickets SET due_at=now()-interval '2 hours' WHERE id=$1", late)
	require.NoError(t, err)
	after := get()
	require.Equal(t, before.Total+2, after.Total)
	require.Equal(t, before.Overdue+1, after.Overdue)
	require.Equal(t, before.Ratings+1, after.Ratings)
	require.False(t, after.AverageFirstMinutes.Null)
	require.False(t, after.AverageResolutionMinutes.Null)
	for _, row := range after.Staff {
		if row.UserId == worker.ID {
			require.Equal(t, 1, row.Resolved)
			require.Equal(t, 1, row.Assigned)
			require.Equal(t, 1, row.Overdue)
			require.Equal(t, 4.0, row.AverageRating.Value)
			return
		}
	}
	t.Fatalf("missing support worker %d", worker.ID)
}

func TestHelpDeskStatsPeriods(t *testing.T) {
	_, _, a := administrator(t)
	_, c := memberSession(t)
	total := func(days int) int {
		t.Helper()
		var stats api.SupportStats
		a.GET(supportSummary).WithQuery("days", days).Expect().Status(200).JSON().Object().Decode(&stats)
		return stats.Total
	}
	a.GET(supportSummary).WithQuery("days", 366).Expect().Status(400)
	before := map[int]int{}
	for _, days := range []int{1, 7, 30, 90, 365} {
		before[days] = total(days)
	}
	id := newHelpTicket(c, "technical", "")
	require.Equal(t, before[1]+1, total(1))
	db := accountDB(t)
	// A ticket filed immediately before UTC midnight is outside today's cohort.
	_, err := db.Exec(t.Context(), "UPDATE support_tickets SET created_at=date_trunc('day',now(),'UTC') - interval '1 microsecond' WHERE id=$1", id)
	require.NoError(t, err)
	require.Equal(t, before[1], total(1))
	require.Equal(t, before[7]+1, total(7))
	// The first instant of the 365-day window still contributes to the annual total.
	_, err = db.Exec(t.Context(), "UPDATE support_tickets SET created_at=date_trunc('day',now(),'UTC') - 364 * interval '24 hours' WHERE id=$1", id)
	require.NoError(t, err)
	require.Equal(t, before[30], total(30))
	require.Equal(t, before[90], total(90))
	require.Equal(t, before[365]+1, total(365))
	_, err = db.Exec(t.Context(), "UPDATE support_tickets SET created_at=created_at - interval '1 microsecond' WHERE id=$1", id)
	require.NoError(t, err)
	require.Equal(t, before[365], total(365))
}
