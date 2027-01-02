// SPDX-License-Identifier: MIT

package auth

import (
	"context"
	"crypto/sha256"
	"encoding/hex"

	"github.com/go-webauthn/webauthn/protocol"
	wa "github.com/go-webauthn/webauthn/webauthn"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

const approvalPurpose = "approve-action"

// Require an admitted principal and a verified live session both before
// prompting the authenticator and after the user responds.
func approvalUser(ctx context.Context, tx pgx.Tx, o Owner) (keyUser, error) {
	u, err := loadKeyUser(ctx, tx, o.ID)
	if err != nil {
		return u, err
	}
	var allowed bool
	if err = tx.QueryRow(ctx, `SELECT EXISTS(SELECT FROM security_sessions ss
      WHERE session_id=$1 AND verified AND EXISTS(SELECT FROM security_factors WHERE user_id=$2))`, o.Session, o.ID).Scan(&allowed); err != nil {
		return u, err
	}
	if !allowed || len(u.keys) == 0 {
		return u, ErrKey
	}
	return u, nil
}

// The digest never goes into the public challenge, audit or a URL. An
// assertion cannot be repurposed as a login, readiness test or general unlock.
func (r *AuthRepo) BeginKeyApproval(ctx context.Context, p *Passkeys, o Owner, fingerprint string) (out Challenge, err error) {
	digest, e := hex.DecodeString(fingerprint)
	if e != nil || len(digest) != sha256.Size {
		return out, ErrPermit
	}
	err = r.own(ctx, o, true, func(tx pgx.Tx) error {
		u, e := approvalUser(ctx, tx, o)
		if e != nil {
			return e
		}
		options, s, e := p.rp.BeginLogin(u, wa.WithUserVerification(protocol.VerificationRequired))
		if e != nil {
			return ErrKey
		}
		out, e = p.saveIntent(o, approvalPurpose, s, options.Response, digest)
		return e
	})
	if err != nil && out.ID != uuid.Nil {
		_, _ = p.claim(out.ID, o, approvalPurpose)
	}
	return
}

func (r *AuthRepo) FinishKeyApproval(ctx context.Context, p *Passkeys, o Owner, id uuid.UUID, raw string) (out Permit, err error) {
	c, e := p.claim(id, o, approvalPurpose)
	if e != nil {
		return out, e
	}
	parsed, e := protocol.ParseCredentialRequestResponseBytes([]byte(raw))
	if e != nil {
		return out, ErrKey
	}
	err = r.own(ctx, o, true, func(tx pgx.Tx) error {
		u, e := approvalUser(ctx, tx, o)
		if e != nil {
			return e
		}
		cred, e := p.rp.ValidateLogin(u, c.session, parsed)
		if e != nil || !cred.Flags.UserVerified || !cred.Flags.UserPresent {
			return ErrKey
		}
		if e = recordKeyUse(ctx, tx, o.ID, cred); e != nil {
			return e
		}
		return issuePermit(ctx, tx, o, c.intent, &out, "key_action_authorized")
	})
	return
}
