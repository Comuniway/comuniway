// SPDX-License-Identifier: MIT

package e2e

import (
	"net/http"
	"testing"

	api "github.com/comuniway/comuniway/backend/internal/handler/generated"
	"github.com/comuniway/comuniway/backend/internal/repository/migrations"
	"github.com/stretchr/testify/require"
)

const operationsURL = "/api/admin/operations"

func TestAdminOperations(t *testing.T) {
	ctx := t.Context()
	guest := expectCreate(t, globalConfig.URL)
	guest.GET(operationsURL).Expect().Status(401).Header("Cache-Control").Contains("no-store")
	member, client := memberSession(t)
	client.GET(operationsURL).Expect().Status(403)
	setRole(t, member.ID, "moderator")
	client.GET(operationsURL).Expect().Status(403)
	owner, _, a := administrator(t)
	a.POST(operationsURL).Expect().Status(http.StatusMethodNotAllowed)
	read := func() api.AdminOperations {
		t.Helper()
		var data api.AdminOperations
		r := a.GET(operationsURL).Expect().Status(200)
		r.Header("Cache-Control").Contains("no-store")
		r.JSON().Object().Decode(&data)
		return data
	}
	initial := read()
	require.True(t, initial.HistoryAvailable)
	require.Positive(t, initial.DbLatencyMs)
	require.False(t, initial.LastBackup.Set)
	require.Equal(t, migrations.Admin, initial.Admin.Expected)
	require.Equal(t, migrations.Core, initial.Core.Expected)
	require.False(t, initial.Core.Applied.Set, "test setup executes SQL directly")
	require.False(t, initial.Admin.Applied.Set)

	pool := accountDB(t)
	// The E2E schema is initialized from SQL files, not a live migration DB.
	// Use temporary fixture rows and leave the rest of the suite unchanged.
	_, err := pool.Exec(ctx, `CREATE TABLE schema_migrations(version bigint NOT NULL,dirty boolean NOT NULL);
     CREATE TABLE admin_schema_migrations(LIKE schema_migrations);
     INSERT INTO admin_release_history(revision,core_version,admin_version) VALUES (repeat('f',40),20,20);
     INSERT INTO admin_backup_checks(id,started_at,completed_at,state,db_bytes,media_bytes,files,checked_at,restored)
     VALUES(uuidv7(),now()-interval '2 days',now()-interval '1 day','complete',2048,1024,2,now(),false);
     INSERT INTO admin_backup_checks(id,started_at,state)
     SELECT uuidv7(), now()-interval '1 minute'*i,'failed' FROM generate_series(1,11) i;
     INSERT INTO admin_storage_daily(day,relation_name,total_bytes)
     SELECT (now() AT TIME ZONE 'UTC')::date-i,'analytics_visit_batches',n FROM (VALUES (0,400),(7,200),(30,300)) x(i,n)
     ON CONFLICT(day,relation_name) DO UPDATE SET total_bytes=excluded.total_bytes;
     INSERT INTO admin_monitor_incidents(kind,started_at,resolved_at) VALUES('cpu',now()-interval '1 hour',now());`)
	require.NoError(t, err)
	defer func() {
		_, err := pool.Exec(ctx, `DROP TABLE schema_migrations,admin_schema_migrations;
    DELETE FROM admin_release_history WHERE revision=repeat('f',40);
    DELETE FROM admin_backup_checks;
    DELETE FROM admin_storage_daily WHERE relation_name='analytics_visit_batches';
    DELETE FROM admin_monitor_incidents WHERE kind='cpu'`)
		require.NoError(t, err)
	}()
	_, err = pool.Exec(ctx, "INSERT INTO schema_migrations VALUES ($1,false)", migrations.Core)
	require.NoError(t, err)
	_, err = pool.Exec(ctx, "INSERT INTO admin_schema_migrations VALUES ($1,false)", migrations.Admin)
	require.NoError(t, err)
	now := read()
	require.True(t, now.HistoryAvailable)
	require.Equal(t, migrations.Core, now.Core.Applied.Value)
	require.Equal(t, migrations.Admin, now.Admin.Applied.Value)
	require.NotEmpty(t, now.Releases)
	require.EqualValues(t, 20, now.Releases[0].Admin)
	require.Len(t, now.Backups, 10)
	require.Equal(t, "failed", string(now.Backups[0].State))
	require.True(t, now.LastBackup.Set)
	require.True(t, now.LastBackup.Value.Restored.Set)
	require.False(t, now.LastBackup.Value.Restored.Value)
	require.EqualValues(t, 2, now.LastBackup.Value.Files)
	require.NotEmpty(t, now.Incidents)
	var found bool
	for _, row := range now.Tables {
		if row.Name == "analytics_visit_batches" {
			found = true
			require.EqualValues(t, 400, row.Bytes)
			require.EqualValues(t, 200, row.WeekBytes.Value)
			require.EqualValues(t, 300, row.MonthBytes.Value)
		}
	}
	require.True(t, found)
	_, err = pool.Exec(ctx, "UPDATE admin_schema_migrations SET dirty=true")
	require.NoError(t, err)
	dirty := read()
	require.True(t, dirty.Admin.Dirty.Value)
	require.False(t, dirty.HistoryAvailable)
	require.Empty(t, dirty.Backups)
	_, err = pool.Exec(ctx, "UPDATE admin_schema_migrations SET dirty=false,version=version+1")
	require.NoError(t, err)
	require.False(t, read().HistoryAvailable)
	setRole(t, owner.ID, "member")
	a.GET(operationsURL).Expect().Status(403)
}

func TestAdminOutOfOrderSessions(t *testing.T) {
	pool := accountDB(t)
	tx, err := pool.Begin(t.Context())
	require.NoError(t, err)
	defer tx.Rollback(t.Context())
	var source string
	var count, ms int64
	err = tx.QueryRow(t.Context(), `WITH ids AS (SELECT uuidv7() v,uuidv7() s), written AS (
 INSERT INTO analytics_visit_batches
  (client_batch_id,active_duration_ms,visible_duration_ms,is_mobile,batch_start_at,batch_end_at,
   visitor_id,session_id,device,source)
 SELECT uuidv7(),1000,1000,false,now()-interval '1 minute'*n,now()-interval '1 minute'*n+interval '1 second',
    v,s,'desktop',src FROM ids, (VALUES(1,'direct'),(2,'referral'),(2,'social')) z(n,src)
 RETURNING id)
 SELECT min(id) FROM written`).Scan(&count)
	require.NoError(t, err)
	err = tx.QueryRow(t.Context(), `SELECT e.source,r.active_ms FROM analytics_session_entries e
 JOIN analytics_session_rollups r USING(session_id) WHERE e.session_id=(SELECT session_id FROM analytics_visit_batches WHERE id=$1)`, count).Scan(&source, &ms)
	require.NoError(t, err)
	require.Equal(t, "referral", source)
	require.EqualValues(t, 3000, ms)
}
