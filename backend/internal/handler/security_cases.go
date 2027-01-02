// SPDX-License-Identifier: MIT

package handler

import (
	"context"
	api "github.com/comuniway/comuniway/backend/internal/handler/generated"
	"github.com/comuniway/comuniway/backend/internal/repository/admin"
)

func securityCaseRow(v admin.SecurityCase) api.SecurityCase {
	return api.SecurityCase{ID: v.ID, EventId: v.EventID, Kind: v.Kind, Subject: v.Subject, Revision: v.Revision, State: v.State, Severity: v.Severity, Assignee: v.Assignee, UpdatedAt: v.UpdatedAt}
}

func (h *OgenHandler) AdminCasesList(ctx context.Context, p api.AdminCasesListParams) (api.AdminCasesListRes, error) {
	v, e := h.admin.SecurityCases(ctx, adminSession(ctx), string(p.State.Or("all")), string(p.Severity.Or("all")), p.Page.Or(1))
	if e != nil {
		return nil, e
	}
	out := &api.SecurityCaseList{Cases: make([]api.SecurityCase, 0, len(v.Cases)), Total: v.Total, Owners: v.Owners}
	for _, c := range v.Cases {
		out.Cases = append(out.Cases, securityCaseRow(c))
	}
	return out, nil
}

func (h *OgenHandler) AdminCaseGet(ctx context.Context, p api.AdminCaseGetParams) (api.AdminCaseGetRes, error) {
	v, e := h.admin.SecurityCase(ctx, adminSession(ctx), p.ID, p.Page.Or(1))
	if e != nil {
		return nil, e
	}
	out := &api.SecurityCaseDetail{Item: securityCaseRow(v.Item), TotalNotes: v.TotalNotes, Events: make([]api.SecurityEvent, 0, len(v.Events)), History: make([]api.SecurityCaseNote, 0, len(v.History))}
	for _, x := range v.Events {
		out.Events = append(out.Events, event(x))
	}
	for _, x := range v.History {
		out.History = append(out.History, api.SecurityCaseNote(x))
	}
	return out, nil
}

func (h *OgenHandler) AdminCaseSave(ctx context.Context, p *api.SecurityCaseChange) (api.AdminCaseSaveRes, error) {
	v, e := h.admin.SaveSecurityCase(ctx, adminSession(ctx), admin.SecurityCase{ID: p.ID, EventID: p.EventId, Revision: p.Revision, State: string(p.State), Severity: string(p.Severity), Assignee: p.Assignee}, p.Note)
	if e != nil {
		return nil, e
	}
	out := securityCaseRow(v)
	return &out, nil
}

func securityIntegrity(v admin.Integrity) api.SecurityIntegrity {
	out := api.SecurityIntegrity{Archived: v.Archived, Pending: v.Pending, Problems: v.Problems, Head: v.Head}
	out.CheckedAt.SetTo(v.CheckedAt)
	return out
}

func (h *OgenHandler) AdminJournalHistory(ctx context.Context, p api.AdminJournalHistoryParams) (api.AdminJournalHistoryRes, error) {
	v, e := h.admin.JournalHistory(ctx, adminSession(ctx), p.Page.Or(1))
	if e != nil {
		return nil, e
	}
	out := &api.JournalHistory{
		Confirmed: v.Confirmed, Outstanding: v.Outstanding, Consistent: v.Consistent,
		Integrity: securityIntegrity(v.Integrity), ReviewRequired: v.ReviewRequired,
		Total: v.Total, Checks: make([]api.JournalCheck, 0, len(v.Checks)),
	}
	if v.Total > 0 {
		out.Latest.SetTo(api.JournalCheck(v.Latest))
	}
	for _, x := range v.Checks {
		out.Checks = append(out.Checks, api.JournalCheck(x))
	}
	return out, nil
}
