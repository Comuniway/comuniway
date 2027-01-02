// SPDX-License-Identifier: MIT

package auth

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/url"
	"strings"
	"sync"
	"time"
	"unicode"

	"github.com/go-webauthn/webauthn/protocol"
	wa "github.com/go-webauthn/webauthn/webauthn"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/comuniway/comuniway/backend/internal/repository/sqlc/db"
	"github.com/comuniway/comuniway/backend/internal/service/model"
)

var ErrKey = errors.New("passkey_invalid")

const keyTTL = 2 * time.Minute
const keyLimit = 10

// Public credentials and opaque user handles are persisted. Ceremonies are
// intentionally short-lived and do not survive a process restart.
type Passkeys struct {
	rp      *wa.WebAuthn
	mu      sync.Mutex
	pending map[uuid.UUID]ceremony
}
type ceremony struct {
	owner   Owner
	browser string
	until   time.Time
	session wa.SessionData
	intent  []byte
}
type Challenge struct {
	ID      uuid.UUID
	Options string
}

func NewPasskeys(base *url.URL) (*Passkeys, error) {
	// No parent-domain RP, arbitrary Host header, IP-based or production RP.
	if (base.Hostname() != "dev.comuniway.com" || base.Scheme != "https") && base.Hostname() != "localhost" {
		return nil, nil
	}
	timeout := wa.TimeoutConfig{Enforce: true, Timeout: keyTTL, TimeoutUVD: keyTTL}
	rp, e := wa.New(&wa.Config{
		RPDisplayName: "Comuniway dev", RPID: base.Hostname(), RPOrigins: []string{base.Scheme + "://" + base.Host},
		AuthenticatorSelection: protocol.AuthenticatorSelection{UserVerification: protocol.VerificationRequired, ResidentKey: protocol.ResidentKeyRequirementRequired},
		Timeouts:               wa.TimeoutsConfig{Registration: timeout, Login: timeout},
	})
	if e != nil {
		return nil, e
	}
	return &Passkeys{rp: rp, pending: make(map[uuid.UUID]ceremony)}, nil
}

func (p *Passkeys) save(o Owner, browser string, s *wa.SessionData, options any) (Challenge, error) {
	return p.saveIntent(o, browser, s, options, nil)
}

func (p *Passkeys) saveIntent(o Owner, browser string, s *wa.SessionData, options any, intent []byte) (Challenge, error) {
	raw, e := json.Marshal(options)
	if e != nil {
		return Challenge{}, e
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	now := time.Now()
	for id, c := range p.pending {
		if !c.until.After(now) {
			delete(p.pending, id)
		}
	}
	if len(p.pending) >= 4096 {
		return Challenge{}, ErrKey
	}
	out := Challenge{ID: uuid.New(), Options: string(raw)}
	p.pending[out.ID] = ceremony{owner: o, browser: browser, until: now.Add(keyTTL), session: *s, intent: intent}
	return out, nil
}
func (p *Passkeys) take(id uuid.UUID, o Owner, browser string) (wa.SessionData, error) {
	c, e := p.claim(id, o, browser)
	return c.session, e
}

func (p *Passkeys) claim(id uuid.UUID, o Owner, purpose string) (ceremony, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	c, ok := p.pending[id]
	if !ok || c.owner != o || c.browser != purpose {
		return ceremony{}, ErrKey
	}
	delete(p.pending, id)
	if !c.until.After(time.Now()) {
		return ceremony{}, ErrKey
	}
	return c, nil
}

type keyUser struct {
	id   uuid.UUID
	name string
	keys wa.Credentials
}

func (u keyUser) WebAuthnID() []byte                   { return u.id[:] }
func (u keyUser) WebAuthnName() string                 { return u.name }
func (u keyUser) WebAuthnDisplayName() string          { return u.name }
func (u keyUser) WebAuthnCredentials() []wa.Credential { return u.keys }

// Caller holds the credentials lock for both registration and assertion.
func loadKeyUser(ctx context.Context, tx pgx.Tx, id int) (u keyUser, err error) {
	err = tx.QueryRow(ctx, `SELECT k.user_handle,u.name FROM security_key_owners k JOIN users u ON u.id=k.user_id
 JOIN security_admin_admissions a ON a.user_id=u.id WHERE u.id=$1 AND u.role='superAdmin' FOR SHARE OF u`, id).Scan(&u.id, &u.name)
	if errors.Is(err, pgx.ErrNoRows) {
		return u, ErrKey
	}
	if err != nil {
		return u, err
	}
	rows, e := tx.Query(ctx, "SELECT credential FROM security_keys WHERE user_id=$1 ORDER BY created_at", id)
	if e != nil {
		return u, e
	}
	u.keys, err = pgx.CollectRows(rows, pgx.RowTo[wa.Credential])
	return
}

func (r *AuthRepo) BeginKey(ctx context.Context, p *Passkeys, o Owner, proof Proof) (out Challenge, err error) {
	err = r.verified(ctx, o, proof, func(tx pgx.Tx, mandatory bool, _ string) error {
		if !mandatory {
			return ErrKey
		}
		seed, e := prove(ctx, tx, o.ID, proof.Password, proof.Code)
		if e != nil {
			return e
		}
		if seed == "" {
			return ErrMandatory
		}
		if _, e = tx.Exec(ctx, "INSERT INTO security_key_owners(user_id) VALUES($1) ON CONFLICT DO NOTHING", o.ID); e != nil {
			return e
		}
		u, e := loadKeyUser(ctx, tx, o.ID)
		if e != nil {
			return e
		}
		if len(u.keys) >= keyLimit {
			return ErrKey
		}
		options, s, e := p.rp.BeginRegistration(u, wa.WithResidentKeyRequirement(protocol.ResidentKeyRequirementRequired), wa.WithExclusions(u.keys.CredentialDescriptors()))
		if e != nil {
			return ErrKey
		}
		out, e = p.save(o, "", s, options.Response)
		return e
	})
	if err != nil && out.ID != uuid.Nil {
		_, _ = p.take(out.ID, o, "")
	}
	return
}

func (r *AuthRepo) FinishKey(ctx context.Context, p *Passkeys, o Owner, ref uuid.UUID, label, raw string) error {
	s, e := p.take(ref, o, "")
	if e != nil {
		return e
	}
	label = strings.TrimSpace(label)
	if label == "" || strings.IndexFunc(label, unicode.IsControl) >= 0 {
		return ErrKey
	}
	parsed, e := protocol.ParseCredentialCreationResponseBytes([]byte(raw))
	if e != nil {
		return ErrKey
	}
	return r.own(ctx, o, true, func(tx pgx.Tx) error {
		u, e := loadKeyUser(ctx, tx, o.ID)
		if e != nil {
			return e
		}
		if len(u.keys) >= keyLimit {
			return ErrKey
		}
		cred, e := p.rp.CreateCredential(u, s, parsed)
		if e != nil || !cred.Flags.UserVerified || !cred.Flags.UserPresent || !bytes.Equal(cred.ID, parsed.RawID) {
			return ErrKey
		}
		res, e := tx.Exec(ctx, `INSERT INTO security_keys(user_id,label,credential_id,credential) VALUES($1,$2,$3,$4)
   ON CONFLICT(credential_id) DO NOTHING`, o.ID, label, cred.ID, cred)
		if e != nil {
			return e
		}
		if res.RowsAffected() != 1 {
			return ErrKey
		}
		return audit(ctx, tx, o.ID, "key_added")
	})
}

func (r *AuthRepo) RevokeKey(ctx context.Context, o Owner, handle uuid.UUID, proof Proof) error {
	return r.verified(ctx, o, proof, func(tx pgx.Tx, mandatory bool, _ string) error {
		if !mandatory {
			return ErrKey
		}
		seed, e := prove(ctx, tx, o.ID, proof.Password, proof.Code)
		if e != nil {
			return e
		}
		if seed == "" {
			return ErrMandatory
		}
		res, e := tx.Exec(ctx, "DELETE FROM security_keys WHERE user_id=$1 AND handle=$2", o.ID, handle)
		if e != nil {
			return e
		}
		if res.RowsAffected() != 1 {
			return ErrKey
		}
		if e = r.queries.WithTx(tx).AuthDeleteOtherSessions(ctx, db.AuthDeleteOtherSessionsParams{UserID: int32(o.ID), SessionID: sessionID(o.Session)}); e != nil {
			return e
		}
		return audit(ctx, tx, o.ID, "key_revoked")
	})
}

func (p *Passkeys) LoginOptions(browser string) (Challenge, error) {
	options, s, e := p.rp.BeginDiscoverableLogin(wa.WithUserVerification(protocol.VerificationRequired))
	if e != nil {
		return Challenge{}, ErrKey
	}
	return p.save(Owner{}, browser, s, options.Response)
}

func (r *AuthRepo) LoginKey(ctx context.Context, p *Passkeys, browser string, ref uuid.UUID, raw string, remember bool) (model.Session, error) {
	if browser == "" {
		return model.Session{}, ErrKey
	}
	s, e := p.take(ref, Owner{}, browser)
	if e != nil {
		return model.Session{}, e
	}
	parsed, e := protocol.ParseCredentialRequestResponseBytes([]byte(raw))
	if e != nil {
		return model.Session{}, ErrKey
	}
	var created db.Session
	e = pgx.BeginFunc(ctx, r.pool, func(tx pgx.Tx) error {
		var id int32
		if e := tx.QueryRow(ctx, "SELECT user_id FROM security_keys WHERE credential_id=$1", parsed.RawID).Scan(&id); e != nil {
			if errors.Is(e, pgx.ErrNoRows) {
				return ErrKey
			}
			return e
		}
		q := r.queries.WithTx(tx)
		if _, e := q.AuthLockCredentials(ctx, id); e != nil {
			return e
		}
		u, e := loadKeyUser(ctx, tx, int(id))
		if e != nil {
			return e
		}
		_, cred, e := p.rp.ValidatePasskeyLogin(func(rawID, handle []byte) (wa.User, error) {
			if !bytes.Equal(u.id[:], handle) || !bytes.Equal(rawID, parsed.RawID) {
				return nil, ErrKey
			}
			return u, nil
		}, s, parsed)
		if e != nil || !cred.Flags.UserVerified || !cred.Flags.UserPresent {
			return ErrKey
		}
		if e = recordKeyUse(ctx, tx, int(id), cred); e != nil {
			return e
		}
		created, e = createSession(ctx, tx, q, id, uuid.New(), remember, true)
		if e != nil {
			return e
		}
		return audit(ctx, tx, int(id), "key_login")
	})
	if e != nil {
		return model.Session{}, e
	}
	return session(created), nil
}

func recordKeyUse(ctx context.Context, tx pgx.Tx, id int, cred *wa.Credential) error {
	res, e := tx.Exec(ctx, `UPDATE security_keys SET credential=$3,used_at=clock_timestamp()
    WHERE user_id=$1 AND credential_id=$2`, id, cred.ID, cred)
	if e != nil {
		return e
	}
	if res.RowsAffected() != 1 {
		return ErrKey
	}
	return nil
}

// An in-session key check is purpose-bound and cannot create a session or
// refresh an admin window. Allow only the credential the owner selected.
const readiness = "verify"

func (r *AuthRepo) CheckKey(ctx context.Context, p *Passkeys, o Owner, handle uuid.UUID) (out Challenge, err error) {
	err = r.own(ctx, o, false, func(tx pgx.Tx) error {
		u, e := loadKeyUser(ctx, tx, o.ID)
		if e != nil {
			return e
		}
		var cred wa.Credential
		e = tx.QueryRow(ctx, "SELECT credential FROM security_keys WHERE user_id=$1 AND handle=$2", o.ID, handle).Scan(&cred)
		if errors.Is(e, pgx.ErrNoRows) {
			return ErrKey
		}
		if e != nil {
			return e
		}
		options, s, e := p.rp.BeginLogin(u, wa.WithUserVerification(protocol.VerificationRequired), wa.WithAllowedCredentials([]protocol.CredentialDescriptor{cred.Descriptor()}))
		if e != nil {
			return ErrKey
		}
		out, e = p.save(o, readiness, s, options.Response)
		return e
	})
	return
}

func (r *AuthRepo) VerifyKey(ctx context.Context, p *Passkeys, o Owner, ref uuid.UUID, raw string) error {
	s, e := p.take(ref, o, readiness)
	if e != nil {
		return e
	}
	parsed, e := protocol.ParseCredentialRequestResponseBytes([]byte(raw))
	if e != nil {
		return ErrKey
	}
	return r.own(ctx, o, true, func(tx pgx.Tx) error {
		u, e := loadKeyUser(ctx, tx, o.ID)
		if e != nil {
			return e
		}
		cred, e := p.rp.ValidateLogin(u, s, parsed)
		if e != nil || !cred.Flags.UserVerified || !cred.Flags.UserPresent {
			return ErrKey
		}
		if e = recordKeyUse(ctx, tx, o.ID, cred); e != nil {
			return e
		}
		return audit(ctx, tx, o.ID, "key_verified")
	})
}
