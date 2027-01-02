// SPDX-License-Identifier: MIT

package handler

import (
	"context"

	api "github.com/comuniway/comuniway/backend/internal/handler/generated"
	"github.com/comuniway/comuniway/backend/internal/repository/admin"
	"github.com/comuniway/comuniway/backend/internal/repository/sqlc/db"
)

func (h *OgenHandler) AdminDeskGet(ctx context.Context, p api.AdminDeskGetParams) (api.AdminDeskGetRes, error) {
	session := adminSession(ctx)
	size := p.Limit.Or(20)
	page, err := h.admin.Desk(ctx, session, db.DeskPageParams{
		PageSize: int32(size), PageOffset: int32((p.Page.Or(1) - 1) * size),
		ExactKey: p.CaseKey.Value, Search: p.Q.Value, CategoryFilter: int32(p.CategoryId.Or(-1)),
		AssigneeFilter: int32(p.AssigneeId.Or(-2)), StatusFilter: string(p.Status.Value),
		SourceFilter: string(p.Source.Value), PriorityFilter: string(p.Priority.Value)})
	if err != nil {
		return nil, err
	}
	d := page.Deadlines
	result := &api.AdminDeskPage{Total: page.Total, ViewerId: session.UserID,
		Deadlines: api.DeskDeadlines{Revision: int(d.Revision), Critical: int(d.Critical), High: int(d.High), Medium: int(d.Medium), Low: int(d.Low)},
		Admins:    make([]api.DeskAdmin, len(page.Reviewers)), Items: make([]api.DeskCase, len(page.Items))}
	for i, reviewer := range page.Reviewers {
		result.Admins[i] = api.DeskAdmin{ID: int(reviewer.ID), Name: reviewer.Name}
	}
	for i, row := range page.Items {
		c := api.DeskCase{CaseKey: row.CaseKey, Revision: row.Revision, Kind: api.DeskCaseKind(row.Kind), TargetId: int(row.TargetID),
			AuthorId: int(row.AuthorID), Author: row.Author, Title: row.Title, Priority: api.DeskPriority(row.Priority),
			Recommended: api.DeskPriority(row.Recommended), OpenedAt: row.OpenedAt.Time, DueAt: row.DueAt.Time, Overdue: row.Overdue,
			Sources: make([]api.DeskSource, len(row.Sources)), History: make([]api.DeskEvent, len(row.History))}
		if row.AssigneeID > 0 {
			c.AssigneeId.SetTo(int(row.AssigneeID))
			c.Assignee.SetTo(row.Assignee)
		}
		if row.CategoryID >= 0 {
			c.CategoryId.SetTo(int(row.CategoryID))
		}
		for j, s := range row.Sources {
			c.Sources[j] = api.DeskSource{ID: int(s.SourceID), Source: api.DeskSourceSource(s.Source), Detail: s.Detail, At: s.ReceivedAt.Time}
		}
		for j, e := range row.History {
			c.History[j] = api.DeskEvent{Actor: e.Actor, Action: e.Action, Note: e.Note, At: e.HappenedAt.Time}
		}
		result.Items[i] = c
	}
	return result, nil
}

func (h *OgenHandler) AdminDeskAction(ctx context.Context, in *api.DeskAction) (api.AdminDeskActionRes, error) {
	err := h.admin.EditDesk(ctx, adminSession(ctx), admin.DeskChange{CaseKey: in.CaseKey, Revision: in.Revision,
		Action: string(in.Action), Reviewer: int32(in.AssigneeId.Or(-1)), Priority: string(in.Priority.Value), Note: in.Note.Value})
	if err != nil {
		return nil, err
	}
	return &api.AdminDeskActionNoContent{}, nil
}

func (h *OgenHandler) AdminDeskDeadlines(ctx context.Context, in *api.DeskDeadlines) (api.AdminDeskDeadlinesRes, error) {
	err := h.admin.SetDeskDeadlines(ctx, adminSession(ctx), db.DeskSetDeadlinesParams{Revision: int32(in.Revision), Critical: int32(in.Critical),
		High: int32(in.High), Medium: int32(in.Medium), Low: int32(in.Low)})
	if err != nil {
		return nil, err
	}
	return &api.AdminDeskDeadlinesNoContent{}, nil
}
