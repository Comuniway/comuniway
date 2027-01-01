// SPDX-License-Identifier: MIT

package handler

import (
	"context"
	"uuid"

	guuid "github.com/google/uuid"

	api "github.com/comuniway/comuniway/backend/internal/handler/generated"
	"github.com/comuniway/comuniway/backend/internal/repository/admin"
)

func (h *OgenHandler) AuthSecurityAuthorize(ctx context.Context, p *api.ActionProof) (api.AuthSecurityAuthorizeRes, error) {
	proof, e := h.checkProof(ctx, &api.SecurityProof{Password: p.Password, Code: p.Code})
	if e != nil {
		return nil, e
	}
	v, e := h.accounts.Authorize(ctx, securityOwner(ctx), proof, p.Fingerprint)
	if e != nil {
		return nil, e
	}
	return &api.ActionPermit{Token: v.Token, ExpiresAt: v.ExpiresAt}, nil
}

func (h *OgenHandler) allowRescue(ctx context.Context) error {
	if h.accounts == nil {
		return admin.ErrForbidden
	}
	return h.recovery.Take(clientIP(GlobalContextFromContext(ctx).Request))
}

func (h *OgenHandler) AuthSecurityRescueStart(ctx context.Context, p *api.RescueRequest) (api.AuthSecurityRescueStartRes, error) {
	if e := h.allowRescue(ctx); e != nil {
		return nil, e
	}
	v, e := h.accounts.StartRescue(ctx, p.Login, p.Password, p.Ticket)
	if e != nil {
		return nil, e
	}
	return &api.RescueEnrollment{ID: uuid.UUID(v.ID), Secret: v.Secret, Qr: v.QR, ExpiresAt: v.ExpiresAt}, nil
}

func (h *OgenHandler) AuthSecurityRescueFinish(ctx context.Context, p *api.RescueProof) (api.AuthSecurityRescueFinishRes, error) {
	if e := h.allowRescue(ctx); e != nil {
		return nil, e
	}
	codes, e := h.accounts.FinishRescue(ctx, guuid.UUID(p.ID), p.Password, p.Code)
	if e != nil {
		return nil, e
	}
	return &api.SecurityCodeList{Codes: codes.Codes, ExpiresAt: codes.ExpiresAt}, nil
}
