// SPDX-License-Identifier: MIT

package e2e

import (
	"slices"
	"testing"
	"time"

	api "github.com/comuniway/comuniway/backend/internal/handler/generated"
	"github.com/gavv/httpexpect/v2"
	"github.com/stretchr/testify/require"
)

const (
	staffSelfPath   = "/api/admin/access"
	staffTeamPath   = "/api/admin/staff"
	staffRolesPath  = staffTeamPath + "/roles"
	staffGrantsPath = staffTeamPath + "/grants"
)

// Use the same enrollment and session rotation as a real staff member.
func protectedStaffSession(t *testing.T) (ForumUser, *httpexpect.Expect) {
	t.Helper()
	u, c, _ := protectedStaffCodes(t)
	return u, c
}

func protectedStaffCodes(t *testing.T) (ForumUser, *httpexpect.Expect, []string) {
	t.Helper()
	u := testUserCreateOk(t, globalConfig.URL)
	cookie, _, codes := enrollAuthenticator(t, u, testAuthLoginOk(t, globalConfig.URL, u))
	c := forumSession(t, cookie)
	c.POST(securityURL + "/confirm").WithJSON(map[string]string{"password": u.Password, "code": codes[0]}).Expect().Status(204)
	return u, c, codes[1:]
}

func readStaffAccess(a *httpexpect.Expect) api.StaffAccess {
	var profile api.StaffAccess
	res := a.GET(staffSelfPath).Expect().Status(200)
	res.Header("Cache-Control").Contains("no-store")
	res.JSON().Object().Decode(&profile)
	return profile
}

func readStaffTeam(a *httpexpect.Expect) api.StaffTeam {
	var team api.StaffTeam
	a.GET(staffTeamPath).Expect().Status(200).JSON().Object().Decode(&team)
	return team
}

func staffPreset(t *testing.T, a *httpexpect.Expect, rank int) api.StaffRole {
	t.Helper()
	for _, r := range readStaffTeam(a).Roles {
		if r.Preset && r.Rank == rank && slices.Contains(r.Permissions, "reports") {
			return r
		}
	}
	t.Fatal("missing preset")
	return api.StaffRole{}
}

func TestAdminStaffPermissions(t *testing.T) {
	owner, _, a := administrator(t)
	other, _, _ := administrator(t)
	user, c := protectedStaffSession(t)
	setRole(t, user.ID, "moderator")
	guest := expectCreate(t, globalConfig.URL)
	guest.GET(staffSelfPath).Expect().Status(401)
	guest.GET(staffTeamPath).Expect().Status(401)
	require.Zero(t, readStaffAccess(c).Rank)
	require.Equal(t, 4, readStaffAccess(a).Rank)
	c.GET(staffTeamPath).Expect().Status(403)
	r := staffPreset(t, a, 1)
	g := api.StaffGrantChange{UserId: user.ID, RoleId: r.ID, RoleRevision: r.Revision, AllCategories: true,
		CategoryIds: []int{}, Password: "wrong", Reason: "Распределение работы"}
	c.PUT(staffGrantsPath).WithJSON(&g).Expect().Status(403)
	a.PUT(staffGrantsPath).WithJSON(&g).Expect().Status(403)
	g.Password = owner.Password
	for _, id := range []int{owner.ID, other.ID} {
		g.UserId = id
		a.PUT(staffGrantsPath).WithJSON(&g).Expect().Status(403)
	}
	g.UserId = user.ID
	g.AllCategories = false
	a.PUT(staffGrantsPath).WithJSON(&g).Expect().Status(400)
	g.CategoryIds = []int{0, 0}
	a.PUT(staffGrantsPath).WithJSON(&g).Expect().Status(400)
	require.Zero(t, readStaffAccess(c).Rank)
	require.False(t, slices.ContainsFunc(readStaffTeam(a).History, func(e api.StaffEvent) bool { return e.Actor == owner.Name }))
}

func TestAdminStaffGrantLifecycle(t *testing.T) {
	owner, _, a := administrator(t)
	user, c := protectedStaffSession(t)
	r := staffPreset(t, a, 3)
	g := api.StaffGrantChange{UserId: user.ID, RoleId: r.ID, RoleRevision: r.Revision, CategoryIds: []int{0},
		Password: owner.Password, Reason: "Помощь в разделе"}
	g.ExpiresAt.SetTo(time.Now().UTC().Add(time.Hour))
	a.PUT(staffGrantsPath).WithJSON(&g).Expect().Status(204)
	profile := readStaffAccess(c)
	require.Equal(t, 3, profile.Rank)
	require.Equal(t, []int{0}, profile.CategoryIds)
	require.True(t, profile.ExpiresAt.Set)
	require.Contains(t, profile.Permissions, "hide")
	require.NotContains(t, profile.Permissions, "categories")
	require.NotContains(t, profile.Permissions, "filters")
	c.GET(staffTeamPath).Expect().Status(403)
	c.GET(adminOverview).Expect().Status(403)
	c.PUT(staffGrantsPath).WithJSON(&g).Expect().Status(403)
	a.PUT(staffGrantsPath).WithJSON(&g).Expect().Status(409)
	var local, other, global bool
	pool := accountDB(t)
	require.NoError(t, pool.QueryRow(t.Context(), `SELECT admin_staff_can($1,'reports',0),
        admin_staff_can($1,'reports',1),admin_staff_can($1,'reports',NULL)`, user.ID).Scan(&local, &other, &global))
	require.True(t, local)
	require.False(t, other)
	require.False(t, global)

	g.Revision, g.Suspended = 1, true
	a.PUT(staffGrantsPath).WithJSON(&g).Expect().Status(204)
	require.Zero(t, readStaffAccess(c).Rank)
	c.GET(userMePath).Expect().Status(200)
	g.Revision, g.Suspended = 2, false
	a.PUT(staffGrantsPath).WithJSON(&g).Expect().Status(204)
	require.Equal(t, 3, readStaffAccess(c).Rank)
	_, err := pool.Exec(t.Context(), "UPDATE admin_staff_grants SET expires_at=now() WHERE user_id=$1", user.ID)
	require.NoError(t, err)
	require.Zero(t, readStaffAccess(c).Rank)
	g.Revision, g.RoleId, g.RoleRevision = 3, 0, 0
	a.PUT(staffGrantsPath).WithJSON(&g).Expect().Status(204)
	require.Zero(t, readStaffAccess(c).Rank)
	team := readStaffTeam(a)
	var actions []string
	for _, event := range team.History {
		if event.UserId == user.ID {
			require.Equal(t, owner.Name, event.Actor)
			require.Equal(t, user.Name, event.Subject)
			actions = append(actions, event.Action)
		}
	}
	require.Equal(t, []string{"revoke", "resume", "suspend", "grant"}, actions)
	require.NotContains(t, a.GET(staffTeamPath).Expect().Body().Raw(), owner.Password)
}

func TestAdminStaffCustomRole(t *testing.T) {
	owner, _, a := administrator(t)
	user, c := protectedStaffSession(t)
	in := api.StaffRoleChange{Name: "Помощник " + user.Name, Rank: 1, Permissions: []string{"reports", "warn"},
		Password: owner.Password, Reason: "Поддержка форума"}
	c.PUT(staffRolesPath).WithJSON(in).Expect().Status(403)
	a.PUT(staffRolesPath).WithJSON(in).Expect().Status(204)
	for _, r := range readStaffTeam(a).Roles {
		if r.Name == in.Name {
			in.ID, in.Revision = r.ID, r.Revision
		}
	}
	require.Positive(t, in.ID)
	g := api.StaffGrantChange{UserId: user.ID, RoleId: in.ID, RoleRevision: in.Revision, AllCategories: true,
		CategoryIds: []int{}, Password: owner.Password, Reason: "Назначение"}
	a.PUT(staffGrantsPath).WithJSON(&g).Expect().Status(204)
	require.Contains(t, readStaffAccess(c).Permissions, "warn")
	in.Permissions = []string{"reports"}
	a.PUT(staffRolesPath).WithJSON(in).Expect().Status(204)
	require.NotContains(t, readStaffAccess(c).Permissions, "warn")
	a.PUT(staffRolesPath).WithJSON(in).Expect().Status(409)
	in.Remove = true
	in.Revision++
	a.PUT(staffRolesPath).WithJSON(in).Expect().Status(409)
	second, _, b := administrator(t)
	g.Password = second.Password
	g.Revision = 1
	b.PUT(staffGrantsPath).WithJSON(&g).Expect().Status(409)
	g.RoleId, g.RoleRevision = 0, 0
	b.PUT(staffGrantsPath).WithJSON(&g).Expect().Status(204)
	require.Zero(t, readStaffAccess(c).Rank)
	in.Password = second.Password
	b.PUT(staffRolesPath).WithJSON(in).Expect().Status(204)
	require.False(t, slices.ContainsFunc(readStaffTeam(b).Roles, func(r api.StaffRole) bool { return r.ID == in.ID }))
}

func TestAdminStaffRoleBoundaries(t *testing.T) {
	owner, _, a := administrator(t)
	in := api.StaffRoleChange{Name: "Тест роли", Rank: 1, Password: owner.Password, Reason: "Проверка полномочий"}
	for _, key := range []string{"banTemporary", "purge", "superAdmin", "reports"} {
		in.Permissions = []string{"reports", key}
		a.PUT(staffRolesPath).WithJSON(in).Expect().Status(400)
	}
	r := staffPreset(t, a, 1)
	in.ID, in.Revision, in.Remove = r.ID, r.Revision, true
	in.Permissions = r.Permissions
	a.PUT(staffRolesPath).WithJSON(in).Expect().Status(409)
}

func TestAdminStaffCategoryRemoval(t *testing.T) {
	owner, _, a := administrator(t)
	user, c := protectedStaffSession(t)
	r := staffPreset(t, a, 1)
	var ids []int
	for _, prefix := range []string{"Новости ", "Вопросы "} {
		a.POST(sections).WithJSON(api.AdminCategoryInput{Name: prefix + user.Name}).Expect().Status(204)
		categories := overview(a).Categories
		ids = append(ids, categories[len(categories)-1].ID)
	}
	g := api.StaffGrantChange{UserId: user.ID, RoleId: r.ID, RoleRevision: r.Revision, CategoryIds: ids,
		Password: owner.Password, Reason: "Два раздела"}
	a.PUT(staffGrantsPath).WithJSON(&g).Expect().Status(204)
	require.ElementsMatch(t, ids, readStaffAccess(c).CategoryIds)
	a.DELETE(section, ids[0]).WithQuery("revision", 1).Expect().Status(204)
	require.Equal(t, ids[1:], readStaffAccess(c).CategoryIds)
	a.DELETE(section, ids[1]).WithQuery("revision", 1).Expect().Status(204)
	// Losing the last assigned section must never turn a local grant into a global one.
	access := readStaffAccess(c)
	require.Zero(t, access.Rank)
	require.False(t, access.AllCategories)
}
