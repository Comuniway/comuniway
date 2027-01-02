// SPDX-License-Identifier: MIT

package admin

import (
	"context"
	"errors"
	"io"
	"net/http"
	"time"

	"github.com/comuniway/comuniway/backend/internal/lib/ratelimit"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

// An attachment may be claimed exactly once. A failed or partial claim
// rolls back with the message. No URL or storage key ever comes from a form.
func bindSupportImages(ctx context.Context, tx pgx.Tx, actor, messageID int, ids []int) error {
	if len(ids) == 0 {
		return nil
	}
	if len(ids) > 3 {
		return ErrInvalid
	}
	result, err := tx.Exec(ctx, `UPDATE support_images SET message_id=$1
  WHERE id=ANY($2::int[]) AND owner_id=$3 AND message_id IS NULL`, messageID, ids, actor)
	if err != nil {
		return err
	}
	if int(result.RowsAffected()) != len(ids) {
		return ErrForbidden
	}
	return nil
}

func (s *Store) SaveSupportImage(ctx context.Context, session Session, data []byte) (id int, err error) {
	err = s.transaction(ctx, session, writeReport, false, func(tx pgx.Tx, _ string) error {
		if len(data) == 0 {
			return ErrInvalid
		}
		if len(data) > 5<<20 {
			return &http.MaxBytesError{Limit: 5 << 20}
		}
		// Serialize the quota decision per uploader, including across instances.
		if _, e := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(9135,$1::integer)`, session.UserID); e != nil {
			return e
		}
		var count int
		if e := tx.QueryRow(ctx, `SELECT count(*) FROM support_images WHERE owner_id=$1
   AND created_at>=statement_timestamp()-interval '1 hour'`, session.UserID).Scan(&count); e != nil {
			return e
		}
		if count >= 30 {
			return &ratelimit.Limited{RetryAfter: time.Hour}
		}
		var key uuid.UUID
		if e := tx.QueryRow(ctx, `INSERT INTO support_images(owner_id,byte_size) VALUES($1,$2) RETURNING id,storage_key`,
			session.UserID, len(data)).Scan(&id, &key); e != nil {
			return e
		}
		return s.files.WriteSupport(key, data)
	})
	return
}

func (s *Store) SupportImage(ctx context.Context, session Session, id int) (file io.ReadCloser, err error) {
	err = s.transaction(ctx, session, read, false, func(tx pgx.Tx, role string) error {
		var key uuid.UUID
		var personal bool
		e := tx.QueryRow(ctx, `SELECT storage_key,personal FROM (
     SELECT i.storage_key,t.id AS ticket_id,
       coalesce((i.message_id IS NULL AND i.owner_id=$2)
         OR (t.requester_id=$2 AND NOT m.private),false) AS personal
     FROM support_images i
     LEFT JOIN support_messages m ON m.id=i.message_id
     LEFT JOIN support_tickets t ON t.id=m.ticket_id
     WHERE i.id=$1
   ) image WHERE personal OR support_can_view($2,ticket_id)`, id, session.UserID).Scan(&key, &personal)
		if errors.Is(e, pgx.ErrNoRows) {
			return ErrForbidden
		}
		if e != nil {
			return e
		}
		// This endpoint is shared with forum members. Require an open panel
		// session only when access actually depends on a staff permission.
		if !personal {
			if e = requireWindow(PanelRequest(ctx, false), tx, session, role, false); e != nil {
				return e
			}
		}
		file, e = s.files.ReadSupport(key)
		return e
	})
	if err != nil && file != nil {
		_ = file.Close()
	}
	return
}
