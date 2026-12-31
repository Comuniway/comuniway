// SPDX-License-Identifier: MIT

package admin

import (
	"context"
	"errors"

	"github.com/comuniway/comuniway/backend/internal/apperror"
	"github.com/comuniway/comuniway/backend/internal/repository/auth"
	"github.com/comuniway/comuniway/backend/internal/repository/sqlc/db"
	"github.com/jackc/pgx/v5"
)

func permitted(row pgx.Row) error {
	var ok bool
	if err := row.Scan(&ok); err != nil {
		return err
	}
	if !ok {
		return ErrForbidden
	}
	return nil
}

func requireGlobal(ctx context.Context, tx pgx.Tx, session Session, permission string) error {
	return permitted(tx.QueryRow(ctx, "SELECT admin_staff_can($1,$2,NULL)", session.UserID, permission))
}

func (s *Store) globalPermission(ctx context.Context, session Session, mode access, permission string, f func(*db.Queries) error) error {
	return s.withStaffSession(ctx, session, mode, false, func(tx pgx.Tx, role string) error {
		if role != "superAdmin" {
			if err := requireGlobal(ctx, tx, session, permission); err != nil {
				return err
			}
		}
		if mode == writeCategories {
			// Serialize comparison of normalized names and full-list reorders.
			// Readers and the FK checks on newly created posts can still run.
			if _, err := tx.Exec(ctx, "LOCK TABLE categories IN SHARE ROW EXCLUSIVE MODE"); err != nil {
				return err
			}
		}
		return f(db.New(tx))
	})
}

// Check both the operation and its actual target. An arbitrary user ID,
// revision, or section supplied by the UI never establishes jurisdiction.
func checkReport(ctx context.Context, tx pgx.Tx, session Session, in Decision) error {
	permission := ""
	if a := in.Sanction; a != nil {
		switch a.Action {
		case "ban":
			permission = "banTemporary"
			if a.Permanent {
				permission = "banPermanent"
			}
		case "warn", "mute":
			permission = a.Action
		default:
			return ErrInvalid
		}
	}
	return permitted(tx.QueryRow(ctx, `SELECT EXISTS (
   SELECT 1 FROM admin_report_items i JOIN posts p ON p.id=i.post_id
   WHERE i.id=$2 AND i.decision_id IS NULL AND i.author_id<>$1
    AND admin_staff_can($1,'reports',p.category_id)
    AND NOT EXISTS (SELECT 1 FROM admin_escalated_reports e WHERE e.report_id=i.id)
    AND (NOT $3 OR admin_staff_can($1,'hide',p.category_id))
    AND ($4::text='' OR admin_staff_can($1,$4,p.category_id))
    AND (NOT $3 AND $4='' OR admin_staff_outranks($1,i.author_id))
 )`, session.UserID, in.ReportID, in.Action == "hide", permission))
}

// Verify before acquiring the write locks. The transaction then checks that
// the password snapshot, session, scope and permissions still match.
func (s *Store) verifyBan(ctx context.Context, session Session, action *AccountAction, password string) (string, error) {
	if action == nil || !action.Permanent {
		if password != "" {
			return "", ErrInvalid
		}
		return "", nil
	}
	if err := s.withStaffSession(ctx, session, read, false, func(pgx.Tx, string) error { return nil }); err != nil {
		return "", err
	}
	if password == "" {
		return "", ErrPassword
	}
	hash, err := auth.VerifyCurrent(ctx, db.New(s.pool), session.UserID, password)
	if errors.Is(err, apperror.IncorrectPasswordError) {
		return "", ErrPassword
	}
	return hash, err
}

func checkVerified(ctx context.Context, q *db.Queries, session Session, verified string) error {
	if verified == "" {
		return nil
	}
	current, err := q.AuthPassword(ctx, int32(session.UserID))
	if err != nil {
		return err
	}
	if current != verified {
		return ErrPassword
	}
	return nil
}
