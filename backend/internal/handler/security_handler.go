// SPDX-License-Identifier: MIT

package handler

import (
	"context"
	guuid "github.com/google/uuid"
	"strconv"
	"uuid"

	api "github.com/comuniway/comuniway/backend/internal/handler/generated"
	"github.com/comuniway/comuniway/backend/internal/repository/admin"
	"github.com/comuniway/comuniway/backend/internal/repository/auth"
	"github.com/comuniway/comuniway/backend/internal/repository/migrations"
)

func securityOwner(ctx context.Context) auth.Owner {
	gc := GlobalContextFromContext(ctx)
	return auth.Owner{ID: gc.UserID, Session: gc.SessionID}
}

func (h *OgenHandler) checkProof(ctx context.Context, p *api.SecurityProof) (auth.Proof, error) {
	if h.accounts == nil {
		return auth.Proof{}, admin.ErrForbidden
	}
	if err := h.proofs.Take(strconv.Itoa(securityOwner(ctx).ID)); err != nil {
		return auth.Proof{}, err
	}
	return auth.Proof{Password: p.Password, Code: p.Code.Value, Invitation: p.Invitation.Value}, nil
}

func (h *OgenHandler) AuthSecuritySetup(ctx context.Context, p *api.SecurityProof) (api.AuthSecuritySetupRes, error) {
	proof, err := h.checkProof(ctx, p)
	if err != nil {
		return nil, err
	}
	v, err := h.accounts.Enroll(ctx, securityOwner(ctx), proof)
	if err != nil {
		return nil, err
	}
	return &api.SecurityEnrollment{Secret: v.Secret, Qr: v.QR, ExpiresAt: v.ExpiresAt}, nil
}
func (h *OgenHandler) AuthSecurityActivate(ctx context.Context, p *api.SecurityProof) (api.AuthSecurityActivateRes, error) {
	proof, err := h.checkProof(ctx, p)
	if err != nil {
		return nil, err
	}
	v, current, err := h.accounts.Activate(ctx, securityOwner(ctx), proof)
	if err != nil {
		return nil, err
	}
	h.authHandler.setSessionCookie(GlobalContextFromContext(ctx).ResponseWriter, current)
	return &api.SecurityCodeList{Codes: v.Codes, ExpiresAt: v.ExpiresAt}, nil
}
func (h *OgenHandler) AuthSecurityCodes(ctx context.Context, p *api.SecurityProof) (api.AuthSecurityCodesRes, error) {
	proof, err := h.checkProof(ctx, p)
	if err != nil {
		return nil, err
	}
	v, err := h.accounts.ReplaceCodes(ctx, securityOwner(ctx), proof)
	if err != nil {
		return nil, err
	}
	return &api.SecurityCodeList{Codes: v.Codes, ExpiresAt: v.ExpiresAt}, nil
}
func (h *OgenHandler) AuthSecurityConfirm(ctx context.Context, p *api.SecurityProof) (api.AuthSecurityConfirmRes, error) {
	proof, err := h.checkProof(ctx, p)
	if err != nil {
		return nil, err
	}
	if err = h.accounts.Confirm(ctx, securityOwner(ctx), proof); err != nil {
		return nil, err
	}
	return &api.AuthSecurityConfirmNoContent{}, nil
}
func (h *OgenHandler) AuthSecurityDisable(ctx context.Context, p *api.SecurityProof) (api.AuthSecurityDisableRes, error) {
	proof, err := h.checkProof(ctx, p)
	if err != nil {
		return nil, err
	}
	current, err := h.accounts.Disable(ctx, securityOwner(ctx), proof)
	if err != nil {
		return nil, err
	}
	h.authHandler.setSessionCookie(GlobalContextFromContext(ctx).ResponseWriter, current)
	return &api.AuthSecurityDisableNoContent{}, nil
}
func (h *OgenHandler) AuthSecurityActivity(ctx context.Context) (api.AuthSecurityActivityRes, error) {
	if h.accounts == nil {
		return nil, admin.ErrForbidden
	}
	if e := h.accounts.Activity(ctx, securityOwner(ctx)); e != nil {
		return nil, e
	}
	return &api.AuthSecurityActivityNoContent{}, nil
}
func (h *OgenHandler) AuthSecurityRecover(ctx context.Context, p *api.SecurityRecovery) (api.AuthSecurityRecoverRes, error) {
	if h.accounts == nil {
		return nil, admin.ErrForbidden
	}
	if e := h.recovery.Take(clientIP(GlobalContextFromContext(ctx).Request)); e != nil {
		return nil, e
	}
	if e := h.accounts.Recover(ctx, p.Login, p.RecoveryCode, p.Code.Value, p.NewPassword); e != nil {
		return nil, e
	}
	return &api.AuthSecurityRecoverNoContent{}, nil
}

func (h *OgenHandler) AuthSecurityRevoke(ctx context.Context, p *api.SecurityRevoke) (api.AuthSecurityRevokeRes, error) {
	if h.accounts == nil {
		return nil, admin.ErrForbidden
	}
	if e := h.accounts.Revoke(ctx, securityOwner(ctx), guuid.UUID(p.Handle)); e != nil {
		return nil, e
	}
	return &api.AuthSecurityRevokeNoContent{}, nil
}
func (h *OgenHandler) AuthSecurityRead(ctx context.Context, p *api.SecurityReceipt) (api.AuthSecurityReadRes, error) {
	if h.accounts == nil {
		return nil, admin.ErrForbidden
	}
	if e := h.accounts.Acknowledge(ctx, securityOwner(ctx), p.Through); e != nil {
		return nil, e
	}
	return &api.AuthSecurityReadNoContent{}, nil
}

func event(v auth.Event) api.SecurityEvent { return api.SecurityEvent(v) }

func (h *OgenHandler) AuthSecurityNotice(ctx context.Context) (api.AuthSecurityNoticeRes, error) {
	if h.accounts == nil {
		return nil, admin.ErrForbidden
	}
	if auth.CurrentClient(ctx).SetupOnly {
		return &api.SecurityNotice{}, nil
	}
	n, e := h.accounts.Notice(ctx, securityOwner(ctx))
	if e != nil {
		return nil, e
	}
	out := &api.SecurityNotice{Pending: n.Pending}
	if n.Pending > 0 {
		out.Latest.SetTo(event(n.Latest))
	}
	return out, nil
}

func (h *OgenHandler) AuthSecurityGet(ctx context.Context) (api.AuthSecurityGetRes, error) {
	if h.accounts == nil {
		return nil, admin.ErrForbidden
	}
	v, e := h.accounts.SecurityState(ctx, securityOwner(ctx))
	if e != nil {
		return nil, e
	}
	out := &api.AccountSecurityState{Enabled: v.Enabled, Mandatory: v.Mandatory, StaffRequired: api.NewOptBool(v.StaffRequired), Remaining: v.Remaining, AdminSeconds: v.AdminSeconds, ConfirmSeconds: v.ConfirmSeconds,
		InviteRequired: v.InviteRequired, Keys: make([]api.SecurityKey, 0, len(v.Keys)), Sessions: make([]api.SecurityDevice, 0, len(v.Devices)), Events: make([]api.SecurityEvent, 0, len(v.Events))}
	if v.Expires != nil {
		out.CodesExpireAt.SetTo(*v.Expires)
	}
	for _, k := range v.Keys {
		key := api.SecurityKey{Handle: uuid.UUID(k.Handle), Label: k.Label, CreatedAt: k.CreatedAt}
		if k.UsedAt != nil {
			key.UsedAt.SetTo(*k.UsedAt)
		}
		out.Keys = append(out.Keys, key)
	}
	for _, item := range v.Devices {
		out.Sessions = append(out.Sessions, api.SecurityDevice{Handle: uuid.UUID(item.Handle), Current: item.Current, Device: item.Device, Network: item.Network, CreatedAt: item.CreatedAt, SeenAt: item.SeenAt, ExpiresAt: item.ExpiresAt})
	}
	for _, item := range v.Events {
		out.Events = append(out.Events, event(item))
	}
	return out, nil
}

func (h *OgenHandler) AdminSecurityGet(ctx context.Context, p api.AdminSecurityGetParams) (api.AdminSecurityGetRes, error) {
	v, e := h.admin.Security(ctx, adminSession(ctx), string(p.Period), string(p.Group.Or("all")), p.Page.Or(1), admin.SecurityFilter{Actor: p.Actor.Value, Operation: p.Operation.Value, Level: string(p.Level.Or("all"))})
	if e != nil {
		return nil, e
	}
	out := &api.AdminSecurityReport{At: v.At, Since: v.Since, Admins: v.Admins, ProtectedAdmins: v.ProtectedAdmins, Total: v.Total,
		Alerts: make([]api.SecurityAlert, 0, len(v.Alerts)), Events: make([]api.SecurityEvent, 0, len(v.Events)), Series: make([]api.SecurityBucket, 0, len(v.Series))}
	out.Protection = api.NewOptInt(migrations.Protection())
	out.StaffChanges = make([]api.SecurityEvent, 0, len(v.StaffChanges))
	for _, item := range v.StaffChanges {
		out.StaffChanges = append(out.StaffChanges, event(item))
	}
	out.Integrity = securityIntegrity(v.Integrity)
	for _, item := range v.Alerts {
		out.Alerts = append(out.Alerts, api.SecurityAlert(item))
	}
	for _, item := range v.Events {
		out.Events = append(out.Events, event(item))
	}
	for _, item := range v.Series {
		out.Series = append(out.Series, api.SecurityBucket(item))
	}
	return out, nil
}
