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
   coalesce(a.step_until>statement_timestamp(),false),a.verified,EXISTS(SELECT FROM security_factors WHERE user_id=$2)
   FROM security_sessions a WHERE a.session_id=$1 FOR SHARE OF a`, session.ID, session.UserID).Scan(&active, &fresh, &verified, &enrolled)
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
	if panel.step && !fresh {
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
type SecurityReport struct {
	At, Since                      time.Time
	Series                         []SecurityBucket
	Events                         []auth.Event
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
    sum(hits) FILTER(WHERE kind='unknown_login') AS anonymous,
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
 WHERE kind IN ('password_recovered','backup_used','factor_disabled') GROUP BY subject_id
 UNION ALL SELECT 'limits',NULL,sum(hits)::bigint,max(minute) FROM security_counts
 WHERE kind='limited' AND minute >= $1::timestamptz-interval '15 minutes' HAVING sum(hits)>=10
)
SELECT s.kind,coalesce(u.name,''),n::bigint,last_seen FROM signals s LEFT JOIN users u ON u.id=s.subject_id
ORDER BY last_seen DESC LIMIT 25`

func (s *Store) Security(ctx context.Context, session Session, period, group string, page int) (out SecurityReport, err error) {
	days := map[string]int{"today": 1, "week": 7, "month": 30, "year": 365}[period]
	interval := "24 hours"
	if days == 1 {
		interval = "1 hour"
	}
	filter, ok := map[string]string{
		"all":         "true",
		"logins":      "kind IN ('login','new_device','logout_all','session_revoked')",
		"factors":     "kind IN ('factor_enabled','factor_disabled','admin_confirmed','password_changed','email_changed','codes_issued','password_recovered','backup_used')",
		"permissions": "kind IN ('forum_role','staff_grant','staff_scope','staff_role')",
		"risk":        "kind IN ('failed','factor_failed','recovery_failed','new_device','backup_used','password_recovered','factor_disabled')",
	}[group]
	if days == 0 || !ok || page < 1 || page > 1000000 {
		return out, ErrInvalid
	}
	err = s.transaction(ctx, session, read, true, func(tx pgx.Tx, _ string) error {
		var tracking time.Time
		e := tx.QueryRow(ctx, `SELECT statement_timestamp(),count(*),count(f.user_id),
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
		// Only the fixed, allowlisted expression above is part of the SQL.
		where := " FROM security_events WHERE at>=$1 AND at<=$2 AND " + filter
		if e = tx.QueryRow(ctx, "SELECT count(*)"+where, out.Since, out.At).Scan(&out.Total); e != nil {
			return e
		}
		rows, e = tx.Query(ctx, `WITH page AS (SELECT *`+where+` ORDER BY at DESC,id DESC LIMIT 25 OFFSET $3)
      SELECT p.id,p.at,p.kind,p.device,p.network,coalesce(u.name,''),coalesce(a.name,''),coalesce(p.previous::text,''),coalesce(p.following::text,'')
      FROM page p LEFT JOIN users u ON p.subject_id=u.id LEFT JOIN users a ON p.actor_id=a.id ORDER BY p.at DESC,p.id DESC`, out.Since, out.At, (page-1)*25)
		if e != nil {
			return e
		}
		out.Events, e = pgx.CollectRows(rows, pgx.RowToStructByPos[auth.Event])
		return e
	})
	return
}
