// SPDX-License-Identifier: MIT

package admin

import (
	"context"
	"fmt"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

type SiteAnnouncement struct {
	ID, Revision           int
	Title, Body, Placement string
	Audience               []string
	StartsAt, EndsAt       time.Time
	Published              bool
	Views, Dismissals      int
}

func (item SiteAnnouncement) valid() bool {
	if item.ID < 0 || item.Revision < 0 || (item.ID == 0) != (item.Revision == 0) ||
		!validNote(item.Title) || utf8.RuneCountInString(item.Title) > 120 || !validNote(item.Body) ||
		(item.Placement != "home" && item.Placement != "global") ||
		item.StartsAt.IsZero() || !item.EndsAt.After(item.StartsAt) || len(item.Audience) == 0 {
		return false
	}
	seen := map[string]bool{}
	for _, role := range item.Audience {
		if seen[role] {
			return false
		}
		switch role {
		case "guest", "member", "moderator", "rude", "superAdmin":
			seen[role] = true
		default:
			return false
		}
	}
	return true
}

func (s *Store) SaveSiteAnnouncement(ctx context.Context, session Session, item SiteAnnouncement, password string) error {
	verified := item.Published || password != ""
	return s.siteWrite(ctx, session, password, verified, func(tx pgx.Tx) error {
		// A caller cannot turn a published notice into an unverified draft.
		// Match the revision used by the UPDATE below so a racing edit conflicts.
		if !verified && item.ID != 0 {
			var public bool
			if err := tx.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM site_announcements WHERE id=$1 AND revision=$2 AND published)", item.ID, item.Revision).Scan(&public); err != nil {
				return err
			}
			if public {
				return ErrPassword
			}
		}
		item.Title = strings.TrimSpace(item.Title)
		item.Body = strings.TrimSpace(item.Body)
		item.StartsAt = item.StartsAt.Truncate(time.Microsecond)
		item.EndsAt = item.EndsAt.Truncate(time.Microsecond)
		if !item.valid() || (item.Published && !item.EndsAt.After(time.Now())) {
			return ErrInvalid
		}
		args := []any{item.Title, item.Body, item.Placement, item.Audience, item.StartsAt, item.EndsAt, item.Published}
		if item.ID == 0 {
			if err := tx.QueryRow(ctx, `INSERT INTO site_announcements
                (title,body,placement,audience,starts_at,ends_at,published)
                VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`, args...).Scan(&item.ID); err != nil {
				return err
			}
		} else {
			tag, err := tx.Exec(ctx, `UPDATE site_announcements SET title=$1,body=$2,placement=$3,
                audience=$4,starts_at=$5,ends_at=$6,published=$7,revision=revision+1,
                updated_at=statement_timestamp() WHERE id=$8 AND revision=$9`, append(args, item.ID, item.Revision)...)
			if err := changed(tag.RowsAffected(), err); err != nil {
				return err
			}
		}
		state := "Черновик"
		if item.Published {
			state = "Публикация"
		}
		detail := fmt.Sprintf("%s · %s · версия %d · %s", state, item.Title, item.Revision+1, strings.Join(item.Audience, ", "))
		_, err := tx.Exec(ctx, `INSERT INTO site_audit(actor_id,action,entity_id,detail)
            VALUES($1,'site_announcement',$2,$3)`, session.UserID, item.ID, detail)
		return err
	})
}

func (s *Store) AdminSiteAnnouncements(ctx context.Context, session Session, page, size int) (out []SiteAnnouncement, total int, err error) {
	err = s.transaction(ctx, session, read, true, func(tx pgx.Tx, _ string) error {
		if e := tx.QueryRow(ctx, "SELECT count(*) FROM site_announcements").Scan(&total); e != nil {
			return e
		}
		rows, e := tx.Query(ctx, `WITH page AS (
            SELECT * FROM site_announcements ORDER BY updated_at DESC,id DESC LIMIT $1 OFFSET $2
        ) SELECT a.id,a.revision,a.title,a.body,a.placement,a.audience,a.starts_at,a.ends_at,a.published,
            stats.views,stats.dismissals
        FROM page a CROSS JOIN LATERAL (
            SELECT count(*) AS views,count(*) FILTER (WHERE dismissed) AS dismissals
            FROM site_announcement_events WHERE announcement_id=a.id
        ) stats ORDER BY a.updated_at DESC,a.id DESC`, size, (page-1)*size)
		if e != nil {
			return e
		}
		out, e = pgx.CollectRows(rows, pgx.RowToStructByPos[SiteAnnouncement])
		return e
	})
	return
}

// The optional cookie middleware supplies only validated sessions. Re-read
// a signed-in viewer's current role and never accept a role from the request.
func (s *Store) announcementViewer(ctx context.Context, session Session, mode access, fn func(pgx.Tx, string) error) error {
	if s == nil {
		return ErrForbidden
	}
	if session.UserID != 0 {
		return s.transaction(ctx, session, mode, false, fn)
	}
	return pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error { return fn(tx, "guest") })
}

const visibleAnnouncement = `published AND starts_at<=statement_timestamp() AND ends_at>statement_timestamp()
    AND $1::text=ANY(audience)`

func (s *Store) VisibleSiteAnnouncements(ctx context.Context, session Session, home bool) (out []SiteAnnouncement, err error) {
	err = s.announcementViewer(ctx, session, read, func(tx pgx.Tx, role string) error {
		rows, e := tx.Query(ctx, `SELECT id,revision,title,body,placement,ends_at FROM site_announcements
            WHERE `+visibleAnnouncement+` AND (placement='global' OR $2::boolean)
            ORDER BY placement,starts_at DESC,id DESC`, role, home)
		if e != nil {
			return e
		}
		out, e = pgx.CollectRows(rows, func(row pgx.CollectableRow) (SiteAnnouncement, error) {
			var item SiteAnnouncement
			e := row.Scan(&item.ID, &item.Revision, &item.Title, &item.Body, &item.Placement, &item.EndsAt)
			return item, e
		})
		return e
	})
	return
}

func (s *Store) TrackSiteAnnouncement(ctx context.Context, session Session, id, revision int, visitor uuid.UUID, dismiss bool) error {
	if visitor.Version() != 4 || visitor.Variant() != uuid.RFC4122 {
		return ErrInvalid
	}
	return s.announcementViewer(ctx, session, writeReport, func(tx pgx.Tx, role string) error {
		// A dismissal is also a view. Concurrent tabs and out-of-order events
		// can only upgrade an existing view, never undo a dismissal.
		_, err := tx.Exec(ctx, `INSERT INTO site_announcement_events(announcement_id,revision,visitor_id,dismissed)
            SELECT id,revision,$4,$5 FROM site_announcements
            WHERE `+visibleAnnouncement+` AND id=$2 AND revision=$3 FOR SHARE
            ON CONFLICT (announcement_id,revision,visitor_id) DO UPDATE SET dismissed=true
            WHERE excluded.dismissed AND NOT site_announcement_events.dismissed`, role, id, revision, visitor, dismiss)
		return err
	})
}
