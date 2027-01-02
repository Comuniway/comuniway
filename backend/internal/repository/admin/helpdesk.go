// SPDX-License-Identifier: MIT

package admin

import (
	"context"
	"errors"
	"strings"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

func requireSupport(ctx context.Context, tx pgx.Tx, actor int) error {
	return permitted(tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM unnest(ARRAY['technical','account','idea','other']) k
      WHERE admin_support_can($1,k))`, actor))
}

type SupportTemplate struct {
	ID, Revision int
	Title, Body  string
}

func (s *Store) SupportTemplates(ctx context.Context, session Session) (items []SupportTemplate, err error) {
	err = s.withStaffSession(ctx, session, read, false, func(tx pgx.Tx, _ string) error {
		if e := requireSupport(ctx, tx, session.UserID); e != nil {
			return e
		}
		rows, e := tx.Query(ctx, "SELECT id,revision,title,body FROM support_templates ORDER BY lower(title),id")
		if e != nil {
			return e
		}
		items, e = pgx.CollectRows(rows, pgx.RowToStructByPos[SupportTemplate])
		return e
	})
	return
}

func (s *Store) SaveSupportTemplate(ctx context.Context, session Session, v SupportTemplate, remove bool) error {
	return s.withStaffSession(ctx, session, writeAccounts, true, func(tx pgx.Tx, _ string) error {
		v.Title, v.Body = strings.TrimSpace(v.Title), strings.TrimSpace(v.Body)
		if (v.ID == 0) != (v.Revision == 0) || remove && v.ID == 0 || !remove && (v.Title == "" || v.Body == "" ||
			utf8.RuneCountInString(v.Title) > 100 || utf8.RuneCountInString(v.Body) > 4000 ||
			strings.ContainsRune(v.Title, 0) || strings.ContainsRune(v.Body, 0)) {
			return ErrInvalid
		}
		var e error
		var note string
		switch {
		case remove:
			note = "Удалён шаблон ответа"
			e = tx.QueryRow(ctx, "DELETE FROM support_templates WHERE id=$1 AND revision=$2 RETURNING title", v.ID, v.Revision).Scan(&v.Title)
		case v.ID == 0:
			note = "Создан шаблон ответа"
			e = tx.QueryRow(ctx, "INSERT INTO support_templates(title,body) VALUES($1,$2) RETURNING id", v.Title, v.Body).Scan(&v.ID)
		default:
			note = "Изменён шаблон ответа"
			e = tx.QueryRow(ctx, `UPDATE support_templates SET title=$3,body=$4,revision=revision+1
     WHERE id=$1 AND revision=$2 RETURNING id`, v.ID, v.Revision, v.Title, v.Body).Scan(&v.ID)
		}
		if errors.Is(e, pgx.ErrNoRows) {
			return ErrConflict
		}
		if pg, ok := errors.AsType[*pgconn.PgError](e); ok && pg.Code == "23505" {
			return ErrTemplateName
		}
		if e != nil {
			return e
		}
		_, e = tx.Exec(ctx, `INSERT INTO support_template_events(actor_id,template_id,title,note) VALUES($1,$2,$3,$4)`, session.UserID, v.ID, v.Title, note)
		return e
	})
}

type SupportStaffStats struct {
	UserID                      int
	Name                        string
	Assigned, Resolved, Overdue int
	AverageRating               *float64
	Ratings                     int
}
type SupportCategoryStats struct {
	Category string
	Count    int
}
type SupportStats struct {
	Total                                         int
	AverageFirstMinutes, AverageResolutionMinutes *float64
	Overdue                                       int
	AverageRating                                 *float64
	Ratings                                       int
	Staff                                         []SupportStaffStats
	Categories                                    []SupportCategoryStats
}

// Keep the same cohort and snapshot across all three summaries. Attribute
// solved tickets and ratings to the resolver rather than a later assignee.
// A complaint against the viewer never contributes to their statistics.
const supportPeriod = `WITH tickets AS (
 SELECT *,status IN ('new','working') AND due_at<now() AS overdue
 FROM support_tickets
 WHERE created_at >= date_trunc('day', now(), 'UTC') - ($1::int - 1) * interval '24 hours'
   AND created_at < now() AND target_id IS DISTINCT FROM $2::integer
) `

func (s *Store) SupportStats(ctx context.Context, session Session, days int) (out SupportStats, err error) {
	err = s.withStaffSession(ctx, session, read, true, func(tx pgx.Tx, _ string) error {
		if days != 1 && days != 7 && days != 30 && days != 90 && days != 365 {
			return ErrInvalid
		}
		args := []any{days, session.UserID}
		if e := tx.QueryRow(ctx, supportPeriod+`SELECT count(*),
    round(avg(extract(epoch FROM first_reply_at-created_at))/60,1)::float8,
    round(avg(extract(epoch FROM resolved_at-created_at))/60,1)::float8,
    count(*) FILTER(WHERE overdue),round(avg(rating),2)::float8,count(rating)
    FROM tickets`, args...).Scan(&out.Total, &out.AverageFirstMinutes, &out.AverageResolutionMinutes, &out.Overdue, &out.AverageRating, &out.Ratings); e != nil {
			return e
		}
		rows, e := tx.Query(ctx, supportPeriod+`SELECT category,count(*) FROM tickets GROUP BY category ORDER BY count(*) DESC,category`, args...)
		if e != nil {
			return e
		}
		out.Categories, e = pgx.CollectRows(rows, pgx.RowToStructByPos[SupportCategoryStats])
		if e != nil {
			return e
		}
		rows, e = tx.Query(ctx, supportPeriod+`, workload AS (
     SELECT coalesce(resolved_by,assignee_id) AS agent,
       count(*) FILTER(WHERE resolved_at IS NULL) AS assigned,count(resolved_at) AS solved,
       count(*) FILTER(WHERE overdue) AS late,round(avg(rating),2)::float8 AS score,count(rating) AS ratings
     FROM tickets GROUP BY 1
   )
   SELECT u.id,u.name,coalesce(w.assigned,0),coalesce(w.solved,0),coalesce(w.late,0),w.score,coalesce(w.ratings,0)
   FROM users u LEFT JOIN workload w ON w.agent=u.id
   WHERE u.role='superAdmin' OR w.agent IS NOT NULL OR EXISTS (SELECT 1 FROM admin_active_staff a
     WHERE a.user_id=u.id AND a.permissions && ARRAY['supportTechnical','supportAccount','supportIdea','supportOther'])
   ORDER BY coalesce(w.assigned,0) DESC,u.name,u.id`, args...)
		if e != nil {
			return e
		}
		out.Staff, e = pgx.CollectRows(rows, pgx.RowToStructByPos[SupportStaffStats])
		return e
	})
	return
}
