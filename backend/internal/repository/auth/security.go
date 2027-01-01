// SPDX-License-Identifier: MIT

package auth

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"errors"
	"strings"
	"time"

	"github.com/comuniway/comuniway/backend/internal/apperror"
	sf "github.com/comuniway/comuniway/backend/internal/lib/secondfactor"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

var (
	ErrCodeRequired = errors.New("mfa_required")
	ErrCode         = errors.New("mfa_invalid")
	ErrExpired      = errors.New("enrollment_expired")
	ErrMandatory    = errors.New("mfa_mandatory")
	ErrRepeatMail   = errors.New("repeat_email")
	ErrRecovery     = errors.New("recovery_invalid")
	ErrRevoked      = errors.New("device_unavailable")
	ErrLocked       = errors.New("admin_reauth")
	ErrWeak         = errors.New("weak_password")
)

type Client struct {
	Device, Network, Marker string
	Code, ConfirmEmail      string
	SetupOnly, Approved     bool
	Actor                   int
	Operation, Token        string
	Fingerprint             [sha256.Size]byte
}

type clientKey struct{}

func WithClient(ctx context.Context, c *Client) context.Context {
	return context.WithValue(ctx, clientKey{}, c)
}
func CurrentClient(ctx context.Context) *Client { v, _ := ctx.Value(clientKey{}).(*Client); return v }

type executor interface {
	Exec(context.Context, string, ...any) (pgconn.CommandTag, error)
}

func audit(ctx context.Context, tx executor, user int, kind string) error {
	c := CurrentClient(ctx)
	if c == nil {
		return nil
	}
	_, err := tx.Exec(ctx, `INSERT INTO security_events(subject_id,kind,device,network,operation,actor_id) VALUES($1,$2,$3,$4,$5,NULLIF($6::int,0))`, user, kind, c.Device, c.Network, c.Operation, c.Actor)
	return err
}

func (r *AuthRepo) Count(ctx context.Context, kind string) {
	ctx, cancel := context.WithTimeout(ctx, 750*time.Millisecond)
	defer cancel()
	_, _ = r.pool.Exec(ctx, `INSERT INTO security_counts(minute,kind) VALUES(date_trunc('minute',statement_timestamp()),$1)
 ON CONFLICT(minute,kind) DO UPDATE SET hits=security_counts.hits+1`, kind)
}

// Best effort only for unsuccessful attempts. Successful credential, session and
// privilege changes write their audit entry inside the same transaction.
func (r *AuthRepo) Attempt(ctx context.Context, id int, kind string) {
	if CurrentClient(ctx) == nil {
		return
	}
	if id == 0 {
		r.Count(ctx, "unknown_login")
		return
	}
	ctx, cancel := context.WithTimeout(ctx, 750*time.Millisecond)
	defer cancel()
	_ = audit(ctx, r.pool, id, kind)
}

func recordLogin(ctx context.Context, tx pgx.Tx, id int, sid uuid.UUID, verified bool) error {
	c := CurrentClient(ctx)
	if c == nil {
		return nil
	}
	if c.Marker == "" {
		c.Marker = rand.Text()
	}
	hash := sha256.Sum256([]byte(c.Marker))
	var known, hasPrevious bool
	if err := tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM security_known_devices WHERE user_id=$1 AND marker=$2 AND last_login>now()-interval '180 days'),
 EXISTS(SELECT 1 FROM security_known_devices WHERE user_id=$1) OR
		EXISTS(SELECT 1 FROM sessions WHERE user_id=$1 AND session_id<>$3 AND expires_at>statement_timestamp())`, id, hash[:], sid).Scan(&known, &hasPrevious); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `INSERT INTO security_known_devices(user_id,marker) VALUES($1,$2)
 ON CONFLICT(user_id,marker) DO UPDATE SET last_login=now()`, id, hash[:]); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `INSERT INTO security_sessions(session_id,device,network,verified,admin_until,notice_through)
 VALUES($1,$2,$3,$4,statement_timestamp()+interval '15 minutes',
 coalesce((SELECT last_seen FROM security_receipts WHERE user_id=$5),0))`, sid, c.Device, c.Network, verified, id); err != nil {
		return err
	}
	kind := "login"
	if !known && hasPrevious {
		kind = "new_device"
	}
	return audit(ctx, tx, id, kind)
}

// No polling extends admin_until. seen_at is only the device's last contact.
func (r *AuthRepo) securityOwner(ctx context.Context, id uuid.UUID, c *Client) (int, error) {
	var uid int
	err := r.pool.QueryRow(ctx, `WITH touched AS (
 UPDATE security_sessions SET seen_at=statement_timestamp() WHERE session_id=$1 AND seen_at < statement_timestamp()-interval '1 minute')
 SELECT s.user_id, u.role='superAdmin' AND (NOT coalesce(ss.verified,false) OR f.user_id IS NULL OR NOT EXISTS(SELECT FROM security_admin_admissions a WHERE a.user_id=u.id))
 FROM sessions s JOIN users u ON u.id=s.user_id
 LEFT JOIN security_sessions ss USING(session_id)
 LEFT JOIN security_factors f ON f.user_id=s.user_id
 WHERE s.session_id=$1 AND s.expires_at>statement_timestamp()
 AND NOT EXISTS(SELECT 1 FROM active_restrictions a WHERE a.user_id=s.user_id AND a.action='ban')`, id).Scan(&uid, &c.SetupOnly)
	if errors.Is(err, pgx.ErrNoRows) {
		return 0, unauthorized()
	}
	return uid, err
}

func acceptCode(ctx context.Context, tx pgx.Tx, id int, seed, code string, last int64) error {
	if code == "" {
		return ErrCodeRequired
	}
	if len(sf.Normalize(code)) == 32 {
		result, err := tx.Exec(ctx, `DELETE FROM security_codes WHERE user_id=$1 AND digest=$2 AND wrapped IS NOT NULL AND expires_at>statement_timestamp()`, id, sf.Digest(code))
		if err != nil {
			return err
		}
		if result.RowsAffected() != 1 {
			return ErrCode
		}
		return audit(ctx, tx, id, "backup_used")
	}
	step, err := sf.Step(seed, strings.TrimSpace(code), time.Now(), last)
	if err != nil {
		return ErrCode
	}
	res, err := tx.Exec(ctx, `UPDATE security_factors SET last_step=$2 WHERE user_id=$1 AND last_step<$2`, id, step)
	if err != nil {
		return err
	}
	if res.RowsAffected() != 1 {
		return ErrCode
	}
	return nil
}

// The caller owns the credential lock and has checked the current password.
func prove(ctx context.Context, tx pgx.Tx, id int, pass, code string) (string, error) {
	var sealed []byte
	var last int64
	err := tx.QueryRow(ctx, `SELECT sealed,last_step FROM security_factors WHERE user_id=$1 FOR UPDATE`, id).Scan(&sealed, &last)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", nil
	}
	if err != nil {
		return "", err
	}
	if code == "" {
		return "", ErrCodeRequired
	}
	seed, err := sf.Open(ctx, id, pass, sealed)
	if err != nil {
		return "", err
	}
	if err = acceptCode(ctx, tx, id, seed, code, last); err != nil {
		return "", err
	}
	return seed, nil
}

func ConfirmEmail(ctx context.Context, tx pgx.Tx, user int, pass, email string) error {
	c := CurrentClient(ctx)
	if c == nil {
		return nil
	}
	var changed bool
	if err := tx.QueryRow(ctx, `SELECT login<>$2 FROM auth_passwords WHERE user_id=$1`, user, email).Scan(&changed); err != nil {
		return err
	}
	if !changed {
		return nil
	}
	if c.ConfirmEmail != email {
		return ErrRepeatMail
	}
	if _, err := prove(ctx, tx, user, pass, c.Code); err != nil {
		return err
	}
	return audit(ctx, tx, user, "email_changed")
}

func changeFactorPassword(ctx context.Context, tx pgx.Tx, user int, current, next string) error {
	c := CurrentClient(ctx)
	if c == nil {
		return nil
	}
	seed, err := prove(ctx, tx, user, current, c.Code)
	if err != nil {
		return err
	}
	if seed != "" {
		if err = rewrap(ctx, tx, user, next, seed); err != nil {
			return err
		}
	}
	// No pending enrollment may survive a change of login credentials.
	if _, err = tx.Exec(ctx, `DELETE FROM security_enrollments WHERE session_id IN(SELECT session_id FROM sessions WHERE user_id=$1)`, user); err != nil {
		return err
	}
	if _, err = tx.Exec(ctx, `UPDATE security_sessions SET step_until=NULL WHERE session_id IN(SELECT session_id FROM sessions WHERE user_id=$1)`, user); err != nil {
		return err
	}
	return audit(ctx, tx, user, "password_changed")
}

func rewrap(ctx context.Context, tx pgx.Tx, id int, pass, seed string) error {
	body, err := sf.Protect(ctx, id, pass, seed)
	if err != nil {
		return err
	}
	_, err = tx.Exec(ctx, "UPDATE security_factors SET sealed=$2 WHERE user_id=$1", id, body)
	return err
}

func invalidProof(err error) bool {
	return errors.Is(err, ErrCode) || errors.Is(err, apperror.IncorrectPasswordError)
}
