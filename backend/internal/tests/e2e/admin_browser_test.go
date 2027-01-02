//go:build browser

// SPDX-License-Identifier: MIT

package e2e

import (
	"encoding/json"
	"net"
	"net/http"
	"net/http/httptest"
	"net/http/httputil"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"testing"

	"github.com/stretchr/testify/require"
)

// Use the same disposable database, API and temporary uploads as the rest of
// the suite. Never accept a deployment URL or credentials from the environment.
func TestAdminBrowser(t *testing.T) {
	frontend, err := filepath.Abs("../../../../frontend")
	require.NoError(t, err)
	require.FileExists(t, filepath.Join(frontend, "out", "admin", "index.html"))
	backend, err := url.Parse(globalConfig.URL)
	require.NoError(t, err)
	require.Equal(t, "127.0.0.1", backend.Hostname())
	mux := http.NewServeMux()
	mux.Handle("/api/", httputil.NewSingleHostReverseProxy(backend))
	mux.Handle("/storage/", httputil.NewSingleHostReverseProxy(backend))
	mux.Handle("/", http.FileServer(http.Dir(filepath.Join(frontend, "out"))))
	browser := httptest.NewUnstartedServer(mux)
	require.NoError(t, browser.Listener.Close())
	browser.Listener, err = net.Listen("tcp4", "127.0.0.1:18741")
	require.NoError(t, err)
	browser.Start()
	defer browser.Close()

	// Start with an unverified session just like an administrator after the upgrade.
	onboarding := testUserCreateOk(t, globalConfig.URL)
	pending := testAuthLoginOk(t, globalConfig.URL, onboarding)
	setRole(t, onboarding.ID, "superAdmin")
	defer setRole(t, onboarding.ID, "member")
	owner := testUserCreateOk(t, globalConfig.URL)
	member := testAuthLoginOk(t, globalConfig.URL, owner)
	_, reporter := memberSession(t)
	id := taggedPost(forumSession(t, member), "default", "browser")
	reporter.PUT(reportPost, id).WithJSON(map[string]string{"reason": "Повторяющаяся публикация"}).Expect().Status(http.StatusNoContent)
	keyUser, keyCookie, keyCodes := enrolledOwner(t)
	rescueUser, rescueCookie, _ := enrolledOwner(t)
	rescueTicket := operatorFixture(t, rescueUser.ID, "rescue")
	fixture, err := json.Marshal(map[string]any{
		"member": member.Value, "author": owner.Name, "post": id,
		"rescueLogin": rescueUser.Name, "rescuePassword": rescueUser.Password, "rescueTicket": rescueTicket, "rescueCookie": rescueCookie.Value,
		"pending": pending.Value, "login": onboarding.Name, "password": onboarding.Password,
		"keyCookie": keyCookie.Value, "keyCodes": keyCodes, "keyPassword": keyUser.Password,
	})
	require.NoError(t, err)
	cmd := exec.CommandContext(t.Context(), "node", "e2e/admin.browser.mjs")
	cmd.Dir = frontend
	cmd.Env = append(os.Environ(), "FORUM_TEST_FIXTURE="+string(fixture))
	output, err := cmd.CombinedOutput()
	t.Logf("Browser checks:\n%s", output)
	require.NoError(t, err)
	reporter.GET("/api/posts/{id}", id).Expect().Status(http.StatusOK)

}
