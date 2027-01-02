// SPDX-License-Identifier: MIT

package e2e

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"testing"

	api "github.com/comuniway/comuniway/backend/internal/handler/generated"
	"github.com/comuniway/comuniway/backend/internal/repository/admin"
	"github.com/gavv/httpexpect/v2"
	"github.com/stretchr/testify/require"
)

// No pre-authorizing transport or three-minute confirmation in this fixture.
func enrolledOwner(t *testing.T) (ForumUser, *http.Cookie, []string) {
	t.Helper()
	u := testUserCreateOk(t, globalConfig.URL)
	cookie := testAuthLoginOk(t, globalConfig.URL, u)
	setRole(t, u.ID, "superAdmin")
	cleanupAdmin(t, u.ID)
	c, _, codes := enrollAuthenticator(t, u, cookie)
	return u, c, codes
}
func cleanupAdmin(t *testing.T, id int) {
	t.Helper()
	db := accountDB(t)
	t.Cleanup(func() {
		_, e := db.Exec(context.WithoutCancel(t.Context()), "UPDATE users SET role='member' WHERE id=$1", id)
		require.NoError(t, e)
	})
}

func TestSecurityActionProof(t *testing.T) {
	u, c, codes := enrolledOwner(t)
	a := forumSession(t, c)
	target, _ := memberSession(t)
	before := adminDetails(a, target.ID).Account
	path := fmt.Sprintf("/api/admin/users/%d/actions", target.ID)
	payload, err := json.Marshal(actionBody(before, "role", map[string]any{"newRole": "moderator", "currentPassword": u.Password}))
	require.NoError(t, err)
	send := func(client *httpexpect.Expect, p string, body []byte, token string) *httpexpect.Response {
		return client.POST(p).WithHeader("Content-Type", "application/json").WithHeader("X-Action-Proof", token).WithBytes(body).Expect()
	}
	send(a, path, payload, "").Status(403).JSON().Object().Value("message").IsEqual("action_proof_required")
	token := authorizeAction(t, a, u.Password, codes[0], "POST", path, payload)
	_, other, _ := enrolledOwner(t)
	send(forumSession(t, other), path, payload, token).Status(403)
	send(a, path, bytes.Replace(payload, []byte("moderator"), []byte("rude"), 1), token).Status(403)
	send(a, path, payload, token).Status(403)
	require.Equal(t, before.Role, adminDetails(a, target.ID).Account.Role)
	expired := authorizeAction(t, a, u.Password, codes[1], "POST", path, payload)
	_, err = accountDB(t).Exec(t.Context(), "UPDATE security_action_permits SET expires_at=now()-interval '1 minute' WHERE session_id=$1", cookieID(t, c))
	require.NoError(t, err)
	send(a, path, payload, expired).Status(403)
	token = authorizeAction(t, a, u.Password, codes[2], "POST", path, payload)
	req := func() *http.Request {
		r, e := http.NewRequestWithContext(t.Context(), "POST", globalConfig.URL+path, bytes.NewReader(payload))
		require.NoError(t, e)
		r.AddCookie(c)
		r.Header.Set("X-Action-Proof", token)
		r.Header.Set("Content-Type", "application/json")
		return r
	}
	require.ElementsMatch(t, []int{204, 403}, concurrentRequests(t, []*http.Request{req(), req()}))
	require.EqualValues(t, "moderator", adminDetails(a, target.ID).Account.Role)
	var successes int
	require.NoError(t, accountDB(t).QueryRow(t.Context(), "SELECT count(*) FROM security_events WHERE actor_id=$1 AND operation='AdminUserAct' AND kind='admin_action'", u.ID).Scan(&successes))
	require.Equal(t, 1, successes)
	a.GET(securityURL).Expect().Status(200).JSON().Object().Value("confirmSeconds").IsEqual(0)
}

func TestSecurityActionBinding(t *testing.T) {
	u, c, codes := enrolledOwner(t)
	a := forumSession(t, c)
	a.POST(securityURL + "/confirm").WithJSON(map[string]string{"password": u.Password, "code": codes[0]}).Expect().Status(204)
	path := securityURL + "/setup"
	body, err := json.Marshal(map[string]string{"password": u.Password})
	require.NoError(t, err)
	send := func(token string) *httpexpect.Response {
		return a.POST(path).WithHeader("Content-Type", "application/json").WithHeader("X-Action-Proof", token).WithBytes(body).Expect()
	}
	// The three-minute window and an unrelated permit cannot replace TOTP.
	send("").Status(403).JSON().Object().Value("message").IsEqual("action_proof_required")
	wrong := authorizeAction(t, a, u.Password, codes[1], "POST", "/api/admin/automod/batch", body)
	send(wrong).Status(403)
	// Use a fresh account for the success path. The negative cases above
	// deliberately spend the five-proofs-per-minute budget.
	u, c, codes = enrolledOwner(t)
	a = forumSession(t, c)
	body, err = json.Marshal(map[string]string{"password": u.Password})
	require.NoError(t, err)
	token := authorizeAction(t, a, u.Password, codes[2], "POST", path, body)
	var enrollment api.SecurityEnrollment
	send(token).Status(200).JSON().Object().Decode(&enrollment)
	send(token).Status(403)
	active := a.POST(securityURL + "/activate").WithJSON(map[string]string{"password": u.Password, "code": appCode(t, enrollment.Secret)}).Expect().Status(200).Cookie("sid").Raw()
	a.GET(adminOverview).Expect().Status(401)
	forumSession(t, active).GET(adminOverview).Expect().Status(200)
}

func operatorFixture(t *testing.T, id int, purpose string) string {
	t.Helper()
	token := rand.Text()
	hash := sha256.Sum256([]byte(token))
	_, e := accountDB(t).Exec(t.Context(), `INSERT INTO security_operator_tickets(user_id,purpose,digest,expires_at)
 VALUES($1,$2,$3,now()+interval '15 minutes') ON CONFLICT(user_id) DO UPDATE SET purpose=$2,digest=$3,expires_at=excluded.expires_at`, id, purpose, hash[:])
	require.NoError(t, e)
	return token
}

func TestSecurityInvitation(t *testing.T) {
	for _, existing := range []bool{false, true} {
		u := testUserCreateOk(t, globalConfig.URL)
		c := testAuthLoginOk(t, globalConfig.URL, u)
		old := ""
		if existing {
			active, _, codes := enrollAuthenticator(t, u, c)
			c, old = active, codes[0]
		}
		_, e := accountDB(t).Exec(t.Context(), "UPDATE users SET role='superAdmin' WHERE id=$1", u.ID)
		require.NoError(t, e)
		cleanupAdmin(t, u.ID)
		a := forumSession(t, c)
		a.GET(securityURL).Expect().Status(200).JSON().Object().Value("inviteRequired").IsEqual(true)
		a.GET(adminOverview).Expect().Status(403)
		body := map[string]string{"password": u.Password, "code": old}
		a.POST(securityURL + "/setup").WithJSON(body).Expect().Status(403).JSON().Object().Value("message").IsEqual("admin_invitation_required")
		body["invitation"] = operatorFixture(t, u.ID, "invite")
		var pending api.SecurityEnrollment
		a.POST(securityURL + "/setup").WithJSON(body).Expect().Status(200).JSON().Object().Decode(&pending)
		a.GET(adminOverview).Expect().Status(403)
		var left int
		require.NoError(t, accountDB(t).QueryRow(t.Context(), "SELECT count(*) FROM security_operator_tickets WHERE user_id=$1", u.ID).Scan(&left))
		require.Zero(t, left)
		active := a.POST(securityURL + "/activate").WithJSON(map[string]string{"password": u.Password, "code": appCode(t, pending.Secret)}).Expect().Status(200).Cookie("sid").Raw()
		forumSession(t, active).GET(adminOverview).Expect().Status(200)
		a.GET(adminOverview).Expect().Status(401)
	}
}

func TestSecurityOperatorRescue(t *testing.T) {
	u, c, old := enrolledOwner(t)
	db := accountDB(t)
	guest := expectCreate(t, globalConfig.URL).Builder(func(r *httpexpect.Request) { r.WithHeader("X-Real-IP", "192.0.2.31") })
	_, err := db.Exec(t.Context(), `WITH k AS (INSERT INTO security_key_owners(user_id) VALUES($1) RETURNING user_id)
 INSERT INTO security_keys(user_id,label,credential_id,credential) SELECT user_id,'old',uuid_send(gen_random_uuid()),'{}'::jsonb FROM k`, u.ID)
	require.NoError(t, err)
	body := map[string]string{"login": u.Name, "ticket": operatorFixture(t, u.ID, "rescue"), "password": "incorrect"}
	start := func() *httpexpect.Response { return guest.POST(securityURL + "/rescue/start").WithJSON(body).Expect() }
	start().Status(403).Cookies().IsEmpty()
	body["password"] = u.Password
	var pending api.RescueEnrollment
	start().Status(200).JSON().Object().Decode(&pending)
	start().Status(403)
	finish := func(code string) *httpexpect.Response {
		return guest.POST(securityURL + "/rescue/finish").WithJSON(map[string]any{"id": pending.ID, "code": code, "password": u.Password}).Expect()
	}
	finish("xxxxxx").Status(403)
	forumSession(t, c).GET(adminOverview).Expect().Status(200)
	var keys int
	require.NoError(t, db.QueryRow(t.Context(), "SELECT count(*) FROM security_keys WHERE user_id=$1", u.ID).Scan(&keys))
	require.Equal(t, 1, keys)
	var fresh api.SecurityCodeList
	result := finish(appCode(t, pending.Secret)).Status(200)
	result.Cookies().IsEmpty()
	result.JSON().Object().Decode(&fresh)
	require.Len(t, fresh.Codes, 10)
	require.NoError(t, db.QueryRow(t.Context(), "SELECT count(*) FROM security_keys WHERE user_id=$1", u.ID).Scan(&keys))
	require.Zero(t, keys)
	forumSession(t, c).GET(adminOverview).Expect().Status(401)
	var n int
	require.NoError(t, db.QueryRow(t.Context(), "SELECT count(*) FROM security_rescues WHERE user_id=$1", u.ID).Scan(&n))
	require.Zero(t, n)
	login := func(code string) *httpexpect.Response {
		return guest.POST(authLoginPath).WithJSON(map[string]string{"login": u.Name, "password": u.Password, "code": code}).Expect()
	}
	login(old[0]).Status(403)
	current := login(fresh.Codes[0]).Status(200).Cookie("sid").Raw()
	forumSession(t, current).GET(adminOverview).Expect().Status(200)
}

func TestSecurityKeyCeremonies(t *testing.T) {
	u, c, codes := enrolledOwner(t)
	a := forumSession(t, c)
	member, m := memberSession(t)
	register := func(client *httpexpect.Expect, pass, code string) *httpexpect.Response {
		return client.POST(securityURL + "/keys/register").WithJSON(map[string]string{"password": pass, "code": code}).Expect()
	}
	register(m, member.Password, "invalid").Status(403)
	register(a, u.Password, "").Status(403)
	var challenge api.KeyChallenge
	register(a, u.Password, codes[0]).Status(200).JSON().Object().Decode(&challenge)
	require.Contains(t, challenge.Options, `"residentKey":"required"`)
	require.Contains(t, challenge.Options, `"userVerification":"required"`)
	require.Contains(t, challenge.Options, `"id":"localhost"`)
	require.NotContains(t, challenge.Options, u.Email)
	invalid := map[string]any{"id": challenge.ID, "credential": "{}", "label": "Test"}
	m.POST(securityURL + "/keys/finish").WithJSON(invalid).Expect().Status(403)
	a.POST(securityURL + "/keys/finish").WithJSON(invalid).Expect().Status(403)
	guest := expectCreate(t, globalConfig.URL)
	options := guest.POST(securityURL + "/keys/options").Expect().Status(200)
	options.JSON().Object().Decode(&challenge)
	nonce := options.Cookie("cw_key_nonce").Raw()
	require.True(t, nonce.HttpOnly)
	require.Equal(t, http.SameSiteStrictMode, nonce.SameSite)
	require.NotContains(t, challenge.Options, u.Name)
	require.NotContains(t, challenge.Options, "allowCredentials")
	invalid = map[string]any{"id": challenge.ID, "credential": "{}"}
	guest.POST(securityURL + "/keys/login").WithJSON(invalid).Expect().Status(403)
	guest.POST(securityURL+"/keys/login").WithCookie(nonce.Name, nonce.Value).WithJSON(invalid).Expect().Status(403)
}

type unavailableJournal struct{}

func (unavailableJournal) Write([]byte) (int, error) { return 0, io.ErrClosedPipe }

func TestSecurityIntegrityAndDenials(t *testing.T) {
	u, c, _ := enrolledOwner(t)
	a := forumSession(t, c)
	// A valid cookie and even a valid payload cannot replace a scoped proof.
	target, _ := memberSession(t)
	input := actionBody(adminDetails(a, target.ID).Account, "role", map[string]any{"newRole": "moderator", "currentPassword": u.Password})
	a.POST(userActions, target.ID).WithJSON(input).Expect().Status(403)
	pool := accountDB(t)
	ctx := t.Context()
	report := func() api.AdminSecurityReport {
		var v api.AdminSecurityReport
		a.GET("/api/admin/security").WithQuery("period", "today").WithQuery("group", "denied").WithQuery("actor", u.Name).
			WithQuery("operation", "AdminUserAct").WithQuery("level", "warning").Expect().Status(200).JSON().Object().Decode(&v)
		return v
	}
	v := report()
	require.Equal(t, 1, v.Total)
	require.Equal(t, "admin_denied", v.Events[0].Kind)
	require.Equal(t, u.Name, v.Events[0].Actor)
	require.Positive(t, v.Integrity.Pending)
	_, e := admin.FlushJournal(ctx, pool, unavailableJournal{}, 1)
	require.ErrorIs(t, e, io.ErrClosedPipe)
	require.Equal(t, v.Integrity.Pending, report().Integrity.Pending)
	var buf bytes.Buffer
	n, e := admin.FlushJournal(ctx, pool, &buf, 100000)
	require.NoError(t, e)
	require.EqualValues(t, v.Integrity.Pending, n)
	require.Equal(t, n, strings.Count(buf.String(), "CW_SECURITY_V1 "))
	v = report()
	require.Zero(t, v.Integrity.Problems)
	require.Zero(t, v.Integrity.Pending)
	require.Len(t, v.Integrity.Head, 64)
	require.Contains(t, buf.String(), v.Integrity.Head)
	// Simulate post-commit damage in a rolled-back test transaction.
	tx, e := pool.Begin(ctx)
	require.NoError(t, e)
	defer tx.Rollback(ctx)
	for _, sql := range []string{"UPDATE security_events SET device='changed' WHERE id=$1", "DELETE FROM security_events WHERE id=$1", "UPDATE security_journal SET digest=decode(repeat('ab',32),'hex') WHERE event_id=$1", "DELETE FROM security_journal WHERE event_id=$1"} {
		_, e = tx.Exec(ctx, "SAVEPOINT isolated_damage")
		require.NoError(t, e)
		_, e = tx.Exec(ctx, sql, v.Events[0].ID)
		require.NoError(t, e)
		state, e := admin.VerifyJournal(ctx, tx)
		require.NoError(t, e)
		require.Positive(t, state.Problems)
		_, e = tx.Exec(ctx, "ROLLBACK TO SAVEPOINT isolated_damage")
		require.NoError(t, e)
	}
}
