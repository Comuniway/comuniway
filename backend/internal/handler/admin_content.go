// SPDX-License-Identifier: MIT

package handler

import (
	"context"
	"errors"

	api "github.com/comuniway/comuniway/backend/internal/handler/generated"
	"github.com/comuniway/comuniway/backend/internal/repository/admin"
	"github.com/comuniway/comuniway/backend/internal/repository/sqlc/db"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
)

func (h *OgenHandler) CommentReport(ctx context.Context, req *api.PostReportRequest, p api.CommentReportParams) (api.CommentReportRes, error) {
	user, err := postViewer(ctx, true)
	if err != nil {
		return nil, err
	}
	err = h.admin.SubmitSubjectReport(ctx, user, p.CommentId, false, req.Reason)
	if errors.Is(err, pgx.ErrNoRows) {
		return (*api.CommentReportNotFound)(apiError("Comment unavailable")), nil
	}
	if err != nil {
		return nil, err
	}
	h.admin.Observe(ctx, "comment", p.CommentId, user)
	return &api.CommentReportNoContent{}, nil
}

func (h *OgenHandler) ProfileReport(ctx context.Context, req *api.PostReportRequest, p api.ProfileReportParams) (api.ProfileReportRes, error) {
	user, err := postViewer(ctx, true)
	if err != nil {
		return nil, err
	}
	err = h.admin.SubmitSubjectReport(ctx, user, p.UserId, true, req.Reason)
	if errors.Is(err, pgx.ErrNoRows) {
		return (*api.ProfileReportNotFound)(apiError("Profile unavailable")), nil
	}
	if err != nil {
		return nil, err
	}
	h.admin.Observe(ctx, "profile", p.UserId, user)
	return &api.ProfileReportNoContent{}, nil
}

func categoryFilter(value api.OptInt) pgtype.Int4 {
	return pgtype.Int4{Int32: int32(value.Value), Valid: value.Set}
}

func (h *OgenHandler) AdminPostsList(ctx context.Context, p api.AdminPostsListParams) (api.AdminPostsListRes, error) {
	size := p.Limit.Or(20)
	rows, counts, err := h.admin.Posts(ctx, adminSession(ctx), db.AdminPostsParams{
		PageSize: int32(size), PageOffset: int32((p.Page.Or(1) - 1) * size),
		Search: p.Q.Value, CategoryID: categoryFilter(p.CategoryId),
		State: string(p.State.Value), Visibility: string(p.Visibility.Value),
		Comments: p.Kind.Value == "comment", Oldest: p.Oldest.Value,
	})
	if err != nil {
		return nil, err
	}
	res := &api.AdminPostPage{Total: counts.Total(string(p.Visibility.Value)), Items: make([]api.AdminPost, len(rows))}
	res.Published.SetTo(counts.Published)
	res.Review.SetTo(counts.Review)
	res.Hidden.SetTo(counts.Hidden)
	for i, r := range rows {
		res.Items[i] = api.AdminPost{
			ID: int(r.ID), Title: r.Title, CreatedAt: r.CreatedAt.Time, Author: r.Author,
			AuthorId: int(r.AuthorID), Pinned: r.Pinned, Locked: r.Locked,
			CategoryId: int(r.CategoryID), Revision: int(r.ModerationRevision),
			Tags: r.Tags,
		}
		item := &res.Items[i]
		item.PostType.SetTo(r.PostType)
		item.Excerpt.SetTo(r.Excerpt)
		item.Views.SetTo(int(r.Views))
		item.Replies.SetTo(int(r.Replies))
		item.Hidden.SetTo(r.Hidden)
		if r.CommentID != 0 {
			item.CommentId.SetTo(int(r.CommentID))
		}
		if r.AvatarUrl.Valid {
			item.AvatarUrl.SetTo(r.AvatarUrl.String)
		}
		if r.ReportID != 0 {
			item.ReportId.SetTo(int(r.ReportID))
			item.ReportReason.SetTo(r.ReportReason)
		}
	}
	return res, nil
}

func (h *OgenHandler) AdminPostEdit(ctx context.Context, req *api.AdminPostEdit, p api.AdminPostEditParams) (api.AdminPostEditRes, error) {
	err := h.admin.EditPost(ctx, adminSession(ctx), admin.PostEdit{
		PostID: int32(p.PostId), Revision: int32(req.Revision), Action: string(req.Action),
		Note: req.Note, CategoryID: categoryFilter(req.CategoryId),
	})
	if err != nil {
		return nil, err
	}
	return &api.AdminPostEditNoContent{}, nil
}

func (h *OgenHandler) AdminJournalList(ctx context.Context, p api.AdminJournalListParams) (api.AdminJournalListRes, error) {
	size := p.Limit.Or(20)
	rows, total, err := h.admin.Journal(ctx, adminSession(ctx), db.AdminJournalPageParams{
		PageSize: int32(size), PageOffset: int32((p.Page.Or(1) - 1) * size),
		Search: p.Q.Value, ScopeFilter: string(p.Scope.Value),
	})
	if err != nil {
		return nil, err
	}
	res := &api.AdminJournalPage{Total: total, Items: make([]api.AdminJournalEntry, len(rows))}
	for i, r := range rows {
		item := api.AdminJournalEntry{
			ID: r.EventID, Actor: r.Actor, ActorId: int(r.ActorID),
			Scope:   api.AdminJournalEntryScope(r.Scope),
			Action:  api.AdminJournalEntryAction(r.Action),
			Subject: api.AdminJournalEntrySubject(r.Subject), Label: r.Label, Note: r.Note,
			At: r.HappenedAt.Time,
		}
		if r.TargetID >= 0 {
			item.TargetId.SetTo(int(r.TargetID))
		}
		if r.ReportID > 0 {
			item.ReportId.SetTo(int(r.ReportID))
		}
		if r.ExpiresAt.Valid {
			item.ExpiresAt.SetTo(r.ExpiresAt.Time)
		}
		if r.NewRole.Valid {
			item.PreviousRole.SetTo(api.UserRole(r.PreviousRole.String))
			item.NewRole.SetTo(api.UserRole(r.NewRole.String))
		}
		res.Items[i] = item
	}
	return res, nil
}
