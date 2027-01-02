// SPDX-License-Identifier: MIT

package handler

import (
	"context"
	"crypto/rand"
	"errors"
	"net/http"
	"uuid"

	guuid "github.com/google/uuid"

	api "github.com/comuniway/comuniway/backend/internal/handler/generated"
	"github.com/comuniway/comuniway/backend/internal/repository/admin"
	"github.com/comuniway/comuniway/backend/internal/repository/auth"
)

func (h *OgenHandler) allowKey(ctx context.Context) error {
	if h.accounts == nil || h.keys == nil {
		return admin.ErrForbidden
	}
	return h.keyAttempts.Take(clientIP(GlobalContextFromContext(ctx).Request))
}

func (h *OgenHandler) AuthSecurityKeyRegister(ctx context.Context, p *api.SecurityProof) (api.AuthSecurityKeyRegisterRes, error) {
	if e := h.allowKey(ctx); e != nil {
		return nil, e
	}
	proof, e := h.checkProof(ctx, p)
	if e != nil {
		return nil, e
	}
	v, e := h.accounts.BeginKey(ctx, h.keys, securityOwner(ctx), proof)
	if e != nil {
		return nil, e
	}
	return &api.KeyChallenge{ID: uuid.UUID(v.ID), Options: v.Options}, nil
}

func (h *OgenHandler) AuthSecurityKeyFinish(ctx context.Context, p *api.KeyRegistration) (api.AuthSecurityKeyFinishRes, error) {
	if e := h.allowKey(ctx); e != nil {
		return nil, e
	}
	if e := h.accounts.FinishKey(ctx, h.keys, securityOwner(ctx), guuid.UUID(p.ID), p.Label, p.Credential); e != nil {
		return nil, e
	}
	return &api.AuthSecurityKeyFinishNoContent{}, nil
}

func (h *OgenHandler) AuthSecurityKeyRevoke(ctx context.Context, p *api.KeyRevocation) (api.AuthSecurityKeyRevokeRes, error) {
	if e := h.allowKey(ctx); e != nil {
		return nil, e
	}
	proof, e := h.checkProof(ctx, &api.SecurityProof{Password: p.Password, Code: api.NewOptString(p.Code)})
	if e != nil {
		return nil, e
	}
	if e = h.accounts.RevokeKey(ctx, securityOwner(ctx), guuid.UUID(p.Handle), proof); e != nil {
		return nil, e
	}
	return &api.AuthSecurityKeyRevokeNoContent{}, nil
}

func (h *OgenHandler) keyCookie(value string, age int) *http.Cookie {
	return &http.Cookie{Name: "cw_key_nonce", Value: value, Path: "/api/auth/security/keys", HttpOnly: true,
		Secure: h.authHandler.cookieSecure, SameSite: http.SameSiteStrictMode, MaxAge: age}
}
func (h *OgenHandler) AuthSecurityKeyOptions(ctx context.Context) (api.AuthSecurityKeyOptionsRes, error) {
	if e := h.allowKey(ctx); e != nil {
		return nil, e
	}
	nonce := rand.Text()
	v, e := h.keys.LoginOptions(nonce)
	if e != nil {
		return nil, e
	}
	http.SetCookie(GlobalContextFromContext(ctx).ResponseWriter, h.keyCookie(nonce, 120))
	return &api.KeyChallenge{ID: uuid.UUID(v.ID), Options: v.Options}, nil
}

func (h *OgenHandler) AuthSecurityKeyLogin(ctx context.Context, p *api.KeyAssertion) (api.AuthSecurityKeyLoginRes, error) {
	if e := h.allowKey(ctx); e != nil {
		return nil, e
	}
	gc := GlobalContextFromContext(ctx)
	cookie, e := gc.Request.Cookie("cw_key_nonce")
	if e != nil {
		return nil, auth.ErrKey
	}
	http.SetCookie(gc.ResponseWriter, h.keyCookie("", -1))
	v, e := h.accounts.LoginKey(ctx, h.keys, cookie.Value, guuid.UUID(p.ID), p.Credential, p.RememberMe.Value)
	if e != nil {
		if errors.Is(e, auth.ErrKey) {
			h.accounts.Count(ctx, "key_failed")
		}
		if restricted(ctx, e) != nil {
			return nil, auth.ErrKey
		}
		return nil, e
	}
	h.authHandler.setLoginCookies(ctx, v)
	return &api.AuthSecurityKeyLoginNoContent{}, nil
}

func (h *OgenHandler) AuthSecurityKeyCheck(ctx context.Context, p *api.KeySelection) (api.AuthSecurityKeyCheckRes, error) {
	if e := h.allowKey(ctx); e != nil {
		return nil, e
	}
	v, e := h.accounts.CheckKey(ctx, h.keys, securityOwner(ctx), guuid.UUID(p.Handle))
	if e != nil {
		return nil, e
	}
	return &api.KeyChallenge{ID: uuid.UUID(v.ID), Options: v.Options}, nil
}

func (h *OgenHandler) AuthSecurityKeyVerify(ctx context.Context, p *api.KeyVerification) (api.AuthSecurityKeyVerifyRes, error) {
	if e := h.allowKey(ctx); e != nil {
		return nil, e
	}
	if e := h.accounts.VerifyKey(ctx, h.keys, securityOwner(ctx), guuid.UUID(p.ID), p.Credential); e != nil {
		return nil, e
	}
	return &api.AuthSecurityKeyVerifyNoContent{}, nil
}

func (h *OgenHandler) AuthSecurityKeyApprove(ctx context.Context, p *api.KeyApproval) (api.AuthSecurityKeyApproveRes, error) {
	if e := h.allowKey(ctx); e != nil {
		return nil, e
	}
	v, e := h.accounts.BeginKeyApproval(ctx, h.keys, securityOwner(ctx), p.Fingerprint)
	if e != nil {
		return nil, e
	}
	return &api.KeyChallenge{ID: uuid.UUID(v.ID), Options: v.Options}, nil
}

func (h *OgenHandler) AuthSecurityKeyAuthorize(ctx context.Context, p *api.KeyVerification) (api.AuthSecurityKeyAuthorizeRes, error) {
	if e := h.allowKey(ctx); e != nil {
		return nil, e
	}
	v, e := h.accounts.FinishKeyApproval(ctx, h.keys, securityOwner(ctx), guuid.UUID(p.ID), p.Credential)
	if e != nil {
		if errors.Is(e, auth.ErrKey) {
			h.accounts.Attempt(ctx, securityOwner(ctx).ID, "factor_failed")
		}
		return nil, e
	}
	return &api.ActionPermit{Token: v.Token, ExpiresAt: v.ExpiresAt}, nil
}
