// SPDX-License-Identifier: MIT

package auth

import (
	"context"
	"errors"
	"strconv"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/comuniway/comuniway/backend/internal/lib/password"
	sf "github.com/comuniway/comuniway/backend/internal/lib/secondfactor"
	"github.com/comuniway/comuniway/backend/internal/repository/sqlc/db"
	"github.com/comuniway/comuniway/backend/internal/service/model"
)

type Owner struct {
	ID      int
	Session uuid.UUID
}
type Enrollment struct {
	Secret, QR string
	ExpiresAt  time.Time
}
type Codes struct {
	Codes     []string
	ExpiresAt time.Time
}
type Proof struct{ Password, Code, Invitation string }

func (r *AuthRepo) verified(ctx context.Context, o Owner, p Proof, apply func(pgx.Tx, bool, string) error) error {
	hash, err := VerifyCurrent(ctx, r.queries, o.ID, p.Password)
	if err == nil {
		err = pgx.BeginFunc(ctx, r.pool, func(tx pgx.Tx) error {
			if e := LockVerifiedSession(ctx, r.queries.WithTx(tx), o.ID, o.Session, hash); e != nil {
				return e
			}
			var mandatory bool
			var name string
			if e := tx.QueryRow(ctx, `SELECT role='superAdmin',name FROM users WHERE id=$1 FOR SHARE`, o.ID).Scan(&mandatory, &name); e != nil {
				return e
			}
			return apply(tx, mandatory, name)
		})
	}
	if invalidProof(err) {
		r.Attempt(ctx, o.ID, "factor_failed")
	}
	return err
}

func (r *AuthRepo) Enroll(ctx context.Context, o Owner, p Proof) (out Enrollment, err error) {
	err = r.verified(ctx, o, p, func(tx pgx.Tx, mandatory bool, name string) error {
		var invited, enabled bool
		if e := tx.QueryRow(ctx, `SELECT $2::bool AND NOT EXISTS(SELECT FROM security_admin_admissions WHERE user_id=$1),
       EXISTS(SELECT FROM security_factors WHERE user_id=$1)`, o.ID, mandatory).Scan(&invited, &enabled); e != nil {
			return e
		}
		if invited {
			if e := useTicket(ctx, tx, o.ID, "invite", p.Invitation); e != nil {
				return e
			}
		}
		// The administrator's approval already consumed the current factor.
		// An invite never substitutes for an existing second factor.
		if mandatory && enabled && !invited {
			if e := RequireApproval(ctx); e != nil {
				return e
			}
		} else if _, e := prove(ctx, tx, o.ID, p.Password, p.Code); e != nil {
			return e
		}
		secret, qr, e := sf.New(name)
		if e != nil {
			return e
		}
		sealed, e := sf.Protect(ctx, o.ID, p.Password, secret)
		if e != nil {
			return e
		}
		out.Secret, out.QR = secret, qr
		return tx.QueryRow(ctx, `INSERT INTO security_enrollments(session_id,sealed,expires_at,invited)
     VALUES($1,$2,clock_timestamp()+interval '10 minutes',$3)
     ON CONFLICT(session_id) DO UPDATE SET sealed=excluded.sealed,expires_at=excluded.expires_at,invited=excluded.invited
     RETURNING expires_at`, o.Session, sealed, invited).Scan(&out.ExpiresAt)
	})
	return
}

func issueCodes(ctx context.Context, tx pgx.Tx, id int, seed string) (out Codes, err error) {
	if _, err = tx.Exec(ctx, "DELETE FROM security_codes WHERE user_id=$1", id); err != nil {
		return
	}
	out.ExpiresAt = time.Now().UTC().AddDate(1, 0, 0)
	for range 10 {
		code, wrapped, e := sf.NewCode(id, seed)
		if e != nil {
			return Codes{}, e
		}
		if _, e = tx.Exec(ctx, `INSERT INTO security_codes(user_id,digest,wrapped,expires_at) VALUES($1,$2,$3,$4)`, id, sf.Digest(code), wrapped, out.ExpiresAt); e != nil {
			return Codes{}, e
		}
		out.Codes = append(out.Codes, code)
	}
	return out, audit(ctx, tx, id, "codes_issued")
}

// Rotate the cookie and invalidate all other devices without extending the
// original expiry. The device handle survives a cookie change.
func (r *AuthRepo) rotate(ctx context.Context, tx pgx.Tx, o Owner, enabled bool) (model.Session, error) {
	q := r.queries.WithTx(tx)
	if _, err := tx.Exec(ctx, "DELETE FROM security_enrollments WHERE session_id=$1", o.Session); err != nil {
		return model.Session{}, err
	}
	row, err := q.AuthRotateSession(ctx, db.AuthRotateSessionParams{OldID: sessionID(o.Session), NewID: sessionID(uuid.New()), UserID: int32(o.ID)})
	if err != nil {
		return model.Session{}, err
	}
	if err = q.AuthDeleteOtherSessions(ctx, db.AuthDeleteOtherSessionsParams{UserID: int32(o.ID), SessionID: row.SessionID}); err != nil {
		return model.Session{}, err
	}
	current := session(row)
	c := CurrentClient(ctx)
	_, err = tx.Exec(ctx, `INSERT INTO security_sessions(session_id,device,network,verified,admin_until)
 VALUES($1,$2,$3,$4,statement_timestamp()+interval '15 minutes')
 ON CONFLICT(session_id) DO UPDATE SET verified=excluded.verified,device=excluded.device,network=excluded.network,
 admin_until=excluded.admin_until,step_until=NULL,seen_at=statement_timestamp()`, current.ID, c.Device, c.Network, enabled)
	return current, err
}

func (r *AuthRepo) Activate(ctx context.Context, o Owner, p Proof) (out Codes, current model.Session, err error) {
	err = r.verified(ctx, o, p, func(tx pgx.Tx, mandatory bool, _ string) error {
		var sealed []byte
		var invited, replacing bool
		e := tx.QueryRow(ctx, `SELECT sealed,invited,EXISTS(SELECT FROM security_factors WHERE user_id=$2)
  FROM security_enrollments WHERE session_id=$1 AND expires_at>statement_timestamp() FOR UPDATE`, o.Session, o.ID).Scan(&sealed, &invited, &replacing)
		if errors.Is(e, pgx.ErrNoRows) {
			return ErrExpired
		}
		if e != nil {
			return e
		}
		seed, e := sf.Open(ctx, o.ID, p.Password, sealed)
		if e != nil {
			return e
		}
		step, e := sf.Step(seed, p.Code, time.Now(), -1)
		if e != nil {
			return ErrCode
		}
		if _, e = tx.Exec(ctx, `INSERT INTO security_factors(user_id,sealed,last_step) VALUES($1,$2,$3)
      ON CONFLICT(user_id) DO UPDATE SET sealed=excluded.sealed,last_step=excluded.last_step,changed_at=clock_timestamp()`, o.ID, sealed, step); e != nil {
			return e
		}
		if mandatory {
			if invited {
				if _, e = tx.Exec(ctx, "INSERT INTO security_admin_admissions(user_id) VALUES($1) ON CONFLICT DO NOTHING", o.ID); e != nil {
					return e
				}
			} else if e = admitted(ctx, tx, o.ID); e != nil {
				return e
			}
		}
		if current, e = r.rotate(ctx, tx, o, true); e != nil {
			return e
		}
		if out, e = issueCodes(ctx, tx, o.ID, seed); e != nil {
			return e
		}
		if replacing {
			return audit(ctx, tx, o.ID, "factor_replaced")
		}
		return audit(ctx, tx, o.ID, "factor_enabled")
	})
	return
}

func (r *AuthRepo) ReplaceCodes(ctx context.Context, o Owner, p Proof) (out Codes, err error) {
	err = r.verified(ctx, o, p, func(tx pgx.Tx, mandatory bool, _ string) error {
		seed, e := prove(ctx, tx, o.ID, p.Password, p.Code)
		if e != nil {
			return e
		}
		if mandatory && seed == "" {
			return ErrMandatory
		}
		out, e = issueCodes(ctx, tx, o.ID, seed)
		return e
	})
	return
}

func (r *AuthRepo) Disable(ctx context.Context, o Owner, p Proof) (current model.Session, err error) {
	err = r.verified(ctx, o, p, func(tx pgx.Tx, mandatory bool, _ string) error {
		// The user lock taken by verified serializes this check with edits
		// to the assignment. A staff account may replace the factor in place.
		var assigned bool
		if e := tx.QueryRow(ctx, "SELECT security_staff_assigned($1)", o.ID).Scan(&assigned); e != nil {
			return e
		}
		if mandatory || assigned {
			return ErrMandatory
		}
		seed, e := prove(ctx, tx, o.ID, p.Password, p.Code)
		if e != nil {
			return e
		}
		if seed == "" {
			return ErrCode
		}
		if _, e = tx.Exec(ctx, "DELETE FROM security_factors WHERE user_id=$1", o.ID); e != nil {
			return e
		}
		if _, e = tx.Exec(ctx, "DELETE FROM security_codes WHERE user_id=$1", o.ID); e != nil {
			return e
		}
		if current, e = r.rotate(ctx, tx, o, false); e != nil {
			return e
		}
		return audit(ctx, tx, o.ID, "factor_disabled")
	})
	return
}

func (r *AuthRepo) Confirm(ctx context.Context, o Owner, p Proof) error {
	return r.verified(ctx, o, p, func(tx pgx.Tx, mandatory bool, _ string) error {
		seed, e := prove(ctx, tx, o.ID, p.Password, p.Code)
		if e != nil {
			return e
		}
		if mandatory && seed == "" {
			return ErrMandatory
		}
		res, e := tx.Exec(ctx, `UPDATE security_sessions SET verified=$2, admin_until=statement_timestamp()+interval '15 minutes',
       step_until=statement_timestamp()+interval '3 minutes' WHERE session_id=$1`, o.Session, seed != "")
		if e != nil {
			return e
		}
		if res.RowsAffected() != 1 {
			return unauthorized()
		}
		return audit(ctx, tx, o.ID, "admin_confirmed")
	})
}

func (r *AuthRepo) Activity(ctx context.Context, o Owner) error {
	res, err := r.pool.Exec(ctx, `UPDATE security_sessions a SET admin_until=statement_timestamp()+interval '15 minutes'
 FROM sessions s JOIN users u ON u.id=s.user_id WHERE a.session_id=s.session_id AND s.session_id=$1 AND s.user_id=$2
 AND s.expires_at>statement_timestamp() AND a.admin_until>statement_timestamp()
 AND ((u.role='superAdmin' AND a.verified AND EXISTS(SELECT FROM security_factors f WHERE f.user_id=u.id))
 OR (u.role<>'superAdmin' AND a.verified AND EXISTS(SELECT FROM admin_active_staff st WHERE st.user_id=s.user_id)))`, o.Session, o.ID)
	if err != nil {
		return err
	}
	if res.RowsAffected() != 1 {
		return ErrLocked
	}
	return nil
}

// Recovery never creates a session. A recovery code cannot stand in for both
// the password and the second factor. Consume all old codes only on success.
func (r *AuthRepo) Recover(ctx context.Context, login, code, otp, next string) error {
	if !password.ValidNew(next) {
		return ErrWeak
	}
	user, err := r.queries.AuthGetUserAndPasswordHash(ctx, login)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrRecovery
	}
	if err != nil {
		return err
	}
	id := int(user.UserID)
	err = pgx.BeginFunc(ctx, r.pool, func(tx pgx.Tx) error {
		q := r.queries.WithTx(tx)
		cred, e := q.AuthLockCredentials(ctx, user.UserID)
		if e != nil {
			return e
		}
		if cred.PasswordHash != user.PasswordHash || (cred.Login != login && cred.Name != login) {
			return ErrRecovery
		}
		var wrapped []byte
		var required bool
		var last *int64
		e = tx.QueryRow(ctx, `SELECT c.wrapped,u.role='superAdmin',f.last_step FROM security_codes c
       JOIN users u ON u.id=c.user_id LEFT JOIN security_factors f ON c.user_id=f.user_id
       WHERE c.user_id=$1 AND c.digest=$2 AND c.expires_at>statement_timestamp() FOR UPDATE OF c FOR SHARE OF u`, id, sf.Digest(code)).Scan(&wrapped, &required, &last)
		if errors.Is(e, pgx.ErrNoRows) {
			return ErrRecovery
		}
		if e != nil {
			return e
		}
		if last != nil {
			seed, e := sf.Recover(id, code, wrapped)
			if e != nil || len(otp) != 6 {
				return ErrRecovery
			}
			if e = acceptCode(ctx, tx, id, seed, otp, *last); e != nil {
				return ErrRecovery
			}
			if e = rewrap(ctx, tx, id, next, seed); e != nil {
				return e
			}
		} else if required || len(wrapped) != 0 {
			return ErrRecovery
		}
		old, e := password.Verify(ctx, cred.PasswordHash, next)
		if e != nil {
			return e
		}
		if old {
			return ErrWeak
		}
		hash, e := password.Hash(ctx, next)
		if e != nil {
			return e
		}
		if e = q.AuthUpdatePassword(ctx, db.AuthUpdatePasswordParams{UserID: user.UserID, PasswordHash: hash}); e != nil {
			return e
		}
		// Password recovery is distinct from a normal password change. Remove
		// any forgotten passkeys in the same transaction as the previous sessions.
		if _, e = tx.Exec(ctx, "DELETE FROM security_key_owners WHERE user_id=$1", id); e != nil {
			return e
		}
		if e = q.AuthDeleteAllUserSessions(ctx, user.UserID); e != nil {
			return e
		}
		if _, e = tx.Exec(ctx, "DELETE FROM security_codes WHERE user_id=$1", id); e != nil {
			return e
		}
		return audit(ctx, tx, id, "password_recovered")
	})
	if err == nil {
		r.attempts.Reset(strconv.Itoa(id))
	} else if errors.Is(err, ErrRecovery) {
		r.Attempt(ctx, id, "recovery_failed")
	}
	return err
}
