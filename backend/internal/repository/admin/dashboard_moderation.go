// SPDX-License-Identifier: MIT

package admin

import (
	"context"

	"github.com/comuniway/comuniway/backend/internal/repository/sqlc/db"
	"github.com/jackc/pgx/v5"
)

type ModeratorStats struct {
	Name                        string
	Checks, Warnings, Transfers int
}

type ModerationStats struct {
	Confirmed, Dismissed, Repeated       int
	Upheld, Reversed, Shortened, Pending int
	Moderators                           []ModeratorStats
}

// A single decision may close several reports. Direct hides without any
// reports are not reviews. Check for an earlier review across all history,
// matching the one non-null subject column, even before the selected period.
const dashboardModerationSQL = `
WITH decisions AS (
 SELECT d.actor_id, d.action, EXISTS (
     SELECT 1 FROM report_decisions prior
     WHERE (prior.post_id = d.post_id OR prior.comment_id = d.comment_id
            OR prior.profile_id = d.profile_id OR prior.media_link_id = d.media_link_id)
       AND (prior.decided_at, prior.id) < (d.decided_at, d.id)
       AND EXISTS (SELECT 1 FROM reviewed_reports r WHERE r.decision_id = prior.id)
 ) AS repeated
 FROM report_decisions d
 WHERE d.decided_at >= $1::timestamptz AND d.decided_at < $2::timestamptz
   AND EXISTS (SELECT 1 FROM reviewed_reports r WHERE r.decision_id = d.id)
), work AS (
 SELECT actor_id, 'check' AS kind FROM decisions
 UNION ALL
 SELECT actor_id, 'warn' FROM account_actions WHERE action = 'warn' AND created_at >= $1 AND created_at < $2
 UNION ALL
 SELECT actor_id, 'transfer' FROM admin_escalations WHERE created_at >= $1 AND created_at < $2
), moderators AS (
 SELECT u.name, count(*) FILTER (WHERE w.kind = 'check') AS checks,
        count(*) FILTER (WHERE w.kind = 'warn') AS warnings,
        count(*) FILTER (WHERE w.kind = 'transfer') AS transfers
 FROM work w JOIN users u ON u.id = w.actor_id
 GROUP BY u.id, u.name ORDER BY checks DESC, u.name, u.id LIMIT 3
), submitted AS (
 SELECT CASE WHEN resolved_at < $2 THEN resolution END AS outcome
 FROM appeals WHERE created_at >= $1 AND created_at < $2
)
SELECT count(*) FILTER (WHERE NOT repeated AND action IN ('hide','resolve')),
       count(*) FILTER (WHERE NOT repeated AND action = 'dismiss'),
       count(*) FILTER (WHERE repeated),
       (SELECT count(*) FROM submitted WHERE outcome = 'uphold'),
       (SELECT count(*) FROM submitted WHERE outcome = 'reverse'),
       (SELECT count(*) FROM submitted WHERE outcome = 'shorten'),
       (SELECT count(*) FROM submitted WHERE outcome IS NULL),
       COALESCE((SELECT json_agg(m ORDER BY m.checks DESC, m.name) FROM moderators m), '[]')
FROM decisions`

func loadModerationStats(ctx context.Context, tx pgx.Tx, window db.DashboardTrendParams) (s ModerationStats, err error) {
	err = tx.QueryRow(ctx, dashboardModerationSQL, window.CurrentStart, window.EndTime).Scan(
		&s.Confirmed, &s.Dismissed, &s.Repeated,
		&s.Upheld, &s.Reversed, &s.Shortened, &s.Pending, &s.Moderators,
	)
	return
}
