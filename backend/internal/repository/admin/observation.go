// SPDX-License-Identifier: MIT

package admin

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/comuniway/comuniway/backend/internal/repository/sqlc/db"
)

func loadPolicy(ctx context.Context, q *db.Queries) (Policy, error) {
	row, err := q.AdminPolicy(ctx)
	if err != nil {
		return Policy{}, err
	}
	var p Policy
	if row.Settings == nil {
		p = defaultPolicy()
	} else if err = json.Unmarshal(row.Settings, &p); err != nil || !p.valid() {
		return Policy{}, errors.New("invalid observation settings")
	}
	p.Version = row.Version
	return p, nil
}

func (s *Store) Policy(ctx context.Context, session Session) (p Policy, err error) {
	err = s.globalPermission(ctx, session, read, "filters", func(q *db.Queries) error {
		var e error
		p, e = loadPolicy(ctx, q)
		return e
	})
	return
}

func (s *Store) SavePolicy(ctx context.Context, session Session, p Policy) error {
	return s.globalPermission(ctx, session, writeReport, "filters", func(q *db.Queries) error {
		if !p.valid() {
			return ErrInvalid
		}
		settings, err := json.Marshal(p)
		if err != nil {
			return err
		}
		if err = changed(q.AdminSavePolicy(ctx, db.AdminSavePolicyParams{Version: p.Version, Settings: settings})); err != nil {
			return err
		}
		active := 0
		for _, r := range p.Rules {
			if r.Enabled {
				active++
			}
		}
		_, err = q.AdminRecordEvent(ctx, db.AdminRecordEventParams{
			ActorID: int32(session.UserID), Subject: "settings", Action: "configure",
			TargetID: pgtype.Int4{Int32: p.Version + 1, Valid: true}, Label: "Правила наблюдения",
			Note: fmt.Sprintf("Активных правил %d из %d. Фраз %d, запрещённых доменов %d, доверенных %d.", active, len(p.Rules), len(p.Phrases), len(p.BlockedDomains), len(p.TrustedDomains)),
		})
		return err
	})
}

// Observe runs after a successful write, outside its transaction. The only
// possible write here is an idempotent signal. A timeout or bad policy
// cannot change the response, visibility or account state.
func (s *Store) Observe(ctx context.Context, kind string, id, reporter int) {
	if s == nil {
		return
	}
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 750*time.Millisecond)
	defer cancel()
	if err := observe(ctx, db.New(s.pool), kind, int32(id), int32(reporter)); err != nil && !errors.Is(err, pgx.ErrNoRows) {
		log.Printf("observation unavailable (%s): %T", kind, err)
	}
}

func observe(ctx context.Context, q *db.Queries, kind string, id, reporter int32) error {
	p, err := loadPolicy(ctx, q)
	if err != nil {
		return err
	}
	params := db.AdminObserveParams{PolicyVersion: p.Version, Kind: kind, SubjectID: id}
	var matches []Match
	if reporter > 0 {
		rule := p.rule("reportsHour")
		if !rule.Enabled {
			return nil
		}
		target := db.AdminReportObservationParams{Reporter: reporter}
		switch kind {
		case "post":
			target.PostID = id
		case "comment":
			target.CommentID = id
		case "profile":
			target.ProfileID = id
		case "media":
			target.MediaReportID = id
		default:
			return ErrInvalid
		}
		report, e := q.AdminReportObservation(ctx, target)
		if e != nil {
			return e
		}
		if report.Previous < int64(rule.Threshold) {
			return nil
		}
		params.Kind, params.SubjectID, params.AuthorID = "report", report.ID.Int32, reporter
		matches = []Match{{rule.Code, rule.Action, fmt.Sprintf("Жалоб от участника за час %d при лимите %d", report.Previous+1, rule.Threshold)}}
	} else {
		duplicate := p.rule("duplicate")
		minutes := int32(0)
		if duplicate.Enabled {
			minutes = int32(duplicate.Threshold)
		}
		item, e := q.AdminMaterialObservation(ctx, db.AdminMaterialObservationParams{Kind: kind, ItemID: id, Minutes: minutes})
		if e != nil {
			return e
		}
		params.AuthorID = item.AuthorID
		matches = p.evaluate(kind, item)
	}
	if len(matches) == 0 {
		return nil
	}
	params.Matches, err = json.Marshal(matches)
	if err != nil {
		return err
	}
	return q.AdminObserve(ctx, params)
}

func (s *Store) Signals(ctx context.Context, session Session, p db.AdminSignalsParams) (rows []db.AdminSignalsRow, total int, err error) {
	err = s.authorized(ctx, session, read, func(q *db.Queries) error {
		found, e := q.AdminSignals(ctx, p)
		if e != nil {
			return e
		}
		rows = found
		if len(found) == 0 && p.PageOffset > 0 {
			p.PageSize, p.PageOffset = 1, 0
			found, e = q.AdminSignals(ctx, p)
			if e != nil {
				return e
			}
		}
		if len(found) > 0 {
			total = int(found[0].Total)
		}
		return nil
	})
	return
}

func (s *Store) Review(ctx context.Context, session Session, id int, status, note string) error {
	return s.authorized(ctx, session, writeReport, func(q *db.Queries) error {
		return reviewSignal(ctx, q, db.AdminReviewSignalParams{SignalID: int32(id), ActorID: int32(session.UserID),
			Verdict: status, Note: strings.TrimSpace(note)})
	})
}

func reviewSignal(ctx context.Context, q *db.Queries, p db.AdminReviewSignalParams) error {
	if !validNote(p.Note) || (p.Verdict != "confirmed" && p.Verdict != "falsePositive") {
		return ErrInvalid
	}
	subject, err := q.AdminReviewSignal(ctx, p)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrConflict
	}
	if err != nil {
		return err
	}
	action := "confirm"
	if p.Verdict == "falsePositive" {
		action = "clear"
	}
	name := map[string]string{"post": "Пост", "comment": "Комментарий", "report": "Жалоба"}[subject.Kind]
	_, err = q.AdminRecordEvent(ctx, db.AdminRecordEventParams{
		ActorID: p.ActorID, Subject: "signal", Action: action, TargetID: pgtype.Int4{Int32: p.SignalID, Valid: true},
		Label: fmt.Sprintf("%s №%d", name, subject.SubjectID), Note: p.Note,
	})
	return err
}

type Statistics struct {
	Since   time.Time
	Counts  db.AdminStatsRow
	Appeals db.AppealStatsRow
	Rules   []db.AdminRuleStatsRow
}

func (s *Store) Stats(ctx context.Context, session Session, period string) (stats Statistics, err error) {
	err = s.authorized(ctx, session, read, func(q *db.Queries) error {
		days := map[string]int{"today": 1, "week": 7, "month": 30}[period]
		if days == 0 {
			return ErrInvalid
		}
		stats.Since = time.Now().UTC().Truncate(24*time.Hour).AddDate(0, 0, 1-days)
		since := pgtype.Timestamptz{Time: stats.Since, Valid: true}
		var e error
		stats.Counts, e = q.AdminStats(ctx, since)
		if e != nil {
			return e
		}
		stats.Appeals, e = q.AppealStats(ctx, since)
		if e != nil {
			return e
		}
		stats.Rules, e = q.AdminRuleStats(ctx, since)
		return e
	})
	return
}
