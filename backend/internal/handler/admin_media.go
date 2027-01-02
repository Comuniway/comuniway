// SPDX-License-Identifier: MIT

package handler

import (
	"context"
	"errors"
	"io/fs"
	"strconv"
	"time"

	api "github.com/comuniway/comuniway/backend/internal/handler/generated"
	"github.com/comuniway/comuniway/backend/internal/repository/admin"
	"github.com/comuniway/comuniway/backend/internal/repository/sqlc/db"
	"github.com/jackc/pgx/v5/pgtype"
)

func mediaItems(rows []admin.MediaItem) []api.AdminMediaItem {
	items := make([]api.AdminMediaItem, len(rows))
	for i, r := range rows {
		f := r.File
		item := api.AdminMediaItem{ID: int(f.ID), FileName: f.FileName, Revision: int(f.Revision),
			Format: api.AdminMediaItemFormat(f.Format), Bytes: f.SizeBytes, StoredAt: f.StoredAt.Time,
			State: api.AdminMediaItemState(f.State), Uploads: f.UploadCount, SavedBytes: f.SavedBytes,
			Uses: make([]api.MediaPlacement, len(r.Uses)), Uploaders: make([]api.MediaUploader, len(r.Uploaders)),
			Drafts: f.Drafts, CanQuarantine: f.CanQuarantine, CanPurge: f.CanPurge}
		if f.QuarantinedAt.Valid {
			item.QuarantinedAt.SetTo(f.QuarantinedAt.Time)
			item.PurgeAfter.SetTo(f.QuarantinedAt.Time.Add(30 * 24 * time.Hour))
		}
		for j, u := range r.Uses {
			place := api.MediaPlacement{ID: int(u.ID), Kind: api.MediaPlacementKind(u.Kind), SubjectId: int(u.SubjectID),
				AuthorId: int(u.AuthorID), Author: u.Author, Title: u.Title, Visible: u.Visible,
				Detached: u.Detached, ParentHidden: u.ParentHidden, Pending: u.Pending}
			if u.HideID > 0 {
				place.HideId.SetTo(int(u.HideID))
			}
			item.Uses[j] = place
		}
		for j, u := range r.Uploaders {
			item.Uploaders[j] = api.MediaUploader{UserId: int(u.UserID), Name: u.Name, Uploads: u.Uploads}
		}
		items[i] = item
	}
	return items
}

func (h *OgenHandler) AdminMediaList(ctx context.Context, p api.AdminMediaListParams) (api.AdminMediaListRes, error) {
	size := p.Limit.Or(12)
	rows, total, err := h.admin.MediaList(ctx, adminSession(ctx), db.MediaPageParams{
		Search: p.Q.Value, KindFilter: string(p.Kind.Value), StateFilter: string(p.State.Value), FormatFilter: string(p.Format.Value),
		Since: pgtype.Timestamptz{Time: p.Since.Value, Valid: p.Since.Set}, Until: pgtype.Timestamptz{Time: p.Until.Value, Valid: p.Until.Set},
		MinBytes: p.MinBytes.Value, MaxBytes: pgtype.Int8{Int64: p.MaxBytes.Value, Valid: p.MaxBytes.Set}, Largest: p.Largest.Value,
		PageOffset: int32((p.Page.Or(1) - 1) * size), PageSize: int32(size)})
	if err != nil {
		return nil, err
	}
	return &api.AdminMediaPage{Items: mediaItems(rows), Total: total}, nil
}

func (h *OgenHandler) AdminMediaStats(ctx context.Context) (api.AdminMediaStatsRes, error) {
	data, err := h.admin.MediaStats(ctx, adminSession(ctx))
	if err != nil {
		return nil, err
	}
	c := data.Counts
	res := &api.AdminMediaStatsResult{Files: c.Files, Images: c.Images, Bytes: c.Bytes, Quarantined: c.Quarantined,
		QuarantineBytes: c.QuarantineBytes, Unused: c.Unused, UnusedBytes: c.UnusedBytes, Duplicates: c.Duplicates,
		SavedBytes: c.SavedBytes, Uploads: c.Uploads, Trend: make([]api.MediaDay, len(data.Trend)), Top: make([]api.MediaUserTotal, len(data.Top))}
	if data.Capacity > 0 {
		res.DiskTotal.SetTo(data.Capacity)
		res.DiskAvailable.SetTo(data.Available)
	}
	for i, d := range data.Trend {
		res.Trend[i] = api.MediaDay{Day: d.Day, Uploads: d.Uploads, Bytes: d.Bytes, SavedBytes: d.SavedBytes}
	}
	for i, u := range data.Top {
		res.Top[i] = api.MediaUserTotal{ID: int(u.ID), Name: u.Name, Files: u.Files, Bytes: u.Bytes}
	}
	return res, nil
}

func (h *OgenHandler) AdminMediaImage(ctx context.Context, p api.AdminMediaImageParams) (api.AdminMediaImageRes, error) {
	file, err := h.admin.MediaImage(ctx, adminSession(ctx), int32(p.AssetId))
	if errors.Is(err, fs.ErrNotExist) {
		return (*api.AdminMediaImageNotFound)(apiError("Image not found")), nil
	}
	if err != nil {
		return nil, err
	}
	headers := GlobalContextFromContext(ctx).ResponseWriter.Header()
	headers.Set("X-Content-Type-Options", "nosniff")
	headers.Set("Content-Security-Policy", "default-src 'none'; sandbox")
	headers.Set("Cross-Origin-Resource-Policy", "same-origin")
	return &api.AdminMediaImageOK{Data: file}, nil
}

func (h *OgenHandler) MediaReport(ctx context.Context, in *api.MediaComplaint) (api.MediaReportRes, error) {
	session := adminSession(ctx)
	id, err := h.admin.ReportMedia(ctx, session, db.MediaReportParams{Kind: string(in.Kind), SubjectID: int32(in.SubjectId), FileName: in.FileName, Reason: in.Reason})
	if err != nil {
		return nil, err
	}
	h.admin.Observe(ctx, "media", id, session.UserID)
	return &api.MediaReportNoContent{}, nil
}

func (h *OgenHandler) AdminMediaPreview(ctx context.Context, req *api.AdminMediaSelection) (api.AdminMediaPreviewRes, error) {
	in := admin.MediaSelection{Action: string(req.Action), LinkID: int32(req.LinkId.Value)}
	for _, id := range req.Ids {
		in.IDs = append(in.IDs, int32(id))
	}
	p, err := h.admin.PreviewMedia(ctx, adminSession(ctx), in)
	if err != nil {
		return nil, err
	}
	return &api.AdminMediaPlan{Token: p.Token, ExpiresAt: p.ExpiresAt, Items: mediaItems(p.Items), Action: api.AdminMediaPlanAction(in.Action), LinkId: req.LinkId}, nil
}

func (h *OgenHandler) AdminMediaApply(ctx context.Context, req *api.AdminMediaConfirmation) (api.AdminMediaApplyRes, error) {
	session := adminSession(ctx)
	if req.Password.Set {
		if err := h.reauth.Take(strconv.Itoa(session.UserID)); err != nil {
			return nil, err
		}
	}
	if err := h.admin.ApplyMedia(ctx, session, req.Token, req.Note, req.PublicReason.Value, req.Password.Value); err != nil {
		return nil, err
	}
	return &api.AdminMediaApplyNoContent{}, nil
}
