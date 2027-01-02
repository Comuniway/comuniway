// SPDX-License-Identifier: MIT

package auth

import (
	"net/url"
	"testing"
	"time"

	"github.com/go-webauthn/webauthn/webauthn"
	"github.com/google/uuid"
	"github.com/stretchr/testify/require"
)

func TestPasskeyScope(t *testing.T) {
	for _, base := range []string{"https://comuniway.com", "https://www.comuniway.com", "https://test.comuniway.com", "http://dev.comuniway.com", "http://127.0.0.1"} {
		origin, e := url.Parse(base)
		require.NoError(t, e)
		p, e := NewPasskeys(origin)
		require.NoError(t, e)
		require.Nil(t, p)
	}
	origin, e := url.Parse("https://dev.comuniway.com/")
	require.NoError(t, e)
	p, e := NewPasskeys(origin)
	require.NoError(t, e)
	require.NotNil(t, p)
	require.Equal(t, "dev.comuniway.com", p.rp.Config.RPID)
	require.Equal(t, []string{"https://dev.comuniway.com"}, p.rp.Config.RPOrigins)
}

func TestPasskeyChallengeIsolation(t *testing.T) {
	origin, e := url.Parse("http://localhost:18741")
	require.NoError(t, e)
	p, e := NewPasskeys(origin)
	require.NoError(t, e)
	owner := Owner{ID: 5, Session: uuid.New()}
	other := Owner{ID: 5, Session: uuid.New()}
	begin := func() uuid.UUID {
		challenge, e := p.save(owner, "", &webauthn.SessionData{Challenge: "test"}, struct{}{})
		require.NoError(t, e)
		return challenge.ID
	}
	id := begin()
	_, e = p.take(id, other, "")
	require.ErrorIs(t, e, ErrKey)
	_, e = p.take(id, owner, readiness)
	require.ErrorIs(t, e, ErrKey)
	_, e = p.take(id, owner, "")
	require.NoError(t, e)
	_, e = p.take(id, owner, "")
	require.ErrorIs(t, e, ErrKey)
	stale := begin()
	c := p.pending[stale]
	c.until = time.Now().Add(-time.Second)
	p.pending[stale] = c
	_, e = p.take(stale, owner, "")
	require.ErrorIs(t, e, ErrKey)

	action, e := p.saveIntent(owner, approvalPurpose, &webauthn.SessionData{Challenge: "verified intent"}, struct{}{}, []byte("only this"))
	require.NoError(t, e)
	_, e = p.take(action.ID, owner, readiness)
	require.ErrorIs(t, e, ErrKey)
	_, e = p.claim(action.ID, other, approvalPurpose)
	require.ErrorIs(t, e, ErrKey)
	permit, e := p.claim(action.ID, owner, approvalPurpose)
	require.NoError(t, e)
	require.Equal(t, []byte("only this"), permit.intent)
	_, e = p.claim(action.ID, owner, approvalPurpose)
	require.ErrorIs(t, e, ErrKey)
	login, e := p.LoginOptions("browserA")
	require.NoError(t, e)
	_, e = p.take(login.ID, Owner{}, "browserB")
	require.ErrorIs(t, e, ErrKey)
	_, e = p.take(login.ID, Owner{}, "browserA")
	require.NoError(t, e)
	require.Empty(t, p.pending)
}
