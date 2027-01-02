// SPDX-License-Identifier: MIT

package handler

import (
	"context"
	"strconv"

	api "github.com/comuniway/comuniway/backend/internal/handler/generated"
	"github.com/comuniway/comuniway/backend/internal/repository/admin"
)

func (h *OgenHandler) StaffAccessGet(ctx context.Context) (api.StaffAccessGetRes, error) {
	a, err := h.admin.StaffAccess(ctx, adminSession(ctx))
	if err != nil {
		return nil, err
	}
	out := &api.StaffAccess{Rank: a.Rank, RoleName: a.RoleName, Permissions: a.Permissions,
		AllCategories: a.AllCategories, CategoryIds: a.CategoryIDs}
	if a.ExpiresAt != nil {
		out.ExpiresAt.SetTo(*a.ExpiresAt)
	}
	return out, nil
}

func (h *OgenHandler) StaffTeamGet(ctx context.Context) (api.StaffTeamGetRes, error) {
	team, err := h.admin.StaffTeam(ctx, adminSession(ctx))
	if err != nil {
		return nil, err
	}
	out := &api.StaffTeam{Roles: make([]api.StaffRole, len(team.Roles)),
		Members: make([]api.StaffMember, len(team.Members)), History: make([]api.StaffEvent, len(team.History))}
	for i, r := range team.Roles {
		out.Roles[i] = api.StaffRole{ID: r.ID, Name: r.Name, Rank: r.Rank, Permissions: r.Permissions,
			Revision: r.Revision, Preset: r.Preset}
	}
	for i, m := range team.Members {
		row := api.StaffMember{UserId: m.UserID, Name: m.Name, AvatarUrl: m.AvatarURL,
			BannerUrl: api.NewOptString(m.BannerURL), Online: api.NewOptBool(m.Online),
			RoleId: m.RoleID, RoleName: m.RoleName, Rank: m.Rank, Permissions: m.Permissions,
			AllCategories: m.AllCategories, CategoryIds: m.CategoryIDs, GrantedBy: m.GrantedBy,
			Suspended: m.Suspended, Revision: m.Revision, Active: m.Active, FactorEnabled: api.NewOptBool(m.FactorEnabled)}
		if m.GrantedAt != nil {
			row.GrantedAt.SetTo(*m.GrantedAt)
		}
		if m.ExpiresAt != nil {
			row.ExpiresAt.SetTo(*m.ExpiresAt)
		}
		out.Members[i] = row
	}
	for i, e := range team.History {
		out.History[i] = api.StaffEvent{ID: e.ID, UserId: e.UserID, Subject: e.Subject, Actor: e.Actor,
			Action: e.Action, Detail: e.Detail, Reason: e.Reason, CreatedAt: e.CreatedAt}
	}
	return out, nil
}

func (h *OgenHandler) StaffRolePut(ctx context.Context, in *api.StaffRoleChange) (api.StaffRolePutRes, error) {
	session := adminSession(ctx)
	if err := h.reauth.Take(strconv.Itoa(session.UserID)); err != nil {
		return nil, err
	}
	role := admin.StaffRole{ID: in.ID, Name: in.Name, Rank: in.Rank, Permissions: in.Permissions, Revision: in.Revision}
	err := h.admin.EditStaffRole(ctx, session, role, in.Remove, admin.StaffChange{Password: in.Password, Reason: in.Reason})
	if err != nil {
		return nil, err
	}
	return &api.StaffRolePutNoContent{}, nil
}

func (h *OgenHandler) StaffGrantPut(ctx context.Context, in *api.StaffGrantChange) (api.StaffGrantPutRes, error) {
	session := adminSession(ctx)
	if err := h.reauth.Take(strconv.Itoa(session.UserID)); err != nil {
		return nil, err
	}
	grant := admin.StaffGrant{UserID: in.UserId, RoleID: in.RoleId, RoleRevision: in.RoleRevision,
		Revision: in.Revision, AllCategories: in.AllCategories, CategoryIDs: in.CategoryIds, Suspended: in.Suspended}
	if in.ExpiresAt.Set {
		grant.ExpiresAt = &in.ExpiresAt.Value
	}
	err := h.admin.EditStaffGrant(ctx, session, grant, admin.StaffChange{Password: in.Password, Reason: in.Reason})
	if err != nil {
		return nil, err
	}
	return &api.StaffGrantPutNoContent{}, nil
}
