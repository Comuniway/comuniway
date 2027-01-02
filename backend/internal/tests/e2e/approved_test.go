// SPDX-License-Identifier: MIT

package e2e

import (
	"bytes"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"regexp"
	"testing"

	api "github.com/comuniway/comuniway/backend/internal/handler/generated"
	"github.com/gavv/httpexpect/v2"
	"github.com/google/uuid"
	"github.com/stretchr/testify/require"
)

// Existing domain tests receive an already-confirmed administrator. Supply
// exactly one fixture permit per protected request. No server test switch.
// Security protocol tests use forumSession and the real approval endpoint.
type confirmedAdmin struct {
	t      *testing.T
	cookie *http.Cookie
}

func (a confirmedAdmin) Do(r *http.Request) (*http.Response, error) {
	fixturePermit(a.t, r, a.cookie)
	return http.DefaultClient.Do(r)
}

func confirmedSession(t *testing.T, c *http.Cookie) *httpexpect.Expect {
	return httpexpect.WithConfig(httpexpect.Config{
		BaseURL: globalConfig.URL, Reporter: httpexpect.NewAssertReporter(t),
		Client: confirmedAdmin{t, c},
	}).Builder(func(r *httpexpect.Request) { r.WithCookie(c.Name, c.Value) })
}

var confirmedPaths = regexp.MustCompile(`^/api/admin/(automod(/batch)?|media/apply|site/(documents|settings|announcements|help/categories)|staff/(grants|roles)|users/\d+/actions|reports/\d+/decision)$`)

func fixturePermit(t *testing.T, r *http.Request, cookie *http.Cookie) {
	if (r.Method != "POST" && r.Method != "PUT") || !confirmedPaths.MatchString(r.URL.Path) {
		return
	}
	body, e := io.ReadAll(r.Body)
	require.NoError(t, e)
	r.Body = io.NopCloser(bytes.NewReader(body))
	token := rand.Text()
	digest := sha256.Sum256([]byte(token))
	id := uuid.MustParse(cookieID(t, cookie))
	proof := hmac.New(sha256.New, []byte(token))
	proof.Write(id[:])
	proof.Write(requestDigest(r.Method, r.URL.RequestURI(), body))
	_, e = accountDB(t).Exec(t.Context(), `INSERT INTO security_action_permits(token_digest,session_id,signature,expires_at)
  SELECT $1,session_id,$3,now()+interval '90 seconds' FROM sessions WHERE session_id=$2`, digest[:], id, proof.Sum(nil))
	require.NoError(t, e)
	r.Header.Set("X-Action-Proof", token)
}

func requestDigest(method, path string, body []byte) []byte {
	d := sha256.Sum256(append([]byte(method+"\n"+path+"\n"), body...))
	return d[:]
}

func authorizeAction(t *testing.T, c *httpexpect.Expect, pass, code, method, path string, body []byte) string {
	t.Helper()
	var permit api.ActionPermit
	c.POST(securityURL + "/authorize").WithJSON(map[string]string{
		"password": pass, "code": code, "fingerprint": hex.EncodeToString(requestDigest(method, path, body)),
	}).Expect().Status(200).JSON().Object().Decode(&permit)
	require.Len(t, permit.Token, 26)
	return permit.Token
}
func approvedDecision(t *testing.T, c *httpexpect.Expect, pass, code, path string, v any) *httpexpect.Response {
	t.Helper()
	body, e := json.Marshal(v)
	require.NoError(t, e)
	token := authorizeAction(t, c, pass, code, "PUT", path, body)
	return c.PUT(path).WithHeader("X-Action-Proof", token).WithHeader("Content-Type", "application/json").WithBytes(body).Expect()
}
