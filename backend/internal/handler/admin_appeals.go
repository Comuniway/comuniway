// SPDX-License-Identifier: MIT

package handler

import (
	"context"
	"strconv"

	api "github.com/comuniway/comuniway/backend/internal/handler/generated"
	"github.com/comuniway/comuniway/backend/internal/repository/admin"
	"github.com/comuniway/comuniway/backend/internal/repository/sqlc/db"
)

// The profile and ban response deliberately use only these public fields.
// Reviewer identity, staff notes and the original complaint remain private.
func publicAppeal(a db.Appeal) api.Appeal {
	out := api.Appeal{ID: int(a.ID), Status: api.AppealStatus(a.Status), CreatedAt: a.CreatedAt.Time, Message: a.Message}
	if a.ResolvedAt.Valid {
		out.ResolvedAt.SetTo(a.ResolvedAt.Time)
		out.Reply.SetTo(a.Reply.String)
		out.Resolution.SetTo(api.AppealResolution(a.Resolution.String))
		if a.ShortenedUntil.Valid {
			out.ShortenedUntil.SetTo(a.ShortenedUntil.Time)
		}
	}
	return out
}

func publicDecision(d db.ModerationDecision) api.ModerationDecision {
	out := api.ModerationDecision{ID: int(d.ID), Kind: api.ModerationKind(d.Kind), State: api.ModerationDecisionState(d.State),
		Reason: d.Reason, CreatedAt: d.CreatedAt.Time}
	if d.ItemID > 0 {
		out.ItemId.SetTo(int(d.ItemID))
		out.Excerpt.SetTo(d.Excerpt)
		if d.Title != "" {
			out.Title.SetTo(d.Title)
		}
	}
	if d.OriginalExpiry.Valid {
		out.OriginalExpiry.SetTo(d.OriginalExpiry.Time)
	}
	if d.ExpiresAt.Valid {
		out.ExpiresAt.SetTo(d.ExpiresAt.Time)
	}
	return out
}

func (h *OgenHandler) MyModeration(ctx context.Context, p api.MyModerationParams) (api.MyModerationRes, error) {
	rows, total, err := h.admin.MyDecisions(ctx, adminSession(ctx), p.Page.Or(1), p.Limit.Or(20))
	if err != nil {
		return nil, err
	}
	out := &api.ModerationPage{Items: make([]api.ModerationDecision, len(rows)), Total: total}
	for i, r := range rows {
		out.Items[i] = publicDecision(r.Decision)
		if r.Latest.ID > 0 {
			out.Items[i].LatestAppeal.SetTo(publicAppeal(r.Latest))
		}
	}
	return out, nil
}

func (h *OgenHandler) SubmitAppeal(ctx context.Context, req *api.AppealInput) (api.SubmitAppealRes, error) {
	session := adminSession(ctx)
	if err := h.appealAttempts.Take(strconv.Itoa(session.UserID)); err != nil {
		return nil, err
	}
	a, err := h.admin.SubmitAppeal(ctx, session, string(req.Kind), int32(req.DecisionId), req.Message)
	if err != nil {
		return nil, err
	}
	out := publicAppeal(a)
	return &out, nil
}

func (h *OgenHandler) SubmitBanAppeal(ctx context.Context, req *api.BanAppealInput) (api.SubmitBanAppealRes, error) {
	a, err := h.admin.SubmitBanAppeal(ctx, req.Token, req.Message)
	if err != nil {
		return nil, err
	}
	out := publicAppeal(a)
	return &out, nil
}

func (h *OgenHandler) AdminAppealsList(ctx context.Context, p api.AdminAppealsListParams) (api.AdminAppealsListRes, error) {
	size := p.Limit.Or(20)
	rows, total, err := h.admin.Appeals(ctx, adminSession(ctx), db.AdminAppealsParams{
		SourceID: int32(p.SourceId.Value),
		PageSize: int32(size), PageOffset: int32((p.Page.Or(1) - 1) * size),
		StatusFilter: string(p.Status.Value), KindFilter: string(p.Kind.Value), Search: p.Q.Value})
	if err != nil {
		return nil, err
	}
	out := &api.AdminAppealPage{Items: make([]api.AdminAppeal, len(rows)), Total: total}
	for i, r := range rows {
		a := api.AdminAppeal{Appeal: publicAppeal(r.Appeal), Decision: publicDecision(r.ModerationDecision),
			Revision: int(r.Appeal.Revision), InternalNote: r.Appeal.InternalNote,
			AuthorId: int(r.ModerationDecision.UserID), Author: r.Author, DecidedBy: r.DecidedBy}
		if r.MediaID > 0 {
			a.MediaId.SetTo(int(r.MediaID))
		}
		if r.Reviewer != "" {
			a.Reviewer.SetTo(r.Reviewer)
		}
		if r.PrivateReason != "" {
			a.PrivateReason.SetTo(r.PrivateReason)
		}
		out.Items[i] = a
	}
	return out, nil
}

func (h *OgenHandler) AdminAppealReview(ctx context.Context, req *api.AppealReview, p api.AdminAppealReviewParams) (api.AdminAppealReviewRes, error) {
	err := h.admin.ReviewAppeal(ctx, adminSession(ctx), admin.AppealReview{ID: int32(p.AppealId), Revision: int32(req.Revision),
		Action: string(req.Action), Note: req.Note.Value, Reply: req.Reply.Value, Minutes: int32(req.DurationMinutes.Value)})
	if err != nil {
		return nil, err
	}
	return &api.AdminAppealReviewNoContent{}, nil
}

func (h *OgenHandler) AdminTemplatesList(ctx context.Context) (api.AdminTemplatesListRes, error) {
	rows, err := h.admin.Templates(ctx, adminSession(ctx))
	if err != nil {
		return nil, err
	}
	out := &api.AdminTemplates{Items: make([]api.AdminTemplate, len(rows))}
	for i, t := range rows {
		out.Items[i] = api.AdminTemplate{ID: int(t.ID), Revision: int(t.Revision), Name: t.Name, Body: t.Body}
	}
	return out, nil
}

func (h *OgenHandler) AdminTemplateCreate(ctx context.Context, req *api.AdminTemplateInput) (api.AdminTemplateCreateRes, error) {
	if err := h.admin.SaveTemplate(ctx, adminSession(ctx), db.UpdateTemplateParams{Name: req.Name, Body: req.Body}); err != nil {
		return nil, err
	}
	return &api.AdminTemplateCreateNoContent{}, nil
}

func (h *OgenHandler) AdminTemplateUpdate(ctx context.Context, req *api.AdminTemplateInput, p api.AdminTemplateUpdateParams) (api.AdminTemplateUpdateRes, error) {
	if err := h.admin.SaveTemplate(ctx, adminSession(ctx), db.UpdateTemplateParams{ID: int32(p.TemplateId), Revision: int32(p.Revision), Name: req.Name, Body: req.Body}); err != nil {
		return nil, err
	}
	return &api.AdminTemplateUpdateNoContent{}, nil
}

func (h *OgenHandler) AdminTemplateDelete(ctx context.Context, p api.AdminTemplateDeleteParams) (api.AdminTemplateDeleteRes, error) {
	if err := h.admin.DeleteTemplate(ctx, adminSession(ctx), db.DeleteTemplateParams{ID: int32(p.TemplateId), Revision: int32(p.Revision)}); err != nil {
		return nil, err
	}
	return &api.AdminTemplateDeleteNoContent{}, nil
}
