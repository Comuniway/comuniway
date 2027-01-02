// SPDX-License-Identifier: MIT

package admin

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
)

type StaffAccess struct {
	Rank          int
	RoleName      string
	Permissions   []string
	AllCategories bool
	CategoryIDs   []int
	ExpiresAt     *time.Time
}

type StaffRole struct {
	ID          int
	Name        string
	Rank        int
	Permissions []string
	Revision    int
	Preset      bool
}

type StaffMember struct {
	UserID          int
	Name, AvatarURL string
	BannerURL       string
	Online          bool
	RoleID          int
	StaffAccess
	GrantedAt     *time.Time
	GrantedBy     string
	Suspended     bool
	Revision      int
	Active        bool
	FactorEnabled bool
}

type StaffEvent struct {
	ID, UserID                             int
	Subject, Actor, Action, Detail, Reason string
	CreatedAt                              time.Time
}

type StaffTeam struct {
	Roles   []StaffRole
	Members []StaffMember
	History []StaffEvent
}

func superAccess() StaffAccess {
	return StaffAccess{Rank: 4, RoleName: "superAdmin", AllCategories: true,
		Permissions: []string{"reports", "hide", "warn", "mute", "banTemporary", "appeals", "banPermanent", "categories", "filters", "supportTechnical", "supportAccount", "supportIdea", "supportOther"},
		CategoryIDs: []int{}}
}

// StaffAccess is the only staff endpoint exposed to ordinary signed-in users.
// The result is a UI hint, never a credential for subsequent operations.
func (s *Store) StaffAccess(ctx context.Context, session Session) (out StaffAccess, err error) {
	if s == nil {
		return out, ErrForbidden
	}
	err = s.withStaffSession(ctx, session, read, false, func(tx pgx.Tx, role string) error {
		if role == "superAdmin" {
			out = superAccess()
			return nil
		}
		return tx.QueryRow(ctx, `SELECT a.rank,r.name,a.permissions,a.all_categories,
            ARRAY(SELECT category_id FROM admin_staff_categories c WHERE c.user_id=a.user_id ORDER BY category_id),
            g.expires_at
            FROM admin_active_staff a
            JOIN admin_staff_roles r ON r.id=a.role_id
            JOIN admin_staff_grants g ON g.user_id=a.user_id
            WHERE a.user_id=$1`, session.UserID).Scan(&out.Rank, &out.RoleName, &out.Permissions,
			&out.AllCategories, &out.CategoryIDs, &out.ExpiresAt)
	})
	if errors.Is(err, ErrForbidden) || errors.Is(err, pgx.ErrNoRows) {
		return StaffAccess{Permissions: []string{}, CategoryIDs: []int{}}, nil
	}
	return out, err
}

func (s *Store) StaffTeam(ctx context.Context, session Session) (out StaffTeam, err error) {
	err = s.withStaffSession(ctx, session, read, true, func(tx pgx.Tx, _ string) error {
		rows, e := tx.Query(ctx, `SELECT id,name,rank,permissions,revision,preset
            FROM admin_staff_roles ORDER BY rank, id`)
		if e != nil {
			return e
		}
		out.Roles, e = pgx.CollectRows(rows, pgx.RowToStructByPos[StaffRole])
		if e != nil {
			return e
		}

		// Keep revoked rows visible to the owner, with their revision for a
		// new appointment. Do not fetch emails, password hashes, or sessions.
		rows, e = tx.Query(ctx, `SELECT u.id,u.name,coalesce(u.avatar_url,''),coalesce(r.id,0),
            coalesce(r.rank,0),coalesce(r.name,''),coalesce(r.permissions,ARRAY[]::text[]),
            coalesce(g.all_categories,false),
            ARRAY(SELECT category_id FROM admin_staff_categories c WHERE c.user_id=u.id ORDER BY category_id),
            g.expires_at,g.granted_at,coalesce(actor.name,''),coalesce(g.suspended,false),
            coalesce(g.revision,0),a.user_id IS NOT NULL,u.role='superAdmin',u.banner_url,
            EXISTS(SELECT FROM security_factors f WHERE f.user_id=u.id) AND (u.role<>'superAdmin' OR EXISTS(SELECT FROM security_admin_admissions a WHERE a.user_id=u.id)),
            u.id=$1 OR EXISTS (
              SELECT 1 FROM sessions s WHERE s.user_id=u.id AND s.expires_at>statement_timestamp()
                AND (s.created_at >= statement_timestamp()-interval '5 minutes'
                  OR EXISTS (SELECT 1 FROM analytics_visit_batches b WHERE b.user_id=u.id
                    AND b.created_at >= statement_timestamp()-interval '5 minutes')))
            FROM users u LEFT JOIN admin_staff_grants g ON g.user_id=u.id
            LEFT JOIN admin_staff_roles r ON r.id=g.role_id
            LEFT JOIN users actor ON actor.id=g.granted_by
            LEFT JOIN admin_active_staff a ON a.user_id=u.id
            WHERE u.role='superAdmin' OR g.user_id IS NOT NULL
            ORDER BY (u.role='superAdmin') DESC, (a.user_id IS NOT NULL) DESC, r.rank DESC NULLS LAST,u.name,u.id`, session.UserID)
		if e != nil {
			return e
		}
		out.Members, e = pgx.CollectRows(rows, func(row pgx.CollectableRow) (StaffMember, error) {
			var m StaffMember
			var super bool
			err := row.Scan(&m.UserID, &m.Name, &m.AvatarURL, &m.RoleID, &m.Rank, &m.RoleName, &m.Permissions,
				&m.AllCategories, &m.CategoryIDs, &m.ExpiresAt, &m.GrantedAt, &m.GrantedBy, &m.Suspended,
				&m.Revision, &m.Active, &super, &m.BannerURL, &m.FactorEnabled, &m.Online)
			if super {
				m = StaffMember{UserID: m.UserID, Name: m.Name, AvatarURL: m.AvatarURL,
					BannerURL: m.BannerURL, Online: m.Online, FactorEnabled: m.FactorEnabled, StaffAccess: superAccess(), Active: m.FactorEnabled}
			}
			return m, err
		})
		if e != nil {
			return e
		}

		rows, e = tx.Query(ctx, `SELECT h.id,coalesce(h.user_id,0),h.subject,u.name,h.action,h.detail,h.reason,h.created_at
            FROM admin_staff_history h JOIN users u ON u.id=h.actor_id ORDER BY h.id DESC`)
		if e != nil {
			return e
		}
		out.History, e = pgx.CollectRows(rows, pgx.RowToStructByPos[StaffEvent])
		return e
	})
	return
}
