// SPDX-License-Identifier: MIT

package admin

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5"
)

type JournalCheck struct {
	ID             int64
	CheckedAt      time.Time
	Status         string
	Through, After int64
	Head           string
	Repeats        int64
}

type JournalHistory struct {
	Checks                     []JournalCheck
	Latest                     JournalCheck
	Integrity                  Integrity
	Total                      int
	Confirmed, Outstanding     int64
	Consistent, ReviewRequired bool
}

const checksSQL = `SELECT id,checked_at,status,expected_seq,after_seq,encode(expected_digest,'hex'),repeats
 FROM security_journal_checks ORDER BY id DESC`

// Read the DB head and all receipts from the same repeatable-read snapshot.
// Only independently verified, undisputed prefixes count as confirmed.
func (s *Store) JournalHistory(ctx context.Context, session Session, page int) (out JournalHistory, err error) {
	if page < 1 || page > 1000000 {
		return out, ErrInvalid
	}
	err = s.transaction(ctx, session, read, true, func(tx pgx.Tx, _ string) error {
		var e error
		out.Integrity, e = VerifyJournal(ctx, tx)
		if e != nil {
			return e
		}
		var anchorOK bool
		var disputedThrough int64
		e = tx.QueryRow(ctx, `SELECT count(*),
    coalesce((SELECT max(expected_seq) FROM security_journal_anchors),0),
    coalesce(max(c.expected_seq) FILTER(WHERE c.status='mismatch'),0),
    coalesce(bool_and(coalesce(j.digest=c.expected_digest AND j.emitted_at IS NOT NULL,false)) FILTER(WHERE c.status='verified'),true)
    FROM security_journal_checks c LEFT JOIN security_journal j ON c.expected_seq=j.seq`).Scan(
			&out.Total, &out.Confirmed, &disputedThrough, &anchorOK)
		if e != nil {
			return e
		}
		out.Consistent = anchorOK && out.Integrity.Problems == 0
		if !out.Consistent {
			out.Confirmed = 0
		}
		out.ReviewRequired = disputedThrough > out.Confirmed
		out.Outstanding = max(int64(0), out.Integrity.Pending+out.Integrity.Archived-out.Confirmed)
		out.Checks, e = operationRows[JournalCheck](ctx, tx, checksSQL+` LIMIT 25 OFFSET $1`, (page-1)*25)
		if e != nil || out.Total == 0 {
			return e
		}
		if page == 1 {
			out.Latest = out.Checks[0]
			return nil
		}
		latest, e := operationRows[JournalCheck](ctx, tx, checksSQL+` LIMIT 1`)
		if e == nil {
			out.Latest = latest[0]
		}
		return e
	})
	return
}
