// SPDX-License-Identifier: MIT

package admin

import (
	"context"
	"errors"
	"strings"

	"github.com/comuniway/comuniway/backend/internal/repository/sqlc/db"
	"github.com/jackc/pgx/v5"
)

type AlertPage struct {
	Settings      db.AdminAlertSetting
	Items         []db.AlertFeedRow
	Total, Unread int
}

func (s *Store) alertQuery(ctx context.Context, q *db.Queries, actor int32) (db.AdminAlertSetting, db.AlertFeedParams, error) {
	p, err := q.AlertPreferences(ctx, actor)
	if errors.Is(err, pgx.ErrNoRows) {
		p = db.AdminAlertSetting{ActorID: actor, Urgent: true, Appeal: true, Assignment: true, Overdue: true, Spike: true, Disk: true}
	} else if err != nil {
		return p, db.AlertFeedParams{}, err
	}
	// The existing infrastructure preference controls both disk and server alerts.
	query := db.AlertFeedParams{ActorID: actor, Enabled: []string{"staff"}}
	for kind, on := range map[string]bool{"urgent": p.Urgent, "appeal": p.Appeal, "assignment": p.Assignment, "overdue": p.Overdue, "spike": p.Spike, "disk": p.Disk, "server": p.Disk} {
		if on {
			query.Enabled = append(query.Enabled, kind)
		}
	}
	if p.Disk && s.files != nil {
		if total, free, e := s.files.Capacity(); e == nil && total > 0 && free >= 0 && free <= total {
			query.UsedPercent = int32(float64(total-free) * 100 / float64(total))
		}
	}
	return p, query, nil
}

func (s *Store) Alerts(ctx context.Context, session Session, page, size int) (out AlertPage, err error) {
	err = s.authorized(ctx, session, read, func(q *db.Queries) error {
		prefs, query, e := s.alertQuery(ctx, q, int32(session.UserID))
		if e != nil {
			return e
		}
		out.Settings = prefs
		if len(query.Enabled) == 0 {
			return nil
		}
		query.PageSize = int32(size)
		query.PageOffset = int32((page - 1) * size)
		rows, e := q.AlertFeed(ctx, query)
		if e != nil {
			return e
		}
		out.Items = rows
		if len(rows) == 0 && page > 1 {
			query.PageSize, query.PageOffset = 1, 0
			rows, e = q.AlertFeed(ctx, query)
			if e != nil {
				return e
			}
		}
		if len(rows) > 0 {
			out.Total = int(rows[0].Total)
			out.Unread = int(rows[0].UnreadCount)
		}
		return nil
	})
	return
}

func (s *Store) ReadAlert(ctx context.Context, session Session, key, version string) error {
	return s.authorized(ctx, session, writeReport, func(q *db.Queries) error {
		if strings.ContainsRune(key, 0) || strings.ContainsRune(version, 0) {
			return ErrInvalid
		}
		actor := int32(session.UserID)
		_, query, err := s.alertQuery(ctx, q, actor)
		if err != nil {
			return err
		}
		query.ExactKey = key
		query.PageSize = 1
		rows, err := q.AlertFeed(ctx, query)
		if err != nil {
			return err
		}
		if len(rows) != 1 || rows[0].Version != version {
			return ErrConflict
		}
		return q.AlertMarkRead(ctx, db.AlertMarkReadParams{ActorID: actor, AlertKey: key, Version: version})
	})
}

func (s *Store) ConfigureAlerts(ctx context.Context, session Session, p db.AdminAlertSetting) error {
	return s.authorized(ctx, session, writeReport, func(q *db.Queries) error {
		actor := int32(session.UserID)
		if p.Revision == 0 {
			return changed(q.AlertCreatePreferences(ctx, db.AlertCreatePreferencesParams{ActorID: actor, Urgent: p.Urgent, Appeal: p.Appeal, Assignment: p.Assignment, Overdue: p.Overdue, Spike: p.Spike, Disk: p.Disk}))
		}
		return changed(q.AlertUpdatePreferences(ctx, db.AlertUpdatePreferencesParams{ActorID: actor, Urgent: p.Urgent, Appeal: p.Appeal, Assignment: p.Assignment, Overdue: p.Overdue, Spike: p.Spike, Disk: p.Disk, Revision: p.Revision}))
	})
}
