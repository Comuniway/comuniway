// SPDX-License-Identifier: MIT

package e2e

import (
	"io"
	"strings"
	"testing"

	api "github.com/comuniway/comuniway/backend/internal/handler/generated"
	"github.com/comuniway/comuniway/backend/internal/repository/admin"
	"github.com/google/uuid"
	"github.com/stretchr/testify/require"
)

const casePath = "/api/admin/security/incidents"
const receiptPath = "/api/admin/security/journal"

func TestSecurityStaffFactor(t *testing.T) {
	owner, _, a := administrator(t)
	member := testUserCreateOk(t, globalConfig.URL)
	cookie := testAuthLoginOk(t, globalConfig.URL, member)
	c := forumSession(t, cookie)
	r := staffPreset(t, a, 2)
	grant := api.StaffGrantChange{UserId: member.ID, RoleId: r.ID, RoleRevision: r.Revision, AllCategories: true, CategoryIds: []int{}, Password: owner.Password, Reason: "Дежурный модератор"}
	a.PUT(staffGrantsPath).WithJSON(&grant).Expect().Status(403).Body().Contains("staff_mfa_required")
	require.Zero(t, readStaffAccess(c).Rank)
	pool := accountDB(t)
	// Existing assignment brought forward from schema 24.
	_, e := pool.Exec(t.Context(), "INSERT INTO admin_staff_grants(user_id,role_id,granted_by,all_categories) VALUES ($1,$2,$3,true)", member.ID, r.ID, owner.ID)
	require.NoError(t, e)
	c.GET(userMePath).Expect().Status(200)
	c.GET(workspacePath).Expect().Status(403)
	require.Zero(t, readStaffAccess(c).Rank)
	c.GET(securityURL).Expect().Status(200).JSON().Object().Value("staffRequired").Boolean().IsTrue()
	grant.Revision = 1
	a.PUT(staffGrantsPath).WithJSON(&grant).Expect().Status(403)
	active, _, codes := enrollAuthenticator(t, member, cookie)
	c = forumSession(t, active)
	require.Equal(t, 2, readStaffAccess(c).Rank)
	c.POST(securityURL + "/disable").WithJSON(map[string]string{"password": member.Password, "code": codes[0]}).Expect().Status(403)
	var found bool
	for _, m := range readStaffTeam(a).Members {
		if m.UserId == member.ID {
			found = m.Active && m.FactorEnabled.Value
		}
	}
	require.True(t, found)
	sid := uuid.MustParse(cookieID(t, active))
	_, e = pool.Exec(t.Context(), "UPDATE security_sessions SET verified=false WHERE session_id=$1", sid)
	require.NoError(t, e)
	require.Zero(t, readStaffAccess(c).Rank)
	c.GET(workspacePath).Expect().Status(403)
	c.GET(userMePath).Expect().Status(200)
	c.POST(securityURL + "/confirm").WithJSON(map[string]string{"password": member.Password, "code": codes[1]}).Expect().Status(204)
	require.Equal(t, 2, readStaffAccess(c).Rank)
	grant.RoleId, grant.RoleRevision = 0, 0
	a.PUT(staffGrantsPath).WithJSON(&grant).Expect().Status(204)
	require.Zero(t, readStaffAccess(c).Rank)
	c.POST(securityURL + "/disable").WithJSON(map[string]string{"password": member.Password, "code": codes[2]}).Expect().Status(204)
}

func TestSecurityStaffWithoutFactorCannotApprove(t *testing.T) {
	owner, _, _ := administrator(t)
	member, c := memberSession(t)
	_, err := accountDB(t).Exec(t.Context(), `INSERT INTO admin_staff_grants(user_id,role_id,granted_by,all_categories)
        SELECT $1,id,$2,true FROM admin_staff_roles WHERE preset AND rank=3 LIMIT 1`, member.ID, owner.ID)
	require.NoError(t, err)
	c.POST(securityURL + "/authorize").WithJSON(map[string]string{"password": member.Password, "fingerprint": strings.Repeat("a", 64)}).Expect().Status(403)
}

func TestSecurityCases(t *testing.T) {
	owner, _, a := administrator(t)
	other, b := memberSession(t)
	expectCreate(t, globalConfig.URL).GET(casePath).Expect().Status(401)
	b.GET(casePath).Expect().Status(403)
	pool := accountDB(t)
	var root, related, unrelated int64
	seed := func(user int, kind string, id *int64) {
		require.NoError(t, pool.QueryRow(t.Context(), "INSERT INTO security_events(subject_id,kind,device,network) VALUES ($1,$2,'test device','local') RETURNING id", user, kind).Scan(id))
	}
	seed(other.ID, "new_device", &root)
	seed(other.ID, "recovery_failed", &related)
	seed(owner.ID, "failed", &unrelated)
	edit := map[string]any{"id": 0, "revision": 0, "eventId": root, "assignee": other.Name, "note": "Проверка вручную", "severity": "high", "state": "new"}
	b.POST(casePath).WithJSON(edit).Expect().Status(403)
	a.POST(casePath).WithJSON(edit).Expect().Status(400)
	edit["assignee"] = owner.Name
	var c api.SecurityCase
	a.POST(casePath).WithJSON(edit).Expect().Status(200).JSON().Object().Decode(&c)
	require.Positive(t, c.ID)
	require.Equal(t, 1, c.Revision)
	a.POST(casePath).WithJSON(edit).Expect().Status(409)
	edit["id"], edit["revision"], edit["state"], edit["note"] = c.ID, 1, "investigating", "Проверяю вход"
	a.POST(casePath).WithJSON(edit).Expect().Status(200)
	a.POST(casePath).WithJSON(edit).Expect().Status(409)
	edit["revision"], edit["state"], edit["note"] = 2, "falsePositive", "Подтвердил владелец"
	a.POST(casePath).WithJSON(edit).Expect().Status(200)
	var page api.SecurityCaseList
	a.GET(casePath).WithQuery("state", "falsePositive").WithQuery("severity", "high").Expect().Status(200).JSON().Object().Decode(&page)
	require.Equal(t, c.ID, page.Cases[0].ID)
	require.Contains(t, page.Owners, owner.Name)
	b.GET(casePath+"/{id}", c.ID).Expect().Status(403)
	var d api.SecurityCaseDetail
	resp := a.GET(casePath+"/{id}", c.ID).Expect().Status(200)
	resp.Header("Cache-Control").Contains("no-store")
	resp.JSON().Object().Decode(&d)
	require.Len(t, d.History, 3)
	require.Equal(t, "falsePositive", d.History[0].State)
	require.Equal(t, "Проверяю вход", d.History[1].Note)
	var ids []int64
	for _, x := range d.Events {
		ids = append(ids, x.ID)
	}
	require.Contains(t, ids, root)
	require.Contains(t, ids, related)
	require.NotContains(t, ids, unrelated)
	otherRes := b.GET(userMePath).Expect().Status(200)
	otherRes.Body().NotContains("Проверяю вход")
	var leaked bool
	require.NoError(t, pool.QueryRow(t.Context(), "SELECT EXISTS(SELECT FROM security_events WHERE actor_id=$1 AND following::text LIKE '%Проверяю вход%')", owner.ID).Scan(&leaked))
	require.False(t, leaked)
}

func TestSecurityJournalReceipts(t *testing.T) {
	_, _, a := administrator(t)
	_, b := memberSession(t)
	b.GET(receiptPath).Expect().Status(403)
	a.POST(receiptPath).Expect().Status(405)
	ctx := t.Context()
	pool := accountDB(t)
	_, e := admin.FlushJournal(ctx, pool, io.Discard, 100000)
	require.NoError(t, e)
	read := func() api.JournalHistory {
		var v api.JournalHistory
		a.GET(receiptPath).Expect().Status(200).JSON().Object().Decode(&v)
		return v
	}
	v := read()
	require.True(t, v.Consistent)
	require.Positive(t, v.Outstanding)
	_, e = pool.Exec(ctx, `INSERT INTO security_journal_checks(status,expected_seq,expected_digest,after_seq)
        SELECT 'verified',seq,digest,0 FROM security_journal_head`)
	require.NoError(t, e)
	v = read()
	require.Positive(t, v.Confirmed)
	require.Zero(t, v.Outstanding)
	_, e = pool.Exec(ctx, `INSERT INTO security_events(kind) VALUES ('failed');
        INSERT INTO security_journal_checks(status,expected_seq,expected_digest,after_seq)
        SELECT 'mismatch',seq,digest,0 FROM security_journal_head`)
	require.NoError(t, e)
	v = read()
	require.Equal(t, "mismatch", v.Checks[0].Status)
	require.True(t, v.ReviewRequired)
	require.Zero(t, v.Confirmed)
	require.EqualValues(t, v.Integrity.Archived+1, v.Outstanding)
	// Temporary unavailability does not clear a discrepancy, even off page one.
	_, e = pool.Exec(ctx, `INSERT INTO security_journal_checks(status,expected_seq,expected_digest,after_seq)
 SELECT 'unavailable',seq,digest,0 FROM security_journal_head,generate_series(1,25)`)
	require.NoError(t, e)
	a.GET(receiptPath).WithQuery("page", 2).Expect().Status(200).JSON().Object().Decode(&v)
	require.Equal(t, "unavailable", v.Latest.Value.Status)
	require.True(t, v.ReviewRequired)
	require.Equal(t, "mismatch", v.Checks[0].Status)
	_, e = pool.Exec(ctx, `INSERT INTO security_journal_checks(status,expected_seq,expected_digest,after_seq)
 SELECT 'verified',seq,digest,0 FROM security_journal_head`)
	require.NoError(t, e)
	v = read()
	require.False(t, v.ReviewRequired)
	require.EqualValues(t, 1, v.Outstanding)
	require.Equal(t, v.Integrity.Archived, v.Confirmed)
}

func TestSecurityApprovalChallenge(t *testing.T) {
	_, c, _ := enrolledOwner(t)
	a := forumSession(t, c)
	body := map[string]string{"fingerprint": strings.Repeat("a", 64)}
	a.POST(securityURL + "/keys/approve").WithJSON(body).Expect().Status(403)
	body["fingerprint"] = strings.Repeat("z", 64)
	a.POST(securityURL + "/keys/approve").WithJSON(body).Expect().Status(403)
	a.POST(securityURL + "/keys/authorize").WithJSON(map[string]string{"id": uuid.NewString(), "credential": "{}"}).Expect().Status(403)
	_, m := memberSession(t)
	body["fingerprint"] = strings.Repeat("a", 64)
	m.POST(securityURL + "/keys/approve").WithJSON(body).Expect().Status(403)
}
