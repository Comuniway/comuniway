// SPDX-License-Identifier: MIT

package admin

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"log"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// The production process never starts this worker. systemd owns storage and
// retention. A failed write rolls back the cursor, never the source event.
func StartJournal(pool *pgxpool.Pool, w io.Writer) func() {
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() {
		defer close(done)
		timer := time.NewTimer(0)
		defer timer.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-timer.C:
				batch, stop := context.WithTimeout(ctx, 10*time.Second)
				n, e := FlushJournal(batch, pool, w, 64)
				stop()
				delay := 2 * time.Second
				if e != nil && ctx.Err() == nil {
					log.Printf("security journal pending (%T)", e)
					delay = 15 * time.Second
				} else if n == 64 {
					delay = 50 * time.Millisecond
				}
				timer.Reset(delay)
			}
		}
	}()
	return func() { cancel(); <-done }
}

// Committing one link at a time bounds retries after interruption. Locking
// a single cursor also serializes overlapping processes during a release.
func FlushJournal(ctx context.Context, pool *pgxpool.Pool, w io.Writer, limit int) (int, error) {
	for i := 0; i < limit; i++ {
		empty := false
		err := pgx.BeginFunc(ctx, pool, func(tx pgx.Tx) error {
			var id, seq int64
			var previous []byte
			var payload string
			if e := tx.QueryRow(ctx, "SELECT seq,digest FROM security_journal_head WHERE singleton FOR UPDATE").Scan(&seq, &previous); e != nil {
				return e
			}
			e := tx.QueryRow(ctx, `SELECT event_id,payload FROM security_journal WHERE seq IS NULL ORDER BY event_id LIMIT 1 FOR UPDATE`).Scan(&id, &payload)
			if errors.Is(e, pgx.ErrNoRows) {
				empty = true
				return nil
			}
			if e != nil {
				return e
			}
			seq++
			h := sha256.New()
			h.Write(previous)
			fmt.Fprintf(h, "%d:%s", seq, payload)
			digest := h.Sum(nil)
			if _, e = tx.Exec(ctx, `UPDATE security_journal SET seq=$2,previous=$3,digest=$4,emitted_at=clock_timestamp() WHERE event_id=$1`, id, seq, previous, digest); e != nil {
				return e
			}
			if _, e = tx.Exec(ctx, `UPDATE security_journal_head SET seq=$1,digest=$2 WHERE singleton`, seq, digest); e != nil {
				return e
			}
			line := fmt.Sprintf("CW_SECURITY_V1 %d %x %x %s\n", seq, previous, digest, base64.RawURLEncoding.EncodeToString([]byte(payload)))
			n, e := io.WriteString(w, line)
			if e == nil && n != len(line) {
				return io.ErrShortWrite
			}
			return e
		})
		if err != nil || empty {
			return i, err
		}
	}
	return limit, nil
}

type Integrity struct {
	Archived, Pending, Problems int64
	Head                        string
	CheckedAt                   time.Time
}

// A single PostgreSQL snapshot covers both the queued rows and the live
// event table. The operator can compare the returned cursor to journalctl.
const verifyJournalSQL = `WITH links AS (
 SELECT j.*,lag(digest,1,decode(repeat('00',32),'hex')) OVER (ORDER BY seq) AS expected,
   row_number() OVER (ORDER BY seq) AS position
 FROM security_journal j
), summary AS (
 SELECT count(*) FILTER(WHERE seq IS NOT NULL) AS archived,
  count(*) FILTER(WHERE j.event_id IS NOT NULL AND seq IS NULL) AS pending,
  count(*) FILTER(WHERE e.id IS NULL OR j.event_id IS NULL OR security_payload(e) IS DISTINCT FROM j.payload
    OR (seq IS NOT NULL AND (seq<>position OR j.previous<>expected
      OR digest<>sha256(j.previous || convert_to(seq::text || ':' || payload,'UTF8'))))) AS problems
 FROM links j FULL JOIN security_events e ON j.event_id=e.id
)
SELECT archived,pending,problems +
 CASE WHEN h.seq IS DISTINCT FROM archived OR h.digest IS DISTINCT FROM
   coalesce((SELECT digest FROM security_journal WHERE seq IS NOT NULL ORDER BY seq DESC LIMIT 1),decode(repeat('00',32),'hex'))
 THEN 1 ELSE 0 END, coalesce(encode(h.digest,'hex'),''),statement_timestamp()
FROM summary LEFT JOIN security_journal_head h ON h.singleton`

func VerifyJournal(ctx context.Context, tx pgx.Tx) (v Integrity, err error) {
	err = tx.QueryRow(ctx, verifyJournalSQL).Scan(&v.Archived, &v.Pending, &v.Problems, &v.Head, &v.CheckedAt)
	return
}
