// SPDX-License-Identifier: MIT

package e2e

import (
	"testing"

	api "github.com/comuniway/comuniway/backend/internal/handler/generated"
	"github.com/stretchr/testify/require"
)

const qualityURL = "/api/admin/staff/quality"

func TestAdminTeamQuality(t *testing.T) {
	chief, _, a := administrator(t)
	worker, m := protectedStaffSession(t)
	author, owner := memberSession(t)
	defer archiveTestActivity(t, author.ID)
	_, reader := memberSession(t)
	db := accountDB(t)
	_, err := db.Exec(t.Context(), `INSERT INTO admin_staff_grants(user_id,role_id,granted_by,all_categories)
  SELECT $1,id,$2,true FROM admin_staff_roles WHERE preset AND rank=2`, worker.ID, chief.ID)
	require.NoError(t, err)
	expectCreate(t, globalConfig.URL).GET(qualityURL).Expect().Status(401)
	m.GET(qualityURL).Expect().Status(403)
	m.GET(alertsURL).Expect().Status(403)
	m.GET(journalPath).Expect().Status(403)
	for i := 0; i < 3; i++ {
		post := taggedPost(owner, "default", "employee-review")
		reader.PUT(reportPost, post).WithJSON(map[string]string{"reason": "Спам"}).Expect().Status(204)
		pending := nextReport(t, a, overview(a).Pending)
		require.Equal(t, post, pending.PostId.Value)
		_, err = db.Exec(t.Context(), `UPDATE desk_cases SET opened_at=now()-INTERVAL '40 days'
   WHERE kind='post' AND target_id=$1 AND pending>0`, post)
		require.NoError(t, err)
		body := map[string]any{"action": "hide", "note": "Модерация", "publicReason": "Правило форума"}
		if i == 0 {
			body["sanction"] = issueWithReport(adminDetails(a, author.ID).Account, "warn")
		}
		m.PUT(decide, pending.ID).WithJSON(body).Expect().Status(204)
		var decision api.ModerationDecision
		for _, d := range personal(owner) {
			if d.Kind == "post" && d.ID == pending.ID {
				decision = d
				break
			}
		}
		require.Equal(t, pending.ID, decision.ID)
		appeal := submitAppeal(owner, decision, "Проверить заново")
		reviewAppeal(m, appeal.ID, 1, "uphold", "Своя жалоба", 403)
		reviewAppeal(a, appeal.ID, 1, "reverse", "Восстановлено", 204)
	}
	var page api.StaffQuality
	a.GET(qualityURL).Expect().Status(200).JSON().Object().Decode(&page)
	var metric api.StaffMetrics
	for _, item := range page.Items {
		if item.UserId == worker.ID {
			metric = item
		}
	}
	require.Equal(t, 3, metric.Reviewed)
	require.Equal(t, 3, metric.RecentCases)
	require.Zero(t, metric.RecentTemporaryBans)
	require.Zero(t, metric.RecentPermanentBans)
	require.Equal(t, 3, metric.Overdue)
	require.Equal(t, 1, metric.Sanctions)
	require.Equal(t, 3, metric.Appealed)
	require.Equal(t, 3, metric.Reversed)
	require.Equal(t, 3, metric.MistakenHides)
	require.False(t, metric.LastActivity.Null)
	var seen bool
	for _, item := range page.Alerts {
		if item.UserId == worker.ID {
			seen = true
		}
	}
	require.True(t, seen)
	a.GET(alertsURL).WithQuery("limit", 100).Expect().Status(200).Body().Contains(worker.Name)
	require.Equal(t, 2, readStaffAccess(m).Rank, "a signal is not a suspension")
}

func TestAdminTeamSitePermissions(t *testing.T) {
	chief, _, a := administrator(t)
	person, m := protectedStaffSession(t)
	role := staffPreset(t, a, 3)
	change := api.StaffGrantChange{UserId: person.ID, RoleId: role.ID, RoleRevision: role.Revision, Password: chief.Password,
		CategoryIds: []int{0}, Reason: "Модерация"}
	a.PUT(staffGrantsPath).WithJSON(&change).Expect().Status(204)
	m.GET(policyPath).Expect().Status(403)
	m.GET(adminOverview).Expect().Status(403)
	section := api.AdminCategoryInput{Name: "Раздел " + chief.Name}
	m.POST(sections).WithJSON(section).Expect().Status(403)
	change.Revision = 1
	change.AllCategories = true
	change.CategoryIds = []int{}
	a.PUT(staffGrantsPath).WithJSON(&change).Expect().Status(204)
	m.POST(sections).WithJSON(section).Expect().Status(204)
	require.Zero(t, overview(m).Users)
	require.Equal(t, "observe", string(policy(m).Mode))
	m.GET(staffTeamPath).Expect().Status(403)
	m.GET("/api/admin/media").Expect().Status(403)
	m.GET(qualityURL).Expect().Status(403)
	require.GreaterOrEqual(t, journalFor(a, "staff", person.Name).Total, 2)
	change.Revision = 2
	change.Suspended = true
	a.PUT(staffGrantsPath).WithJSON(&change).Expect().Status(204)
	m.GET(policyPath).Expect().Status(403)
	m.GET(workspacePath).Expect().Status(403)
	m.GET(userMePath).Expect().Status(200)
}
