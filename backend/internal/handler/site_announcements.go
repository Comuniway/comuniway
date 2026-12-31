// SPDX-License-Identifier: MIT

package handler

import (
	"context"

	"github.com/google/uuid"

	api "github.com/comuniway/comuniway/backend/internal/handler/generated"
	"github.com/comuniway/comuniway/backend/internal/repository/admin"
)

func (h *OgenHandler) SiteAnnouncements(ctx context.Context, p api.SiteAnnouncementsParams) (api.SiteAnnouncementsRes, error) {
	items, err := h.admin.VisibleSiteAnnouncements(ctx, adminSession(ctx), p.Home.Or(false))
	if err != nil {
		return nil, err
	}
	out := &api.SiteAnnouncementFeed{Items: make([]api.SiteAnnouncement, len(items))}
	for i, item := range items {
		out.Items[i] = api.SiteAnnouncement{ID: item.ID, Revision: item.Revision, Title: item.Title, Body: item.Body,
			Placement: api.SiteAnnouncementPlacement(item.Placement), EndsAt: item.EndsAt}
	}
	return out, nil
}

func (h *OgenHandler) SiteAnnouncementTrack(ctx context.Context, req *api.SiteAnnouncementEvent) (api.SiteAnnouncementTrackRes, error) {
	if err := h.admin.TrackSiteAnnouncement(ctx, adminSession(ctx), req.ID, req.Revision, uuid.UUID(req.VisitorId), req.Action == "dismiss"); err != nil {
		return nil, err
	}
	return &api.SiteAnnouncementTrackNoContent{}, nil
}

func (h *OgenHandler) AdminSiteAnnouncements(ctx context.Context, p api.AdminSiteAnnouncementsParams) (api.AdminSiteAnnouncementsRes, error) {
	rows, total, err := h.admin.AdminSiteAnnouncements(ctx, adminSession(ctx), p.Page.Or(1), p.Limit.Or(20))
	if err != nil {
		return nil, err
	}
	out := &api.AdminSiteAnnouncementPage{Items: make([]api.AdminSiteAnnouncement, len(rows)), Total: total}
	for i, row := range rows {
		audience := make([]api.SiteAnnouncementAudience, len(row.Audience))
		for j, role := range row.Audience {
			audience[j] = api.SiteAnnouncementAudience(role)
		}
		out.Items[i] = api.AdminSiteAnnouncement{ID: row.ID, Revision: row.Revision, Title: row.Title, Body: row.Body,
			Placement: api.SiteAnnouncementPlacement(row.Placement), Audience: audience, StartsAt: row.StartsAt, EndsAt: row.EndsAt,
			Published: row.Published, Views: row.Views, Dismissals: row.Dismissals}
	}
	return out, nil
}

func (h *OgenHandler) AdminSiteAnnouncementSave(ctx context.Context, req *api.SiteAnnouncementEdit) (api.AdminSiteAnnouncementSaveRes, error) {
	session := adminSession(ctx)
	item := admin.SiteAnnouncement{ID: req.ID, Revision: req.Revision, Title: req.Title, Body: req.Body,
		Placement: string(req.Placement), StartsAt: req.StartsAt, EndsAt: req.EndsAt, Published: req.Published,
		Audience: make([]string, len(req.Audience))}
	for i, role := range req.Audience {
		item.Audience[i] = string(role)
	}
	if err := h.admin.SaveSiteAnnouncement(ctx, session, item, req.Password.Value); err != nil {
		return nil, err
	}
	return &api.AdminSiteAnnouncementSaveNoContent{}, nil
}
