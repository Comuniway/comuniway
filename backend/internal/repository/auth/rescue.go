// SPDX-License-Identifier: MIT

package auth

import (
	"context"
	"crypto/sha256"
	"errors"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/comuniway/comuniway/backend/internal/lib/password"
	sf "github.com/comuniway/comuniway/backend/internal/lib/secondfactor"
)

var ErrInvite = errors.New("admin_invitation_required")

func admitted(ctx context.Context, tx pgx.Tx, id int) error {
	var ok bool
	e := tx.QueryRow(ctx, `SELECT EXISTS(SELECT FROM security_admin_admissions WHERE user_id=$1)`, id).Scan(&ok)
	if e != nil {
		return e
	}
	if !ok {
		return ErrInvite
	}
	return nil
}

func useTicket(ctx context.Context, tx pgx.Tx, id int, purpose, ticket string) error {
	digest := sha256.Sum256([]byte(ticket))
	res, e := tx.Exec(ctx, `DELETE FROM security_operator_tickets WHERE user_id=$1 AND purpose=$2 AND digest=$3 AND expires_at>clock_timestamp()`, id, purpose, digest[:])
	if e != nil {
		return e
	}
	if res.RowsAffected() != 1 {
		if purpose == "invite" {
			return ErrInvite
		}
		return ErrRecovery
	}
	return nil
}

type Rescue struct {
	ID uuid.UUID
	Enrollment
}

// Validate a ticket before doing any work with the password. The ticket is
// consumed under the credential lock, never by merely displaying the form.
func (r *AuthRepo) StartRescue(ctx context.Context, login, pass, ticket string) (out Rescue, err error) {
	digest := sha256.Sum256([]byte(ticket))
	var id int
	err = r.pool.QueryRow(ctx, `SELECT a.user_id FROM security_operator_tickets t
 JOIN auth_passwords a USING(user_id) JOIN users u ON u.id=a.user_id
 WHERE t.purpose='rescue' AND t.digest=$1 AND t.expires_at>statement_timestamp()
 AND (a.login=$2 OR (strpos($2,'@')=0 AND u.name=$2))`, digest[:], login).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		return out, ErrRecovery
	}
	if err != nil {
		return out, err
	}
	err = r.rescue(ctx, id, pass, func(tx pgx.Tx, name string) error {
		if e := useTicket(ctx, tx, id, "rescue", ticket); e != nil {
			return e
		}
		secret, qr, e := sf.New(name)
		if e != nil {
			return e
		}
		sealed, e := sf.Protect(ctx, id, pass, secret)
		if e != nil {
			return e
		}
		out.Secret, out.QR = secret, qr
		if e = tx.QueryRow(ctx, `INSERT INTO security_rescues(user_id,sealed,expires_at)
    VALUES($1,$2,clock_timestamp()+interval '10 minutes')
    ON CONFLICT(user_id) DO UPDATE SET id=gen_random_uuid(),sealed=excluded.sealed,expires_at=excluded.expires_at
    RETURNING id,expires_at`, id, sealed).Scan(&out.ID, &out.ExpiresAt); e != nil {
			return e
		}
		return audit(ctx, tx, id, "rescue_started")
	})
	return
}

func (r *AuthRepo) rescue(ctx context.Context, id int, pass string, fn func(pgx.Tx, string) error) error {
	err := pgx.BeginFunc(ctx, r.pool, func(tx pgx.Tx) error {
		cred, e := r.queries.WithTx(tx).AuthLockCredentials(ctx, int32(id))
		if errors.Is(e, pgx.ErrNoRows) {
			return ErrRecovery
		}
		if e != nil {
			return e
		}
		var admin int
		if e = tx.QueryRow(ctx, `SELECT u.id FROM users u JOIN security_factors f ON u.id=f.user_id
    JOIN security_admin_admissions a ON a.user_id=u.id WHERE u.id=$1 AND u.role='superAdmin' FOR SHARE OF u`, id).Scan(&admin); errors.Is(e, pgx.ErrNoRows) {
			return ErrRecovery
		}
		if e != nil {
			return e
		}
		ok, e := password.Verify(ctx, cred.PasswordHash, pass)
		if e != nil {
			return e
		}
		if !ok {
			return ErrRecovery
		}
		return fn(tx, cred.Name)
	})
	if errors.Is(err, ErrRecovery) {
		r.Attempt(ctx, id, "recovery_failed")
	}
	return err
}

// Do not create a session or change the old credentials before the new
// authenticator succeeds. The factor trigger invalidates all pending flows.
func (r *AuthRepo) FinishRescue(ctx context.Context, ref uuid.UUID, pass, code string) (out Codes, err error) {
	var id int
	err = r.pool.QueryRow(ctx, "SELECT user_id FROM security_rescues WHERE id=$1 AND expires_at>statement_timestamp()", ref).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		return out, ErrRecovery
	}
	if err != nil {
		return out, err
	}
	err = r.rescue(ctx, id, pass, func(tx pgx.Tx, _ string) error {
		var sealed []byte
		e := tx.QueryRow(ctx, `SELECT sealed FROM security_rescues WHERE user_id=$1 AND id=$2 AND expires_at>clock_timestamp() FOR UPDATE`, id, ref).Scan(&sealed)
		if errors.Is(e, pgx.ErrNoRows) {
			return ErrRecovery
		}
		if e != nil {
			return e
		}
		seed, e := sf.Open(ctx, id, pass, sealed)
		if e != nil {
			return e
		}
		step, e := sf.Step(seed, code, time.Now(), -1)
		if e != nil {
			return ErrRecovery
		}
		if _, e = tx.Exec(ctx, `UPDATE security_factors SET sealed=$2,last_step=$3,changed_at=clock_timestamp() WHERE user_id=$1`, id, sealed, step); e != nil {
			return e
		}
		if _, e = tx.Exec(ctx, "DELETE FROM security_key_owners WHERE user_id=$1", id); e != nil {
			return e
		}
		if e = r.queries.WithTx(tx).AuthDeleteAllUserSessions(ctx, int32(id)); e != nil {
			return e
		}
		if out, e = issueCodes(ctx, tx, id, seed); e != nil {
			return e
		}
		return audit(ctx, tx, id, "rescue_completed")
	})
	return
}
