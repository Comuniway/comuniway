// SPDX-License-Identifier: MIT

package admin

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5"
)

type StaffMetrics struct {
	UserID, Reviewed                                      int
	AverageMinutes                                        float64
	Overdue, Sanctions, Appealed, Reversed, MistakenHides int
	LastActivity                                          *time.Time
	RecentCases, RecentTemporaryBans, RecentPermanentBans int
}
type StaffWarning struct {
	UserID    int
	Message   string
	CreatedAt time.Time
}

// Count each complaint once even when one hide resolved several reports.
// Count actual reversals separately from shortened or still pending appeals.
const qualityQuery = `
WITH reviews AS (
 SELECT d.actor_id,count(*) AS reviewed,
   round(avg(greatest(0,extract(epoch FROM d.decided_at-r.created_at)))/60,1)::float8 AS minutes,
   count(*) FILTER(WHERE d.decided_at>d.review_due_at) AS overdue
 FROM reviewed_reports r JOIN report_decisions d ON d.id=r.decision_id GROUP BY d.actor_id
), recent AS (
 SELECT d.actor_id,count(*) AS cases,
   count(*) FILTER(WHERE a.action='ban' AND a.expires_at IS NOT NULL) AS temporary,
   count(*) FILTER(WHERE a.action='ban' AND a.expires_at IS NULL) AS permanent
 FROM report_decisions d LEFT JOIN account_actions a ON a.id=d.account_action_id
 WHERE d.decided_at >= statement_timestamp() - interval '30 days'
 GROUP BY d.actor_id
), penalties AS (
 SELECT actor_id,count(*) AS sanctions FROM account_actions WHERE action IN ('warn','mute','ban') GROUP BY actor_id
), outcomes AS (
 SELECT d.actor_id,count(*) AS appealed,count(*) FILTER(WHERE a.resolution='reverse') AS reversed,
   count(DISTINCT a.hide_id) FILTER(WHERE a.resolution='reverse') AS mistaken
 FROM appeals a JOIN moderation_decisions d ON d.hide_id=a.hide_id OR (d.hide_id IS NULL AND d.account_action_id=a.account_action_id)
 WHERE a.resolved_at IS NOT NULL GROUP BY d.actor_id
), last_event AS (
 SELECT actor_id,max(happened_at) AS latest FROM admin_events WHERE action<>'submit' GROUP BY actor_id
)
SELECT u.id,coalesce(r.reviewed,0),coalesce(r.minutes,0),coalesce(r.overdue,0),coalesce(p.sanctions,0),
       coalesce(o.appealed,0),coalesce(o.reversed,0),coalesce(o.mistaken,0),e.latest,
       coalesce(c.cases,0),coalesce(c.temporary,0),coalesce(c.permanent,0)
FROM users u LEFT JOIN admin_staff_grants g ON g.user_id=u.id
LEFT JOIN reviews r ON r.actor_id=u.id LEFT JOIN penalties p ON p.actor_id=u.id
LEFT JOIN outcomes o ON o.actor_id=u.id LEFT JOIN last_event e ON e.actor_id=u.id
LEFT JOIN recent c ON c.actor_id=u.id
WHERE u.role='superAdmin' OR g.user_id IS NOT NULL ORDER BY u.id`

func (s *Store) Quality(ctx context.Context, session Session) (items []StaffMetrics, alerts []StaffWarning, err error) {
	err = s.withStaffSession(ctx, session, read, true, func(tx pgx.Tx, _ string) error {
		rows, e := tx.Query(ctx, qualityQuery)
		if e != nil {
			return e
		}
		items, e = pgx.CollectRows(rows, pgx.RowToStructByPos[StaffMetrics])
		if e != nil {
			return e
		}
		rows, e = tx.Query(ctx, `SELECT actor_id,label||' — '||amount,latest FROM admin_staff_warnings ORDER BY latest DESC,actor_id`)
		if e != nil {
			return e
		}
		alerts, e = pgx.CollectRows(rows, pgx.RowToStructByPos[StaffWarning])
		return e
	})
	return
}
