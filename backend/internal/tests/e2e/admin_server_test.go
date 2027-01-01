// SPDX-License-Identifier: MIT

package e2e

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/comuniway/comuniway/backend/internal/repository/admin"
	"github.com/stretchr/testify/require"
)

// The tests normally run without the process entrypoint. Start its monitor
// over a local, deterministic handler and flush through the shutdown path.
func TestAdminServerMetrics(t *testing.T) {
	_, _, a := administrator(t)
	_, _, b := administrator(t)
	db := accountDB(t)
	// Only operate on a dedicated, initially empty fixture.
	var populated bool
	require.NoError(t, db.QueryRow(t.Context(), "SELECT EXISTS(SELECT FROM admin_server_samples) OR EXISTS(SELECT FROM admin_server_hours)").Scan(&populated))
	require.False(t, populated)
	defer func() {
		_, err := db.Exec(t.Context(), "DELETE FROM admin_server_samples; DELETE FROM admin_server_hours; DELETE FROM admin_monitor_incidents; DELETE FROM admin_storage_daily")
		require.NoError(t, err)
	}()
	emit := func() {
		h, stop := admin.MonitorServer(db, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(http.StatusServiceUnavailable)
		}))
		defer stop()
		for range 6 {
			h.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest(http.MethodGet, "/api/version", nil))
		}
	}
	emit()
	emit() // A second flush during the same minute must preserve prior counts.
	live := loadDashboard(a, "week").Server.Value
	require.True(t, live.Since.Set && live.LastSeen.Set)
	require.Positive(t, live.DatabaseBytes)
	require.Positive(t, live.MemoryBytes)
	require.Positive(t, live.MaxConnections)
	require.Positive(t, live.DbLatencyMs)

	// Move the entire measurement into a completed UTC hour.
	_, err := db.Exec(t.Context(), `UPDATE admin_server_samples SET minute=minute-interval '1 hour';
        UPDATE admin_server_hours SET start_at=start_at-interval '1 hour'`)
	require.NoError(t, err)
	data := loadDashboard(a, "year").Server.Value
	require.Len(t, data.Series, 365)
	require.Len(t, data.Comparison, 365)
	require.EqualValues(t, 12, data.Current.Requests)
	require.EqualValues(t, 12, data.Current.Errors)
	require.Positive(t, data.Current.P95Ms)
	require.Positive(t, data.Current.PeakMemoryBytes)
	require.Positive(t, data.Current.PeakConnections)
	require.Less(t, data.Current.Samples, data.Current.Expected)
	require.Zero(t, data.Previous.Expected)
	require.Zero(t, data.Previous.Requests)

	// A warning is informational. Marking it read must not change moderation.
	_, err = db.Exec(t.Context(), `UPDATE admin_server_samples SET minute=minute+interval '59 minutes'`)
	require.NoError(t, err)
	warning := caseAlerts(a, "")["server"]
	require.Equal(t, "server:errors", warning.Receipt.Key)
	require.EqualValues(t, 12, warning.Count)
	a.POST(alertsURL + "/read").WithJSON(&warning.Receipt).Expect().Status(204)
	require.True(t, caseAlerts(a, "")["server"].Read)
	require.False(t, caseAlerts(b, "")["server"].Read)

	// Muting infrastructure alerts is per administrator. Disabled alerts cannot be acknowledged.
	prefs := readAlerts(b).Settings
	prefs.Disk = false
	b.PUT(alertsURL + "/preferences").WithJSON(&prefs).Expect().Status(204)
	require.NotContains(t, caseAlerts(b, ""), "server")
	b.POST(alertsURL + "/read").WithJSON(&warning.Receipt).Expect().Status(409)
	require.True(t, caseAlerts(a, "")["server"].Read)
	prefs = readAlerts(b).Settings
	require.False(t, prefs.Disk)
	prefs.Disk = true
	b.PUT(alertsURL + "/preferences").WithJSON(&prefs).Expect().Status(204)
	require.Equal(t, warning.Receipt, caseAlerts(b, "")["server"].Receipt)
	require.Equal(t, "observe", string(policy(a).Mode))

	// Two samples of the same warning constitute a single incident.
	emit()
	emit()
	var total int
	require.NoError(t, db.QueryRow(t.Context(), "SELECT count(*) FROM admin_monitor_incidents WHERE kind='errors' AND resolved_at IS NULL").Scan(&total))
	require.Equal(t, 1, total)
	require.NoError(t, db.QueryRow(t.Context(), "SELECT count(*) FROM admin_storage_daily WHERE relation_name='analytics_visit_batches'").Scan(&total))
	require.Positive(t, total)
	_, err = db.Exec(t.Context(), "UPDATE admin_server_samples SET minute=minute-interval '10 minutes'")
	require.NoError(t, err)
	emit()
	require.NoError(t, db.QueryRow(t.Context(), "SELECT count(*) FROM admin_monitor_incidents WHERE kind IN ('errors','heartbeat') AND resolved_at IS NOT NULL").Scan(&total))
	require.Equal(t, 2, total)
}

// Freeze now() in a transaction so the minute boundaries are deterministic.
func TestAdminServerWarningThresholds(t *testing.T) {
	ctx := t.Context()
	tx, err := accountDB(t).Begin(ctx)
	require.NoError(t, err)
	defer tx.Rollback(ctx)
	check := func(expected ...string) {
		var got []string
		require.NoError(t, tx.QueryRow(ctx, "SELECT ARRAY(SELECT kind FROM admin_server_warnings ORDER BY kind)").Scan(&got))
		require.ElementsMatch(t, expected, got)
	}
	execute := func(sql string) {
		_, err := tx.Exec(ctx, sql)
		require.NoError(t, err)
	}
	check()
	execute(`INSERT INTO admin_server_samples
 (minute,observed_at,requests,errors,histogram,cpu,memory_bytes,memory_total,
 process_only,connections,max_connections,db_latency_ms,database_bytes)
 SELECT date_trunc('minute',now(),'UTC')-i*interval '1 minute',now(),0,0,'{}',90,90,100,
 false,9,10,1000,1 FROM generate_series(1,3) i`)
	check("cpu", "db", "ram", "slow")
	execute(`UPDATE admin_server_samples SET process_only=true,memory_total=0,
 connections=8,db_latency_ms=999`)
	check()
	execute("UPDATE admin_server_samples SET observed_at=now()-interval '181 seconds'")
	check("heartbeat")
}
