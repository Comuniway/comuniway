// SPDX-License-Identifier: MIT

package auth

import (
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
)

var ErrPermit = errors.New("action_proof_required")

type Permit struct {
	Token     string
	ExpiresAt time.Time
}

// A DB snapshot alone must not expose an offline oracle for a password
// included in the original body. Only the caller holds this random key.
func signPermit(token string, o Owner, fingerprint []byte) []byte {
	mac := hmac.New(sha256.New, []byte(token))
	mac.Write(o.Session[:])
	mac.Write(fingerprint)
	return mac.Sum(nil)
}

func (r *AuthRepo) Authorize(ctx context.Context, o Owner, proof Proof, fingerprint string) (out Permit, err error) {
	digest, err := hex.DecodeString(fingerprint)
	if err != nil || len(digest) != sha256.Size {
		return out, ErrPermit
	}
	err = r.verified(ctx, o, proof, func(tx pgx.Tx, mandatory bool, _ string) error {
		var allowed bool
		if e := tx.QueryRow(ctx, `SELECT EXISTS (
   SELECT FROM security_sessions ss WHERE ss.session_id=$1 AND ss.verified AND
   (($3 AND EXISTS(SELECT FROM security_admin_admissions WHERE user_id=$2))
    OR (NOT $3 AND EXISTS(SELECT FROM admin_active_staff WHERE user_id=$2))))`, o.Session, o.ID, mandatory).Scan(&allowed); e != nil {
			return e
		}
		if !allowed {
			return ErrPermit
		}
		seed, e := prove(ctx, tx, o.ID, proof.Password, proof.Code)
		if e != nil {
			return e
		}
		if seed == "" {
			return ErrMandatory
		}
		return issuePermit(ctx, tx, o, digest, &out, "action_authorized")
	})
	return
}

// Called under the credential lock after verifying the current factor or a
// user-verified assertion. Both routes yield the same one-use capability.
func issuePermit(ctx context.Context, tx pgx.Tx, o Owner, digest []byte, out *Permit, kind string) error {
	if len(digest) != sha256.Size {
		return ErrPermit
	}
	var e error
	out.Token = rand.Text()
	key := sha256.Sum256([]byte(out.Token))
	if _, e = tx.Exec(ctx, "DELETE FROM security_action_permits WHERE expires_at<=statement_timestamp()"); e != nil {
		return e
	}
	if e = tx.QueryRow(ctx, `INSERT INTO security_action_permits(token_digest,session_id,signature,expires_at)
     VALUES($1,$2,$3,clock_timestamp()+interval '90 seconds') RETURNING expires_at`, key[:], o.Session, signPermit(out.Token, o, digest)).Scan(&out.ExpiresAt); e != nil {
		return e
	}
	return audit(ctx, tx, o.ID, kind)
}

// Consume before starting the business transaction, including on a bad
// fingerprint or subsequent domain error. Never extend the general window.
func (r *AuthRepo) Consume(ctx context.Context, o Owner) error {
	c := CurrentClient(ctx)
	if c == nil || len(c.Token) != 26 {
		return ErrPermit
	}
	key := sha256.Sum256([]byte(c.Token))
	var signature []byte
	e := r.pool.QueryRow(ctx, `DELETE FROM security_action_permits a USING sessions s
 WHERE a.token_digest=$1 AND a.session_id=$2 AND a.expires_at>statement_timestamp()
 AND s.session_id=a.session_id AND s.user_id=$3 AND s.expires_at>statement_timestamp() RETURNING a.signature`, key[:], o.Session, o.ID).Scan(&signature)
	if errors.Is(e, pgx.ErrNoRows) {
		return ErrPermit
	}
	if e != nil {
		return e
	}
	if !hmac.Equal(signature, signPermit(c.Token, o, c.Fingerprint[:])) {
		return ErrPermit
	}
	c.Approved = true
	return nil
}

func RequireApproval(ctx context.Context) error {
	if c := CurrentClient(ctx); c == nil || !c.Approved {
		return ErrPermit
	}
	return nil
}

// An operation is an ogen operation ID, never a URL, query or body. Anonymous
// denials are aggregated per minute and operation to bound noise in the log.
func (r *AuthRepo) Denied(ctx context.Context, c *Client) {
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 750*time.Millisecond)
	defer cancel()
	op := c.Operation
	if op == "" {
		op = "AdminRequest"
	}
	if c.Actor == 0 {
		_, _ = r.pool.Exec(ctx, `WITH n AS (
    INSERT INTO security_counts(minute,kind) VALUES(date_trunc('minute',statement_timestamp()),'denied:'||$1::text)
    ON CONFLICT(minute,kind) DO UPDATE SET hits=security_counts.hits+1 RETURNING hits)
    INSERT INTO security_events(kind,operation,device,network) SELECT 'admin_denied',$1,$2,$3 FROM n WHERE hits=1`, op, c.Device, c.Network)
		return
	}
	_, _ = r.pool.Exec(ctx, `INSERT INTO security_events(actor_id,kind,operation,device,network)
   VALUES($1,'admin_denied',$2,$3,$4)`, c.Actor, op, c.Device, c.Network)
}
