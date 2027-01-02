// SPDX-License-Identifier: MIT

package e2e

import (
	"testing"

	"github.com/stretchr/testify/require"
)

func TestAdminSessionAttribution(t *testing.T) {
	_, _, a := administrator(t)
	reader, _ := memberSession(t)
	before := loadDashboard(a, "week")
	db := accountDB(t)
	// Two tabs, two sessions in one browser, one guest. Only the first batch
	// of each session may attribute a device or source, even at equal timestamps.
	_, err := db.Exec(t.Context(), `WITH identities AS (
     SELECT uuidv7() AS browser, uuidv7() AS visit
 )
 INSERT INTO analytics_visit_batches
  (user_id,client_batch_id,active_duration_ms,visible_duration_ms,is_mobile,batch_start_at,batch_end_at,
   visitor_id,session_id,device,source,referrer_domain,utm_source,utm_medium,utm_campaign)
 SELECT CASE WHEN k<=3 THEN $1::int END,uuidv7(),1000,1000,k=4,now()-interval '2 seconds',now()-interval '1 second',
  CASE WHEN k<=3 THEN browser ELSE uuidv7() END,
  CASE WHEN k<=2 THEN visit ELSE uuidv7() END,
  CASE WHEN k=4 THEN 'tablet' ELSE 'desktop' END,
  CASE WHEN k<=2 THEN 'search' WHEN k=3 THEN 'social' ELSE 'direct' END,
  CASE WHEN k<=2 THEN 'example.org' END,
  CASE WHEN k<=2 THEN 'engine' END,CASE WHEN k<=2 THEN 'organic' END,CASE WHEN k<=2 THEN 'e2e-visit' END
 FROM identities, generate_series(1,4) k`, reader.ID)
	require.NoError(t, err)
	after := loadDashboard(a, "week")
	require.True(t, after.Traffic.Set)
	v, base := after.Traffic.Value, before.Traffic.Value
	require.Equal(t, before.Current.Visits.Value+3, after.Current.Visits.Value)
	require.Equal(t, base.Visitors+2, v.Visitors)
	require.Equal(t, base.OnlineMembers+1, v.OnlineMembers)
	require.Equal(t, base.OnlineGuests+1, v.OnlineGuests)
	require.Equal(t, base.Members+1, v.Members)
	require.Equal(t, base.Guests+1, v.Guests)
	require.Equal(t, base.Search+1, v.Search)
	require.Equal(t, base.Social+1, v.Social)
	require.Equal(t, base.Direct+1, v.Direct)
	require.Equal(t, base.Tablet+1, v.Tablet)
	require.Equal(t, base.Desktop+2, v.Desktop)
	require.Equal(t, v.Search+v.Direct+v.Social+v.Referral, after.Current.Visits.Value)
	require.Equal(t, v.Desktop+v.Smartphone+v.Tablet, after.Current.Visits.Value)
	require.NotEmpty(t, v.Domains)
	require.NotEmpty(t, v.Campaigns)
	found := false
	for _, c := range v.Campaigns {
		if c.Name == "engine / organic / e2e-visit" {
			require.Equal(t, 1, c.Count)
			found = true
		}
	}
	require.True(t, found)
	sum := 0
	for _, point := range after.Series {
		sum += point.Visits.Value
	}
	require.Equal(t, after.Current.Visits.Value, sum)
}

func TestAdminCampaignDimensions(t *testing.T) {
	_, _, admin := administrator(t)
	pool := accountDB(t)
	before := loadDashboard(admin, "week")
	_, err := pool.Exec(t.Context(), `INSERT INTO analytics_visit_batches
   (client_batch_id,active_duration_ms,visible_duration_ms,is_mobile,batch_start_at,batch_end_at,
    visitor_id,session_id,device,source,utm_source,utm_medium,utm_campaign)
 SELECT uuidv7(),1000,1000,false,now()-interval '2 minutes',now()-interval '119 seconds',
        uuidv7(),uuidv7(),'desktop','referral',s,m,c
 FROM (VALUES
 ('blog','display',NULL),('blog',NULL,'display'),
 ('part / one','two','three'),('part','one / two','three'),
 (NULL,'social',NULL),(NULL,'social',NULL)
 ) v(s,m,c)`)
	require.NoError(t, err)
	after := loadDashboard(admin, "week")
	require.Equal(t, 6, after.Current.Visits.Value-before.Current.Visits.Value)
	campaigns := map[string]int{}
	for _, rank := range after.Traffic.Value.Campaigns {
		campaigns[rank.Name] = rank.Count
	}
	require.Equal(t, 1, campaigns["blog / display / —"])
	require.Equal(t, 1, campaigns["blog / — / display"])
	require.Equal(t, 1, campaigns[`"part / one" / two / three`])
	require.Equal(t, 1, campaigns[`part / "one / two" / three`])
	require.Equal(t, 2, campaigns["— / social / —"])
}
