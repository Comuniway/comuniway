// SPDX-License-Identifier: MIT

package e2e

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"testing"
	"time"

	api "github.com/comuniway/comuniway/backend/internal/handler/generated"
	sf "github.com/comuniway/comuniway/backend/internal/lib/secondfactor"
	"github.com/pquerna/otp/totp"
	"github.com/stretchr/testify/require"
)

const securityURL = "/api/auth/security"

func appCode(t *testing.T, secret string) string {
	t.Helper()
	v, e := totp.GenerateCode(secret, time.Now())
	require.NoError(t, e)
	return v
}

func enrollAuthenticator(t *testing.T, u ForumUser, c *http.Cookie) (*http.Cookie, string, []string) {
	t.Helper()
	owner := forumSession(t, c)
	var setup api.SecurityEnrollment
	first := owner.POST(securityURL + "/setup").WithJSON(map[string]string{"password": u.Password}).Expect().Status(200)
	first.Header("Cache-Control").Contains("no-store")
	first.JSON().Object().Decode(&setup)
	require.NotEmpty(t, setup.Secret)
	require.NotEmpty(t, setup.Qr)
	var result api.SecurityCodeList
	activate := owner.POST(securityURL + "/activate").WithJSON(map[string]string{"password": u.Password, "code": appCode(t, setup.Secret)}).Expect().Status(200)
	activate.JSON().Object().Decode(&result)
	require.Len(t, result.Codes, 10)
	rotated := activate.Cookie("sid").Raw()
	require.NotEqual(t, c.Value, rotated.Value)
	return rotated, setup.Secret, result.Codes
}

func TestSecurityAdminWindows(t *testing.T) {
	u := testUserCreateOk(t, globalConfig.URL)
	setRole(t, u.ID, "superAdmin")
	pool := accountDB(t)
	t.Cleanup(func() {
		_, e := pool.Exec(context.WithoutCancel(t.Context()), "UPDATE users SET role='member' WHERE id=$1", u.ID)
		require.NoError(t, e)
	})
	initial := testAuthLoginOk(t, globalConfig.URL, u)
	pending := forumSession(t, initial)
	pending.GET(securityURL).Expect().Status(200).JSON().Object().Value("mandatory").IsEqual(true)
	pending.GET(adminOverview).Expect().Status(403)
	pending.GET("/api/analytics/metrics").Expect().Status(403)
	active, _, codes := enrollAuthenticator(t, u, initial)
	pending.GET(adminOverview).Expect().Status(401)
	a := forumSession(t, active)
	a.GET(adminOverview).Expect().Status(200)
	a.POST(securityURL + "/disable").WithJSON(map[string]string{"password": u.Password, "code": codes[0]}).Expect().Status(403)
	a.DELETE(section, 0).WithQuery("revision", 1).Expect().Status(403).JSON().Object().Value("message").IsEqual("admin_step_up")
	a.POST(securityURL + "/confirm").WithJSON(map[string]string{"password": u.Password, "code": codes[0]}).Expect().Status(204)
	a.DELETE(section, 0).WithQuery("revision", 1).Expect().Status(409)
	a.POST(securityURL + "/activity").Expect().Status(204)
	_, e := pool.Exec(t.Context(), `UPDATE security_sessions SET admin_until=now()-interval '16 minutes' WHERE session_id=$1`, cookieID(t, active))
	require.NoError(t, e)
	a.GET(adminOverview).Expect().Status(403).JSON().Object().Value("message").IsEqual("admin_reauth")
	a.POST(securityURL + "/activity").Expect().Status(403)
	a.GET(userMePath).Expect().Status(200)
	a.POST(securityURL + "/confirm").WithJSON(map[string]string{"password": u.Password, "code": codes[1]}).Expect().Status(204)
	a.GET(adminOverview).Expect().Status(200)
}

func TestSecurityReport(t *testing.T) {
	guest := expectCreate(t, globalConfig.URL)
	endpoint := "/api/admin/security"
	guest.GET(endpoint).WithQuery("period", "today").Expect().Status(401)
	u, member := memberSession(t)
	member.GET(endpoint).WithQuery("period", "week").Expect().Status(403)
	_, _, a := administrator(t)
	for range 5 {
		guest.POST(authLoginPath).WithJSON(map[string]string{"login": u.Name, "password": "invalid"}).Expect().Status(401)
	}
	guest.POST(authLoginPath).WithJSON(map[string]string{"login": u.Name, "password": "invalid"}).Expect().Status(429)
	for _, p := range []string{"today", "week", "month", "year"} {
		var report api.AdminSecurityReport
		res := a.GET(endpoint).WithQuery("period", p).Expect().Status(200)
		res.Header("Cache-Control").Contains("no-store")
		res.JSON().Object().Decode(&report)
		require.NotEmpty(t, report.Series)
		require.Positive(t, report.ProtectedAdmins)
		var failed, limited int64
		for _, b := range report.Series {
			failed += b.Failures
			limited += b.Limited
		}
		require.GreaterOrEqual(t, failed, int64(5))
		require.Positive(t, limited)
		require.NotEmpty(t, report.Alerts)
		require.NotContains(t, res.Body().Raw(), u.Email)
		require.NotContains(t, res.Body().Raw(), u.Password)
	}
	a.POST(endpoint).Expect().Status(405)
}

func TestSecurityMemberLifecycle(t *testing.T) {
	u := testUserCreateOk(t, globalConfig.URL)
	old := testAuthLoginOk(t, globalConfig.URL, u)
	second := testAuthLoginOk(t, globalConfig.URL, u)
	active, seed, codes := enrollAuthenticator(t, u, old)
	forumSession(t, second).GET(userMePath).Expect().Status(401)
	a := forumSession(t, active)
	var state api.AccountSecurityState
	got := a.GET(securityURL).Expect().Status(200)
	got.JSON().Object().Decode(&state)
	require.True(t, state.Enabled)
	require.False(t, state.Mandatory)
	require.Equal(t, 10, state.Remaining)
	require.Len(t, state.Sessions, 1)
	for _, s := range []string{seed, codes[0], active.Value, cookieID(t, active), u.Password} {
		require.NotContains(t, got.Body().Raw(), s)
	}
	var stored bool
	err := accountDB(t).QueryRow(t.Context(), `SELECT position(convert_to($2,'UTF8') IN sealed)=0 FROM security_factors WHERE user_id=$1`, u.ID, seed).Scan(&stored)
	require.NoError(t, err)
	require.True(t, stored)
	login := func(pass, code string, status int) *http.Cookie {
		response := expectCreate(t, globalConfig.URL).POST(authLoginPath).WithJSON(map[string]string{"login": u.Email, "password": pass, "code": code}).Expect().Status(status)
		if status != 200 {
			response.Cookies().IsEmpty()
			return nil
		}
		return response.Cookie("sid").Raw()
	}
	login(u.Password, "", 403)
	login(u.Password, "not-a-code", 403)
	other := login(u.Password, codes[2], 200)
	login(u.Password, codes[2], 403)
	newPassword := "Пять янтарных облаков в августе"
	a.POST(changePasswordPath).WithJSON(map[string]string{"currentPassword": u.Password, "newPassword": newPassword}).Expect().Status(403)
	updated := a.POST(changePasswordPath).WithJSON(map[string]string{"currentPassword": u.Password, "newPassword": newPassword, "code": codes[3]}).Expect().Status(204).Cookie("sid").Raw()
	a.GET(userMePath).Expect().Status(401)
	forumSession(t, other).GET(userMePath).Expect().Status(401)
	login(u.Password, codes[4], 401)
	login(newPassword, codes[4], 200)
	current := forumSession(t, updated)
	current.POST(securityURL + "/disable").WithJSON(map[string]string{"password": newPassword}).Expect().Status(403)
	result := current.POST(securityURL + "/disable").WithJSON(map[string]string{"password": newPassword, "code": codes[5]}).Expect().Status(204)
	forumSession(t, result.Cookie("sid").Raw()).GET(securityURL).Expect().Status(200).JSON().Object().Value("enabled").IsEqual(false)
	login(newPassword, "", 200)
}

func TestSecurityDevicesAndEmail(t *testing.T) {
	u := testUserCreateOk(t, globalConfig.URL)
	guest := expectCreate(t, globalConfig.URL)
	first := guest.POST(authLoginPath).WithJSON(map[string]string{"login": u.Name, "password": u.Password}).WithHeader("User-Agent", "Mozilla Windows Chrome/1").Expect().Status(200)
	sid := first.Cookie("sid").Raw()
	marker := first.Cookie("cw_device").Raw()
	require.True(t, marker.HttpOnly)
	a := forumSession(t, sid)
	guest.POST(authLoginPath).WithCookie("cw_device", marker.Value).WithJSON(map[string]string{"login": u.Name, "password": u.Password}).Expect().Status(200)
	a.GET(securityURL + "/notice").Expect().Status(200).JSON().Object().Value("pending").IsEqual(0)
	b := expectCreate(t, globalConfig.URL).POST(authLoginPath).WithHeader("User-Agent", "Android Chrome/1").WithJSON(map[string]string{"login": u.Name, "password": u.Password}).Expect().Status(200).Cookie("sid").Raw()
	var n api.SecurityNotice
	notice := a.GET(securityURL + "/notice").Expect().Status(200).JSON().Object()
	notice.Value("pending").IsEqual(1)
	notice.Value("latest").Object().Value("kind").IsEqual("new_device")
	notice.Decode(&n)
	require.Equal(t, "new_device", n.Latest.Value.Kind)
	require.True(t, n.Latest.Set)
	// Acknowledgement in the new browser cannot hide its arrival from a
	// previously active browser belonging to the account owner.
	freshBrowser := forumSession(t, b)
	freshBrowser.POST(securityURL + "/read").WithJSON(map[string]int64{"through": n.Latest.Value.ID}).Expect().Status(204)
	freshBrowser.GET(securityURL + "/notice").Expect().Status(200).JSON().Object().Value("pending").IsEqual(0)
	a.GET(securityURL + "/notice").Expect().Status(200).JSON().Object().Value("pending").IsEqual(1)
	a.POST(securityURL + "/read").WithJSON(map[string]int64{"through": n.Latest.Value.ID}).Expect().Status(204)
	a.GET(securityURL + "/notice").Expect().Status(200).JSON().Object().Value("pending").IsEqual(0)
	var state api.AccountSecurityState
	a.GET(securityURL).Expect().Status(200).JSON().Object().Decode(&state)
	require.Len(t, state.Sessions, 3)
	require.True(t, state.Sessions[0].Current)
	_, outside := memberSession(t)
	var other api.SecurityDevice
	for _, d := range state.Sessions {
		if strings.Contains(d.Device, "Android") {
			other = d
		}
	}
	require.NotEmpty(t, other.Device)
	handle := api.SecurityRevoke{Handle: other.Handle}
	outside.POST(securityURL + "/revoke").WithJSON(handle).Expect().Status(403)
	a.POST(securityURL + "/revoke").WithJSON(api.SecurityRevoke{Handle: state.Sessions[0].Handle}).Expect().Status(403)
	a.POST(securityURL + "/revoke").WithJSON(handle).Expect().Status(204)
	forumSession(t, b).GET(userMePath).Expect().Status(401)
	a.GET(userMePath).Expect().Status(200)
	active, _, codes := enrollAuthenticator(t, u, sid)
	secured := forumSession(t, active)
	_, err := accountDB(t).Exec(t.Context(), "UPDATE users SET display_name='Отображаемое имя' WHERE id=$1", u.ID)
	require.NoError(t, err)
	body := map[string]string{"password": u.Password, "email": "alt-" + u.Email, "name": u.Name}
	secured.POST(userUpdatePath, u.ID).WithJSON(body).Expect().Status(400)
	body["confirmEmail"] = body["email"]
	secured.POST(userUpdatePath, u.ID).WithJSON(body).Expect().Status(403)
	body["code"] = "not-a-code"
	secured.POST(userUpdatePath, u.ID).WithJSON(body).Expect().Status(403)
	var attempts int
	require.NoError(t, accountDB(t).QueryRow(t.Context(), "SELECT count(*) FROM security_events WHERE subject_id=$1 AND kind='factor_failed'", u.ID).Scan(&attempts))
	require.Equal(t, 1, attempts)
	body["code"] = codes[0]
	secured.POST(userUpdatePath, u.ID).WithJSON(body).Expect().Status(200).JSON().Object().Value("displayName").IsEqual("Отображаемое имя")
}

func TestSecurityRecovery(t *testing.T) {
	u := testUserCreateOk(t, globalConfig.URL)
	first := testAuthLoginOk(t, globalConfig.URL, u)
	active, secret, codes := enrollAuthenticator(t, u, first)
	owner := forumSession(t, active)
	guest := expectCreate(t, globalConfig.URL)
	next := "Утро над набережной в ноябре"
	body := map[string]string{"login": u.Name, "newPassword": next, "recoveryCode": codes[0]}
	reject := func() {
		res := guest.POST(securityURL + "/recover").WithJSON(body).Expect().Status(403)
		res.Cookies().IsEmpty()
		res.JSON().Object().Value("message").IsEqual("recovery_invalid")
	}
	reject()
	owner.GET(userMePath).Expect().Status(200)
	// Adjacent valid step represents a phone clock slightly ahead of the server.
	future, e := totp.GenerateCode(secret, time.Now().Add(30*time.Second))
	require.NoError(t, e)
	body["code"] = future
	guest.POST(securityURL + "/recover").WithJSON(body).Expect().Status(204).Cookies().IsEmpty()
	reject()
	owner.GET(userMePath).Expect().Status(401)
	guest.POST(authLoginPath).WithJSON(map[string]string{"login": u.Name, "password": u.Password}).Expect().Status(401)
	for _, code := range []string{"", codes[1], future} {
		guest.POST(authLoginPath).WithJSON(map[string]string{"login": u.Name, "password": next, "code": code}).Expect().Status(403).Cookies().IsEmpty()
	}
	var stored []byte
	require.NoError(t, accountDB(t).QueryRow(t.Context(), "SELECT sealed FROM security_factors WHERE user_id=$1", u.ID).Scan(&stored))
	original, err := sf.Open(t.Context(), u.ID, next, stored)
	require.NoError(t, err)
	require.Equal(t, secret, original)
}

func TestSecuritySingleUse(t *testing.T) {
	u := testUserCreateOk(t, globalConfig.URL)
	active, _, codes := enrollAuthenticator(t, u, testAuthLoginOk(t, globalConfig.URL, u))
	payload, err := json.Marshal(map[string]string{"login": u.Name, "password": u.Password, "code": codes[3]})
	require.NoError(t, err)
	requests := make([]*http.Request, 2)
	for i := range requests {
		req, e := http.NewRequestWithContext(t.Context(), http.MethodPost, globalConfig.URL+authLoginPath, bytes.NewReader(payload))
		require.NoError(t, e)
		req.Header.Set("Content-Type", "application/json")
		requests[i] = req
	}
	require.ElementsMatch(t, []int{200, 403}, concurrentRequests(t, requests))
	a := forumSession(t, active)
	a.GET(securityURL).Expect().Status(200).JSON().Object().Value("remaining").IsEqual(9)
	var fresh api.SecurityCodeList
	a.POST(securityURL + "/codes").WithJSON(map[string]string{"password": u.Password, "code": codes[4]}).Expect().Status(200).JSON().Object().Decode(&fresh)
	require.Len(t, fresh.Codes, 10)
	expectCreate(t, globalConfig.URL).POST(authLoginPath).WithJSON(map[string]string{"login": u.Name, "password": u.Password, "code": codes[5]}).Expect().Status(403)
}

func TestSecurityPermissionJournal(t *testing.T) {
	owner, _, a := administrator(t)
	user, c := protectedStaffSession(t)
	grant := staffPreset(t, a, 1)
	request := api.StaffGrantChange{UserId: user.ID, RoleId: grant.ID, RoleRevision: grant.Revision, CategoryIds: []int{0}, Password: owner.Password, Reason: "Закрытое пояснение для журнала назначений"}
	a.PUT(staffGrantsPath).WithJSON(&request).Expect().Status(204)
	c.GET("/api/admin/security").WithQuery("period", "today").Expect().Status(403)
	target, _ := memberSession(t)
	account := adminDetails(a, target.ID).Account
	applyAction(a, account, "role", map[string]any{"newRole": "moderator", "currentPassword": owner.Password})
	var report api.AdminSecurityReport
	res := a.GET("/api/admin/security").WithQuery("period", "week").WithQuery("group", "permissions").Expect().Status(200)
	res.JSON().Object().Decode(&report)
	require.NotContains(t, res.Body().Raw(), request.Reason)
	require.NotContains(t, res.Body().Raw(), owner.Password)
	require.NotContains(t, res.Body().Raw(), target.Email)
	found := map[string]bool{}
	for _, event := range report.Events {
		if event.Actor != owner.Name {
			continue
		}
		switch event.Kind {
		case "forum_role":
			require.Equal(t, target.Name, event.Subject)
			require.JSONEq(t, `{"role":"member"}`, event.Previous)
			require.JSONEq(t, `{"role":"moderator"}`, event.Following)
		case "staff_grant", "staff_scope":
			require.Equal(t, user.Name, event.Subject)
			require.Empty(t, event.Previous)
			require.NotEmpty(t, event.Following)
		default:
			t.Fatalf("unexpected permission event %s", event.Kind)
		}
		found[event.Kind] = true
	}
	require.Equal(t, map[string]bool{"forum_role": true, "staff_grant": true, "staff_scope": true}, found)
}

func TestSecurityEnrollmentBoundToSession(t *testing.T) {
	user := testUserCreateOk(t, globalConfig.URL)
	old := testAuthLoginOk(t, globalConfig.URL, user)
	a := forumSession(t, old)
	b := forumSession(t, testAuthLoginOk(t, globalConfig.URL, user))
	proof := map[string]string{"password": user.Password}
	var setup api.SecurityEnrollment
	a.POST(securityURL + "/setup").WithJSON(proof).Expect().Status(200).JSON().Object().Decode(&setup)
	proof["code"] = appCode(t, setup.Secret)
	b.POST(securityURL + "/activate").WithJSON(proof).Expect().Status(403).JSON().Object().Value("message").IsEqual("enrollment_expired")
	_, err := accountDB(t).Exec(t.Context(), "UPDATE security_enrollments SET expires_at=now()-interval '1 minute' WHERE session_id=$1", cookieID(t, old))
	require.NoError(t, err)
	a.POST(securityURL + "/activate").WithJSON(proof).Expect().Status(403).JSON().Object().Value("message").IsEqual("enrollment_expired")
	a.GET(securityURL).Expect().Status(200).JSON().Object().Value("enabled").IsEqual(false)
	b.GET(userMePath).Expect().Status(200)
}

func TestSecurityMemberRecoveryWithoutApp(t *testing.T) {
	u, owner := memberSession(t)
	var codes api.SecurityCodeList
	owner.POST(securityURL + "/codes").WithJSON(map[string]string{"password": u.Password}).Expect().Status(200).JSON().Object().Decode(&codes)
	require.Len(t, codes.Codes, 10)
	guest := expectCreate(t, globalConfig.URL)
	next := "Проверяем восстановление без телефона"
	request := map[string]string{"login": u.Email, "newPassword": next, "recoveryCode": codes.Codes[0]}
	guest.POST(securityURL + "/recover").WithJSON(request).Expect().Status(204).Cookies().IsEmpty()
	owner.GET(userMePath).Expect().Status(401)
	request["recoveryCode"] = codes.Codes[1]
	guest.POST(securityURL + "/recover").WithJSON(request).Expect().Status(403)
	guest.POST(authLoginPath).WithJSON(map[string]string{"login": u.Name, "password": next}).Expect().Status(200)
}

func TestSecurityAdminFirstLoginFromSecondBrowser(t *testing.T) {
	u, first := memberSession(t)
	setRole(t, u.ID, "superAdmin")
	defer setRole(t, u.ID, "member")
	first.GET(adminOverview).Expect().Status(403)
	second := testAuthLoginOk(t, globalConfig.URL, u)
	active, _, _ := enrollAuthenticator(t, u, second)
	first.GET(userMePath).Expect().Status(401)
	forumSession(t, active).GET(adminOverview).Expect().Status(200)
}
