// SPDX-License-Identifier: MIT

package admin

import (
	"testing"
	"time"

	"github.com/stretchr/testify/require"
)

func TestDashboardWindow(t *testing.T) {
	now := time.Date(2028, 3, 1, 1, 20, 0, 500, time.FixedZone("MSK", 3*3600))
	for _, tc := range []struct {
		period  string
		days    int
		seconds int32
	}{{"today", 1, 3600}, {"week", 7, 86400}, {"month", 30, 86400}, {"year", 365, 86400}} {
		t.Run(tc.period, func(t *testing.T) {
			w, err := dashboardWindow(tc.period, now)
			require.NoError(t, err)
			require.Equal(t, time.Date(2028, 2, 29, 22, 20, 0, 0, time.UTC), w.EndTime.Time)
			require.Equal(t, time.Date(2028, 2, 29, 0, 0, 0, 0, time.UTC).AddDate(0, 0, 1-tc.days), w.CurrentStart.Time)
			require.Equal(t, w.EndTime.Time.Sub(w.CurrentStart.Time), w.PreviousEnd.Time.Sub(w.PreviousStart.Time))
			require.Equal(t, w.EndTime.Time.AddDate(0, 0, -tc.days), w.PreviousEnd.Time)
			require.Equal(t, tc.seconds, w.BucketSeconds)
		})
	}
	_, err := dashboardWindow("quarter", now)
	require.ErrorIs(t, err, ErrInvalid)
}
