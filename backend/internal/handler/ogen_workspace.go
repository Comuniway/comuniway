// SPDX-License-Identifier: MIT

package handler

import (
	"context"

	api "github.com/comuniway/comuniway/backend/internal/handler/generated"
)

func (h *OgenHandler) AdminWorkspace(ctx context.Context, p api.AdminWorkspaceParams) (api.AdminWorkspaceRes, error) {
	rows, total, err := h.admin.Workspace(ctx, adminSession(ctx), p.Page.Or(1), p.Limit.Or(20))
	if err != nil {
		return nil, err
	}
	out := &api.WorkspacePage{Items: make([]api.WorkspaceItem, len(rows)), Total: total}
	for i, r := range rows {
		out.Items[i] = api.WorkspaceItem{
			Kind: api.WorkspaceItemKind(r.Kind), ID: r.ID, Revision: r.Revision, CreatedAt: r.CreatedAt,
			Subject: api.ModerationKind(r.Subject), Title: r.Title, Category: r.Category, Content: r.Content,
			Message: r.Message, Author: r.Author, AuthorId: r.AuthorID, AuthorRole: api.UserRole(r.AuthorRole),
			CanModerate: r.CanModerate, DecisionReason: r.DecisionReason, DecisionActive: r.DecisionActive,
			EscalatedBy: r.EscalatedBy, EscalationReason: r.EscalationReason,
		}
	}
	return out, nil
}

func (h *OgenHandler) AdminEscalate(ctx context.Context, req *api.EscalationInput) (api.AdminEscalateRes, error) {
	if err := h.admin.Escalate(ctx, adminSession(ctx), string(req.Kind), req.ID, req.Revision, req.Reason); err != nil {
		return nil, err
	}
	return &api.AdminEscalateNoContent{}, nil
}
