// SPDX-License-Identifier: MIT

package handler

import (
	"context"
	"strconv"

	api "github.com/comuniway/comuniway/backend/internal/handler/generated"
	"github.com/comuniway/comuniway/backend/internal/repository/admin"
	"github.com/comuniway/comuniway/backend/internal/repository/auth"
	"github.com/comuniway/comuniway/backend/internal/repository/sqlc/db"
)

func adminUser(a db.AdminAccount) api.AdminUser {
	item := api.AdminUser{
		ID: int(a.ID), Username: a.Name, DisplayName: a.DisplayName, Email: a.Email, Role: api.UserRole(a.Role),
		Revision: int(a.Revision), CreatedAt: a.CreatedAt.Time, LastActivity: a.LastActivity.Time,
		SessionCount: int(a.SessionCount), PostCount: int(a.PostCount), CommentCount: int(a.CommentCount),
		PendingReports: int(a.PendingReports), ReviewedReports: int(a.ReviewedReports),
	}
	if a.AvatarUrl.Valid {
		item.AvatarUrl.SetTo(a.AvatarUrl.String)
	}
	if a.MuteID.Valid {
		mute := api.AdminRestriction{ID: int(a.MuteID.Int32), Reason: a.MuteReason.String}
		mute.ExpiresAt.SetTo(a.MutedUntil.Time)
		item.Mute.SetTo(mute)
	}
	if a.BanID.Valid {
		ban := api.AdminRestriction{ID: int(a.BanID.Int32), Reason: a.BanReason.String}
		if a.BannedUntil.Valid {
			ban.ExpiresAt.SetTo(a.BannedUntil.Time)
		}
		item.Ban.SetTo(ban)
	}
	return item
}

func (h *OgenHandler) AdminUsersSearch(ctx context.Context, req *api.AdminUserSearch, p api.AdminUsersSearchParams) (api.AdminUsersSearchRes, error) {
	size := p.Limit.Or(20)
	page, err := h.admin.Accounts(ctx, adminSession(ctx), db.AdminAccountsSearchParams{
		Search: req.Search.Value, RoleFilter: string(req.Role.Value), StatusFilter: string(req.Status.Value),
		ScopeFilter: string(req.Scope.Value), SortKey: string(req.Order.Value),
		PageOffset: int32((p.Page.Or(1) - 1) * size), PageSize: int32(size),
	}, req.WithCounts.Value)
	if err != nil {
		return nil, err
	}
	result := &api.AdminUserPage{Items: make([]api.AdminUser, len(page.Items)), Total: page.Total}
	if req.WithCounts.Value {
		result.Counts.SetTo(api.AdminUserCounts{
			All: int(page.Counts.Accounts), Online: len(page.Online), Members: int(page.Counts.Members),
			Rude: int(page.Counts.Rude), Restricted: int(page.Counts.Restricted),
		})
	}
	for i, r := range page.Items {
		result.Items[i] = adminUser(r.AdminAccount)
		if page.Online != nil {
			result.Items[i].Online.SetTo(page.Online[r.AdminAccount.ID])
		}
	}
	return result, nil
}

func (h *OgenHandler) AdminUserGet(ctx context.Context, p api.AdminUserGetParams) (api.AdminUserGetRes, error) {
	size := p.Limit.Or(20)
	account, rows, total, err := h.admin.Account(ctx, adminSession(ctx), db.AdminActionPageParams{
		UserID: int32(p.UserId), PageOffset: int32((p.Page.Or(1) - 1) * size), PageSize: int32(size),
	})
	if err != nil {
		return nil, err
	}
	result := &api.AdminUserDetails{Account: adminUser(account.AdminAccount), History: make([]api.AdminUserAction, len(rows)), Total: total}
	result.Account.Online.SetTo(account.Online)
	if account.Banner != "" {
		result.Account.BannerUrl.SetTo(account.Banner)
	}
	for i, r := range rows {
		action := api.AdminUserAction{
			ID: int(r.ID), ActorId: int(r.ActorID), Actor: r.Actor, Action: api.AdminUserActionKind(r.Action),
			CreatedAt: r.CreatedAt.Time, Reason: r.Reason, EndedSessions: int(r.EndedSessions),
		}
		if r.ExpiresAt.Valid {
			action.ExpiresAt.SetTo(r.ExpiresAt.Time)
		}
		if r.LiftedID.Valid {
			action.LiftedId.SetTo(int(r.LiftedID.Int32))
		}
		if r.AppealID.Valid {
			action.AppealId.SetTo(int(r.AppealID.Int32))
			action.AppealStatus.SetTo(api.AdminUserActionAppealStatus(r.AppealStatus.String))
			if r.AppealResolution.Valid {
				action.AppealResolution.SetTo(api.AdminUserActionAppealResolution(r.AppealResolution.String))
				action.AppealReply.SetTo(r.AppealReply.String)
			}
			if r.ShortenedUntil.Valid {
				action.ShortenedUntil.SetTo(r.ShortenedUntil.Time)
			}
		}
		if r.NewRole.Valid {
			action.PreviousRole.SetTo(api.UserRole(r.PreviousRole.String))
			action.NewRole.SetTo(api.UserRole(r.NewRole.String))
		}
		result.History[i] = action
	}
	return result, nil
}

func (h *OgenHandler) AdminUserAct(ctx context.Context, req *api.AdminUserActionInput, p api.AdminUserActParams) (api.AdminUserActRes, error) {
	session := adminSession(ctx)
	if req.Action == "role" || req.Permanent.Value {
		if err := auth.RequireApproval(ctx); err != nil {
			return nil, err
		}
		if err := h.reauth.Take(strconv.Itoa(session.UserID)); err != nil {
			return nil, err
		}
	}
	err := h.admin.Act(ctx, session, admin.AccountAction{
		UserID: int32(p.UserId), Action: string(req.Action), Reason: req.Reason,
		Revision: int32(req.Revision), ExpectedRole: string(req.ExpectedRole), NewRole: string(req.NewRole.Value),
		RestrictionID: int32(req.RestrictionId.Value), Permanent: req.Permanent.Value, DurationMinutes: int32(req.DurationMinutes.Value),
	}, req.CurrentPassword.Value)
	if err != nil {
		return nil, err
	}
	return &api.AdminUserActNoContent{}, nil
}
