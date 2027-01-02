// SPDX-License-Identifier: MIT

package admin

import (
	"context"
	"errors"
	"time"

	"github.com/comuniway/comuniway/backend/internal/repository/auth"
	"github.com/jackc/pgx/v5"
)

var ErrStep = errors.New("admin_step_up")

type panelKey struct{}
type panelCheck struct{ step bool }

// The router supplies this flag from the operation it actually matched.
// No method, role, clock or confirmation flag is accepted from a request body.
func PanelRequest(ctx context.Context, step bool) context.Context {
	return context.WithValue(ctx, panelKey{}, panelCheck{step})
}

func requireWindow(ctx context.Context, tx pgx.Tx, session Session, role string, adminOnly bool) error {
	panel, checked := ctx.Value(panelKey{}).(panelCheck)
	if !checked && !adminOnly {
		return nil
	}
	if role != "superAdmin" {
		var active bool
		if err := tx.QueryRow(ctx, `SELECT EXISTS(SELECT FROM admin_active_staff WHERE user_id=$1)`, session.UserID).Scan(&active); err != nil {
			return err
		}
		if !active {
			return ErrForbidden
		}
	}
	var fresh, active, verified, enrolled bool
	e := tx.QueryRow(ctx, `SELECT coalesce(a.admin_until>statement_timestamp(),false),
   coalesce(a.step_until>statement_timestamp(),false),a.verified,EXISTS(SELECT FROM security_factors WHERE user_id=$2 AND ($3::text<>'superAdmin' OR EXISTS(SELECT FROM security_admin_admissions WHERE user_id=$2)))
   FROM security_sessions a WHERE a.session_id=$1 FOR SHARE OF a`, session.ID, session.UserID, role).Scan(&active, &fresh, &verified, &enrolled)
	if errors.Is(e, pgx.ErrNoRows) {
		return auth.ErrLocked
	}
	if e != nil {
		return e
	}
	if role == "superAdmin" && (!enrolled || !verified) {
		return auth.ErrMandatory
	}
	if !active || enrolled && !verified {
		return auth.ErrLocked
	}
	if panel.step && !fresh && (auth.CurrentClient(ctx) == nil || !auth.CurrentClient(ctx).Approved) {
		return ErrStep
	}
	return nil
}

type SecurityBucket struct {
	At                         time.Time
	Success, Failures, Limited int64
}
type SecurityAlert struct {
	Kind, Subject string
	Count         int64
	At            time.Time
}
type SecurityFilter struct {
	Actor, Operation, Level string
}
type SecurityReport struct {
	Integrity                      Integrity
	At, Since                      time.Time
	Series                         []SecurityBucket
	Events, StaffChanges           []auth.Event
	Alerts                         []SecurityAlert
	Total, Admins, ProtectedAdmins int
}

const securitySeriesSQL = `WITH buckets AS (
 SELECT generate_series($1::timestamptz,$2::timestamptz,$3::text::interval) AS point
), events AS (
 SELECT date_bin($3::text::interval,at,$1) AS point,
   count(*) FILTER(WHERE kind IN('login','new_device')) AS success,
   count(*) FILTER(WHERE kind IN('failed','factor_failed','recovery_failed')) AS failures
 FROM security_events WHERE at >= $1 AND at <= $2 GROUP BY 1
), counters AS (
 SELECT date_bin($3::text::interval,minute,$1) AS point,
    sum(hits) FILTER(WHERE kind IN('unknown_login','key_failed')) AS anonymous,
    sum(hits) FILTER(WHERE kind='limited') AS limited
 FROM security_counts WHERE minute >= $1 AND minute <= $2 GROUP BY 1
)
 SELECT point,coalesce(success,0)::bigint,(coalesce(failures,0)+coalesce(anonymous,0))::bigint,
   coalesce(limited,0)::bigint
 FROM buckets LEFT JOIN events USING(point) LEFT JOIN counters USING(point) ORDER BY point`

const securityAlertsSQL = `WITH recent AS (
 SELECT subject_id,kind,at,network FROM security_events WHERE at >= $1::timestamptz-interval '15 minutes'
), signals AS (
 SELECT 'repeated' AS kind,subject_id,count(*) AS n,max(at) AS last_seen FROM recent
 WHERE kind IN ('failed','factor_failed','recovery_failed') GROUP BY subject_id HAVING count(*)>=5
 UNION ALL SELECT 'networks',subject_id,count(DISTINCT network),max(at) FROM recent
 WHERE kind IN ('login','new_device') AND network<>'' GROUP BY subject_id HAVING count(DISTINCT network)>=3
 UNION ALL SELECT 'recovery',subject_id,count(*),max(at) FROM recent
 WHERE kind IN ('password_recovered','backup_used','factor_disabled','rescue_started','rescue_completed','key_revoked') GROUP BY subject_id
 UNION ALL SELECT 'limits',NULL,sum(hits)::bigint,max(minute) FROM security_counts
 WHERE kind='limited' AND minute >= $1::timestamptz-interval '15 minutes' HAVING sum(hits)>=10
)
SELECT s.kind,coalesce(u.name,''),n::bigint,last_seen FROM signals s LEFT JOIN users u ON u.id=s.subject_id
ORDER BY last_seen DESC LIMIT 25`

func (s *Store) Security(ctx context.Context, session Session, period, group string, page int, f SecurityFilter) (out SecurityReport, err error) {
	days := map[string]int{"today": 1, "week": 7, "month": 30, "year": 365}[period]
	interval := "24 hours"
	if days == 1 {
		interval = "1 hour"
	}
	filter, ok := map[string]string{
		"all":         "true",
		"logins":      "kind IN ('login','new_device','logout_all','session_revoked','key_login')",
		"denied":      "kind='admin_denied'",
		"factors":     "kind IN ('key_added','key_revoked','key_verified','factor_replaced','rescue_started','rescue_completed','rescue_issued','invite_issued','staff_factor_required','key_action_authorized','action_authorized','factor_enabled','factor_disabled','admin_confirmed','password_changed','email_changed','codes_issued','password_recovered','backup_used')",
		"permissions": "kind IN ('forum_role','staff_grant','staff_scope','staff_role')",
		"risk":        "kind IN ('failed','factor_failed','recovery_failed','new_device','backup_used','password_recovered','factor_disabled','rescue_started','rescue_completed','admin_denied')",
	}[group]
	if days == 0 || !ok || page < 1 || page > 1000000 {
		return out, ErrInvalid
	}
	err = s.transaction(ctx, session, read, true, func(tx pgx.Tx, _ string) error {
		var tracking time.Time
		e := tx.QueryRow(ctx, `SELECT statement_timestamp(),count(*),count(f.user_id) FILTER (WHERE EXISTS(SELECT FROM security_admin_admissions WHERE user_id=u.id)),
			coalesce((SELECT min(minute) FROM security_counts WHERE kind='start'),statement_timestamp()) FROM users u
       LEFT JOIN security_factors f ON u.id=f.user_id WHERE u.role='superAdmin'`).Scan(&out.At, &out.Admins, &out.ProtectedAdmins, &tracking)
		if e != nil {
			return e
		}
		out.Since = out.At.UTC().Truncate(24*time.Hour).AddDate(0, 0, 1-days)
		width := 24 * time.Hour
		if days == 1 {
			width = time.Hour
		}
		if first := tracking.UTC().Truncate(width); first.After(out.Since) {
			out.Since = first
		}
		rows, e := tx.Query(ctx, securitySeriesSQL, out.Since, out.At, interval)
		if e != nil {
			return e
		}
		out.Series, e = pgx.CollectRows(rows, pgx.RowToStructByPos[SecurityBucket])
		if e != nil {
			return e
		}
		rows, e = tx.Query(ctx, securityAlertsSQL, out.At)
		if e != nil {
			return e
		}
		out.Alerts, e = pgx.CollectRows(rows, pgx.RowToStructByPos[SecurityAlert])
		if e != nil {
			return e
		}
		// Staff notifications are separate from the chart's period and filters.
		out.StaffChanges, e = operationRows[auth.Event](ctx, tx, `SELECT e.id,e.at,e.kind,e.device,e.network,u.name,'','','',e.operation,e.level
          FROM security_events e JOIN users u ON e.subject_id=u.id
          WHERE e.kind IN ('staff_factor_required','factor_enabled','factor_replaced','factor_disabled','key_added','key_revoked','rescue_completed','codes_issued')
            AND (u.role='superAdmin' OR security_staff_assigned(u.id))
          ORDER BY e.id DESC LIMIT 10`)
		if e != nil {
			return e
		}
		// Only the fixed, allowlisted expression above is part of the SQL.
		if out.Integrity, e = VerifyJournal(ctx, tx); e != nil {
			return e
		}
		where := ` FROM security_events WHERE at>=$1 AND at<=$2
   AND ($3::text='' OR actor_id IN (SELECT id FROM users WHERE lower(name)=lower($3)))
   AND ($4::text='' OR strpos(lower(operation),lower($4))>0 OR lower(kind)=lower($4))
   AND ($5::text IN ('','all') OR level=$5) AND ` + filter
		args := []any{out.Since, out.At, f.Actor, f.Operation, f.Level}
		if e = tx.QueryRow(ctx, "SELECT count(*)"+where, args...).Scan(&out.Total); e != nil {
			return e
		}
		rows, e = tx.Query(ctx, `WITH page AS (SELECT *`+where+` ORDER BY at DESC,id DESC LIMIT 25 OFFSET $6)
      SELECT p.id,p.at,p.kind,p.device,p.network,coalesce(u.name,''),coalesce(a.name,''),coalesce(p.previous::text,''),coalesce(p.following::text,''),p.operation,p.level
      FROM page p LEFT JOIN users u ON p.subject_id=u.id LEFT JOIN users a ON p.actor_id=a.id ORDER BY p.at DESC,p.id DESC`, append(args, (page-1)*25)...)
		if e != nil {
			return e
		}
		out.Events, e = pgx.CollectRows(rows, pgx.RowToStructByPos[auth.Event])
		return e
	})
	return
}
