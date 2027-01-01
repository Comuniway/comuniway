// SPDX-License-Identifier: MIT

package e2e

import (
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/require"
)

func TestAnalyticsSessionIngestion(t *testing.T) {
	const path = "/api/analytics/visit-batch"
	member, client := memberSession(t)
	guest := expectCreate(t, globalConfig.URL)
	db := accountDB(t)
	now := time.Now().UTC().Truncate(time.Millisecond)
	legacyID := uuid.NewString()
	body := map[string]any{
		"clientBatchId": legacyID, "activeDurationMs": 500, "visibleDurationMs": 1000,
		"isMobile": false, "batchStartAt": now.Add(-time.Second), "batchEndAt": now,
	}
	guest.POST(path).WithJSON(body).Expect().Status(204)
	var legacy bool
	err := db.QueryRow(t.Context(), "SELECT session_id IS NULL AND visitor_id IS NULL AND source IS NULL AND user_id IS NULL FROM analytics_visit_batches WHERE client_batch_id=$1", legacyID).Scan(&legacy)
	require.NoError(t, err)
	require.True(t, legacy)

	body["sessionId"] = uuid.Nil.String()
	guest.POST(path).WithJSON(body).Expect().Status(400)
	session, visitor := uuid.NewString(), uuid.NewString()
	body["sessionId"], body["visitorId"], body["clientBatchId"] = session, visitor, uuid.NewString()
	body["device"], body["source"], body["referrerDomain"] = "tablet", "search", "www.google.com"
	body["utmCampaign"] = "user@example.com"
	client.POST(path).WithJSON(body).Expect().Status(400)
	body["utmCampaign"] = "spring-2027"
	client.POST(path).WithJSON(body).Expect().Status(204)
	guest.POST(path).WithJSON(body).Expect().Status(204)
	body["clientBatchId"] = uuid.NewString()
	client.POST(path).WithJSON(body).Expect().Status(204)
	var batches int
	err = db.QueryRow(t.Context(), `SELECT count(*) FROM analytics_visit_batches
    WHERE session_id=$1 AND visitor_id=$2 AND user_id=$3 AND is_mobile AND device='tablet'
    AND source='search' AND referrer_domain='google.com' AND utm_campaign='spring-2027'`, session, visitor, member.ID).Scan(&batches)
	require.NoError(t, err)
	require.Equal(t, 2, batches)
	var visits int
	err = db.QueryRow(t.Context(), "SELECT count(*) FROM analytics_session_entries WHERE session_id=$1", session).Scan(&visits)
	require.NoError(t, err)
	require.Equal(t, 1, visits)
}
