// SPDX-License-Identifier: MIT

package admin

import (
	"context"
	"time"

	"github.com/comuniway/comuniway/backend/internal/repository/sqlc/db"
	"github.com/jackc/pgx/v5"
)

// Samples / Expected is the proportion of monitored minutes with a successful
// application-to-PostgreSQL heartbeat. It does not measure internet reachability.
type ServerPoint struct {
	Requests, Errors, P95MS, Samples, Expected int64
	CPUPercent, PeakCPUPercent                 *float64
	PeakMemoryBytes, PeakConnections           int64
}

type ServerStats struct {
	Since, LastSeen                              *time.Time
	DatabaseBytes, MemoryBytes, MemoryTotalBytes int64
	Connections, MaxConnections, DBLatencyMS     int64
	CPUPercent                                   *float64
	ProcessOnly                                  bool
	Current, Previous                            ServerPoint
	Series, Comparison                           []ServerPoint
}

// The upper bounds are also the persistent bin order. Calculate p95 from the
// combined distribution, never from an average of per-minute percentiles.
var latencyMS = [...]int64{1, 2, 3, 4, 5, 7, 10, 15, 20, 25, 30, 40, 50, 60, 75, 90, 100, 125, 150, 175, 200, 250, 300, 400, 500, 600, 750, 900, 1000, 1250, 1500, 2000, 3000, 4000, 5000, 7500, 10000, 15000, 30000, 60000, 120000}

type serverAggregate struct {
	ServerPoint
	cpuSum    float64
	cpuCount  int64
	histogram [len(latencyMS)]int64
}

// Omit the zero suffix when persisting a minute. A quiet server only needs
// an empty SQL array instead of an entire histogram for every heartbeat.
func (a *serverAggregate) bins() []int64 {
	n := len(a.histogram)
	for n > 0 && a.histogram[n-1] == 0 {
		n--
	}
	return a.histogram[:n]
}

func (a *serverAggregate) add(v *serverAggregate) {
	a.Samples += v.Samples
	a.Requests += v.Requests
	a.Errors += v.Errors
	a.cpuSum += v.cpuSum
	a.cpuCount += v.cpuCount
	if v.PeakCPUPercent != nil && (a.PeakCPUPercent == nil || *v.PeakCPUPercent > *a.PeakCPUPercent) {
		a.PeakCPUPercent = v.PeakCPUPercent
	}
	a.PeakMemoryBytes = max(a.PeakMemoryBytes, v.PeakMemoryBytes)
	a.PeakConnections = max(a.PeakConnections, v.PeakConnections)
	for i, n := range v.histogram {
		a.histogram[i] += n
	}
}

func (a *serverAggregate) point(expected int64) ServerPoint {
	p := a.ServerPoint
	p.Expected = expected
	if a.cpuCount > 0 {
		mean := a.cpuSum / float64(a.cpuCount)
		p.CPUPercent = &mean
	}
	if a.Requests > 0 {
		rank := a.Requests - a.Requests/20
		for i, n := range a.histogram {
			rank -= n
			if rank <= 0 {
				p.P95MS = latencyMS[i]
				break
			}
		}
	}
	return p
}

// Both dashboard windows begin at UTC midnight. The last, partial hour
// must use minute samples so the comparison stops at the same time of day.
const serverSeriesSQL = `WITH windows AS (
    SELECT false AS previous,$1::timestamptz AS lo,$2::timestamptz AS hi
    UNION ALL SELECT true,$3,$4
)
SELECT w.previous,h.start_at,h.samples,h.requests,h.errors,h.histogram,
       h.cpu_sum,h.cpu_samples,h.peak_cpu,h.peak_memory,h.peak_connections
FROM windows w JOIN admin_server_hours h ON h.start_at>=w.lo
    AND h.start_at<date_trunc('hour',w.hi,'UTC')
UNION ALL
SELECT w.previous,m.minute,1,m.requests,m.errors,m.histogram,
       coalesce(m.cpu,0), (m.cpu IS NOT NULL)::int,m.cpu,m.memory_bytes,m.connections
FROM windows w JOIN admin_server_samples m ON m.minute>=date_trunc('hour',w.hi,'UTC')
    AND m.minute<w.hi`

func loadServerStats(ctx context.Context, tx pgx.Tx, window db.DashboardTrendParams) (out ServerStats, err error) {
	step := time.Duration(window.BucketSeconds) * time.Second
	size := int(window.EndTime.Time.Sub(window.CurrentStart.Time)/step) + 1
	out.Series, out.Comparison = make([]ServerPoint, size), make([]ServerPoint, size)
	err = tx.QueryRow(ctx, `SELECT (SELECT min(minute) FROM admin_server_samples), observed_at,
        database_bytes,memory_bytes,memory_total,cpu,process_only,connections,max_connections,db_latency_ms
        FROM admin_server_samples ORDER BY minute DESC LIMIT 1`).Scan(&out.Since, &out.LastSeen, &out.DatabaseBytes, &out.MemoryBytes, &out.MemoryTotalBytes, &out.CPUPercent, &out.ProcessOnly, &out.Connections, &out.MaxConnections, &out.DBLatencyMS)
	if err == pgx.ErrNoRows {
		return out, nil
	}
	if err != nil {
		return out, err
	}

	starts := [2]time.Time{window.CurrentStart.Time, window.PreviousStart.Time}
	ends := [2]time.Time{window.EndTime.Time.Truncate(time.Minute), window.PreviousEnd.Time.Truncate(time.Minute)}
	points := [2][]serverAggregate{make([]serverAggregate, size), make([]serverAggregate, size)}
	rows, err := tx.Query(ctx, serverSeriesSQL, starts[0], ends[0], starts[1], ends[1])
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		var v serverAggregate
		var prev bool
		var at time.Time
		var bins []int64
		if err = rows.Scan(&prev, &at, &v.Samples, &v.Requests, &v.Errors, &bins, &v.cpuSum, &v.cpuCount, &v.PeakCPUPercent, &v.PeakMemoryBytes, &v.PeakConnections); err != nil {
			return out, err
		}
		copy(v.histogram[:], bins)
		period := 0
		if prev {
			period = 1
		}
		points[period][at.Sub(starts[period])/step].add(&v)
	}
	if err = rows.Err(); err != nil {
		return out, err
	}
	for i, series := range [][]ServerPoint{out.Series, out.Comparison} {
		var total serverAggregate
		var expected int64
		for j := range series {
			start := starts[i].Add(time.Duration(j) * step)
			end := start.Add(step)
			if end.After(ends[i]) {
				end = ends[i]
			}
			if start.Before(*out.Since) {
				start = *out.Since
			}
			minutes := max(int64(0), int64(end.Sub(start)/time.Minute))
			series[j] = points[i][j].point(minutes)
			expected += minutes
			total.add(&points[i][j])
		}
		if i == 0 {
			out.Current = total.point(expected)
		} else {
			out.Previous = total.point(expected)
		}
	}
	return out, nil
}
