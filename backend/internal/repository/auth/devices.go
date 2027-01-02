// SPDX-License-Identifier: MIT

package auth

import (
	"context"
	"errors"
	"time"

	"github.com/comuniway/comuniway/backend/internal/repository/sqlc/db"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

type Device struct {
	Handle                       uuid.UUID
	Current                      bool
	Device, Network              string
	CreatedAt, SeenAt, ExpiresAt time.Time
}
type Event struct {
	ID                                                                           int64
	At                                                                           time.Time
	Kind, Device, Network, Subject, Actor, Previous, Following, Operation, Level string
}

type KeyInfo struct {
	Handle    uuid.UUID
	Label     string
	CreatedAt time.Time
	UsedAt    *time.Time
}
type State struct {
	Keys                                    []KeyInfo
	InviteRequired                          bool
	Enabled, Mandatory, StaffRequired       bool
	Remaining, AdminSeconds, ConfirmSeconds int
	Expires                                 *time.Time
	Devices                                 []Device
	Events                                  []Event
}
type Notice struct {
	Pending int
	Latest  Event
}

func (r *AuthRepo) own(ctx context.Context, o Owner, write bool, fn func(pgx.Tx) error) error {
	return pgx.BeginFunc(ctx, r.pool, func(tx pgx.Tx) error {
		if write {
			if _, e := db.New(tx).AuthLockCredentials(ctx, int32(o.ID)); e != nil {
				return e
			}
		}
		var owner int
		e := tx.QueryRow(ctx, `SELECT user_id FROM sessions WHERE user_id=$1 AND session_id=$2 AND expires_at>statement_timestamp() FOR SHARE`, o.ID, o.Session).Scan(&owner)
		if errors.Is(e, pgx.ErrNoRows) {
			return unauthorized()
		}
		if e != nil {
			return e
		}
		return fn(tx)
	})
}

func (r *AuthRepo) SecurityState(ctx context.Context, o Owner) (s State, err error) {
	err = r.own(ctx, o, false, func(tx pgx.Tx) error {
		e := tx.QueryRow(ctx, `SELECT u.role='superAdmin',f.user_id IS NOT NULL,
      greatest(0,floor(extract(epoch FROM ss.admin_until-statement_timestamp())))::int,
      greatest(0,floor(extract(epoch FROM ss.step_until-statement_timestamp())))::int,
      (SELECT count(*) FROM security_codes WHERE user_id=u.id AND expires_at>statement_timestamp()),
      (SELECT min(expires_at) FROM security_codes WHERE user_id=u.id AND expires_at>statement_timestamp()),
 u.role='superAdmin' AND NOT EXISTS(SELECT FROM security_admin_admissions a WHERE a.user_id=u.id),
 u.role<>'superAdmin' AND security_staff_assigned(u.id)
      FROM users u LEFT JOIN security_factors f ON u.id=f.user_id LEFT JOIN security_sessions ss ON ss.session_id=$2
      WHERE u.id=$1`, o.ID, o.Session).Scan(&s.Mandatory, &s.Enabled, &s.AdminSeconds, &s.ConfirmSeconds, &s.Remaining, &s.Expires, &s.InviteRequired, &s.StaffRequired)
		if e != nil {
			return e
		}
		if s.Mandatory && (!s.Enabled || s.InviteRequired) {
			s.AdminSeconds = 0
			s.Remaining = 0
			s.Expires = nil
			return nil
		}
		rows, e := tx.Query(ctx, `SELECT d.handle,d.session_id=$2,d.device,d.network,s.created_at,d.seen_at,s.expires_at
       FROM sessions s JOIN security_sessions d USING(session_id) WHERE s.user_id=$1 AND s.expires_at>statement_timestamp()
       ORDER BY d.session_id=$2 DESC,d.seen_at DESC`, o.ID, o.Session)
		if e != nil {
			return e
		}
		s.Devices, e = pgx.CollectRows(rows, pgx.RowToStructByPos[Device])
		if e != nil {
			return e
		}
		if s.Mandatory {
			rows, e = tx.Query(ctx, "SELECT handle,label,created_at,used_at FROM security_keys WHERE user_id=$1 ORDER BY created_at", o.ID)
			if e != nil {
				return e
			}
			s.Keys, e = pgx.CollectRows(rows, pgx.RowToStructByPos[KeyInfo])
			if e != nil {
				return e
			}
		}
		rows, e = tx.Query(ctx, `SELECT id,at,kind,device,network,'','','','',operation,level FROM security_events
        WHERE subject_id=$1 AND kind NOT IN ('staff_grant','staff_scope','forum_role') ORDER BY id DESC LIMIT 25`, o.ID)
		if e != nil {
			return e
		}
		s.Events, e = pgx.CollectRows(rows, pgx.RowToStructByPos[Event])
		return e
	})
	return
}

const noticeKinds = `('staff_factor_required','new_device','password_recovered','factor_disabled','factor_enabled','backup_used','email_changed','invite_issued','rescue_issued','rescue_started','rescue_completed','key_added','key_revoked','factor_replaced','password_changed','codes_issued')`

func (r *AuthRepo) Notice(ctx context.Context, o Owner) (n Notice, err error) {
	err = r.own(ctx, o, false, func(tx pgx.Tx) error {
		e := tx.QueryRow(ctx, `SELECT count(*) OVER(),id,at,kind,device,network,operation,level FROM security_events
      WHERE subject_id=$1 AND kind IN `+noticeKinds+`
      AND id>(SELECT notice_through FROM security_sessions WHERE session_id=$2)
      ORDER BY id DESC LIMIT 1`, o.ID, o.Session).Scan(&n.Pending, &n.Latest.ID, &n.Latest.At, &n.Latest.Kind, &n.Latest.Device, &n.Latest.Network, &n.Latest.Operation, &n.Latest.Level)
		if errors.Is(e, pgx.ErrNoRows) {
			return nil
		}
		return e
	})
	return
}

func (r *AuthRepo) Acknowledge(ctx context.Context, o Owner, through int64) error {
	return r.own(ctx, o, true, func(tx pgx.Tx) error {
		// A new device must not be able to dismiss an alert in an existing session.
		res, e := tx.Exec(ctx, `WITH receipt AS (
			INSERT INTO security_receipts(user_id,last_seen)
			SELECT subject_id,id FROM security_events WHERE subject_id=$1 AND id=$2 AND kind IN `+noticeKinds+`
			ON CONFLICT(user_id) DO UPDATE SET last_seen=greatest(security_receipts.last_seen,excluded.last_seen)
			RETURNING user_id
		)
		UPDATE security_sessions SET notice_through=greatest(notice_through,$2)
		WHERE session_id=$3 AND EXISTS (SELECT 1 FROM receipt)`, o.ID, through, o.Session)
		if e == nil && res.RowsAffected() == 0 {
			return ErrRevoked
		}
		return e
	})
}

func (r *AuthRepo) Revoke(ctx context.Context, o Owner, handle uuid.UUID) error {
	return r.own(ctx, o, true, func(tx pgx.Tx) error {
		res, e := tx.Exec(ctx, `DELETE FROM sessions s USING security_sessions d WHERE d.session_id=s.session_id
    AND d.handle=$1 AND s.user_id=$2 AND s.session_id<>$3 AND s.expires_at>statement_timestamp()`, handle, o.ID, o.Session)
		if e != nil {
			return e
		}
		if res.RowsAffected() != 1 {
			return ErrRevoked
		}
		return audit(ctx, tx, o.ID, "session_revoked")
	})
}
