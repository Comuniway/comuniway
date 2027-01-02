// SPDX-License-Identifier: MIT

package admin

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"golang.org/x/text/unicode/norm"

	"github.com/comuniway/comuniway/backend/internal/apperror"
	"github.com/comuniway/comuniway/backend/internal/repository/auth"
	"github.com/comuniway/comuniway/backend/internal/repository/sqlc/db"
)

var ErrStaffFactor = errors.New("staff_mfa_required")

type StaffChange struct {
	Password, Reason string
}

type StaffGrant struct {
	UserID, RoleID, RoleRevision, Revision int
	AllCategories, Suspended               bool
	ExpiresAt                              *time.Time
	CategoryIDs                            []int
}

type staffAudit struct {
	roleID, userID          int
	action, subject, detail string
}

// Verify the password before taking locks. Recheck the session, live role and
// password snapshot inside the transaction that also appends the audit event.
func (s *Store) editStaff(ctx context.Context, session Session, change StaffChange, edit func(pgx.Tx, *staffAudit) error) error {
	if err := s.Check(ctx, session); err != nil {
		return err
	}
	change.Reason = strings.TrimSpace(change.Reason)
	if !validNote(change.Reason) {
		return ErrInvalid
	}
	verified, err := auth.VerifyCurrent(ctx, db.New(s.pool), session.UserID, change.Password)
	if errors.Is(err, apperror.IncorrectPasswordError) {
		return ErrPassword
	}
	if err != nil {
		return err
	}
	return s.withStaffSession(ctx, session, writeAccounts, true, func(tx pgx.Tx, _ string) error {
		current, err := db.New(tx).AuthPassword(ctx, int32(session.UserID))
		if err != nil {
			return err
		}
		if current != verified {
			return ErrPassword
		}
		var event staffAudit
		if err = edit(tx, &event); err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return ErrConflict
			}
			if e, ok := errors.AsType[*pgconn.PgError](err); ok && (e.Code == "23505" || e.Code == "23503") {
				return ErrConflict
			}
			return err
		}
		_, err = tx.Exec(ctx, `INSERT INTO admin_staff_history(actor_id,user_id,role_id,action,subject,detail,reason)
            VALUES($1,nullif($2::integer,0),$3,$4,$5,$6,$7)`, session.UserID, event.userID, event.roleID,
			event.action, event.subject, event.detail, change.Reason)
		return err
	})
}

var staffPowers = map[string]struct {
	rank  int
	label string
}{
	"reports": {1, "жалобы"}, "hide": {1, "скрытие публикаций"}, "warn": {1, "предупреждения"},
	"mute": {1, "ограничение общения"}, "banTemporary": {2, "временные блокировки"},
	"appeals": {2, "апелляции"}, "banPermanent": {3, "бессрочные блокировки"},
	"categories": {3, "управление разделами"}, "filters": {3, "настройка фильтров"},
	"supportTechnical": {1, "техническая поддержка"}, "supportAccount": {1, "вопросы аккаунтов"},
	"supportIdea": {1, "предложения"}, "supportOther": {1, "другие обращения"},
}

func (r StaffRole) valid() bool {
	if r.Rank < 1 || r.Rank > 3 || utf8.RuneCountInString(r.Name) < 2 || utf8.RuneCountInString(r.Name) > 60 ||
		strings.IndexFunc(r.Name, func(c rune) bool { return unicode.IsControl(c) || unicode.In(c, unicode.Cf) }) != -1 ||
		len(r.Permissions) == 0 {
		return false
	}
	switch nameKey(r.Name) {
	case "superadmin", "super admin", "главный администратор":
		return false
	}
	for i, k := range r.Permissions {
		p, ok := staffPowers[k]
		if !ok || (!strings.HasPrefix(k, "support") && !slices.Contains(r.Permissions, "reports")) || p.rank > r.Rank || slices.Contains(r.Permissions[:i], k) {
			return false
		}
	}
	return true
}

func (r StaffRole) summary() string {
	names := make([]string, len(r.Permissions))
	for i, key := range r.Permissions {
		names[i] = staffPowers[key].label
	}
	return fmt.Sprintf("%s · уровень %d · %s", r.Name, r.Rank, strings.Join(names, ", "))
}

func (s *Store) EditStaffRole(ctx context.Context, session Session, role StaffRole, remove bool, change StaffChange) error {
	return s.editStaff(ctx, session, change, func(tx pgx.Tx, h *staffAudit) error {
		role.Name = norm.NFC.String(strings.Join(strings.Fields(role.Name), " "))
		if !remove && !role.valid() {
			return ErrInvalid
		}
		h.roleID, h.subject, h.detail = role.ID, role.Name, role.summary()
		if role.ID == 0 {
			if remove || role.Revision != 0 {
				return ErrInvalid
			}
			h.action = "createRole"
			return tx.QueryRow(ctx, `INSERT INTO admin_staff_roles(name,rank,permissions)
                VALUES($1,$2,$3) RETURNING id`, role.Name, role.Rank, role.Permissions).Scan(&h.roleID)
		}
		var previous StaffRole
		if err := tx.QueryRow(ctx, `SELECT name,rank,permissions,preset FROM admin_staff_roles
            WHERE id=$1 AND revision=$2 FOR UPDATE`, role.ID, role.Revision).
			Scan(&previous.Name, &previous.Rank, &previous.Permissions, &previous.Preset); err != nil {
			return err
		}
		if remove {
			if previous.Preset {
				return ErrConflict
			}
			h.action, h.subject, h.detail = "removeRole", previous.Name, previous.summary()
			// The role lock above excludes new appointments. Check existing
			// references without taking a lock on a grant being edited.
			result, err := tx.Exec(ctx, `DELETE FROM admin_staff_roles WHERE id=$1
                AND NOT EXISTS (SELECT 1 FROM admin_staff_grants WHERE role_id=$1)`, role.ID)
			return changed(result.RowsAffected(), err)
		}
		if slices.Contains(previous.Permissions, "reports") != slices.Contains(role.Permissions, "reports") {
			var assigned bool
			if err := tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM admin_staff_grants WHERE role_id=$1)`, role.ID).Scan(&assigned); err != nil {
				return err
			}
			if assigned {
				return ErrConflict
			}
		}
		expanded := role.Rank > previous.Rank
		for _, p := range role.Permissions {
			expanded = expanded || !slices.Contains(previous.Permissions, p)
		}
		if expanded {
			var missing bool
			if err := tx.QueryRow(ctx, `SELECT EXISTS(SELECT FROM admin_staff_grants g WHERE g.role_id=$1
              AND security_staff_assigned(g.user_id) AND NOT EXISTS (SELECT FROM security_factors f WHERE f.user_id=g.user_id))`, role.ID).Scan(&missing); err != nil {
				return err
			}
			if missing {
				return ErrStaffFactor
			}
		}
		h.action, h.detail = "editRole", previous.summary()+" → "+role.summary()
		_, err := tx.Exec(ctx, `UPDATE admin_staff_roles SET name=$2,rank=$3,permissions=$4,
            revision=revision+1 WHERE id=$1`, role.ID, role.Name, role.Rank, role.Permissions)
		return err
	})
}

func (s *Store) EditStaffGrant(ctx context.Context, session Session, in StaffGrant, change StaffChange) error {
	return s.editStaff(ctx, session, change, func(tx pgx.Tx, h *staffAudit) error {
		if in.UserID == session.UserID {
			return ErrSelf
		}
		h.userID = in.UserID
		var baseRole string
		err := tx.QueryRow(ctx, `SELECT name,role FROM users WHERE id=$1 AND role<>'superAdmin' FOR UPDATE`,
			in.UserID).Scan(&h.subject, &baseRole)
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrProtectedAccount
		}
		if err != nil {
			return err
		}

		var revision, oldRole int
		var suspended bool
		err = tx.QueryRow(ctx, `SELECT revision,coalesce(role_id,0),suspended FROM admin_staff_grants
            WHERE user_id=$1 FOR UPDATE`, in.UserID).Scan(&revision, &oldRole, &suspended)
		if err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return err
		}
		if revision != in.Revision {
			return ErrConflict
		}
		if in.RoleID == 0 {
			if oldRole == 0 || in.RoleRevision != 0 {
				return ErrConflict
			}
			h.action, h.roleID = "revoke", oldRole
			if err = tx.QueryRow(ctx, "SELECT name FROM admin_staff_roles WHERE id=$1 FOR SHARE", oldRole).Scan(&h.detail); err != nil {
				return err
			}
		} else {
			if baseRole != "member" && baseRole != "moderator" {
				return ErrRestrictedRole
			}
			var banned bool
			if err = tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM active_restrictions WHERE user_id=$1 AND action='ban')`, in.UserID).Scan(&banned); err != nil {
				return err
			}
			if banned {
				return ErrRestrictedRole
			}
			if err = prepareStaffGrant(ctx, tx, in, h); err != nil {
				return err
			}
			var enrolled bool
			if err = tx.QueryRow(ctx, "SELECT EXISTS(SELECT FROM security_factors WHERE user_id=$1)", in.UserID).Scan(&enrolled); err != nil {
				return err
			}
			if !enrolled {
				if oldRole != in.RoleID || !in.Suspended || suspended {
					return ErrStaffFactor
				}
				// For an existing assignment with no factor only suspend it.
				// Do not silently change its scope or grant a longer expiry.
				h.action, h.detail = "suspend", "Приостановка без изменения полномочий"
				_, err = tx.Exec(ctx, "UPDATE admin_staff_grants SET suspended=true,revision=revision+1 WHERE user_id=$1", in.UserID)
				return err
			}
			switch {
			case oldRole == 0:
				h.action = "grant"
			case !suspended && in.Suspended:
				h.action = "suspend"
			case suspended && !in.Suspended:
				h.action = "resume"
			default:
				h.action = "edit"
			}
		}

		if _, err = tx.Exec(ctx, "DELETE FROM admin_staff_categories WHERE user_id=$1", in.UserID); err != nil {
			return err
		}
		if in.RoleID == 0 {
			_, err = tx.Exec(ctx, `UPDATE admin_staff_grants SET role_id=NULL,all_categories=false,
                suspended=false,expires_at=NULL,revision=revision+1 WHERE user_id=$1`, in.UserID)
			return err
		}
		_, err = tx.Exec(ctx, `INSERT INTO admin_staff_grants AS g(user_id,role_id,granted_by,all_categories,expires_at,suspended)
            VALUES($1,$2,$3,$4,$5,$6)
            ON CONFLICT(user_id) DO UPDATE SET role_id=excluded.role_id,revision=g.revision+1,
            all_categories=excluded.all_categories,expires_at=excluded.expires_at,suspended=excluded.suspended,
            granted_by=CASE WHEN g.role_id IS DISTINCT FROM excluded.role_id OR g.expires_at<=statement_timestamp()
                            THEN excluded.granted_by ELSE g.granted_by END,
            granted_at=CASE WHEN g.role_id IS DISTINCT FROM excluded.role_id OR g.expires_at<=statement_timestamp()
                            THEN excluded.granted_at ELSE g.granted_at END`,
			in.UserID, in.RoleID, session.UserID, in.AllCategories, in.ExpiresAt, in.Suspended)
		if err != nil || in.AllCategories {
			return err
		}
		_, err = tx.Exec(ctx, `INSERT INTO admin_staff_categories(user_id,category_id)
            SELECT $1,unnest($2::integer[])`, in.UserID, in.CategoryIDs)
		return err
	})
}

func prepareStaffGrant(ctx context.Context, tx pgx.Tx, in StaffGrant, h *staffAudit) error {
	if len(in.CategoryIDs) > 1000 ||
		in.ExpiresAt != nil && !in.ExpiresAt.After(time.Now()) {
		return ErrInvalid
	}
	var role StaffRole
	if err := tx.QueryRow(ctx, `SELECT name,rank,permissions FROM admin_staff_roles
        WHERE id=$1 AND revision=$2 FOR SHARE`, in.RoleID, in.RoleRevision).
		Scan(&role.Name, &role.Rank, &role.Permissions); err != nil {
		return err
	}
	scope := "все разделы"
	if !slices.Contains(role.Permissions, "reports") {
		if in.AllCategories || len(in.CategoryIDs) > 0 {
			return ErrInvalid
		}
		scope = "только поддержка"
	} else if in.AllCategories != (len(in.CategoryIDs) == 0) {
		return ErrInvalid
	} else if !in.AllCategories {
		var names []string
		if err := tx.QueryRow(ctx, `SELECT ARRAY(SELECT CASE WHEN id=0 THEN 'Общее обсуждение' ELSE name END FROM categories
            WHERE id=ANY($1::integer[]) ORDER BY id FOR KEY SHARE)`, in.CategoryIDs).Scan(&names); err != nil {
			return err
		}
		if len(names) != len(in.CategoryIDs) {
			return ErrInvalid
		}
		scope = strings.Join(names, ", ")
		role.Permissions = slices.DeleteFunc(role.Permissions, func(p string) bool { return p == "filters" || p == "categories" })
	}
	h.roleID, h.detail = in.RoleID, role.summary()+" · "+scope
	if in.ExpiresAt != nil {
		h.detail += " · до " + in.ExpiresAt.UTC().Format("02.01.2006 15:04 UTC")
	}
	if in.Suspended {
		h.detail += " · полномочия приостановлены"
	}
	return nil
}
