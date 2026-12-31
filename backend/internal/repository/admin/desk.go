// SPDX-License-Identifier: MIT

package admin

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/jackc/pgx/v5"

	"github.com/comuniway/comuniway/backend/internal/repository/sqlc/db"
)

type DeskItem struct {
	db.DeskPageRow
	Sources []db.DeskSourcesRow
	History []db.DeskHistoryRow
}

type DeskPage struct {
	Items     []DeskItem
	Total     int
	Reviewers []db.DeskReviewersRow
	Deadlines db.DeskDeadline
}

// All lists, counters, reviewers and notes use one consistent snapshot. Fetch
// evidence and history only for the current page, independent of case count.
func (s *Store) Desk(ctx context.Context, session Session, p db.DeskPageParams) (out DeskPage, err error) {
	err = s.authorized(ctx, session, read, func(q *db.Queries) error {
		if strings.ContainsRune(p.Search, 0) || strings.ContainsRune(p.ExactKey, 0) {
			return ErrInvalid
		}
		var e error
		out.Deadlines, e = q.DeskDeadlines(ctx)
		if e != nil {
			return e
		}
		out.Reviewers, e = q.DeskReviewers(ctx)
		if e != nil {
			return e
		}
		if p.AssigneeFilter == -1 {
			p.AssigneeFilter = int32(session.UserID)
		}
		p.Search = strings.TrimPrefix(strings.TrimSpace(p.Search), "@")
		rows, e := q.DeskPage(ctx, p)
		if e != nil {
			return e
		}
		if len(rows) == 0 {
			if p.PageOffset != 0 {
				p.PageSize, p.PageOffset = 1, 0
				first, e := q.DeskPage(ctx, p)
				if e != nil {
					return e
				}
				if len(first) > 0 {
					out.Total = int(first[0].Total)
				}
			}
			return nil
		}
		out.Total = int(rows[0].Total)
		out.Items = make([]DeskItem, len(rows))
		ids := make([]int32, len(rows))
		index := make(map[int32]*DeskItem, len(rows))
		for i, row := range rows {
			out.Items[i].DeskPageRow = row
			ids[i] = row.DeskID
			index[row.DeskID] = &out.Items[i]
		}
		sources, e := q.DeskSources(ctx, ids)
		if e != nil {
			return e
		}
		for _, entry := range sources {
			item := index[entry.DeskID]
			item.Sources = append(item.Sources, entry)
		}
		events, e := q.DeskHistory(ctx, ids)
		if e != nil {
			return e
		}
		for _, entry := range events {
			item := index[entry.DeskID]
			item.History = append(item.History, entry)
		}
		return nil
	})
	return
}

type DeskChange struct {
	CaseKey, Revision, Action, Priority, Note string
	Reviewer                                  int32 // -1 when omitted, 0 to release an assignment
}

func priorityLabel(key string) string {
	switch key {
	case "critical":
		return "Критический"
	case "high":
		return "Высокий"
	case "medium":
		return "Средний"
	case "low":
		return "Низкий"
	}
	return ""
}

func (in DeskChange) valid() bool {
	if in.CaseKey == "" || strings.ContainsRune(in.CaseKey, 0) || in.Revision == "" || (in.Note != "" && !validNote(in.Note)) {
		return false
	}
	switch in.Action {
	case "assign":
		return in.Reviewer >= 0 && in.Priority == ""
	case "priority":
		return in.Reviewer == -1 && priorityLabel(in.Priority) != ""
	case "note":
		return in.Reviewer == -1 && in.Priority == "" && in.Note != ""
	}
	return false
}

// A case stays open only while underlying work remains. The source triggers
// take this same row lock and change the revision, including when a report
// gets replaced, a signal is reviewed or an appeal is resolved elsewhere.
func lockDesk(ctx context.Context, q *db.Queries, in DeskChange) (db.DeskPageRow, error) {
	var zero db.DeskPageRow
	if err := q.DeskLockDeadlines(ctx); err != nil {
		return zero, err
	}
	if strings.HasPrefix(in.CaseKey, "appeal:") {
		if err := q.DeskLockAppeal(ctx, in.CaseKey); err != nil {
			return zero, err
		}
	}
	if err := q.DeskLockCase(ctx, in.CaseKey); err != nil {
		return zero, err
	}
	rows, err := q.DeskPage(ctx, db.DeskPageParams{ExactKey: in.CaseKey, PageSize: 1, CategoryFilter: -1, AssigneeFilter: -2})
	if err != nil {
		return zero, err
	}
	if len(rows) != 1 || rows[0].Revision != in.Revision {
		return zero, ErrConflict
	}
	return rows[0], nil
}

func reviewerChange(ctx context.Context, q *db.Queries, row db.DeskPageRow, id int32) (string, error) {
	if id == row.AssigneeID {
		return "", ErrConflict
	}
	previous := "Без ответственного"
	if row.AssigneeID != 0 {
		previous = "@" + row.Assignee
	}
	if id == 0 {
		return previous + " → Без ответственного", nil
	}
	if id == row.AuthorID {
		return "", ErrSelf
	}
	name, err := q.DeskLockReviewer(ctx, id)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", ErrInvalid
	}
	if err != nil {
		return "", err
	}
	return previous + " → @" + name, nil
}

func (s *Store) EditDesk(ctx context.Context, session Session, in DeskChange) error {
	return s.authorized(ctx, session, writeReport, func(q *db.Queries) error {
		in.Note = strings.TrimSpace(in.Note)
		if !in.valid() {
			return ErrInvalid
		}
		row, err := lockDesk(ctx, q, in)
		if err != nil {
			return err
		}
		if row.AuthorID == int32(session.UserID) {
			return ErrSelf
		}
		var change string
		switch in.Action {
		case "assign":
			change, err = reviewerChange(ctx, q, row, in.Reviewer)
			if err != nil {
				return err
			}
		case "priority":
			if in.Priority == row.Priority {
				return ErrConflict
			}
			change = priorityLabel(row.Priority) + " → " + priorityLabel(in.Priority)
		}
		if in.Action == "assign" && row.Kind == "appeal" {
			// The original appeal and the desk must never disagree on who
			// is reviewing it. desk_sync updates the desk in the same commit.
			err = changed(q.DeskAssignAppeal(ctx, db.DeskAssignAppealParams{Reviewer: in.Reviewer, AppealID: row.TargetID}))
		} else {
			err = changed(q.DeskEdit(ctx, db.DeskEditParams{DeskID: row.DeskID, Reviewer: in.Reviewer, PriorityValue: in.Priority}))
		}
		if err != nil {
			return err
		}
		return q.DeskRecord(ctx, db.DeskRecordParams{DeskID: row.DeskID, ActorID: int32(session.UserID), Action: "desk_" + in.Action,
			Label: row.CaseKey + " · " + row.Title, Note: strings.TrimSpace(change + "\n" + in.Note)})
	})
}

func (s *Store) SetDeskDeadlines(ctx context.Context, session Session, in db.DeskSetDeadlinesParams) error {
	return s.authorized(ctx, session, writeReport, func(q *db.Queries) error {
		if in.Critical < 1 || in.High < in.Critical || in.Medium < in.High || in.Low < in.Medium || in.Low > 720 || in.Revision < 1 {
			return ErrInvalid
		}
		before, err := q.DeskDeadlines(ctx)
		if err != nil {
			return err
		}
		if err = changed(q.DeskSetDeadlines(ctx, in)); err != nil {
			return err
		}
		return q.DeskRecord(ctx, db.DeskRecordParams{ActorID: int32(session.UserID), Action: "desk_deadlines", Label: "Сроки рассмотрения",
			Note: fmt.Sprintf("Часы от критического к низкому приоритету — %d / %d / %d / %d → %d / %d / %d / %d",
				before.Critical, before.High, before.Medium, before.Low, in.Critical, in.High, in.Medium, in.Low)})
	})
}
