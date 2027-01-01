// SPDX-License-Identifier: MIT

package admin

import (
	"context"
	"time"

	"github.com/comuniway/comuniway/backend/internal/repository/sqlc/db"
	"github.com/jackc/pgx/v5"
)

type TrafficRank struct {
	Name  string
	Count int
}

type Traffic struct {
	Since                                                          time.Time
	Visitors, Members, Guests, Online, OnlineMembers, OnlineGuests int
	AverageSeconds, Desktop, Smartphone, Tablet                    int
	Search, Direct, Social, Referral                               int
	Domains, Campaigns                                             []TrafficRank
}

// Count each signed-in account once, even across browsers. A browser without
// a signed-in batch in the same window is counted as a guest instead.
// Anonymous ids never leave the database in the dashboard response.
const visitorsSQL = `
WITH samples AS (
 SELECT visitor_id, user_id, batch_start_at >= $1 AS selected,
     active_duration_ms > 0 AND batch_end_at >= $2::timestamptz - interval '5 minutes' AS online
 FROM analytics_visit_batches
 WHERE visitor_id IS NOT NULL AND batch_start_at < $2
   AND (batch_start_at >= $1 OR batch_end_at >= $2::timestamptz - interval '5 minutes')
), browsers AS (
 SELECT visitor_id, bool_or(selected) AS seen, bool_or(online) AS live,
        count(user_id) FILTER (WHERE selected) AS accounts,
        count(user_id) FILTER (WHERE online) AS active_accounts
 FROM samples GROUP BY visitor_id
)
SELECT (SELECT since FROM analytics_tracking_start WHERE feature='sessions'),
       (SELECT count(DISTINCT user_id) FROM samples WHERE selected),
       count(*) FILTER (WHERE seen AND accounts=0),
       (SELECT count(DISTINCT user_id) FROM samples WHERE online),
       count(*) FILTER (WHERE live AND active_accounts=0)
FROM browsers`

// A session belongs to its start bucket. Bound per-session active time by
// elapsed wall time so that concurrent tabs cannot inflate it beyond a visit.
const trafficSQL = `
WITH entries AS (
 SELECT session_id,device,source,referrer_domain,
        NULLIF(concat_ws(' / ',utm_source,utm_medium,utm_campaign),'') AS campaign
 FROM analytics_session_entries
 WHERE batch_start_at >= $1::timestamptz AND batch_start_at < $2::timestamptz
), durations AS (
 SELECT b.session_id, LEAST(sum(b.active_duration_ms)/1000.0,
        extract(epoch FROM LEAST(max(b.batch_end_at),$2) - min(b.batch_start_at))) AS seconds
 FROM analytics_visit_batches b JOIN entries e ON b.session_id=e.session_id
 WHERE b.batch_start_at >= $1 AND b.batch_start_at < $2
 GROUP BY b.session_id
), domains AS (
 SELECT referrer_domain, count(*) AS n FROM entries WHERE referrer_domain IS NOT NULL
 GROUP BY referrer_domain ORDER BY n DESC,referrer_domain LIMIT 10
), campaigns AS (
 SELECT campaign, count(*) AS n FROM entries WHERE campaign IS NOT NULL
 GROUP BY campaign ORDER BY n DESC,campaign LIMIT 10
)
SELECT count(*) FILTER(WHERE device='desktop'),count(*) FILTER(WHERE device='mobile'),
       count(*) FILTER(WHERE device='tablet'),count(*) FILTER(WHERE source='search'),
       count(*) FILTER(WHERE source='direct'),count(*) FILTER(WHERE source='social'),
       count(*) FILTER(WHERE source='referral'),
       COALESCE((SELECT round(avg(seconds)) FROM durations),0)::bigint,
       COALESCE((SELECT json_agg(json_build_object('name',referrer_domain,'count',n) ORDER BY n DESC,referrer_domain) FROM domains),'[]'),
       COALESCE((SELECT json_agg(json_build_object('name',campaign,'count',n) ORDER BY n DESC,campaign) FROM campaigns),'[]')
FROM entries`

func loadTraffic(ctx context.Context, tx pgx.Tx, window db.DashboardTrendParams) (t Traffic, err error) {
	err = tx.QueryRow(ctx, visitorsSQL, window.CurrentStart, window.EndTime).Scan(&t.Since, &t.Members, &t.Guests, &t.OnlineMembers, &t.OnlineGuests)
	if err != nil {
		return
	}
	t.Visitors = t.Members + t.Guests
	t.Online = t.OnlineMembers + t.OnlineGuests
	err = tx.QueryRow(ctx, trafficSQL, window.CurrentStart, window.EndTime).Scan(&t.Desktop, &t.Smartphone, &t.Tablet, &t.Search, &t.Direct, &t.Social, &t.Referral, &t.AverageSeconds, &t.Domains, &t.Campaigns)
	return
}
