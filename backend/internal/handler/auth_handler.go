// SPDX-License-Identifier: MIT
// Copyright 2026 Alex Syrnikov <alex19srv@gmail.com>

package handler

import (
	"context"
	"errors"
	"net/http"
	"time"

	"github.com/comuniway/comuniway/backend/internal/apperror"
	api "github.com/comuniway/comuniway/backend/internal/handler/generated"
	urlencode "github.com/comuniway/comuniway/backend/internal/lib/urlEncode"
	authService "github.com/comuniway/comuniway/backend/internal/service/auth"
	"github.com/comuniway/comuniway/backend/internal/service/model"
)

type AuthHandler struct {
	authService    *authService.AuthService
	cookieSecure   bool
	cookieSameSite http.SameSite
}

func NewAuthHandler(
	authService *authService.AuthService,
	cookieSecure bool,
	cookieSameSite http.SameSite,
) *AuthHandler {
	return &AuthHandler{
		authService:    authService,
		cookieSecure:   cookieSecure,
		cookieSameSite: cookieSameSite,
	}
}

func restricted(ctx context.Context, err error) *api.AccountRestriction {
	r, ok := errors.AsType[*apperror.AccountRestriction](err)
	if !ok {
		return nil
	}
	GlobalContextFromContext(ctx).ResponseWriter.Header().Set("Cache-Control", "private, no-store")
	result := &api.AccountRestriction{Kind: api.AccountRestrictionKind(r.Kind), Reason: r.Reason}
	if !r.ExpiresAt.IsZero() {
		result.ExpiresAt.SetTo(r.ExpiresAt)
	}
	return result
}

func (u *AuthHandler) AuthLogin(ctx context.Context, req *api.AuthLoginRequest) (api.AuthLoginRes, error) {
	user, session, err := u.authService.Login(ctx, req.Login, req.Password, req.RememberMe.Or(false))
	if r := restricted(ctx, err); r != nil {
		return r, nil
	}
	if err != nil {
		return nil, err
	}
	u.setSessionCookie(GlobalContextFromContext(ctx).ResponseWriter, session)
	return account(user), nil
}

func (u *AuthHandler) AuthLogout(ctx context.Context) error {
	gc := GlobalContextFromContext(ctx)
	if err := u.authService.Logout(ctx, gc.SessionID); err != nil {
		return err
	}
	u.clearSessionCookie(gc.ResponseWriter)
	return nil
}

func (u *AuthHandler) AuthLogoutAll(ctx context.Context) (api.AuthLogoutAllRes, error) {
	gc := GlobalContextFromContext(ctx)
	if err := u.authService.LogoutAll(ctx, gc.UserID, gc.SessionID); err != nil {
		return nil, err
	}
	u.clearSessionCookie(gc.ResponseWriter)
	return &api.AuthLogoutAllNoContent{}, nil
}

func (u *AuthHandler) AuthChangePassword(ctx context.Context, req *api.ChangePasswordRequest) (api.AuthChangePasswordRes, error) {
	gc := GlobalContextFromContext(ctx)
	session, err := u.authService.ChangePassword(ctx, gc.UserID, gc.SessionID, req.CurrentPassword, req.NewPassword)
	switch {
	case errors.Is(err, apperror.IncorrectPasswordError):
		return (*api.AuthChangePasswordForbidden)(apiError("Incorrect current password")), nil
	case errors.Is(err, apperror.IncorrectParametersError):
		return (*api.AuthChangePasswordBadRequest)(apiError("Invalid new password")), nil
	case err != nil:
		return nil, err
	}
	u.setSessionCookie(gc.ResponseWriter, session)
	return &api.AuthChangePasswordNoContent{}, nil
}

func (u *AuthHandler) setSessionCookie(w http.ResponseWriter, session model.Session) {
	var expires time.Time
	if session.RememberMe {
		expires = session.ExpiresAt
	}
	cookie := &http.Cookie{
		Name:     "sid",
		Value:    urlencode.Encode(session.ID[:]),
		Path:     "/",
		Expires:  expires,
		HttpOnly: true,
		Secure:   u.cookieSecure,
		SameSite: u.cookieSameSite,
	}
	http.SetCookie(w, cookie)
}

func (u *AuthHandler) clearSessionCookie(w http.ResponseWriter) {
	cookie := &http.Cookie{
		Name:     "sid",
		Value:    "",
		Path:     "/",
		Expires:  time.Unix(1, 0),
		MaxAge:   -1,
		HttpOnly: true,
		Secure:   u.cookieSecure,
		SameSite: u.cookieSameSite,
	}
	http.SetCookie(w, cookie)
}
