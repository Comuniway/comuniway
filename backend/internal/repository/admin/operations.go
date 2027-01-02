// SPDX-License-Identifier: MIT

package admin

import (
	"context"
	"errors"
	"time"

	"github.com/comuniway/comuniway/backend/internal/repository/migrations"
	"github.com/jackc/pgx/v5"
)

type SchemaState struct {
	Expected int64
	Applied  *int64
	Dirty    bool
}
type ReleaseRecord struct {
	StartedAt   time.Time
	Revision    string
	Core, Admin int64
	Protection  int
}
type BackupCheck struct {
	StartedAt                  time.Time
	CompletedAt                *time.Time
	State                      string
	DBBytes, MediaBytes, Files int64
	CheckedAt                  *time.Time
	Restored                   *bool
}
type Incident struct {
	Kind       string
	StartedAt  time.Time
	ResolvedAt *time.Time
}
type TableUsage struct {
	Name                  string
	Bytes                 int64
	WeekBytes, MonthBytes *int64
}
type Operations struct {
	DBLatencyMS      int64
	At               time.Time
	Core, Admin      SchemaState
	HistoryAvailable bool
	Releases         []ReleaseRecord
	Backups          []BackupCheck
	LastBackup       *BackupCheck
	Incidents        []Incident
	TablesAt         *time.Time
	Tables           []TableUsage
}

func schemaState(ctx context.Context, tx pgx.Tx, table string, expected int64) (v SchemaState, err error) {
	v.Expected = expected
	var exists bool
	if err = tx.QueryRow(ctx, "SELECT to_regclass($1) IS NOT NULL", table).Scan(&exists); err != nil || !exists {
		return
	}
	err = tx.QueryRow(ctx, "SELECT version,dirty FROM "+pgx.Identifier{table}.Sanitize()+" LIMIT 1").Scan(&v.Applied, &v.Dirty)
	if errors.Is(err, pgx.ErrNoRows) {
		err = nil
	}
	return
}

func operationRows[T any](ctx context.Context, tx pgx.Tx, sql string, args ...any) ([]T, error) {
	rows, err := tx.Query(ctx, sql, args...)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[T])
}

// Keep diagnostics available when a deployment did not finish installing
// its new tables. Do not query optional history with an incompatible layout.
func (s *Store) Operations(ctx context.Context, session Session) (o Operations, err error) {
	err = s.transaction(ctx, session, read, true, func(tx pgx.Tx, _ string) error {
		var e error
		if o.Core, e = schemaState(ctx, tx, "schema_migrations", migrations.Core); e != nil {
			return e
		}
		if o.Admin, e = schemaState(ctx, tx, "admin_schema_migrations", migrations.Admin); e != nil {
			return e
		}
		// Time the diagnostic query itself, independently of dashboard requests.
		start := time.Now()
		if e = tx.QueryRow(ctx, `SELECT clock_timestamp(),to_regclass('admin_release_history') IS NOT NULL
       AND to_regclass('admin_backup_checks') IS NOT NULL
       AND to_regclass('admin_monitor_incidents') IS NOT NULL
       AND to_regclass('admin_storage_daily') IS NOT NULL`).Scan(&o.At, &o.HistoryAvailable); e != nil {
			return e
		}
		o.DBLatencyMS = max(1, (time.Since(start) + time.Millisecond - 1).Milliseconds())
		if o.Admin.Dirty || o.Core.Dirty || (o.Admin.Applied != nil && *o.Admin.Applied != o.Admin.Expected) || (o.Core.Applied != nil && *o.Core.Applied != o.Core.Expected) {
			o.HistoryAvailable = false
		}
		if !o.HistoryAvailable {
			return nil
		}
		if o.Releases, e = operationRows[ReleaseRecord](ctx, tx, `SELECT started_at,revision,core_version,admin_version,coalesce((to_jsonb(h)->>'protection')::integer,0) FROM admin_release_history h ORDER BY started_at DESC LIMIT 10`); e != nil {
			return e
		}
		const backup = `SELECT started_at,completed_at,state,db_bytes,media_bytes,files,checked_at,restored FROM admin_backup_checks`
		if o.Backups, e = operationRows[BackupCheck](ctx, tx, backup+" ORDER BY started_at DESC LIMIT 10"); e != nil {
			return e
		}
		last, e := operationRows[BackupCheck](ctx, tx, backup+" WHERE state='complete' ORDER BY completed_at DESC LIMIT 1")
		if e != nil {
			return e
		}
		if len(last) > 0 {
			o.LastBackup = &last[0]
		}
		if o.Incidents, e = operationRows[Incident](ctx, tx, `SELECT kind,started_at,resolved_at FROM admin_monitor_incidents
       ORDER BY (resolved_at IS NULL) DESC,started_at DESC,kind LIMIT 30`); e != nil {
			return e
		}
		if e = tx.QueryRow(ctx, "SELECT max(day)::timestamp AT TIME ZONE 'UTC' FROM admin_storage_daily").Scan(&o.TablesAt); e != nil {
			return e
		}
		o.Tables, e = operationRows[TableUsage](ctx, tx, `SELECT t.relation_name,t.total_bytes,w.total_bytes,m.total_bytes
       FROM admin_storage_daily t
       LEFT JOIN admin_storage_daily w ON w.day=t.day-7 AND w.relation_name=t.relation_name
       LEFT JOIN admin_storage_daily m ON m.day=t.day-30 AND m.relation_name=t.relation_name
       WHERE t.day=(SELECT max(day) FROM admin_storage_daily)
       ORDER BY t.relation_name IN ('analytics_visit_batches','analytics_session_rollups') DESC,t.total_bytes DESC,t.relation_name LIMIT 12`)
		return e
	})
	return
}
