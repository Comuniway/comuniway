// SPDX-License-Identifier: MIT

package handler

import (
	"context"

	api "github.com/comuniway/comuniway/backend/internal/handler/generated"
	"github.com/comuniway/comuniway/backend/internal/repository/admin"
)

func (h *OgenHandler) SupportTemplates(ctx context.Context) (api.SupportTemplatesRes, error) {
	items, err := h.admin.SupportTemplates(ctx, adminSession(ctx))
	if err != nil {
		return nil, err
	}
	out := &api.SupportTemplateList{Items: make([]api.SupportTemplate, len(items))}
	for i, t := range items {
		out.Items[i] = api.SupportTemplate{ID: t.ID, Revision: t.Revision, Title: t.Title, Body: t.Body}
	}
	return out, nil
}
func (h *OgenHandler) SupportTemplateSave(ctx context.Context, req *api.SupportTemplateInput) (api.SupportTemplateSaveRes, error) {
	err := h.admin.SaveSupportTemplate(ctx, adminSession(ctx), admin.SupportTemplate{
		ID: req.ID, Revision: req.Revision, Title: req.Title, Body: req.Body}, req.Remove.Value)
	if err != nil {
		return nil, err
	}
	return &api.SupportTemplateSaveNoContent{}, nil
}

func supportValue(v *float64) (o api.NilFloat64) {
	if v == nil {
		o.SetToNull()
	} else {
		o.SetTo(*v)
	}
	return
}

func (h *OgenHandler) SupportStats(ctx context.Context, p api.SupportStatsParams) (api.SupportStatsRes, error) {
	v, err := h.admin.SupportStats(ctx, adminSession(ctx), int(p.Days))
	if err != nil {
		return nil, err
	}
	out := &api.SupportStats{Total: v.Total, Overdue: v.Overdue, Ratings: v.Ratings, AverageRating: supportValue(v.AverageRating),
		AverageFirstMinutes: supportValue(v.AverageFirstMinutes), AverageResolutionMinutes: supportValue(v.AverageResolutionMinutes),
		Staff: make([]api.SupportStaffStats, len(v.Staff)), Categories: make([]api.SupportCategoryStats, len(v.Categories))}
	for i, row := range v.Staff {
		out.Staff[i] = api.SupportStaffStats{UserId: row.UserID, Name: row.Name, Assigned: row.Assigned,
			Resolved: row.Resolved, Overdue: row.Overdue, AverageRating: supportValue(row.AverageRating), Ratings: row.Ratings}
	}
	for i, row := range v.Categories {
		out.Categories[i] = api.SupportCategoryStats{Category: row.Category, Count: row.Count}
	}
	return out, nil
}
