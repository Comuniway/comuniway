// SPDX-License-Identifier: MIT

package handler

import (
	"context"
	"errors"
	"net/http"
	"net/url"
	"strconv"

	api "github.com/comuniway/comuniway/backend/internal/handler/generated"
	"github.com/comuniway/comuniway/backend/internal/repository/admin"
	"github.com/comuniway/comuniway/backend/internal/repository/auth"
)

// Only the configured server URL determines the environment. Request headers
// (including Host and Origin) cannot enable this preview.
func adminEnabled(baseURL string) bool {
	u, err := url.Parse(baseURL)
	if err != nil || u.User != nil || (u.Scheme != "https" && u.Scheme != "http") {
		return false
	}
	switch u.Hostname() {
	case "dev.comuniway.com":
		return u.Scheme == "https"
	case "localhost", "127.0.0.1", "::1":
		return true
	}
	return false
}

func adminSession(ctx context.Context) admin.Session {
	gc := GlobalContextFromContext(ctx)
	return admin.Session{ID: gc.SessionID, UserID: gc.UserID}
}

func writeAdminError(w http.ResponseWriter, err error) bool {
	for _, e := range []struct {
		cause  error
		status int
	}{
		{admin.ErrSession, http.StatusUnauthorized},
		{admin.ErrForbidden, http.StatusForbidden},
		{admin.ErrInvalid, http.StatusBadRequest},
		{admin.ErrConflict, http.StatusConflict},
		{admin.ErrLargeBatch, http.StatusConflict},
		{admin.ErrEmptyBatch, http.StatusConflict},
		{admin.ErrNotEmpty, http.StatusConflict},
		{admin.ErrProtected, http.StatusConflict},
		{admin.ErrDuplicate, http.StatusConflict},
		{admin.ErrNoAccount, http.StatusNotFound},
		{admin.ErrIndependentReview, http.StatusForbidden},
		{admin.ErrSelf, http.StatusForbidden},
		{admin.ErrProtectedAccount, http.StatusForbidden},
		{admin.ErrRestrictedRole, http.StatusConflict},
		{admin.ErrPassword, http.StatusForbidden},
		{admin.ErrTemplateName, http.StatusConflict},
		{admin.ErrAppealConflict, http.StatusConflict},
		{admin.ErrTerm, http.StatusBadRequest},
	} {
		if errors.Is(err, e.cause) {
			sendErrorStringMessage(w, e.status, e.cause.Error())
			return true
		}
	}
	return false
}

func (h *OgenHandler) AdminOverviewGet(ctx context.Context) (api.AdminOverviewGetRes, error) {
	rows, counts, err := h.admin.Overview(ctx, adminSession(ctx))
	if err != nil {
		return nil, err
	}
	result := &api.AdminOverview{
		Users:      int(counts.Users),
		Categories: make([]api.AdminCategory, len(rows)),
		Pending:    int(counts.Pending), Hidden: int(counts.Hidden), History: int(counts.History),
	}
	result.AutomodPending.SetTo(int(counts.AutomodPending))
	result.AppealsPending.SetTo(int(counts.AppealsPending))
	for i, c := range rows {
		result.Categories[i] = api.AdminCategory{
			ID: int(c.ID), Name: c.Name, Description: c.Description, PostCount: int(c.PostCount), Revision: int(c.Revision),
		}
	}
	return result, nil
}

func (h *OgenHandler) AdminCategoryCreate(ctx context.Context, req *api.AdminCategoryInput) (api.AdminCategoryCreateRes, error) {
	err := h.admin.Create(ctx, adminSession(ctx), admin.CategoryInput{Name: req.Name, Description: req.Description})
	if err != nil {
		return nil, err
	}
	return &api.AdminCategoryCreateNoContent{}, nil
}

func (h *OgenHandler) AdminCategoryUpdate(ctx context.Context, req *api.AdminCategoryInput, p api.AdminCategoryUpdateParams) (api.AdminCategoryUpdateRes, error) {
	err := h.admin.Update(ctx, adminSession(ctx), p.CategoryId, p.Revision, admin.CategoryInput{Name: req.Name, Description: req.Description})
	if err != nil {
		return nil, err
	}
	return &api.AdminCategoryUpdateNoContent{}, nil
}

func (h *OgenHandler) AdminCategoryDelete(ctx context.Context, p api.AdminCategoryDeleteParams) (api.AdminCategoryDeleteRes, error) {
	if err := h.admin.Delete(ctx, adminSession(ctx), p.CategoryId, p.Revision); err != nil {
		return nil, err
	}
	return &api.AdminCategoryDeleteNoContent{}, nil
}

func (h *OgenHandler) AdminCategoryOrder(ctx context.Context, req *api.AdminOrder) (api.AdminCategoryOrderRes, error) {
	if err := h.admin.Order(ctx, adminSession(ctx), req.Previous, req.Ids); err != nil {
		return nil, err
	}
	return &api.AdminCategoryOrderNoContent{}, nil
}

func (h *OgenHandler) AdminReportsList(ctx context.Context, p api.AdminReportsListParams) (api.AdminReportsListRes, error) {
	rows, total, err := h.admin.Reports(ctx, adminSession(ctx), string(p.Queue), p.Page.Or(1), p.Limit.Or(20), p.SourceId.Value)
	if err != nil {
		return nil, err
	}
	result := &api.AdminReportPage{Total: total, Items: make([]api.AdminReport, len(rows))}
	for i, r := range rows {
		item := api.AdminReport{
			AuthorId: int(r.AuthorID),
			ID:       int(r.ID), Author: r.Author, Title: r.Title, ContentMd: r.Content, Hidden: r.Hidden,
			Reporter: r.Reporter, Reason: r.Reason, CreatedAt: r.CreatedAt.Time,
		}
		if r.BatchID > 0 {
			item.BatchId.SetTo(int(r.BatchID))
		}
		item.Kind = "profile"
		if r.MediaLinkID > 0 {
			item.Kind = "media"
			item.MediaLinkId.SetTo(int(r.MediaLinkID))
			item.MediaChanged.SetTo(r.MediaChanged && !r.Hidden)
			if r.MediaID > 0 {
				item.MediaId.SetTo(int(r.MediaID))
			}
		}
		if r.PostID > 0 {
			item.PostId.SetTo(int(r.PostID))
			item.PostHidden.SetTo(r.PostHidden)
			item.Kind = "post"
		}
		if r.CommentID > 0 {
			item.Kind = "comment"
			item.CommentId.SetTo(int(r.CommentID))
		}
		if r.ParentContent != "" {
			item.ParentContent.SetTo(r.ParentContent)
		}
		if r.Sanction.Valid {
			item.Sanction.SetTo(api.AdminReportSanction(r.Sanction.String))
		}
		if r.DecisionID.Valid {
			item.DecisionId.SetTo(int(r.DecisionID.Int32))
			item.Action.SetTo(api.AdminReportAction(r.Action.String))
			item.Decision.SetTo(api.AdminAudit{Actor: r.DecidedBy.String, Note: r.Note.String, At: r.DecidedAt.Time})
		}
		if r.RestoredAt.Valid {
			item.Restore.SetTo(api.AdminAudit{Actor: r.RestoredBy.String, Note: r.RestoreNote.String, At: r.RestoredAt.Time})
		}
		result.Items[i] = item
	}
	return result, nil
}

func (h *OgenHandler) AdminReportDecide(ctx context.Context, req *api.AdminDecisionInput, p api.AdminReportDecideParams) (api.AdminReportDecideRes, error) {
	if req.Password.Set {
		if err := h.reauth.Take(strconv.Itoa(adminSession(ctx).UserID)); err != nil {
			return nil, err
		}
	}
	in := admin.Decision{Password: req.Password.Value, ReportID: int32(p.ReportId), Action: string(req.Action), Note: req.Note}
	in.Sanction = accountSanction(req.Sanction)
	if in.Sanction != nil && in.Sanction.Permanent {
		if err := auth.RequireApproval(ctx); err != nil {
			return nil, err
		}
	}
	in.PublicReason = req.PublicReason.Value
	if err := h.admin.Decide(ctx, adminSession(ctx), in); err != nil {
		return nil, err
	}
	return &api.AdminReportDecideNoContent{}, nil
}

func (h *OgenHandler) AdminReportRestore(ctx context.Context, req *api.AdminRestoreInput, p api.AdminReportRestoreParams) (api.AdminReportRestoreRes, error) {
	if err := h.admin.Restore(ctx, adminSession(ctx), p.ReportId, req.Note); err != nil {
		return nil, err
	}
	return &api.AdminReportRestoreNoContent{}, nil
}

func accountSanction(value api.OptAdminSanction) *admin.AccountAction {
	if v, ok := value.Get(); ok {
		return &admin.AccountAction{
			UserID: int32(v.AuthorId), Action: string(v.Action), Reason: v.Reason,
			Revision: int32(v.Revision), ExpectedRole: string(v.ExpectedRole),
			DurationMinutes: int32(v.DurationMinutes.Value), Permanent: v.Permanent.Value,
		}
	}
	return nil
}
