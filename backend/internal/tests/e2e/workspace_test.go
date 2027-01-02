// SPDX-License-Identifier: MIT

package e2e

import (
	"fmt"
	"testing"

	api "github.com/comuniway/comuniway/backend/internal/handler/generated"
	"github.com/gavv/httpexpect/v2"
	"github.com/stretchr/testify/require"
)

const (
	workspacePath = "/api/admin/workspace"
	escalatePath  = workspacePath + "/escalate"
)

func workspacePage(c *httpexpect.Expect) api.WorkspacePage {
	var page api.WorkspacePage
	res := c.GET(workspacePath).Expect().Status(200)
	res.Header("Cache-Control").Contains("no-store")
	res.JSON().Object().Decode(&page)
	return page
}

func TestAdminWorkspace(t *testing.T) {
	chief, _, a := administrator(t)
	author, owner := memberSession(t)
	defer archiveTestActivity(t, author.ID)
	_, reader := memberSession(t)
	_, second := memberSession(t)
	db := accountDB(t)
	name := "Команда " + chief.Name
	a.POST(sections).WithJSON(api.AdminCategoryInput{Name: name}).Expect().Status(204)
	all := overview(a).Categories
	category := all[len(all)-1].ID

	grant := func(rank int) (ForumUser, *httpexpect.Expect) {
		person, c := protectedStaffSession(t)
		c.GET(workspacePath).Expect().Status(403)
		_, err := db.Exec(t.Context(), `INSERT INTO admin_staff_grants (user_id,role_id,granted_by)
            SELECT $1,id,$2 FROM admin_staff_roles WHERE preset AND rank=$3 AND 'reports'=ANY(permissions)`, person.ID, chief.ID, rank)
		require.NoError(t, err)
		_, err = db.Exec(t.Context(), `INSERT INTO admin_staff_categories(user_id,category_id) VALUES ($1,$2)`, person.ID, category)
		require.NoError(t, err)
		return person, c
	}
	staff, m := grant(1)
	_, lead := grant(2)
	m.GET(reports).WithQuery("queue", "pending").Expect().Status(403)

	// One excluded section and two complaints about a single in-scope post.
	outside := taggedPost(owner, "default", "excluded")
	inside := taggedPost(owner, name, "included")
	reader.PUT(reportPost, outside).WithJSON(map[string]string{"reason": "Outside"}).Expect().Status(204)
	var excluded int
	require.NoError(t, db.QueryRow(t.Context(), "SELECT id FROM post_reports WHERE post_id=$1", outside).Scan(&excluded))
	reason := map[string]string{"reason": "Проверить публикацию"}
	reader.PUT(reportPost, inside).WithJSON(reason).Expect().Status(204)
	second.PUT(reportPost, inside).WithJSON(reason).Expect().Status(204)
	page := workspacePage(m)
	require.Equal(t, 2, page.Total)
	require.Len(t, page.Items, 2)
	require.Equal(t, name, page.Items[0].Category)
	require.Equal(t, author.ID, page.Items[0].AuthorId)
	m.GET(workspacePath).WithQuery("limit", 1).WithQuery("page", 3).Expect().Status(200).
		JSON().Object().Value("total").Number().IsEqual(2)
	escalate := func(c *httpexpect.Expect, kind string, id, rev, status int) {
		c.POST(escalatePath).WithJSON(map[string]any{"kind": kind, "id": id, "revision": rev, "reason": "Требуется второе мнение"}).Expect().Status(status)
	}
	hide := map[string]string{"action": "hide", "note": "Internal", "publicReason": "Правила раздела"}
	escalate(m, "report", excluded, 0, 403)
	m.PUT(decide, excluded).WithJSON(hide).Expect().Status(403)
	first, other := page.Items[0], page.Items[1]
	escalate(m, "report", first.ID, first.Revision, 204)
	require.Empty(t, workspacePage(m).Items)
	// The pending ID is replaced on an edit. A sibling must not let a
	// reviewer hide the same material and close the escalated report.
	reader.PUT(reportPost, inside).WithJSON(map[string]string{"reason": "Уточнение"}).Expect().Status(204)
	require.Empty(t, workspacePage(lead).Items)
	lead.PUT(decide, other.ID).WithJSON(hide).Expect().Status(403)
	var handed api.WorkspaceItem
	for _, item := range workspacePage(a).Items {
		if item.EscalatedBy == staff.Name {
			handed = item
		}
	}
	require.Equal(t, "Уточнение", handed.Message)
	require.Equal(t, "Требуется второе мнение", handed.EscalationReason)
	a.PUT(decide, handed.ID).WithJSON(hide).Expect().Status(204)

	// A report on a comment follows the parent post's scope, but the
	// appeal and its remedy apply to the commenter alone.
	post := taggedPost(second, name, "comments")
	comment := addReply(owner, post, "Комментарий автора")
	reader.PUT(reportComment, comment).WithJSON(reason).Expect().Status(204)
	page = workspacePage(m)
	require.Len(t, page.Items, 1)
	item := page.Items[0]
	require.Equal(t, "comment", string(item.Subject))
	require.Equal(t, author.ID, item.AuthorId)
	require.Equal(t, "Комментарий автора", item.Content)
	m.PUT(decide, item.ID).WithJSON(hide).Expect().Status(204)
	appeal := submitAppeal(owner, personal(owner)[0], "Прошу пересмотреть")
	require.Empty(t, workspacePage(m).Items)
	page = workspacePage(lead)
	require.Len(t, page.Items, 1)
	require.Equal(t, "appeal", string(page.Items[0].Kind))
	require.Equal(t, appeal.ID, page.Items[0].ID)
	require.Equal(t, "Правила раздела", page.Items[0].DecisionReason)
	escalate(m, "appeal", appeal.ID, 1, 403)
	escalate(lead, "appeal", appeal.ID, 1, 204)
	require.Empty(t, workspacePage(lead).Items)
	reviewAppeal(lead, appeal.ID, 1, "reverse", "Отменить", 403)
	reviewAppeal(a, appeal.ID, 1, "reverse", "Отменено", 204)
	a.PUT(decide, excluded).WithJSON(map[string]string{"action": "dismiss", "note": "Нет нарушения"}).Expect().Status(204)
}

func TestAdminWorkspaceSanctions(t *testing.T) {
	chief, _, a := administrator(t)
	author, owner := memberSession(t)
	_, reader := memberSession(t)
	category := "Санкции " + chief.Name
	a.POST(sections).WithJSON(api.AdminCategoryInput{Name: category}).Expect().Status(204)
	all := overview(a).Categories
	sectionID := all[len(all)-1].ID
	grant := func(rank int) (ForumUser, *httpexpect.Expect, []string) {
		person, c, codes := protectedStaffCodes(t)
		role := staffPreset(t, a, rank)
		change := api.StaffGrantChange{UserId: person.ID, RoleId: role.ID, RoleRevision: role.Revision,
			CategoryIds: []int{sectionID}, Password: chief.Password, Reason: "Проверка прав"}
		a.PUT(staffGrantsPath).WithJSON(&change).Expect().Status(204)
		return person, c, codes
	}
	admin, senior, codes := grant(3)
	peer, colleague, _ := grant(3)
	junior, moderator, _ := grant(1)
	report := func(c *httpexpect.Expect) {
		post := taggedPost(c, category, "sanctions")
		reader.PUT(reportPost, post).WithJSON(map[string]string{"reason": "Спам"}).Expect().Status(204)
	}
	report(colleague)
	require.Empty(t, workspacePage(colleague).Items)
	peerPage := workspacePage(senior)
	require.Len(t, peerPage.Items, 1)
	item := peerPage.Items[0]
	require.Equal(t, peer.ID, item.AuthorId)
	require.False(t, item.CanModerate)
	body := func(action string, subject api.WorkspaceItem) map[string]any {
		return map[string]any{"action": "resolve", "note": "Проверено", "sanction": map[string]any{
			"action": action, "authorId": subject.AuthorId, "expectedRole": subject.AuthorRole,
			"revision": subject.Revision, "reason": "Нарушение правил",
		}}
	}
	warning := body("warn", item)
	for _, c := range []*httpexpect.Expect{colleague, senior, moderator} {
		c.PUT(decide, item.ID).WithJSON(warning).Expect().Status(403)
		c.PUT(decide, item.ID).WithJSON(map[string]string{"action": "hide", "note": "Скрыть"}).Expect().Status(403)
	}
	require.Empty(t, adminDetails(a, peer.ID).History)
	a.PUT(decide, item.ID).WithJSON(map[string]string{"action": "dismiss", "note": "Нет нарушения"}).Expect().Status(204)

	report(owner)
	pending := workspacePage(moderator)
	require.Len(t, pending.Items, 1)
	item = pending.Items[0]
	require.True(t, item.CanModerate)
	ban := body("ban", item)
	sanction := ban["sanction"].(map[string]any)
	sanction["durationMinutes"] = 60
	moderator.PUT(decide, item.ID).WithJSON(ban).Expect().Status(403)
	delete(sanction, "durationMinutes")
	sanction["permanent"] = true
	ban["password"] = junior.Password
	moderator.PUT(decide, item.ID).WithJSON(ban).Expect().Status(403)
	delete(ban, "password")
	senior.PUT(decide, item.ID).WithJSON(ban).Expect().Status(403)
	ban["password"] = admin.Password
	senior.PUT(decide, item.ID).WithJSON(ban).Expect().Status(403).JSON().Object().Value("message").IsEqual("action_proof_required")
	moderator.POST(securityURL + "/confirm").WithJSON(map[string]string{"password": junior.Password}).Expect().Status(403)
	path := fmt.Sprintf("%s/%d/decision", reports, item.ID)
	ban["password"] = "wrong"
	approvedDecision(t, senior, admin.Password, codes[1], path, ban).Status(403)
	require.Empty(t, adminDetails(a, author.ID).History)
	require.Len(t, workspacePage(senior).Items, 1)
	ban["password"] = admin.Password
	approvedDecision(t, senior, admin.Password, codes[2], path, ban).Status(204)
	account := adminDetails(a, author.ID).Account
	require.True(t, account.Ban.Set)
	require.False(t, account.Ban.Value.ExpiresAt.Set)
	require.Empty(t, workspacePage(senior).Items)
}
