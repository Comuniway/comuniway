// SPDX-License-Identifier: MIT

package admin

import (
	"context"
	"time"

	"github.com/comuniway/comuniway/backend/internal/lib/buildinfo"
	"github.com/comuniway/comuniway/backend/internal/repository/migrations"
	"github.com/jackc/pgx/v5"
)

// Reuse the very same thresholds as the alert inbox. A gap in recorded
// samples says nothing about which of the network, process or DB was down.
const monitorIncidentsSQL = `WITH warnings AS MATERIALIZED (
    SELECT kind FROM admin_server_warnings WHERE kind <> 'heartbeat'
), resolved AS (
    UPDATE admin_monitor_incidents i SET resolved_at=now()
    WHERE resolved_at IS NULL AND i.started_at <= now()
      AND NOT EXISTS (SELECT FROM warnings w WHERE w.kind=i.kind)
), gap AS (
    SELECT max(minute)+interval '1 minute' AS start_at
    FROM admin_server_samples WHERE minute < $1
)
INSERT INTO admin_monitor_incidents(kind,started_at,resolved_at)
SELECT kind,now(),NULL::timestamptz FROM warnings
UNION ALL SELECT 'heartbeat',start_at,$1::timestamptz FROM gap WHERE $1-start_at >= interval '3 minutes'
ON CONFLICT DO NOTHING`

const tableSizesSQL = `INSERT INTO admin_storage_daily(day,relation_name,total_bytes)
 SELECT $1,relname,pg_total_relation_size(oid) FROM pg_class
 WHERE relnamespace='public'::regnamespace AND relkind='r'
 ON CONFLICT DO NOTHING`

func (m *serverMonitor) observeOperations(ctx context.Context, minute time.Time) error {
	day := minute.UTC().Truncate(24 * time.Hour)
	logged := m.recordedRelease
	err := pgx.BeginFunc(ctx, m.pool, func(tx pgx.Tx) error {
		if !logged {
			// Store what the binary expects, not the database version it
			// happened to encounter. Otherwise an incompatible rollback could
			// later be shown as using the current schema.
			if revision := buildinfo.Revision(); revision != "" {
				if _, err := tx.Exec(ctx, `INSERT INTO admin_release_history(revision,core_version,admin_version,protection)
                   VALUES ($1,$2,$3,$4)`, revision, migrations.Core, migrations.Admin, migrations.Protection()); err != nil {
					return err
				}
			}
			logged = true
		}
		if !day.Equal(m.sampledDay) {
			if _, err := tx.Exec(ctx, tableSizesSQL, day); err != nil {
				return err
			}
		}
		_, err := tx.Exec(ctx, monitorIncidentsSQL, minute)
		return err
	})
	if err == nil {
		m.recordedRelease = logged
		m.sampledDay = day
	}
	return err
}
