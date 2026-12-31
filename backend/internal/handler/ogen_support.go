// SPDX-License-Identifier: MIT

package handler

import (
	"context"

	api "github.com/comuniway/comuniway/backend/internal/handler/generated"
	"github.com/comuniway/comuniway/backend/internal/repository/admin"
)

func supportTicket(t admin.SupportTicket) api.SupportTicket {
	out := api.SupportTicket{ID: t.ID, Subject: t.Subject, Category: api.SupportCategory(t.Category),
		Status: api.SupportStatus(t.Status), Priority: api.SupportPriority(t.Priority), Revision: t.Revision,
		RequesterId: t.RequesterID, Requester: t.Requester, Escalated: t.Escalated, CreatedAt: t.CreatedAt,
		UpdatedAt: t.UpdatedAt, DueAt: t.DueAt, Overdue: t.Overdue}
	if t.Target != "" {
		out.Target.SetTo(t.Target)
	}
	if t.AssigneeID != 0 {
		out.AssigneeId.SetTo(t.AssigneeID)
		out.Assignee.SetTo(t.Assignee)
	}
	if t.Rating != 0 {
		out.Rating.SetTo(t.Rating)
	}
	return out
}

func (h *OgenHandler) supportPage(ctx context.Context, staff bool, p admin.SupportFilter) (*api.SupportPage, error) {
	items, total, err := h.admin.SupportTickets(ctx, adminSession(ctx), staff, p)
	if err != nil {
		return nil, err
	}
	out := &api.SupportPage{Total: total, Items: make([]api.SupportTicket, len(items))}
	for i, t := range items {
		out.Items[i] = supportTicket(t)
	}
	return out, nil
}

func (h *OgenHandler) SupportList(ctx context.Context, p api.SupportListParams) (api.SupportListRes, error) {
	size := p.Limit.Or(20)
	return h.supportPage(ctx, false, admin.SupportFilter{AssigneeID: -2, Offset: (p.Page.Or(1) - 1) * size, Limit: size})
}

func (h *OgenHandler) AdminSupportList(ctx context.Context, p api.AdminSupportListParams) (api.AdminSupportListRes, error) {
	size := p.Limit.Or(20)
	f := admin.SupportFilter{Search: p.Q.Value, Category: string(p.Category.Value), Status: string(p.Status.Value),
		Priority: string(p.Priority.Value), AssigneeID: p.AssigneeId.Or(-2), Offset: (p.Page.Or(1) - 1) * size, Limit: size}
	if p.Overdue.Set {
		f.Overdue = &p.Overdue.Value
	}
	if p.Escalated.Set {
		f.Escalated = &p.Escalated.Value
	}
	return h.supportPage(ctx, true, f)
}

func (h *OgenHandler) supportThread(ctx context.Context, staff bool, id int) (*api.SupportThread, error) {
	t, err := h.admin.SupportConversation(ctx, adminSession(ctx), staff, id)
	if err != nil {
		return nil, err
	}
	out := &api.SupportThread{Ticket: supportTicket(t.Ticket), Messages: make([]api.SupportMessage, len(t.Messages)),
		Events: make([]api.SupportEvent, len(t.Events)), Reviewers: make([]api.SupportReviewer, len(t.Reviewers))}
	for i, m := range t.Messages {
		out.Messages[i] = api.SupportMessage{ID: m.ID, Body: m.Body, Author: m.Author, Staff: m.Staff,
			Private: m.Private, CreatedAt: m.CreatedAt, ImageIds: m.ImageIDs}
	}
	for i, e := range t.Events {
		out.Events[i] = api.SupportEvent{ID: e.ID, Actor: e.Actor, Action: e.Action, Detail: e.Detail, CreatedAt: e.CreatedAt}
	}
	for i, r := range t.Reviewers {
		out.Reviewers[i] = api.SupportReviewer{ID: r.ID, Name: r.Name}
	}
	return out, nil
}

func (h *OgenHandler) SupportGet(ctx context.Context, p api.SupportGetParams) (api.SupportGetRes, error) {
	return h.supportThread(ctx, false, p.TicketId)
}

func (h *OgenHandler) AdminSupportGet(ctx context.Context, p api.AdminSupportGetParams) (api.AdminSupportGetRes, error) {
	return h.supportThread(ctx, true, p.TicketId)
}

func (h *OgenHandler) SupportCreate(ctx context.Context, in *api.SupportCreate) (api.SupportCreateRes, error) {
	id, err := h.admin.CreateSupport(ctx, adminSession(ctx), admin.SupportCreate{Subject: in.Subject,
		Category: string(in.Category), Body: in.Body, Target: in.Target.Value, ImageIDs: in.ImageIds})
	if err != nil {
		return nil, err
	}
	return &api.SupportCreated{ID: id}, nil
}

func supportChange(in *api.SupportAction) admin.SupportChange {
	return admin.SupportChange{Revision: in.Revision, AssigneeID: in.AssigneeId.Or(-1), Rating: in.Rating.Value,
		Action: string(in.Action), Body: in.Body.Value, Status: string(in.Status.Value), Priority: string(in.Priority.Value), ImageIDs: in.ImageIds}
}

func (h *OgenHandler) SupportAction(ctx context.Context, in *api.SupportAction, p api.SupportActionParams) (api.SupportActionRes, error) {
	if err := h.admin.UpdateSupport(ctx, adminSession(ctx), p.TicketId, false, supportChange(in)); err != nil {
		return nil, err
	}
	return &api.SupportActionNoContent{}, nil
}

func (h *OgenHandler) AdminSupportAction(ctx context.Context, in *api.SupportAction, p api.AdminSupportActionParams) (api.AdminSupportActionRes, error) {
	if err := h.admin.UpdateSupport(ctx, adminSession(ctx), p.TicketId, true, supportChange(in)); err != nil {
		return nil, err
	}
	return &api.AdminSupportActionNoContent{}, nil
}
