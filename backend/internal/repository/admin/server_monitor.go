// SPDX-License-Identifier: MIT

package admin

import (
	"context"
	"log"
	"net/http"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/felixge/httpsnoop"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Only the process entrypoint starts this worker. No database access occurs
// on the HTTP path. A sampling failure must not stop serving the forum.
type serverMonitor struct {
	pool            *pgxpool.Pool
	resources       resourceSampler
	mu              sync.Mutex
	minutes         map[time.Time]*serverAggregate
	recordedRelease bool
	sampledDay      time.Time
}

func MonitorServer(pool *pgxpool.Pool, next http.Handler) (http.Handler, func()) {
	m := &serverMonitor{pool: pool, minutes: make(map[time.Time]*serverAggregate)}
	stop, done := make(chan struct{}), make(chan struct{})
	go func() {
		defer close(done)
		m.run(stop)
	}()
	return m.middleware(next), func() { close(stop); <-done }
}

func (m *serverMonitor) middleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !strings.HasPrefix(r.URL.Path, "/api/") {
			next.ServeHTTP(w, r)
			return
		}
		// Preserve the writer's optional interfaces, response and panic semantics.
		metrics := httpsnoop.Metrics{Code: http.StatusOK}
		completed := false
		defer func() {
			if !completed {
				metrics.Code = http.StatusInternalServerError
			}
			m.record(time.Now(), metrics.Code, metrics.Duration)
		}()
		metrics.CaptureMetrics(w, func(w http.ResponseWriter) { next.ServeHTTP(w, r) })
		completed = true
	})
}

func (m *serverMonitor) record(at time.Time, status int, elapsed time.Duration) {
	minute := at.UTC().Truncate(time.Minute)
	index, _ := slices.BinarySearch(latencyMS[:], int64((elapsed+time.Millisecond-1)/time.Millisecond))
	m.mu.Lock()
	defer m.mu.Unlock()
	v := m.minutes[minute]
	if v == nil {
		v = &serverAggregate{}
		m.minutes[minute] = v
	}
	v.Requests++
	if status >= 500 && status < 600 {
		v.Errors++
	}
	v.histogram[min(index, len(latencyMS)-1)]++
}

func (m *serverMonitor) run(stop <-chan struct{}) {
	m.resources.read()
	// Take an initial measurement even if startup is far from the next
	// minute boundary. The first minute is merged with its final sample.
	next := time.Now().UTC().Truncate(time.Minute).Add(time.Minute)
	timer := time.NewTimer(min(time.Second, time.Until(next)))
	defer timer.Stop()
	for {
		select {
		case <-stop:
			// Shutdown happens after the HTTP listener has drained.
			minute := time.Now().UTC().Truncate(time.Minute)
			if !minute.Before(next) {
				m.sample(minute.Add(-time.Minute))
			}
			m.sample(minute)
			return
		case <-timer.C:
			now := time.Now().UTC()
			minute := now.Truncate(time.Minute)
			if !now.Before(next) {
				minute = minute.Add(-time.Minute)
				next = minute.Add(2 * time.Minute)
			}
			m.sample(minute)
			timer.Reset(time.Until(next))
		}
	}
}

func (m *serverMonitor) sample(minute time.Time) {
	m.mu.Lock()
	v := m.minutes[minute]
	for at := range m.minutes {
		if !at.After(minute) {
			delete(m.minutes, at)
		}
	}
	m.mu.Unlock()
	if v == nil {
		v = &serverAggregate{}
	}
	ctx, cancel := context.WithTimeout(context.Background(), 4*time.Second)
	defer cancel()
	if err := m.write(ctx, minute, v); err != nil {
		// Never replay a missing heartbeat into a different minute.
		log.Printf("server monitoring: missing sample (%T)", err)
		return
	}
	// An unavailable diagnostics table must not roll back the heartbeat.
	if err := m.observeOperations(ctx, minute); err != nil {
		log.Printf("operations monitoring: missing observation (%T)", err)
	}
}

func (m *serverMonitor) write(ctx context.Context, minute time.Time, v *serverAggregate) error {
	usage := m.resources.read()
	var connections, limit, dbSize int64
	start := time.Now()
	err := m.pool.QueryRow(ctx, `SELECT sum(numbackends)::bigint, current_setting('max_connections')::bigint
        FROM pg_stat_database`).Scan(&connections, &limit)
	// Keep sub-millisecond round trips in the 1 ms bin even on coarse clocks.
	latency := max(1, (time.Since(start)+time.Millisecond-1)/time.Millisecond)
	if err != nil {
		return err
	}
	if err = m.pool.QueryRow(ctx, "SELECT pg_database_size(current_database())").Scan(&dbSize); err != nil {
		return err
	}
	return pgx.BeginFunc(ctx, m.pool, func(tx pgx.Tx) error {
		// Usually one insert per minute. Include a partial sample already
		// persisted by this process at startup or by an earlier deployment.
		var prior serverAggregate
		var bins []int64
		err := tx.QueryRow(ctx, `SELECT requests,errors,histogram FROM admin_server_samples WHERE minute=$1 FOR UPDATE`, minute).
			Scan(&prior.Requests, &prior.Errors, &bins)
		if err != nil && err != pgx.ErrNoRows {
			return err
		}
		copy(prior.histogram[:], bins)
		v.add(&prior)
		_, err = tx.Exec(ctx, `INSERT INTO admin_server_samples
            (minute,observed_at,requests,errors,histogram,cpu,memory_bytes,memory_total,
             process_only,connections,max_connections,db_latency_ms,database_bytes)
            VALUES ($1,now(),$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
            ON CONFLICT (minute) DO UPDATE SET observed_at=excluded.observed_at,
              requests=excluded.requests,errors=excluded.errors,histogram=excluded.histogram,
              cpu=excluded.cpu,memory_bytes=excluded.memory_bytes,memory_total=excluded.memory_total,
              process_only=excluded.process_only,connections=excluded.connections,max_connections=excluded.max_connections,
              db_latency_ms=excluded.db_latency_ms,database_bytes=excluded.database_bytes`,
			minute, v.Requests, v.Errors, v.bins(), usage.cpu, usage.memory, usage.total, usage.processOnly,
			connections, limit, int64(latency), dbSize)
		if err != nil {
			return err
		}
		_, err = tx.Exec(ctx, hourlyServerSQL, minute.Truncate(time.Hour))
		return err
	})
}

// At most sixty rows feed the rollup. Rebuilding the current hour also
// handles a late flush during a graceful process replacement.
const hourlyServerSQL = `WITH samples AS MATERIALIZED (
    SELECT * FROM admin_server_samples WHERE minute >= $1::timestamptz AND minute < $1::timestamptz+interval '1 hour'
)
INSERT INTO admin_server_hours
    (start_at,samples,requests,errors,histogram,cpu_sum,cpu_samples,peak_cpu,peak_memory,peak_connections)
SELECT $1::timestamptz,count(*),sum(requests),sum(errors),
    ARRAY(SELECT sum(bin)::bigint FROM samples s,unnest(s.histogram) WITH ORDINALITY AS h(bin,idx)
        GROUP BY idx ORDER BY idx),
    coalesce(sum(cpu),0),count(cpu),max(cpu),max(memory_bytes),max(connections)
FROM samples
ON CONFLICT (start_at) DO UPDATE SET samples=excluded.samples,requests=excluded.requests,
    errors=excluded.errors,histogram=excluded.histogram,cpu_sum=excluded.cpu_sum,cpu_samples=excluded.cpu_samples,
    peak_cpu=excluded.peak_cpu,peak_memory=excluded.peak_memory,peak_connections=excluded.peak_connections`
